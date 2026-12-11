import { describe, expect, it } from 'vitest';
import { agentCapabilities, buildAgentSkill, type SkillAgent } from './agent-skill';
import { AGENT_PERMISSION_PRESETS, type AgentPermissions } from './agents';

const preset = (id: string): AgentPermissions => {
  const p = AGENT_PERMISSION_PRESETS.find((x) => x.id === id);
  if (!p) throw new Error(id);
  return p.permissions;
};

const agent = (over: Partial<SkillAgent> = {}): SkillAgent => ({
  id: '00000000-0000-0000-0000-000000000001',
  name: 'Hermes Bot',
  description: 'Agent testowy',
  permissions: preset('assistant'),
  scope: { mode: 'all', projects: [], lead: null, standalone: true },
  mode: 'full',
  ...over,
});

const KEY = 'ap_live_abcdef_0123456789';

describe('buildAgentSkill', () => {
  it('builds the package with the expected files', () => {
    const b = buildAgentSkill({ agent: agent(), baseUrl: 'https://pm.example.com/' });
    expect(b.fileName).toBe('agents-project-hermes-bot.zip');
    expect(Object.keys(b.files)).toEqual(
      expect.arrayContaining([
        'agents-project/SKILL.md',
        'agents-project/references/permissions.md',
        'agents-project/references/rest-api.md',
        'agents-project/references/mcp-tools.md',
        'agents-project/config/mcp.json',
        'agents-project/.env',
        'agents-project/START_PROMPT.md',
      ]),
    );
    expect(b.files['agents-project/SKILL.md']).toMatch(/^---\nname: agents-project\n/);
    expect(b.files['agents-project/SKILL.md']).toContain('https://pm.example.com/api/v1');
    expect(b.files['agents-project/SKILL.md']).not.toContain('example.com//');
    expect(JSON.parse(b.files['agents-project/config/mcp.json']!)).toHaveProperty('mcpServers');
  });

  it('puts the key into .env only when it is given', () => {
    const without = buildAgentSkill({ agent: agent(), baseUrl: 'http://localhost:3000' });
    expect(without.files['agents-project/.env']).toContain('AGENTS_PROJECT_KEY=ap_live_WKLEJ_KLUCZ_Z_PANELU');
    expect(Object.values(without.files).join('\n')).not.toContain(KEY);

    const withKey = buildAgentSkill({ agent: agent(), baseUrl: 'http://localhost:3000', secret: KEY });
    expect(withKey.files['agents-project/.env']).toContain(`AGENTS_PROJECT_KEY=${KEY}`);
    expect(withKey.files['agents-project/SKILL.md']).not.toContain(KEY);
    expect(withKey.startPrompt).not.toContain(KEY);

    const inPrompt = buildAgentSkill({
      agent: agent(),
      baseUrl: 'http://localhost:3000',
      secret: KEY,
      secretInPrompt: true,
    });
    expect(inPrompt.startPrompt).toContain(KEY);
  });

  it('gives a read-only agent no write tools', () => {
    const ro = agent({ permissions: preset('read') });
    const caps = agentCapabilities(ro.permissions);
    const tools = caps.filter((c) => c.allowed && c.kind === 'mcp').flatMap((c) => c.call.split(', '));
    expect(tools).toContain('search_tasks');
    for (const t of ['create_task', 'update_task', 'create_artifact', 'delete_note']) {
      expect(tools).not.toContain(t);
    }
    const mcp = buildAgentSkill({ agent: ro, baseUrl: 'http://x' }).files[
      'agents-project/references/mcp-tools.md'
    ]!;
    const available = mcp.split(/Niedostępne/)[0]!;
    expect(available).not.toContain('create_task');
    expect(available).toContain('search_tasks');
  });

  it('describes draft mode in permissions.md', () => {
    const full = buildAgentSkill({ agent: agent(), baseUrl: 'http://x' }).files[
      'agents-project/references/permissions.md'
    ]!;
    expect(full).not.toContain('Tryb draft.');
    const draft = buildAgentSkill({ agent: agent({ mode: 'draft' }), baseUrl: 'http://x' }).files[
      'agents-project/references/permissions.md'
    ]!;
    expect(draft).toContain('Tryb draft.');
    expect(draft).toContain('HTTP 202');
  });

  it('skips the diagrams reference without diagrams read access', () => {
    const p = { ...preset('assistant'), diagrams: [] };
    const b = buildAgentSkill({ agent: agent({ permissions: p }), baseUrl: 'http://x' });
    expect(b.files['agents-project/references/diagrams.md']).toBeUndefined();
  });
});

import { describe, expect, it } from 'vitest';
import {
  agentCapabilities,
  agentSkillUpdate,
  buildAgentSkill,
  compareSkillVersion,
  type SkillAgent,
} from './agent-skill';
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
  it('opisuje webhooki na powiadomienia i zależy od zgody administratora', () => {
    const opts = { baseUrl: 'https://pm.example.com', appVersion: '1.2.0' };
    const on = buildAgentSkill({ agent: agent(), ...opts });
    const off = buildAgentSkill({ agent: agent({ selfWebhooks: false }), ...opts });
    const md = on.files['agents-project/references/webhooks.md']!;
    expect(md).toContain('notification.mention');
    expect(md).toContain('create_webhook');
    expect(md).toContain('X-AP-Delivery');
    expect(md).toContain('timingSafeEqual');
    expect(md).toContain('@Hermes Bot');
    expect(on.files['agents-project/SKILL.md']).toContain('## Powiadomienia na żywo (webhooki)');
    expect(on.startPrompt).toContain('webhook');
    const mdOff = off.files['agents-project/references/webhooks.md']!;
    expect(mdOff).toContain('Administrator wyłączył Ci samodzielne zarządzanie');
    expect(mdOff).not.toContain('## Założenie');
    expect(off.startPrompt).not.toContain('załóż webhook');
    expect(off.files['agents-project/references/permissions.md']).toContain(
      'zgody administratora na samodzielne webhooki',
    );
    expect(off.version).not.toBe(on.version);
    const caps = (f?: boolean) =>
      agentCapabilities({}, { selfWebhooks: f }).filter((c) => c.id.includes('webhooks'));
    expect(caps().every((c) => c.allowed)).toBe(true);
    expect(caps(false).map((c) => [c.id, c.allowed])).toEqual([
      ['webhooks-read', true],
      ['webhooks', false],
      ['mcp-webhooks-read', true],
      ['mcp-webhooks', false],
    ]);
  });

  it('uczy aktywnej pracy na skrzynce /me/activity', () => {
    const b = buildAgentSkill({ agent: agent(), baseUrl: 'https://pm.example.com', appVersion: '1.2.0' });
    const md = b.files['agents-project/SKILL.md']!;
    expect(md).toContain('## Aktywne uczestnictwo');
    expect(md).toContain('GET /api/v1/me/activity');
    expect(md).toContain('my_activity');
    expect(b.files['agents-project/references/collaboration.md']).toContain('nextActions');
    expect(b.files['agents-project/references/rest-api.md']).toContain('/api/v1/me/activity?after=');
    expect(b.startPrompt).toContain('/api/v1/me/activity');
    expect(
      agentCapabilities({})
        .filter((c) => c.id.endsWith('activity'))
        .every((c) => c.allowed),
    ).toBe(true);

    const ro = buildAgentSkill({
      agent: agent({ permissions: { tasks: ['read'], notes: ['read'] } }),
      baseUrl: 'https://pm.example.com',
      appVersion: '1.2.0',
    }).files['agents-project/SKILL.md']!;
    const section = ro.slice(ro.indexOf('## Aktywne uczestnictwo'), ro.indexOf('## Twoje uprawnienia'));
    expect(section).not.toContain('`in_progress`');
    expect(section).toContain('Nie możesz komentować');
  });

  it('builds the package with the expected files', () => {
    const b = buildAgentSkill({ agent: agent(), baseUrl: 'https://pm.example.com/', appVersion: '1.2.0' });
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
    const without = buildAgentSkill({
      agent: agent(),
      baseUrl: 'http://localhost:3000',
      appVersion: '1.2.0',
    });
    expect(without.files['agents-project/.env']).toContain('AGENTS_PROJECT_KEY=ap_live_WKLEJ_KLUCZ_Z_PANELU');
    expect(Object.values(without.files).join('\n')).not.toContain(KEY);

    const withKey = buildAgentSkill({
      agent: agent(),
      baseUrl: 'http://localhost:3000',
      secret: KEY,
      appVersion: '1.2.0',
    });
    expect(withKey.files['agents-project/.env']).toContain(`AGENTS_PROJECT_KEY=${KEY}`);
    expect(withKey.files['agents-project/SKILL.md']).not.toContain(KEY);
    expect(withKey.startPrompt).not.toContain(KEY);

    const inPrompt = buildAgentSkill({
      agent: agent(),
      baseUrl: 'http://localhost:3000',
      secret: KEY,
      secretInPrompt: true,
      appVersion: '1.2.0',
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
    const mcp = buildAgentSkill({ agent: ro, baseUrl: 'http://x', appVersion: '1.2.0' }).files[
      'agents-project/references/mcp-tools.md'
    ]!;
    const available = mcp.split(/Niedostępne/)[0]!;
    expect(available).not.toContain('create_task');
    expect(available).toContain('search_tasks');
  });

  it('describes draft mode in permissions.md', () => {
    const full = buildAgentSkill({ agent: agent(), baseUrl: 'http://x', appVersion: '1.2.0' }).files[
      'agents-project/references/permissions.md'
    ]!;
    expect(full).not.toContain('Tryb draft.');
    const draft = buildAgentSkill({
      agent: agent({ mode: 'draft' }),
      baseUrl: 'http://x',
      appVersion: '1.2.0',
    }).files['agents-project/references/permissions.md']!;
    expect(draft).toContain('Tryb draft.');
    expect(draft).toContain('HTTP 202');
  });

  it('skips the diagrams reference without diagrams read access', () => {
    const p = { ...preset('assistant'), diagrams: [] };
    const b = buildAgentSkill({ agent: agent({ permissions: p }), baseUrl: 'http://x', appVersion: '1.2.0' });
    expect(b.files['agents-project/references/diagrams.md']).toBeUndefined();
  });

  it('pins the skill version to the app version and changes it with permissions only', () => {
    const base = { agent: agent(), baseUrl: 'https://a.example.com', appVersion: '1.2.0' };
    const b = buildAgentSkill(base);
    expect(b.version).toMatch(/^1\.2\.0\+[0-9a-f]{10}$/);
    expect(b.files['agents-project/VERSION']).toBe(`${b.version}\n`);
    expect(b.files['agents-project/SKILL.md']).toContain(`version: "${b.version}"`);
    expect(b.files['agents-project/SKILL.md']).toContain('app-version: "1.2.0"');
    expect(b.files['agents-project/SKILL.md']).not.toContain('@@');
    // Adres, klucz i prompt nie zmieniają wersji.
    expect(
      buildAgentSkill({ ...base, baseUrl: 'http://localhost:3000', secret: KEY, secretInPrompt: true })
        .version,
    ).toBe(b.version);
    expect(buildAgentSkill({ ...base, appVersion: '1.3.0' }).version).toBe(`1.3.0+${b.hash}`);
    expect(buildAgentSkill({ ...base, agent: agent({ mode: 'draft' }) }).hash).not.toBe(b.hash);
    expect(buildAgentSkill({ ...base, agent: agent({ permissions: preset('read') }) }).hash).not.toBe(b.hash);
  });

  it('compares versions and builds the update bundle without secrets', () => {
    expect(compareSkillVersion('1.2.0+aaaa', '1.2.0+aaaa')).toEqual({ upToDate: true, reason: null });
    expect(compareSkillVersion('1.1.0+aaaa', '1.2.0+aaaa')).toEqual({
      upToDate: false,
      reason: 'app_updated',
    });
    expect(compareSkillVersion('1.2.0+aaaa', '1.2.0+bbbb')).toEqual({
      upToDate: false,
      reason: 'agent_changed',
    });
    expect(compareSkillVersion(undefined, '1.2.0+bbbb')).toEqual({
      upToDate: false,
      reason: 'unknown_version',
    });
    const u = agentSkillUpdate({ agent: agent(), baseUrl: 'http://x', appVersion: '1.2.0' });
    const paths = u.files.map((f) => f.path);
    expect(paths).toContain('agents-project/VERSION');
    expect(paths).not.toContain('agents-project/.env');
    expect(paths).not.toContain('agents-project/START_PROMPT.md');
    expect(u.keep).toEqual(['agents-project/.env', 'agents-project/START_PROMPT.md']);
  });
});

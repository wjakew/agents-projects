import type { AssistantObjectRef } from '@ap/shared';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { Actor } from '../common/decorators';
import { buildMcpServer, type McpDeps } from '../mcp/mcp-server';
import type { ToolDef } from './providers';

/** Wynik dla modelu: dłuższe odpowiedzi narzędzi przycinamy, żeby nie zapchać kontekstu. */
const MAX_RESULT_CHARS = 30_000;

export interface AssistantTool extends ToolDef {
  write: boolean;
  destructive: boolean;
}

export interface ToolOutcome {
  text: string;
  isError: boolean;
  data: unknown;
}

/** Narzędzia, których Agent AI nie dostaje: skrzynka powiadomień i odczyt czatu zmieniają stan osoby. */
const HIDDEN = new Set(['mark_notifications_read', 'mark_chat_read']);

/**
 * Narzędzia Agenta AI to te same narzędzia co serwer MCP dla agentów (ADR-029): serwer w pamięci procesu
 * z tożsamością osoby, w której imieniu działa agent. Uprawnienia, zakres, walidacja i audyt są wspólne.
 */
export class AssistantToolbox {
  private constructor(
    private readonly client: Client,
    private readonly close_: () => Promise<void>,
    readonly tools: AssistantTool[],
  ) {}

  static async open(actor: Actor, deps: McpDeps, opts: { allowDelete: boolean }): Promise<AssistantToolbox> {
    const server = buildMcpServer(actor, deps);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    const client = new Client({ name: 'agent-ai', version: '1.0.0' });
    await client.connect(clientSide);
    const tools: AssistantTool[] = [];
    let cursor: string | undefined;
    do {
      const page = await client.listTools(cursor ? { cursor } : undefined);
      for (const t of page.tools) {
        if (HIDDEN.has(t.name)) continue;
        const destructive = t.annotations?.destructiveHint === true;
        if (destructive && !opts.allowDelete) continue;
        tools.push({
          name: t.name,
          description: t.description ?? t.title ?? t.name,
          inputSchema: t.inputSchema as Record<string, unknown>,
          write: t.annotations?.readOnlyHint === false,
          destructive,
        });
      }
      cursor = page.nextCursor;
    } while (cursor);
    return new AssistantToolbox(
      client,
      async () => {
        await client.close();
        await server.close();
      },
      tools,
    );
  }

  find(name: string): AssistantTool | undefined {
    return this.tools.find((t) => t.name === name);
  }

  async call(name: string, args: Record<string, unknown>): Promise<ToolOutcome> {
    const r = await this.client.callTool({ name, arguments: args });
    const text = (Array.isArray(r.content) ? r.content : [])
      .map((c) => (c && typeof c === 'object' && 'text' in c ? String(c.text) : ''))
      .join('\n');
    return {
      text: text.length > MAX_RESULT_CHARS ? `${text.slice(0, MAX_RESULT_CHARS)}\n… (przycięto)` : text,
      isError: r.isError === true,
      data: r.structuredContent ?? null,
    };
  }

  close() {
    return this.close_().catch(() => undefined);
  }
}

const KEY_TYPES: [RegExp, string][] = [
  [/^N-\d+$/, 'note'],
  [/^D-\d+$/, 'diagram'],
  [/^A-\d+$/, 'artifact'],
  [/^[A-Z][A-Z0-9]*-\d+$/, 'task'],
  [/^[A-Z][A-Z0-9]*$/, 'project'],
];
export function objectTypeOfKey(key: string): string | null {
  for (const [re, t] of KEY_TYPES) if (re.test(key)) return t;
  return null;
}

/** Obiekt z wyniku narzędzia (klucz, tytuł, status) do karty w rozmowie. */
export function objectRef(data: unknown): AssistantObjectRef | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  const key = typeof d.key === 'string' ? d.key : null;
  if (!key) return null;
  const type = objectTypeOfKey(key);
  if (!type) return null;
  const title = typeof d.title === 'string' ? d.title : typeof d.name === 'string' ? d.name : key;
  const status = typeof d.status === 'string' ? d.status : null;
  return { type, key, title, status };
}

/** Krótki opis wyniku do kroku w rozmowie. */
export function summarize(tool: string, o: ToolOutcome): string {
  if (o.isError) return o.text.slice(0, 200);
  const d = o.data as Record<string, unknown> | null;
  if (d && Array.isArray(d.items)) return `${d.items.length} wyników`;
  const ref = objectRef(d);
  if (ref) return `${ref.key} ${ref.title}`.slice(0, 200);
  if (d && typeof d.deleted === 'string') return `${d.deleted} w koszu`;
  if (d && d.proposed === true) return 'Czeka na akceptację';
  return tool.startsWith('get_') || tool.startsWith('list_') || tool.startsWith('search')
    ? 'Gotowe'
    : 'Zapisano';
}

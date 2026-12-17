import Anthropic from '@anthropic-ai/sdk';
import type {
  BetaContentBlockParam,
  BetaMessageParam,
  BetaToolUnion,
} from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { ASSISTANT_PROVIDER_INFO, type AssistantProvider } from '@ap/shared';
import OpenAI from 'openai';
import type {
  ChatCompletionMessageFunctionToolCall,
  ChatCompletionMessageParam,
  ChatCompletionTool,
} from 'openai/resources/chat/completions/completions';

/*
 * Dostawcy modeli Agenta AI (ADR-029). Pętla agenta jest nasza (potwierdzenia, limity, dziennik), dostawca
 * odpowiada tylko za jedną turę modelu. Historia rozmowy jest przechowywana w natywnym formacie dostawcy
 * i tylko dopisywana: bloki myślenia i wywołania narzędzi wracają do modelu bez zmian.
 */

export interface ToolDef {
  name: string;
  description: string;
  /** JSON Schema argumentów (obiekt). */
  inputSchema: Record<string, unknown>;
}

export interface ToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
  /** Argumentów nie dało się odczytać (ucięty albo zły JSON). */
  invalid?: string;
}

export interface ToolResult {
  id: string;
  content: string;
  isError: boolean;
}

export interface TurnUsage {
  input: number;
  cached: number;
  output: number;
}

export interface TurnResult {
  text: string;
  toolCalls: ToolCall[];
  usage: TurnUsage;
  stop: 'end' | 'tool_use' | 'max_tokens' | 'refusal';
  /** Wiadomość asystenta w formacie dostawcy (dopisywana do historii). */
  message: unknown;
}

export interface TurnInput {
  system: string;
  tools: ToolDef[];
  history: unknown[];
  onText: (delta: string) => void;
  signal?: AbortSignal;
}

export interface LlmProvider {
  readonly kind: AssistantProvider;
  readonly model: string;
  turn(input: TurnInput): Promise<TurnResult>;
  userMessage(text: string): unknown;
  /** Odpowiedź tekstowa asystenta (odbudowa historii z zapisanych wiadomości). */
  assistantText(text: string): unknown;
  /** Wyniki narzędzi jako wiadomości historii (Anthropic: jedna, OpenAI: po jednej na wywołanie). */
  toolResults(results: ToolResult[]): unknown[];
  /** Krótkie zapytanie bez narzędzi (test połączenia, tytuł rozmowy). */
  complete(prompt: string, maxTokens?: number): Promise<{ text: string; usage: TurnUsage }>;
  models(): Promise<{ id: string; name: string }[]>;
}

export interface ProviderConfig {
  provider: AssistantProvider;
  model: string;
  baseUrl: string | null;
  apiKey: string;
}

/** Limit tokenów wyjścia na turę: odpowiedzi agenta są krótkie, ale wywołania narzędzi bywają długie. */
const MAX_OUTPUT = 16_000;
const TIMEOUT_MS = 10 * 60_000;

/** Modele z wbudowanym przełączeniem po odmowie (server-side fallback). */
const FALLBACK_MODELS = /^claude-(opus-5|sonnet-5-5|fable-5-[12])/;

class AnthropicProvider implements LlmProvider {
  readonly kind = 'anthropic' as const;
  private readonly client: Anthropic;

  constructor(
    readonly model: string,
    apiKey: string,
    baseUrl: string | null,
  ) {
    this.client = new Anthropic({
      apiKey,
      baseURL: baseUrl || undefined,
      timeout: TIMEOUT_MS,
      maxRetries: 2,
    });
  }

  userMessage(text: string): BetaMessageParam {
    return { role: 'user', content: [{ type: 'text', text }] };
  }

  assistantText(text: string): BetaMessageParam {
    return { role: 'assistant', content: [{ type: 'text', text }] };
  }

  toolResults(results: ToolResult[]): BetaMessageParam[] {
    const content: BetaContentBlockParam[] = results.map((r) => ({
      type: 'tool_result',
      tool_use_id: r.id,
      content: r.content,
      is_error: r.isError || undefined,
    }));
    return [{ role: 'user', content }];
  }

  async turn(input: TurnInput): Promise<TurnResult> {
    const tools: BetaToolUnion[] = input.tools.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: t.inputSchema as { type: 'object' },
    }));
    const fallback = FALLBACK_MODELS.test(this.model);
    const stream = this.client.beta.messages.stream(
      {
        model: this.model,
        max_tokens: MAX_OUTPUT,
        system: [{ type: 'text', text: input.system }],
        tools,
        messages: input.history as BetaMessageParam[],
        // Rozmowa rośnie z każdą turą: automatyczny punkt cache przesuwa się na koniec historii.
        cache_control: { type: 'ephemeral' },
        output_config: { effort: 'medium' },
        ...(fallback ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
      },
      { signal: input.signal },
    );
    stream.on('text', (delta) => input.onText(delta));
    const msg = await stream.finalMessage();
    const toolCalls: ToolCall[] = [];
    let text = '';
    for (const b of msg.content) {
      if (b.type === 'text') text += b.text;
      else if (b.type === 'tool_use') {
        const args = b.input;
        const ok = !!args && typeof args === 'object' && !Array.isArray(args);
        toolCalls.push({
          id: b.id,
          name: b.name,
          args: ok ? (args as Record<string, unknown>) : {},
          invalid: ok ? undefined : 'Argumenty narzędzia nie są obiektem JSON',
        });
      }
    }
    const u = msg.usage;
    const stop =
      msg.stop_reason === 'refusal'
        ? 'refusal'
        : msg.stop_reason === 'max_tokens'
          ? 'max_tokens'
          : toolCalls.length
            ? 'tool_use'
            : 'end';
    return {
      text,
      toolCalls,
      stop,
      usage: {
        // input_tokens nie obejmuje odczytu i zapisu cache; zapis liczymy jak zwykłe wejście.
        input: u.input_tokens + (u.cache_creation_input_tokens ?? 0),
        cached: u.cache_read_input_tokens ?? 0,
        output: u.output_tokens,
      },
      // Cała treść odpowiedzi (z blokami myślenia) wraca do historii bez zmian.
      message: { role: 'assistant', content: msg.content } as BetaMessageParam,
    };
  }

  async complete(prompt: string, maxTokens = 400) {
    const msg = await this.client.messages.create({
      model: this.model,
      max_tokens: maxTokens,
      output_config: { effort: 'low' },
      messages: [{ role: 'user', content: prompt }],
    });
    const text = msg.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
    return {
      text,
      usage: {
        input: msg.usage.input_tokens + (msg.usage.cache_creation_input_tokens ?? 0),
        cached: msg.usage.cache_read_input_tokens ?? 0,
        output: msg.usage.output_tokens,
      },
    };
  }

  async models() {
    const out: { id: string; name: string }[] = [];
    for await (const m of this.client.models.list({ limit: 100 }))
      out.push({ id: m.id, name: m.display_name });
    return out;
  }
}

/** OpenAI, DeepSeek i zgodne API (OpenRouter, Ollama, vLLM): Chat Completions z narzędziami. */
class OpenAiCompatibleProvider implements LlmProvider {
  private readonly client: OpenAI;

  constructor(
    readonly kind: Exclude<AssistantProvider, 'anthropic'>,
    readonly model: string,
    apiKey: string,
    baseUrl: string,
  ) {
    this.client = new OpenAI({
      apiKey: apiKey || 'brak',
      baseURL: baseUrl,
      timeout: TIMEOUT_MS,
      maxRetries: 2,
    });
  }

  userMessage(text: string): ChatCompletionMessageParam {
    return { role: 'user', content: text };
  }

  assistantText(text: string): ChatCompletionMessageParam {
    return { role: 'assistant', content: text };
  }

  toolResults(results: ToolResult[]): ChatCompletionMessageParam[] {
    return results.map((r) => ({
      role: 'tool',
      tool_call_id: r.id,
      content: r.isError ? `BŁĄD: ${r.content}` : r.content,
    }));
  }

  async turn(input: TurnInput): Promise<TurnResult> {
    const tools: ChatCompletionTool[] = input.tools.map((t) => ({
      type: 'function',
      function: { name: t.name, description: t.description, parameters: t.inputSchema },
    }));
    const stream = await this.client.chat.completions.create(
      {
        model: this.model,
        messages: [
          { role: 'system', content: input.system },
          ...(input.history as ChatCompletionMessageParam[]),
        ],
        tools: tools.length ? tools : undefined,
        stream: true,
        stream_options: { include_usage: true },
      },
      { signal: input.signal },
    );
    let text = '';
    let finish: string | null = null;
    const calls = new Map<number, { id: string; name: string; args: string }>();
    let usage: TurnUsage = { input: 0, cached: 0, output: 0 };
    for await (const chunk of stream) {
      const c = chunk.choices[0];
      if (c?.delta?.content) {
        text += c.delta.content;
        input.onText(c.delta.content);
      }
      for (const tc of c?.delta?.tool_calls ?? []) {
        const cur = calls.get(tc.index) ?? { id: '', name: '', args: '' };
        if (tc.id) cur.id = tc.id;
        if (tc.function?.name) cur.name += tc.function.name;
        if (tc.function?.arguments) cur.args += tc.function.arguments;
        calls.set(tc.index, cur);
      }
      if (c?.finish_reason) finish = c.finish_reason;
      if (chunk.usage) {
        const u = chunk.usage as typeof chunk.usage & { prompt_cache_hit_tokens?: number };
        const cached = u.prompt_tokens_details?.cached_tokens ?? u.prompt_cache_hit_tokens ?? 0;
        usage = { input: u.prompt_tokens - cached, cached, output: u.completion_tokens };
      }
    }
    const toolCalls: ToolCall[] = [];
    const native: ChatCompletionMessageFunctionToolCall[] = [];
    for (const [i, c] of [...calls.entries()].sort((a, b) => a[0] - b[0])) {
      const id = c.id || `call_${i}`;
      let args: Record<string, unknown> = {};
      let invalid: string | undefined;
      try {
        const v: unknown = c.args.trim() ? JSON.parse(c.args) : {};
        if (v && typeof v === 'object' && !Array.isArray(v)) args = v as Record<string, unknown>;
        else invalid = 'Argumenty narzędzia nie są obiektem JSON';
      } catch {
        invalid = 'Argumenty narzędzia nie są poprawnym JSON (ucięte?)';
      }
      toolCalls.push({ id, name: c.name, args, invalid });
      native.push({ id, type: 'function', function: { name: c.name, arguments: c.args || '{}' } });
    }
    const message: ChatCompletionMessageParam = {
      role: 'assistant',
      content: text || null,
      ...(native.length ? { tool_calls: native } : {}),
    };
    const stop =
      finish === 'length'
        ? 'max_tokens'
        : finish === 'content_filter'
          ? 'refusal'
          : toolCalls.length
            ? 'tool_use'
            : 'end';
    return { text, toolCalls, usage, stop, message };
  }

  async complete(prompt: string, maxTokens = 400) {
    const r = await this.client.chat.completions.create({
      model: this.model,
      max_completion_tokens: maxTokens,
      messages: [{ role: 'user', content: prompt }],
    });
    const u = r.usage;
    const cached = u?.prompt_tokens_details?.cached_tokens ?? 0;
    return {
      text: r.choices[0]?.message.content ?? '',
      usage: { input: (u?.prompt_tokens ?? 0) - cached, cached, output: u?.completion_tokens ?? 0 },
    };
  }

  async models() {
    const out: { id: string; name: string }[] = [];
    for await (const m of this.client.models.list()) out.push({ id: m.id, name: m.id });
    return out.sort((a, b) => a.id.localeCompare(b.id));
  }
}

export function createProvider(c: ProviderConfig): LlmProvider {
  if (c.provider === 'anthropic') return new AnthropicProvider(c.model, c.apiKey, c.baseUrl);
  const base = c.baseUrl || ASSISTANT_PROVIDER_INFO[c.provider].baseUrl;
  return new OpenAiCompatibleProvider(c.provider, c.model, c.apiKey, base);
}

/** Komunikat błędu dostawcy bez treści żądania i klucza: status i krótki opis. */
export function providerError(e: unknown): string {
  if (e instanceof Anthropic.APIError || e instanceof OpenAI.APIError) {
    const status = e.status ?? 0;
    if (status === 401 || status === 403) return `Dostawca odrzucił klucz API (${status})`;
    if (status === 404) return `Dostawca nie zna tego modelu albo adresu (${status})`;
    if (status === 429) return 'Dostawca ogranicza liczbę zapytań (429): spróbuj za chwilę';
    if (status >= 500) return `Błąd po stronie dostawcy (${status})`;
    const msg = (e.message || '').replace(/sk-[\w-]{8,}/g, 'sk-…').slice(0, 300);
    return `Dostawca: ${msg || `błąd ${status}`}`;
  }
  const err = e as Error;
  if (err?.name === 'AbortError' || err?.name === 'APIUserAbortError') return 'Przerwano';
  return (err?.message || 'Nieznany błąd dostawcy').slice(0, 300);
}

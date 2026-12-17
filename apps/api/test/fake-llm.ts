import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/** Jedna odpowiedź modelu: tekst albo wywołania narzędzi (z opcjonalnym tekstem przed nimi). */
export interface Scripted {
  text?: string;
  tools?: { name: string; args: Record<string, unknown> }[];
}

export interface LlmRequest {
  model: string;
  messages: { role: string; content?: string | null; tool_calls?: unknown[]; tool_call_id?: string }[];
  tools?: { function: { name: string } }[];
  stream?: boolean;
}

/**
 * Fałszywy dostawca zgodny z OpenAI Chat Completions (strumień SSE) na localhost: kolejne odpowiedzi
 * bierze ze `script`, zapisuje żądania. Agent AI łączy się z nim jak z Ollamą („Zgodny z OpenAI”).
 */
export async function startFakeLlm() {
  const requests: LlmRequest[] = [];
  const script: (Scripted | ((r: LlmRequest) => Scripted))[] = [];
  let delayMs = 0;
  const server: Server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => {
      raw += c;
    });
    req.on('end', async () => {
      if (req.url?.endsWith('/models')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ object: 'list', data: [{ id: 'fake-1', object: 'model', owned_by: 'x' }] }));
        return;
      }
      const body = JSON.parse(raw) as LlmRequest;
      requests.push(body);
      const next = script.shift() ?? { text: 'OK' };
      const step = typeof next === 'function' ? next(body) : next;
      if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
      const base = { id: 'c1', object: 'chat.completion.chunk', created: 1, model: body.model };
      if (!body.stream) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            ...base,
            object: 'chat.completion',
            choices: [
              { index: 0, message: { role: 'assistant', content: step.text ?? '' }, finish_reason: 'stop' },
            ],
            usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
          }),
        );
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const send = (o: object) => res.write(`data: ${JSON.stringify({ ...base, ...o })}\n\n`);
      if (step.text)
        for (const part of step.text.match(/.{1,8}/gs) ?? [])
          send({ choices: [{ index: 0, delta: { content: part }, finish_reason: null }] });
      (step.tools ?? []).forEach((t, i) => {
        send({
          choices: [
            {
              index: 0,
              delta: {
                tool_calls: [
                  {
                    index: i,
                    id: `call_${requests.length}_${i}`,
                    type: 'function',
                    function: { name: t.name, arguments: JSON.stringify(t.args) },
                  },
                ],
              },
              finish_reason: null,
            },
          ],
        });
      });
      send({ choices: [{ index: 0, delta: {}, finish_reason: step.tools?.length ? 'tool_calls' : 'stop' }] });
      send({
        choices: [],
        usage: {
          prompt_tokens: 1000,
          completion_tokens: 100,
          total_tokens: 1100,
          prompt_tokens_details: { cached_tokens: 400 },
        },
      });
      res.end('data: [DONE]\n\n');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    requests,
    script,
    set delay(ms: number) {
      delayMs = ms;
    },
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

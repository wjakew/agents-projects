import Fastify, {
  type FastifyError,
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
} from 'fastify';
import { z } from 'zod';
import type { ApnsClient, ApnsCredentials, ApnsResult } from './apns';
import { type ClientRegistry, type RelayClient, tokenTag } from './clients';

/** Limit APNs dla zwykłych powiadomień. */
const MAX_PAYLOAD = 4096;

const pushSchema = z.object({
  token: z.string().regex(/^[0-9a-fA-F]{64,200}$/, 'Token urządzenia: 64–200 znaków hex'),
  environment: z.enum(['sandbox', 'production'], { error: 'environment: sandbox albo production' }),
  payload: z.record(z.string(), z.unknown()),
  apnsId: z.string().uuid('apnsId musi być UUID').optional(),
  expiration: z.number().int().min(0).optional(),
  collapseId: z.string().max(64).optional(),
});

export interface AppDeps {
  apns: ApnsClient;
  creds: ApnsCredentials;
  clients: ClientRegistry;
  logger?: boolean;
}

/** Błąd w formacie application/problem+json (jak w API instancji). */
function problem(reply: FastifyReply, status: number, title: string, detail?: string) {
  return reply
    .code(status)
    .type('application/problem+json')
    .send({ type: 'about:blank', title, status, ...(detail ? { detail } : {}) });
}

declare module 'fastify' {
  interface FastifyRequest {
    client?: RelayClient;
  }
}

export function buildApp(d: AppDeps): FastifyInstance {
  const app = Fastify({
    logger: d.logger ?? false,
    bodyLimit: 64 * 1024,
    // Domyślne serializatory żądań logują metodę i adres, bez nagłówków (Authorization nie trafia do logów).
  });

  app.setErrorHandler((err: FastifyError, _req, reply) => {
    const status = err.statusCode && err.statusCode >= 400 && err.statusCode < 500 ? err.statusCode : 500;
    if (status === 500) app.log.error({ err: err.message }, 'relay.error');
    return problem(
      reply,
      status,
      status === 500 ? 'Błąd przekaźnika' : 'Nieprawidłowe żądanie',
      status === 500 ? undefined : err.message,
    );
  });
  app.setNotFoundHandler((_req, reply) => problem(reply, 404, 'Nie znaleziono'));

  const auth = async (req: FastifyRequest, reply: FastifyReply) => {
    const h = req.headers.authorization;
    const key = h?.startsWith('Bearer ') ? h.slice(7).trim() : undefined;
    const client = d.clients.authenticate(key);
    if (!client) return problem(reply, 401, 'Nieprawidłowy klucz przekaźnika');
    req.client = client;
  };

  app.get('/v1/health', async () => ({ ok: true }));

  app.get('/v1/whoami', { preHandler: auth }, async (req) => ({
    client: req.client!.name,
    bundleId: d.creds.bundleId,
  }));

  app.post('/v1/push', { preHandler: auth }, async (req, reply) => {
    const client = req.client!;
    const r = pushSchema.safeParse(req.body);
    if (!r.success) return problem(reply, 400, 'Nieprawidłowe żądanie', r.error.issues[0]?.message);
    const m = r.data;
    if (Buffer.byteLength(JSON.stringify(m.payload)) > MAX_PAYLOAD)
      return problem(reply, 400, 'Nieprawidłowe żądanie', `Treść powiadomienia ponad ${MAX_PAYLOAD} bajtów`);
    if (!d.clients.allow(client)) {
      app.log.warn({ client: client.id }, 'push.rate_limited');
      reply.header('retry-after', '60');
      return problem(reply, 429, 'Za dużo powiadomień', 'Limit wysyłek na minutę dla tego klienta');
    }
    // Topic zawsze z konfiguracji przekaźnika: klient nie wybiera aplikacji.
    const res: ApnsResult = await d.apns.send(d.creds, m);
    if (!res.ok && res.credentialError) d.apns.forgetTokens();
    app.log.info(
      {
        client: client.id,
        token: tokenTag(m.token),
        env: m.environment,
        ok: res.ok,
        ...(res.ok ? {} : { status: res.status, reason: res.reason }),
      },
      'push.sent',
    );
    return res;
  });

  return app;
}

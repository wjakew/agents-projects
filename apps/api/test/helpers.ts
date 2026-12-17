import 'reflect-metadata';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createDb, principals, users } from '@ap/db';
import { avatarColorFor, type Role } from '@ap/shared';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { inject } from 'vitest';
import { AppModule } from '../src/app.module';
import { resetBuiltinAssistantCache } from '../src/assistant/assistant-queue';
import { AssistantRunnerService } from '../src/assistant/assistant-runner.service';
import { AssistantSettingsService } from '../src/assistant/assistant-settings.service';
import { hashPassword } from '../src/auth/password';
import { encryptTotpSecret, timeStep, totpAt } from '../src/auth/totp';
import { loadConfig } from '../src/config';
import { type MailMessage, MailService } from '../src/mail/mail.service';
import { RedisService } from '../src/redis/redis.service';
import { configureApp } from '../src/setup';
import { WorkerService } from '../src/worker/worker.service';

export const WEB = 'http://localhost:3000';
/** Wspólny sekret TOTP kont testowych (createUser z domyślnym totp: true). */
export const TEST_TOTP_SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
/** Aktualny kod dla sekretu (domyślnie testowego). */
export const totpNow = (secret = TEST_TOTP_SECRET, offset = 0) => totpAt(secret, timeStep() + offset);

export class FakeMail {
  sent: MailMessage[] = [];
  /** Ustaw, żeby kolejne wysyłki kończyły się błędem dostawcy. */
  fail: string | null = null;
  async send(m: MailMessage) {
    if (this.fail) throw new Error(this.fail);
    this.sent.push(m);
    return { messageId: `<fake-${this.sent.length}-${Date.now()}@test>` };
  }
  /** Ostatni token z linku /invite/… lub /reset-password/… */
  lastToken(kind: 'invite' | 'reset-password'): string {
    for (const m of [...this.sent].reverse()) {
      const t = new RegExp(`/${kind}/([\\w-]+)`).exec(m.text)?.[1];
      if (t) return t;
    }
    throw new Error(`Brak maila z linkiem ${kind}`);
  }
}

export async function startApp(env: Record<string, string> = {}) {
  process.env.DATABASE_URL = inject('dbUrl');
  process.env.WEB_ORIGIN = WEB;
  process.env.NODE_ENV = 'test';
  process.env.AUTH_RATE_LIMIT = '1000';
  process.env.STORAGE_DRIVER = 'fs';
  process.env.STORAGE_DIR = mkdtempSync(path.join(tmpdir(), 'ap-files-'));
  process.env.REDIS_URL = inject('redisUrl');
  // Osobny prefiks: kolejki, liczniki i pub/sub każdej aplikacji testowej są niezależne.
  process.env.REDIS_PREFIX = `t${Math.random().toString(36).slice(2, 10)}`;
  process.env.RUN_WORKER = 'true';
  process.env.WEBHOOK_ALLOW_PRIVATE = 'true';
  process.env.WEBHOOK_RETRY_BASE_MS = '50';
  process.env.WEBHOOK_TIMEOUT_MS = '2000';
  process.env.AGENT_RATE_LIMIT = '1000';
  process.env.AGENT_WRITE_RATE_LIMIT = '1000';
  Object.assign(process.env, env);
  const workerOn = process.env.RUN_WORKER === 'true';
  const mail = new FakeMail();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const real = moduleRef.get(MailService);
  real.send = (m: MailMessage) => mail.send(m);
  const app: INestApplication = configureApp(moduleRef.createNestApplication());
  await app.init();
  const { db, pool } = createDb(inject('dbUrl'), 2);
  return {
    app,
    moduleRef,
    mail,
    db,
    http: () => request(app.getHttpServer()),
    async reset() {
      mail.sent = [];
      mail.fail = null;
      // Worker w tle czyta dziennik zdarzeń: zatrzymujemy go na czas TRUNCATE (inaczej deadlock).
      const worker = moduleRef.get(WorkerService);
      await worker.stop();
      const assistant = moduleRef.get(AssistantRunnerService);
      await assistant.stop();
      const redis = moduleRef.get(RedisService);
      const keys = [
        ...(await redis.client.keys(`${redis.prefix}:rl:*`)),
        ...(await redis.client.keys(`${redis.prefix}:login-fail:*`)),
        ...(await redis.client.keys(`${redis.prefix}:mfa:*`)),
        ...(await redis.client.keys(`${redis.prefix}:totp-setup:*`)),
      ];
      if (keys.length) await redis.client.del(...keys);
      await db.execute(
        sql`TRUNCATE principals, users, recovery_codes, sessions, invitations, password_resets, events, counters, projects, project_members, tasks, notes, diagrams, artifacts, artifact_versions, attachments, agents, agent_projects, api_keys, idempotency_keys, dispatch_state, webhooks, webhook_deliveries, api_usage, api_errors, labels, task_labels, comments, notifications, saved_filters, revisions, change_requests, app_keys, mobile_settings, mobile_devices, mobile_tokens, push_deliveries, mail_settings, email_deliveries, email_suppressions, email_templates, notification_policy, chat_channels, chat_messages, chat_reactions, chat_reads, assistant_settings, assistant_conversations, assistant_messages, assistant_runs, assistant_tool_calls RESTART IDENTITY CASCADE`,
      );
      resetBuiltinAssistantCache();
      moduleRef.get(AssistantSettingsService).invalidate();
      if (workerOn) {
        await worker.start();
        await assistant.start();
      }
    },
    /** Konto testowe; domyślnie z włączonym TOTP (TEST_TOTP_SECRET), żeby sesja nie była w trybie konfiguracji. */
    async createUser(
      email: string,
      password: string,
      role: Role = 'admin',
      name = 'Anna Nowak',
      opts: { totp?: boolean; mustChangePassword?: boolean } = {},
    ) {
      const [p] = await db
        .insert(principals)
        .values({ kind: 'user', displayName: name, avatarColor: avatarColorFor(email) })
        .returning();
      const totp = opts.totp ?? true;
      await db.insert(users).values({
        id: p!.id,
        email,
        passwordHash: await hashPassword(password),
        role,
        mustChangePassword: opts.mustChangePassword ?? false,
        ...(totp
          ? {
              totpSecretEnc: encryptTotpSecret(loadConfig().API_KEY_PEPPER, TEST_TOTP_SECRET),
              totpEnabledAt: new Date(),
            }
          : {}),
      });
      return p!.id;
    },
    /** Loguje (z drugim krokiem TOTP, jeśli konto go ma) i zwraca ciasteczko sesji. */
    async login(email: string, password: string): Promise<string> {
      const res = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email, password })
        .expect(200);
      if (res.body.status !== 'totp_required') return sessionCookie(res.headers['set-cookie']);
      // Kilka logowań w tym samym oknie 30 s: kasujemy ostatni krok, inaczej ochrona przed powtórką odrzuci kod.
      await db.update(users).set({ totpLastStep: null }).where(eq(users.email, email));
      const res2 = await request(app.getHttpServer())
        .post('/api/v1/auth/login/totp')
        .set('Cookie', mfaCookie(res.headers['set-cookie']))
        .send({ code: totpNow() })
        .expect(200);
      return sessionCookie(res2.headers['set-cookie']);
    },
    async close() {
      await app.close();
      await pool.end();
    },
  };
}

export function sessionCookie(setCookie: string | string[] | undefined): string {
  const list = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const c = list.find((x) => x.startsWith('ap_session='));
  if (!c) throw new Error('Brak ciasteczka sesji');
  return c.split(';')[0]!;
}

export function mfaCookie(setCookie: string | string[] | undefined): string {
  const list = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const c = list.find((x) => x.startsWith('ap_mfa='));
  if (!c) throw new Error('Brak ciasteczka drugiego kroku logowania');
  return c.split(';')[0]!;
}

export type TestApp = Awaited<ReturnType<typeof startApp>>;

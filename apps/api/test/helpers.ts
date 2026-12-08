import 'reflect-metadata';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createDb, principals, users } from '@ap/db';
import { avatarColorFor, type Role } from '@ap/shared';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { inject } from 'vitest';
import { AppModule } from '../src/app.module';
import { hashPassword } from '../src/auth/password';
import { type MailMessage, MailService } from '../src/mail/mail.service';
import { configureApp } from '../src/setup';

export const WEB = 'http://localhost:3000';

export class FakeMail {
  sent: MailMessage[] = [];
  async send(m: MailMessage) {
    this.sent.push(m);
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
  process.env.AGENT_RATE_LIMIT = '1000';
  process.env.AGENT_WRITE_RATE_LIMIT = '1000';
  Object.assign(process.env, env);
  const mail = new FakeMail();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const real = moduleRef.get(MailService);
  real.send = (m: MailMessage) => mail.send(m);
  const app: INestApplication = configureApp(moduleRef.createNestApplication());
  await app.init();
  const { db, pool } = createDb(inject('dbUrl'), 2);
  return {
    app,
    mail,
    db,
    http: () => request(app.getHttpServer()),
    async reset() {
      mail.sent = [];
      await db.execute(
        sql`TRUNCATE principals, users, sessions, invitations, password_resets, events, counters, projects, project_members, tasks, notes, attachments, agents, agent_projects, api_keys, idempotency_keys RESTART IDENTITY CASCADE`,
      );
    },
    async createUser(email: string, password: string, role: Role = 'admin', name = 'Anna Nowak') {
      const [p] = await db
        .insert(principals)
        .values({ kind: 'user', displayName: name, avatarColor: avatarColorFor(email) })
        .returning();
      await db.insert(users).values({ id: p!.id, email, passwordHash: await hashPassword(password), role });
      return p!.id;
    },
    /** Loguje i zwraca ciasteczko sesji. */
    async login(email: string, password: string): Promise<string> {
      const res = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email, password })
        .expect(200);
      return sessionCookie(res.headers['set-cookie']);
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

export type TestApp = Awaited<ReturnType<typeof startApp>>;

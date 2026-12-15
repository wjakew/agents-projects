import { emailDeliveries, emailSuppressions, events, mailSettings, notifications, users } from '@ap/db';
import type { Job } from 'bullmq';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MailService } from '../src/mail/mail.service';
import type { MailJob } from '../src/redis/queues.service';
import { MaintenanceService } from '../src/worker/maintenance.service';
import { startApp, type TestApp } from './helpers';

const PW = 'bardzo-tajne-haslo-1';
let t: TestApp;
let admin: string;
let member: string;
let adminId: string;
let memberId: string;

beforeAll(async () => {
  t = await startApp({ RUN_WORKER: 'false' });
});
afterAll(() => t.close());
beforeEach(async () => {
  await t.reset();
  adminId = await t.createUser('anna@firma.pl', PW, 'admin');
  memberId = await t.createUser('piotr@firma.pl', PW, 'member', 'Piotr Lis');
  admin = await t.login('anna@firma.pl', PW);
  member = await t.login('piotr@firma.pl', PW);
});

const api = (cookie: string) => ({
  get: (p: string) => t.http().get(`/api/v1${p}`).set('Cookie', cookie),
  put: (p: string, b: object) => t.http().put(`/api/v1${p}`).set('Cookie', cookie).send(b),
  post: (p: string, b: object = {}) => t.http().post(`/api/v1${p}`).set('Cookie', cookie).send(b),
  del: (p: string) => t.http().delete(`/api/v1${p}`).set('Cookie', cookie),
});
const deliveries = () => t.db.select().from(emailDeliveries);
const invite = (email: string) => api(admin).post('/invitations', { email, role: 'member' }).expect(201);
const fakeJob = (deliveryId: string, attemptsMade = 0) =>
  ({ data: { deliveryId }, attemptsMade, opts: { attempts: 4 } }) as unknown as Job<MailJob>;
async function notify(type: string, title = 'Zadanie') {
  await t.db.insert(notifications).values({
    recipientId: memberId,
    actorId: adminId,
    type,
    objectType: 'task',
    objectId: 'x',
    objectKey: 'T-1',
    title,
    createdAt: new Date(Date.now() - 3600_000),
  });
}

describe('ustawienia dostawcy', () => {
  it('domyślnie SMTP ze środowiska; zapis Brevo z hasłem, które nie wraca; zdarzenie w events', async () => {
    const s = await api(admin).get('/admin/mail/settings').expect(200);
    expect(s.body).toMatchObject({ preset: 'env', hasPassword: false, webhookUrl: null });

    const r = await api(admin)
      .put('/admin/mail/settings', {
        preset: 'brevo',
        host: 'smtp-relay.brevo.com',
        port: 587,
        security: 'starttls',
        username: 'login@smtp-brevo.com',
        password: 'xsmtpsib-tajne',
        fromName: 'Zespół',
        fromAddress: 'no-reply@firma.pl',
        dailyLimit: 300,
      })
      .expect(200);
    expect(r.body).toMatchObject({ preset: 'brevo', hasPassword: true, dailyLimit: 300 });
    expect(JSON.stringify(r.body)).not.toContain('xsmtpsib');
    expect(r.body.webhookUrl).toMatch(/\/api\/v1\/mail\/webhooks\/brevo\/\w+/);
    const [row] = await t.db.select().from(mailSettings);
    expect(row!.passwordEnc).not.toContain('xsmtpsib');
    const ev = await t.db.select().from(events).where(eq(events.type, 'mail.settings.updated'));
    expect(ev).toHaveLength(1);
    expect(JSON.stringify(ev[0]!.data)).not.toContain('xsmtpsib');

    // Dostawca bez serwera: błąd przy polu.
    const bad = await api(admin).put('/admin/mail/settings', { preset: 'smtp', host: '' }).expect(400);
    expect(JSON.stringify(bad.body)).toContain('Podaj serwer SMTP');
  });

  it('tylko administrator', async () => {
    await api(member).get('/admin/mail/settings').expect(403);
    await api(member).put('/admin/notifications/policy', { digestDelayMin: 15 }).expect(403);
  });

  it('test wysyłki na adres administratora, wynik i wpis w dzienniku', async () => {
    const ok = await api(admin).post('/admin/mail/test').expect(200);
    expect(ok.body).toMatchObject({ ok: true, error: null, settings: { lastTestOk: true } });
    expect(t.mail.sent.at(-1)!.to).toBe('anna@firma.pl');
    t.mail.fail = 'Invalid login: 535 Authentication failed';
    const bad = await api(admin).post('/admin/mail/test').expect(200);
    expect(bad.body).toMatchObject({ ok: false, settings: { lastTestOk: false } });
    expect(bad.body.error).toContain('535');
    const log = await api(admin).get('/admin/mail/deliveries?kind=test').expect(200);
    expect(log.body.items.map((d: { status: string }) => d.status)).toEqual(['failed', 'sent']);
  });
});

describe('wysyłka z dziennikiem', () => {
  it('wysłana wiadomość jest w dzienniku bez treści (linki z tokenami nie zostają w bazie)', async () => {
    await invite('tomasz@firma.pl');
    const [d] = await deliveries();
    expect(d).toMatchObject({
      kind: 'invite',
      to: 'tomasz@firma.pl',
      status: 'sent',
      attempts: 1,
      text: null,
    });
    expect(d!.providerId).toMatch(/^fake-/);
  });

  it('błąd dostawcy: zaproszenie powstaje, wiadomość czeka w kolejce i wychodzi przy ponowieniu', async () => {
    t.mail.fail = 'Connection timeout';
    await invite('tomasz@firma.pl');
    const [d] = await deliveries();
    expect(d).toMatchObject({ status: 'queued', attempts: 1, error: 'Connection timeout' });
    expect(d!.text).toContain('/invite/');
    const mail = t.moduleRef.get(MailService);
    await expect(mail.process(fakeJob(d!.id))).rejects.toThrow('SMTP');
    t.mail.fail = null;
    await mail.process(fakeJob(d!.id, 1));
    const [after] = await deliveries();
    expect(after).toMatchObject({ status: 'sent', attempts: 3, text: null });
  });

  it('ostatnia nieudana próba: status failed, ponowienie ręczne z panelu', async () => {
    t.mail.fail = 'Connection timeout';
    await invite('tomasz@firma.pl');
    const [d] = await deliveries();
    await t.moduleRef.get(MailService).process(fakeJob(d!.id, 3));
    const page = await api(admin).get('/admin/mail/deliveries?filter=problem').expect(200);
    expect(page.body.items[0]).toMatchObject({ id: d!.id, status: 'failed', canRetry: true });
    const r = await api(admin).post(`/admin/mail/deliveries/${d!.id}/retry`).expect(200);
    expect(r.body.status).toBe('queued');
    await api(admin).post(`/admin/mail/deliveries/${d!.id}/retry`).expect(400);
  });

  it('zablokowany adres: brak wysyłki; reset hasła idzie mimo skargi, ale nie po twardym zwrocie', async () => {
    await api(admin).post('/admin/mail/suppressions', { email: 'Tomasz@Firma.pl' }).expect(200);
    await api(admin).post('/admin/mail/suppressions', { email: 'tomasz@firma.pl' }).expect(400);
    t.mail.sent = [];
    await invite('tomasz@firma.pl');
    expect(t.mail.sent).toHaveLength(0);
    expect((await deliveries())[0]).toMatchObject({ status: 'suppressed', error: 'manual' });

    await t.db.insert(emailSuppressions).values({ email: 'piotr@firma.pl', reason: 'complaint' });
    await t.http().post('/api/v1/auth/password-reset').send({ email: 'piotr@firma.pl' });
    expect(t.mail.sent.map((m) => m.to)).toContain('piotr@firma.pl');

    await api(admin).del('/admin/mail/suppressions/tomasz@firma.pl').expect(200);
    expect((await api(admin).get('/admin/mail/suppressions').expect(200)).body).toHaveLength(1);
  });

  it('limit dzienny: e-mail zbiorczy czeka, zaproszenie wychodzi', async () => {
    await api(admin).put('/admin/mail/settings', { dailyLimit: 10 }).expect(200);
    await t.db.insert(emailDeliveries).values(
      Array.from({ length: 9 }, (_, i) => ({
        kind: 'digest',
        to: `x${i}@firma.pl`,
        subject: 's',
        status: 'sent' as const,
        sentAt: new Date(),
      })),
    );
    await notify('assigned');
    t.mail.sent = [];
    expect(await t.moduleRef.get(MaintenanceService).notificationDigest(new Date(), 0)).toBe(0);
    const [n] = await t.db.select().from(notifications);
    expect(n!.emailedAt).toBeNull();
    await invite('tomasz@firma.pl');
    expect(t.mail.sent.map((m) => m.to)).toEqual(['tomasz@firma.pl']);
    const o = await api(admin).get('/admin/mail/overview').expect(200);
    expect(o.body.sentToday).toBe(10);
  });
});

describe('webhook Brevo', () => {
  it('twardy zwrot oznacza wiadomość i blokuje adres; zły sekret to 404', async () => {
    const s = await api(admin).put('/admin/mail/settings', { preset: 'brevo', host: 'smtp-relay.brevo.com' });
    const url = new URL(s.body.webhookUrl).pathname;
    await invite('tomasz@firma.pl');
    const [d] = await deliveries();
    await t.http().post(url.replace(/\w+$/, 'zly-sekret')).send({ event: 'hard_bounce' }).expect(404);
    await t
      .http()
      .post(url)
      .send([
        {
          event: 'hard_bounce',
          email: 'Tomasz@firma.pl',
          'message-id': `<${d!.providerId}>`,
          reason: '550 User unknown',
        },
        { event: 'delivered', email: 'inny@firma.pl' },
      ])
      .expect(204);
    const [after] = await deliveries();
    expect(after).toMatchObject({ status: 'bounced', error: '550 User unknown' });
    const sup = await api(admin).get('/admin/mail/suppressions').expect(200);
    expect(sup.body).toEqual([expect.objectContaining({ email: 'tomasz@firma.pl', reason: 'hard_bounce' })]);
    const ev = await t.db.select().from(events).where(eq(events.type, 'mail.suppression.added'));
    expect(ev[0]).toMatchObject({ actorId: null, data: { source: 'brevo', reason: 'hard_bounce' } });
  });
});

describe('szablony', () => {
  it('własny temat i treść, zmienne escapowane w HTML, przywrócenie domyślnych', async () => {
    const r = await api(admin)
      .put('/admin/mail/templates/invite', {
        subject: 'Dołącz do nas, zaprasza {{inviter}}',
        body: 'Hej! <b>{{inviter}}</b> czeka.',
      })
      .expect(200);
    expect(r.body.templates.find((x: { kind: string }) => x.kind === 'invite')).toMatchObject({
      custom: true,
    });
    await api(admin).put('/admin/mail/settings', { footer: 'Firma sp. z o.o.' }).expect(200);
    await invite('tomasz@firma.pl');
    const m = t.mail.sent.at(-1)!;
    expect(m.subject).toBe('Dołącz do nas, zaprasza Anna Nowak');
    expect(m.html).toContain('&#60;b&#62;Anna Nowak');
    expect(m.html).not.toContain('<b>');
    expect(m.text).toContain('Firma sp. z o.o.');
    expect(m.text).toContain('/invite/');
    await api(admin).del('/admin/mail/templates/invite').expect(200);
    await api(admin).put('/admin/mail/templates/nieznany', { subject: 'a', body: 'b' }).expect(404);
    await invite('ola@firma.pl');
    expect(t.mail.sent.at(-1)!.subject).toBe('Anna Nowak zaprasza Cię do Agents Project');
  });
});

describe('zasady powiadomień', () => {
  it('domyślne kanały organizacji, wybór osoby i typ obowiązkowy', async () => {
    const p = await api(admin).get('/admin/notifications/policy').expect(200);
    expect(p.body).toMatchObject({
      digestDelayMin: 5,
      quietHours: null,
      channels: { comment: { email: true } },
    });
    const channels = {
      ...p.body.channels,
      comment: { email: false, push: false, locked: false },
      proposal: { email: true, push: true, locked: true },
    };
    await api(admin).put('/admin/notifications/policy', { channels, digestDelayMin: 15 }).expect(200);
    await api(admin).put('/admin/notifications/policy', { digestDelayMin: 7 }).expect(400);

    const maint = t.moduleRef.get(MaintenanceService);
    await notify('comment', 'Komentarz');
    await notify('assigned', 'Przypisanie');
    t.mail.sent = [];
    expect(await maint.notificationDigest(new Date(), 0)).toBe(1);
    expect(t.mail.sent[0]!.text).toContain('Przypisanie');
    expect(t.mail.sent[0]!.text).not.toContain('Komentarz');

    // Osoba wyłącza e-maile: typ obowiązkowy i tak przychodzi.
    const me = await t
      .http()
      .patch('/api/v1/auth/me/preferences')
      .set('Cookie', member)
      .send({ notifyEmail: false });
    expect(me.body.emailTypes.find((x: { type: string }) => x.type === 'proposal')).toEqual({
      type: 'proposal',
      enabled: true,
      locked: true,
    });
    await notify('proposal', 'Propozycja');
    await notify('mention', 'Wzmianka');
    t.mail.sent = [];
    expect(await maint.notificationDigest(new Date(), 0)).toBe(1);
    expect(t.mail.sent[0]!.text).toContain('Propozycja');
    expect(t.mail.sent[0]!.text).not.toContain('Wzmianka');

    // Własny wybór typów: komentarze mimo domyślnego „wyłączone”; obowiązkowych nie da się zapisać.
    await t
      .http()
      .patch('/api/v1/auth/me/preferences')
      .set('Cookie', member)
      .send({ notifyEmail: true, emailTypes: ['comment', 'proposal'] })
      .expect(200);
    const [u] = await t.db.select({ emailTypes: users.emailTypes }).from(users).where(eq(users.id, memberId));
    expect(u!.emailTypes).toEqual(['comment']);
    await notify('comment', 'Drugi komentarz');
    t.mail.sent = [];
    expect(await maint.notificationDigest(new Date(), 0)).toBe(1);
    expect(t.mail.sent[0]!.text).toContain('Drugi komentarz');
  });

  it('godziny ciszy wstrzymują e-mail zbiorczy', async () => {
    await api(admin)
      .put('/admin/notifications/policy', { quietHours: { start: '00:00', end: '23:59' } })
      .expect(200);
    await notify('assigned');
    expect(await t.moduleRef.get(MaintenanceService).notificationDigest(new Date(), 0)).toBe(0);
    await api(admin).put('/admin/notifications/policy', { quietHours: null }).expect(200);
    expect(await t.moduleRef.get(MaintenanceService).notificationDigest(new Date(), 0)).toBe(1);
  });
});

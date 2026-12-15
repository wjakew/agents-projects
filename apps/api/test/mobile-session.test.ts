import { generateKeyPairSync, type KeyObject, randomUUID, sign } from 'node:crypto';
import { events, mobileDevices, mobileTokens, users } from '@ap/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { accessTokenHash } from '../src/mobile/dpop';
import { mfaCookie, startApp, type TestApp, totpNow, WEB } from './helpers';

const PW = 'bardzo-tajne-haslo-1';
const DEVICE = { name: 'iPhone (Anna)', model: 'iPhone17,1', osVersion: '19.2', appVersion: '1.0.0' };
let t: TestApp;
let admin: string;
let adminId: string;
let appKey: string;

beforeAll(async () => {
  t = await startApp();
});
afterAll(() => t.close());
beforeEach(async () => {
  await t.reset();
  adminId = await t.createUser('anna@firma.pl', PW, 'admin', 'Anna Nowak');
  admin = await t.login('anna@firma.pl', PW);
  appKey = (await web('post', '/mobile/admin/keys', { name: 'Zespół' }).expect(201)).body.secret;
});

const web = (m: 'get' | 'post' | 'patch' | 'delete', p: string, b?: object, cookie = admin) =>
  t.http()[m](`/api/v1${p}`).set('Cookie', cookie).send(b);

/** Pozwala na kolejne kody TOTP w tym samym 30-sekundowym oknie (ochrona przed powtórką). */
const allowSameCode = (email = 'anna@firma.pl') =>
  t.db.update(users).set({ totpLastStep: null }).where(eq(users.email, email));

/** Telefon w teście: klucz P-256 (jak Secure Enclave), klucz aplikacji i tokeny. */
class Phone {
  private readonly priv: KeyObject;
  readonly jwk: { kty: string; crv: string; x: string; y: string };
  access = '';
  refresh = '';
  deviceId = '';
  appKey = appKey;
  version = '1.0.0 (42)';

  constructor() {
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    this.priv = privateKey;
    const { kty, crv, x, y } = publicKey.export({ format: 'jwk' }) as Record<string, string>;
    this.jwk = { kty: kty!, crv: crv!, x: x!, y: y! };
  }

  proof(method: string, path: string, access?: string): string {
    const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const h = enc({ typ: 'dpop+jwt', alg: 'ES256', jwk: this.jwk });
    const p = enc({
      jti: randomUUID(),
      iat: Math.floor(Date.now() / 1000),
      htm: method.toUpperCase(),
      htu: `${WEB}/api/v1${path.split('?')[0]}`,
      ...(access ? { ath: accessTokenHash(access) } : {}),
    });
    const s = sign('sha256', Buffer.from(`${h}.${p}`), { key: this.priv, dsaEncoding: 'ieee-p1363' });
    return `${h}.${p}.${s.toString('base64url')}`;
  }

  /** Żądanie aplikacji: klucz, wersja, token; DPoP gdy `dpop` (albo podany gotowy dowód). */
  req(
    m: 'get' | 'post' | 'patch' | 'put' | 'delete',
    path: string,
    o: { body?: object; dpop?: boolean | string } = {},
  ) {
    const r = t.http()[m](`/api/v1${path}`).set('X-App-Key', this.appKey).set('X-App-Version', this.version);
    if (this.access) r.set('Authorization', `Bearer ${this.access}`);
    if (o.dpop)
      r.set('DPoP', typeof o.dpop === 'string' ? o.dpop : this.proof(m, path, this.access || undefined));
    return o.body ? r.send(o.body) : r;
  }

  async login(email = 'anna@firma.pl', password = PW) {
    const r1 = await this.req('post', '/mobile/auth/login', {
      body: { email, password, device: DEVICE, dpopJwk: this.jwk },
      dpop: true,
    }).expect(200);
    if (r1.body.status !== 'totp_required') return this.take(r1.body);
    await allowSameCode(email);
    const r2 = await this.req('post', '/mobile/auth/login/totp', {
      body: { mfaTicket: r1.body.mfaTicket, code: totpNow() },
      dpop: true,
    }).expect(200);
    return this.take(r2.body);
  }

  take(b: { accessToken: string; refreshToken: string; device: { id: string } }) {
    this.access = b.accessToken;
    this.refresh = b.refreshToken;
    this.deviceId = b.device.id;
    return b;
  }

  doRefresh(dpop: boolean | string = true) {
    const access = this.access;
    this.access = '';
    const r = this.req('post', '/mobile/auth/refresh', { body: { refreshToken: this.refresh }, dpop });
    this.access = access;
    return r;
  }
}

const typeOf = (res: { body: { type?: string } }) => res.body.type;
const eventsOf = (type: string) => t.db.select().from(events).where(eq(events.type, type));

describe('logowanie z aplikacji', () => {
  it('hasło, potem TOTP z tym samym kluczem urządzenia: tokeny i zdarzenia z via=mobile', async () => {
    const phone = new Phone();
    const r1 = await phone
      .req('post', '/mobile/auth/login', {
        body: { email: 'anna@firma.pl', password: PW, device: DEVICE, dpopJwk: phone.jwk },
        dpop: true,
      })
      .expect(200);
    expect(r1.body).toMatchObject({ status: 'totp_required', expiresIn: 300 });
    expect(r1.body.mfaTicket).toMatch(/^ap_mfa_/);
    await allowSameCode();
    const r2 = await phone
      .req('post', '/mobile/auth/login/totp', {
        body: { mfaTicket: r1.body.mfaTicket, code: totpNow() },
        dpop: true,
      })
      .expect(200);
    expect(r2.body).toMatchObject({ status: 'ok', accessExpiresIn: 900, device: { name: 'iPhone (Anna)' } });
    expect(r2.body.accessToken).toMatch(/^ap_mat_/);
    expect(r2.body.refreshToken).toMatch(/^ap_mrt_/);
    phone.take(r2.body);

    // Ten sam REST co przeglądarka, bez DPoP na zwykłych odczytach.
    const me = await phone.req('get', '/auth/me').expect(200);
    expect(me.body).toMatchObject({ email: 'anna@firma.pl', role: 'admin' });

    const [login] = (await eventsOf('auth.login')).filter(
      (e) => (e.data as { via?: string }).via === 'mobile',
    );
    expect(login!.data).toMatchObject({
      method: 'totp',
      via: 'mobile',
      deviceId: phone.deviceId,
      appVersion: '1.0.0',
    });
    const [reg] = await eventsOf('mobile.device.registered');
    expect(reg).toMatchObject({ actorId: adminId, objectId: phone.deviceId });
    // W bazie tylko skróty tokenów.
    const stored = await t.db.select().from(mobileTokens);
    expect(JSON.stringify(stored)).not.toContain(phone.access.slice(7));
  });

  it('zapis z aplikacji: zdarzenie ma via=mobile, deviceId i appVersion', async () => {
    const phone = new Phone();
    await phone.login();
    await phone.req('post', '/projects', { body: { key: 'WEB', name: 'Strona' } }).expect(201);
    const [e] = await eventsOf('project.created');
    expect(e!.data).toMatchObject({ via: 'mobile', deviceId: phone.deviceId, appVersion: '1.0.0' });
    // Ta sama operacja z przeglądarki nie ma tych pól.
    await web('post', '/projects', { key: 'OPS', name: 'Operacje' }).expect(201);
    const all = await eventsOf('project.created');
    expect(all.filter((x) => (x.data as { via?: string }).via === 'mobile')).toHaveLength(1);
  });

  it('bez klucza aplikacji, z wyłączoną aplikacją albo starą wersją: odmowa z typem problemu', async () => {
    const phone = new Phone();
    const body = { email: 'anna@firma.pl', password: PW, device: DEVICE, dpopJwk: phone.jwk };
    phone.appKey = 'ap_app_zly';
    expect(typeOf(await phone.req('post', '/mobile/auth/login', { body, dpop: true }).expect(401))).toBe(
      '/problems/app-key-invalid',
    );
    phone.appKey = appKey;
    await web('patch', '/mobile/admin/settings', { minAppVersion: '2.0.0' }).expect(200);
    expect(typeOf(await phone.req('post', '/mobile/auth/login', { body, dpop: true }).expect(426))).toBe(
      '/problems/app-outdated',
    );
    await web('patch', '/mobile/admin/settings', { minAppVersion: '1.0.0', enabled: false }).expect(200);
    expect(typeOf(await phone.req('post', '/mobile/auth/login', { body, dpop: true }).expect(403))).toBe(
      '/problems/mobile-disabled',
    );
  });

  it('wymaga dowodu DPoP kluczem podanym w treści; drugi krok z innym kluczem nie przechodzi', async () => {
    const phone = new Phone();
    const other = new Phone();
    const body = { email: 'anna@firma.pl', password: PW, device: DEVICE, dpopJwk: phone.jwk };
    expect(typeOf(await phone.req('post', '/mobile/auth/login', { body }).expect(401))).toBe(
      '/problems/dpop-invalid',
    );
    await other.req('post', '/mobile/auth/login', { body, dpop: true }).expect(401);
    const r1 = await phone.req('post', '/mobile/auth/login', { body, dpop: true }).expect(200);
    await allowSameCode();
    const r2 = await other
      .req('post', '/mobile/auth/login/totp', {
        body: { mfaTicket: r1.body.mfaTicket, code: totpNow() },
        dpop: true,
      })
      .expect(401);
    expect(r2.body.detail).toContain('tego samego urządzenia');
  });

  it('bilet z aplikacji nie działa w przeglądarce', async () => {
    const phone = new Phone();
    const r1 = await phone
      .req('post', '/mobile/auth/login', {
        body: { email: 'anna@firma.pl', password: PW, device: DEVICE, dpopJwk: phone.jwk },
        dpop: true,
      })
      .expect(200);
    await allowSameCode();
    await t
      .http()
      .post('/api/v1/auth/login/totp')
      .set('Cookie', `ap_mfa=${r1.body.mfaTicket}`)
      .send({ code: totpNow() })
      .expect(401);
    // Ciasteczko przeglądarki w odwrotną stronę: bilet bez prefiksu ap_mfa_ odrzuca walidacja.
    const w = await t
      .http()
      .post('/api/v1/auth/login')
      .send({ email: 'anna@firma.pl', password: PW })
      .expect(200);
    const webTicket = mfaCookie(w.headers['set-cookie']).split('=')[1]!;
    await phone
      .req('post', '/mobile/auth/login/totp', { body: { mfaTicket: webTicket, code: totpNow() }, dpop: true })
      .expect(400);
  });

  it('złe hasło: 401 jak w przeglądarce; konto bez TOTP dostaje tokeny tylko na konfigurację', async () => {
    const phone = new Phone();
    await phone
      .req('post', '/mobile/auth/login', {
        body: { email: 'anna@firma.pl', password: 'zle-haslo-123', device: DEVICE, dpopJwk: phone.jwk },
        dpop: true,
      })
      .expect(401);
    await t.createUser('ewa@firma.pl', PW, 'member', 'Ewa Lis', { totp: false });
    const r = await phone.login('ewa@firma.pl');
    expect(r).toMatchObject({ status: 'setup_required', setup: 'totp' });
    await phone.req('get', '/auth/me').expect(200);
    await phone.req('get', '/projects').expect(403);
  });
});

describe('odświeżanie tokenów', () => {
  it('rotacja: nowa para, stary refresh nie działa; po 30 s ponowne użycie kończy sesję urządzenia', async () => {
    const phone = new Phone();
    await phone.login();
    const oldRefresh = phone.refresh;
    const r = await phone.doRefresh().expect(200);
    expect(r.body.refreshToken).not.toBe(oldRefresh);
    phone.take(r.body);
    await phone.req('get', '/auth/me').expect(200);

    // Szybkie ponowienie (zerwane połączenie): odmowa bez wylogowania.
    phone.refresh = oldRefresh;
    expect(typeOf(await phone.doRefresh().expect(401))).toBe('/problems/session-expired');
    await phone.req('get', '/auth/me').expect(200);

    // Ten sam stary token później: kradzież, urządzenie wylogowane.
    await t.db
      .update(mobileTokens)
      .set({ usedAt: new Date(Date.now() - 60_000) })
      .where(eq(mobileTokens.kind, 'refresh'));
    await phone.doRefresh().expect(401);
    expect(typeOf(await phone.req('get', '/auth/me').expect(401))).toBe('/problems/session-expired');
    const [d] = await t.db.select().from(mobileDevices).where(eq(mobileDevices.id, phone.deviceId));
    expect(d).toMatchObject({ revokedReason: 'reuse' });
    expect(await eventsOf('mobile.session.reuse_detected')).toHaveLength(1);
  });

  it('refresh wymaga DPoP kluczem urządzenia; obcy klucz nie wylogowuje', async () => {
    const phone = new Phone();
    const thief = new Phone();
    await phone.login();
    expect(typeOf(await phone.doRefresh(false).expect(401))).toBe('/problems/dpop-invalid');
    thief.refresh = phone.refresh;
    expect(typeOf(await thief.doRefresh().expect(401))).toBe('/problems/dpop-invalid');
    await phone.doRefresh().expect(200);
  });

  it('dowód DPoP działa jeden raz', async () => {
    const phone = new Phone();
    await phone.login();
    const proof = phone.proof('get', '/mobile/admin/keys', phone.access);
    await phone.req('get', '/mobile/admin/keys', { dpop: proof }).expect(200);
    const again = await phone.req('get', '/mobile/admin/keys', { dpop: proof }).expect(401);
    expect(again.body.detail).toContain('już użyty');
  });

  it('bezczynność dłuższa niż w zasadach kończy sesję', async () => {
    const phone = new Phone();
    await phone.login();
    await t.db
      .update(mobileDevices)
      .set({ lastSeenAt: new Date(Date.now() - 31 * 86_400_000) })
      .where(eq(mobileDevices.id, phone.deviceId));
    await phone.req('get', '/auth/me').expect(401);
    expect(typeOf(await phone.doRefresh().expect(401))).toBe('/problems/session-expired');
  });

  it('wyższa minimalna wersja: 426 także dla zalogowanej aplikacji', async () => {
    const phone = new Phone();
    await phone.login();
    await web('patch', '/mobile/admin/settings', { minAppVersion: '1.1.0' }).expect(200);
    const r = await phone.req('get', '/auth/me').expect(426);
    expect(r.body).toMatchObject({ type: '/problems/app-outdated', minAppVersion: '1.1.0' });
    phone.version = '1.1.0 (50)';
    await phone.req('get', '/auth/me').expect(200);
  });
});

describe('step-up i operacje administracyjne z aplikacji', () => {
  it('odczyt wymaga DPoP; zmiana wymaga też świeżego kodu TOTP', async () => {
    const phone = new Phone();
    await phone.login();
    expect(typeOf(await phone.req('get', '/mobile/admin/keys').expect(401))).toBe('/problems/dpop-invalid');
    await phone.req('get', '/mobile/admin/keys', { dpop: true }).expect(200);
    // Zaraz po logowaniu kodem TOTP zmiana przechodzi.
    await phone.req('post', '/mobile/admin/keys', { body: { name: 'Nowy' }, dpop: true }).expect(201);

    await t.db
      .update(mobileDevices)
      .set({ authTime: new Date(Date.now() - 11 * 60_000) })
      .where(eq(mobileDevices.id, phone.deviceId));
    const denied = await phone
      .req('post', '/mobile/admin/keys', { body: { name: 'Drugi' }, dpop: true })
      .expect(401);
    expect(denied.body).toMatchObject({ type: '/problems/step-up-required', maxAgeSec: 600 });

    await allowSameCode();
    const bad = await phone
      .req('post', '/mobile/auth/step-up', { body: { code: '000000' }, dpop: true })
      .expect(400);
    expect(bad.body.errors[0].path).toBe('code');
    await phone.req('post', '/mobile/auth/step-up', { body: { code: totpNow() } }).expect(401);
    const ok = await phone
      .req('post', '/mobile/auth/step-up', { body: { code: totpNow() }, dpop: true })
      .expect(200);
    expect(new Date(ok.body.validUntil).getTime()).toBeGreaterThan(Date.now() + 9 * 60_000);
    await phone.req('post', '/mobile/admin/keys', { body: { name: 'Drugi' }, dpop: true }).expect(201);
    expect(await eventsOf('mobile.session.step_up')).toHaveLength(1);
  });

  it('zmiana hasła z aplikacji wymaga step-up; przeglądarki to nie dotyczy', async () => {
    const phone = new Phone();
    await phone.login();
    await t.db
      .update(mobileDevices)
      .set({ authTime: new Date(Date.now() - 11 * 60_000) })
      .where(eq(mobileDevices.id, phone.deviceId));
    const body = { currentPassword: PW, newPassword: 'nowe-bardzo-tajne-haslo-2' };
    expect(typeOf(await phone.req('post', '/auth/password', { body, dpop: true }).expect(401))).toBe(
      '/problems/step-up-required',
    );
  });

  it('zmiana hasła w przeglądarce wylogowuje aplikację', async () => {
    const phone = new Phone();
    await phone.login();
    await web('post', '/auth/password', {
      currentPassword: PW,
      newPassword: 'nowe-bardzo-tajne-haslo-2',
    }).expect(204);
    await phone.req('get', '/auth/me').expect(401);
    const [d] = await t.db.select().from(mobileDevices).where(eq(mobileDevices.id, phone.deviceId));
    expect(d!.revokedReason).toBe('password');
  });

  it('strumień zdarzeń z aplikacji wymaga DPoP', async () => {
    const phone = new Phone();
    await phone.login();
    expect(typeOf(await phone.req('get', '/stream').expect(401))).toBe('/problems/dpop-invalid');
  });
});

describe('urządzenia', () => {
  it('bootstrap, lista, preferencje i wylogowanie bieżącego urządzenia', async () => {
    const phone = new Phone();
    await phone.login();
    const b = (await phone.req('get', '/mobile/bootstrap').expect(200)).body;
    expect(b).toMatchObject({
      me: { email: 'anna@firma.pl' },
      device: { id: phone.deviceId, current: true, push: { enabled: false } },
      unreadNotifications: 0,
      pendingProposals: 0,
      policy: { idleDays: 30, maxDays: 180 },
    });
    expect(b.lastEventSeq).toBeGreaterThan(0);
    const p = await phone
      .req('patch', '/mobile/devices/current/preferences', {
        body: { name: 'Służbowy', pushTypes: ['mention'] },
      })
      .expect(200);
    expect(p.body).toMatchObject({ name: 'Służbowy', push: { pushTypes: ['mention'] } });
    const list = (await phone.req('get', '/mobile/devices').expect(200)).body;
    expect(list).toHaveLength(1);

    await phone.req('post', '/mobile/auth/logout').expect(204);
    await phone.req('get', '/auth/me').expect(401);
    const [e] = await eventsOf('mobile.device.revoked');
    expect(e!.data).toMatchObject({ reason: 'logout' });
  });

  it('wylogowanie innego własnego urządzenia z aplikacji wymaga step-up', async () => {
    const a = new Phone();
    const b = new Phone();
    await a.login();
    await b.login();
    await t.db
      .update(mobileDevices)
      .set({ authTime: new Date(Date.now() - 11 * 60_000) })
      .where(eq(mobileDevices.id, a.deviceId));
    expect(typeOf(await a.req('delete', `/mobile/devices/${b.deviceId}`, { dpop: true }).expect(401))).toBe(
      '/problems/step-up-required',
    );
    // Z przeglądarki bez dodatkowego kroku.
    await web('delete', `/mobile/devices/${b.deviceId}`).expect(204);
    await b.req('get', '/auth/me').expect(401);
    await a.req('get', '/auth/me').expect(200);
  });

  it('administrator widzi urządzenia i wylogowuje je zdalnie', async () => {
    await t.createUser('piotr@firma.pl', PW, 'member', 'Piotr Kowal');
    const phone = new Phone();
    await phone.login('piotr@firma.pl');
    const list = (await web('get', '/mobile/admin/devices').expect(200)).body;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      id: phone.deviceId,
      user: { email: 'piotr@firma.pl' },
      appKey: { name: 'Zespół' },
      revokedAt: null,
    });
    const keys = (await web('get', '/mobile/admin/keys').expect(200)).body;
    expect(keys[0].devices).toBe(1);
    // Członek zespołu nie widzi cudzych urządzeń.
    await phone.req('get', '/mobile/admin/devices', { dpop: true }).expect(403);
    await web('post', `/mobile/admin/devices/${phone.deviceId}/revoke`).expect(204);
    await phone.req('get', '/auth/me').expect(401);
    const [e] = await eventsOf('mobile.device.revoked');
    expect(e).toMatchObject({ actorId: adminId });
    expect(e!.data).toMatchObject({ reason: 'admin' });
    expect((await web('get', '/mobile/admin/devices?status=revoked').expect(200)).body).toHaveLength(1);
  });

  it('odwołany klucz: bez revokeDevices aplikacja prosi o nowy klucz, z revokeDevices sesje kończą się', async () => {
    const phone = new Phone();
    await phone.login();
    const keys = (await web('get', '/mobile/admin/keys').expect(200)).body as { id: string }[];
    await web('post', `/mobile/admin/keys/${keys[0]!.id}/revoke`, { revokeDevices: false }).expect(200);
    expect(typeOf(await phone.req('get', '/auth/me').expect(401))).toBe('/problems/app-key-invalid');
    // Nowy klucz od administratora: ta sama sesja działa dalej i przechodzi na nowy klucz.
    const next = (await web('post', '/mobile/admin/keys', { name: 'Nowy' }).expect(201)).body;
    phone.appKey = next.secret;
    await phone.req('get', '/auth/me').expect(200);
    await web('post', `/mobile/admin/keys/${next.key.id}/revoke`, { revokeDevices: true }).expect(200);
    const [d] = await t.db.select().from(mobileDevices).where(eq(mobileDevices.id, phone.deviceId));
    expect(d!.revokedReason).toBe('app_key');
  });
});

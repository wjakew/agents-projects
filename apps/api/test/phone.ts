import { generateKeyPairSync, type KeyObject, randomUUID, sign } from 'node:crypto';
import { users } from '@ap/db';
import { eq } from 'drizzle-orm';
import { accessTokenHash } from '../src/mobile/dpop';
import { type TestApp, totpNow, WEB } from './helpers';

export const PHONE_PW = 'bardzo-tajne-haslo-1';
export const DEVICE = { name: 'iPhone (Anna)', model: 'iPhone17,1', osVersion: '19.2', appVersion: '1.0.0' };

/** Pozwala na kolejne kody TOTP w tym samym 30-sekundowym oknie (ochrona przed powtórką). */
export const allowSameCode = (t: TestApp, email = 'anna@firma.pl') =>
  t.db.update(users).set({ totpLastStep: null }).where(eq(users.email, email));

/** Telefon w teście: klucz P-256 (jak Secure Enclave), klucz aplikacji i tokeny. */
export class Phone {
  private readonly priv: KeyObject;
  readonly jwk: { kty: string; crv: string; x: string; y: string };
  access = '';
  refresh = '';
  deviceId = '';
  version = '1.0.0 (42)';

  constructor(
    private readonly t: TestApp,
    public appKey: string,
  ) {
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
    const r = this.t
      .http()
      [m](`/api/v1${path}`)
      .set('X-App-Key', this.appKey)
      .set('X-App-Version', this.version);
    if (this.access) r.set('Authorization', `Bearer ${this.access}`);
    if (o.dpop)
      r.set('DPoP', typeof o.dpop === 'string' ? o.dpop : this.proof(m, path, this.access || undefined));
    return o.body ? r.send(o.body) : r;
  }

  async login(email = 'anna@firma.pl', password = PHONE_PW, extra: object = {}) {
    const r1 = await this.req('post', '/mobile/auth/login', {
      body: { email, password, device: DEVICE, dpopJwk: this.jwk, ...extra },
      dpop: true,
    }).expect(200);
    if (r1.body.status !== 'totp_required') return this.take(r1.body);
    await allowSameCode(this.t, email);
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

import { describe, expect, it } from 'vitest';
import {
  buildConnectUri,
  compareAppVersions,
  devicePreferencesSchema,
  dpopJwkSchema,
  mobileLoginSchema,
  mobileLoginTotpSchema,
  normalizeServerUrl,
  notificationActionSchema,
  parseAppVersionHeader,
  parseConnectUri,
  pushCredentialsSchema,
  pushTokenSchema,
  rotateAppKeySchema,
  updateMobileSettingsSchema,
} from './index';

const jwk = { kty: 'EC', crv: 'P-256', x: 'a'.repeat(43), y: `${'B_-'.repeat(14)}c` };
const device = { name: 'iPhone (Anna)', model: 'iPhone17,1', osVersion: '26.2', appVersion: '1.0.0' };

describe('wersje aplikacji', () => {
  it('porównuje numerycznie, nie tekstowo', () => {
    expect(compareAppVersions('1.10.0', '1.9.9')).toBeGreaterThan(0);
    expect(compareAppVersions('1.0.0', '1.0.0')).toBe(0);
    expect(compareAppVersions('0.9.0', '1.0.0')).toBeLessThan(0);
  });
  it('niepoprawna wersja jest najniższa', () => {
    expect(compareAppVersions('abc', '0.0.1')).toBeLessThan(0);
    expect(compareAppVersions('1.0.0', '')).toBeGreaterThan(0);
  });
  it('czyta nagłówek X-App-Version z numerem kompilacji i bez', () => {
    expect(parseAppVersionHeader('1.0.0 (42)')).toEqual({ version: '1.0.0', build: 42 });
    expect(parseAppVersionHeader('2.3.4')).toEqual({ version: '2.3.4', build: null });
    expect(parseAppVersionHeader('1.0')).toBeNull();
    expect(parseAppVersionHeader(undefined)).toBeNull();
  });
});

describe('adres serwera i kod QR', () => {
  it('dopisuje https i usuwa ścieżkę', () => {
    expect(normalizeServerUrl(' projekty.firma.pl/login ')).toBe('https://projekty.firma.pl');
    expect(normalizeServerUrl('https://projekty.firma.pl:8443/')).toBe('https://projekty.firma.pl:8443');
  });
  it('odrzuca http poza localhost oraz dane logowania w adresie', () => {
    expect(normalizeServerUrl('http://projekty.firma.pl')).toBeNull();
    expect(normalizeServerUrl('http://localhost:3000')).toBe('http://localhost:3000');
    expect(normalizeServerUrl('https://a:b@projekty.firma.pl')).toBeNull();
    expect(normalizeServerUrl('ftp://projekty.firma.pl')).toBeNull();
    expect(normalizeServerUrl('')).toBeNull();
  });
  it('kod QR przenosi adres i klucz w obie strony', () => {
    const uri = buildConnectUri('https://projekty.firma.pl', 'ap_app_abc');
    expect(parseConnectUri(uri)).toEqual({ server: 'https://projekty.firma.pl', key: 'ap_app_abc' });
  });
  it('odrzuca obce kody QR', () => {
    expect(parseConnectUri('https://projekty.firma.pl')).toBeNull();
    expect(parseConnectUri('agentsproject://connect?server=http%3A%2F%2Fevil.pl&key=ap_app_x')).toBeNull();
    expect(parseConnectUri('agentsproject://connect?server=https%3A%2F%2Fa.pl&key=ap_live_x')).toBeNull();
    expect(parseConnectUri('nie adres')).toBeNull();
  });
});

describe('logowanie', () => {
  it('przyjmuje poprawne logowanie i normalizuje e-mail', () => {
    const r = mobileLoginSchema.parse({ email: ' Anna@Firma.PL', password: 'x', device, dpopJwk: jwk });
    expect(r.email).toBe('anna@firma.pl');
  });
  it('klucz urządzenia tylko P-256 bez pól prywatnych', () => {
    expect(dpopJwkSchema.safeParse({ ...jwk, crv: 'P-384' }).success).toBe(false);
    expect(dpopJwkSchema.safeParse({ ...jwk, d: 'a'.repeat(43) }).success).toBe(false);
  });
  it('drugi krok: bilet i kod albo kod zapasowy, nie oba', () => {
    const mfaTicket = 'ap_mfa_x';
    expect(mobileLoginTotpSchema.parse({ mfaTicket, code: '123 456' })).toEqual({
      mfaTicket,
      code: '123456',
    });
    expect(mobileLoginTotpSchema.safeParse({ mfaTicket, recoveryCode: 'abcde-fgh23' }).success).toBe(true);
    expect(
      mobileLoginTotpSchema.safeParse({ mfaTicket, code: '123456', recoveryCode: 'abcdefgh23' }).success,
    ).toBe(false);
    expect(mobileLoginTotpSchema.safeParse({ mfaTicket: 'ap_mat_x', code: '123456' }).success).toBe(false);
  });
});

describe('urządzenie i powiadomienia', () => {
  it('token APNs: szesnastkowy, małe litery', () => {
    const token = 'AB'.repeat(32);
    expect(pushTokenSchema.parse({ token, environment: 'production' }).token).toBe('ab'.repeat(32));
    expect(pushTokenSchema.safeParse({ token: 'xyz', environment: 'production' }).success).toBe(false);
  });
  it('preferencje wymagają zmiany, godziny ciszy mają format GG:MM', () => {
    expect(devicePreferencesSchema.safeParse({}).success).toBe(false);
    expect(devicePreferencesSchema.safeParse({ quietHours: null }).success).toBe(true);
    expect(
      devicePreferencesSchema.safeParse({
        quietHours: { start: '22:00', end: '7:00', timeZone: 'Europe/Warsaw' },
      }).success,
    ).toBe(false);
  });
  it('akcja odpowiedzi wymaga treści', () => {
    expect(notificationActionSchema.safeParse({ action: 'reply', body: '  ' }).success).toBe(false);
    expect(notificationActionSchema.safeParse({ action: 'read' }).success).toBe(true);
    expect(notificationActionSchema.safeParse({ action: 'delete' }).success).toBe(false);
  });
});

describe('administracja', () => {
  it('rotacja: domyślnie 7 dni okresu przejściowego', () => {
    expect(rotateAppKeySchema.parse({})).toEqual({ graceDays: 7 });
    expect(rotateAppKeySchema.safeParse({ graceDays: 31 }).success).toBe(false);
  });
  it('limit sesji nie krótszy niż bezczynność, 0 = bez limitu', () => {
    expect(updateMobileSettingsSchema.safeParse({ idleDays: 30, maxDays: 10 }).success).toBe(false);
    expect(updateMobileSettingsSchema.safeParse({ idleDays: 30, maxDays: 0 }).success).toBe(true);
    expect(updateMobileSettingsSchema.safeParse({}).success).toBe(false);
  });
  it('dane APNs: plik .p8 i identyfikatory Apple', () => {
    const ok = {
      keyP8: '-----BEGIN PRIVATE KEY-----\nMIGT\n-----END PRIVATE KEY-----',
      keyId: '2x9r4hmf8l',
      teamId: '7K3QX9ABCD',
      bundleId: 'pl.firma.agentsproject',
      environment: 'production',
    };
    expect(pushCredentialsSchema.parse(ok).keyId).toBe('2X9R4HMF8L');
    expect(pushCredentialsSchema.safeParse({ ...ok, keyP8: 'sekret' }).success).toBe(false);
    expect(pushCredentialsSchema.safeParse({ ...ok, bundleId: 'agentsproject' }).success).toBe(false);
  });
});

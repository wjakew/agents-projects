import { describe, expect, it } from 'vitest';
import { buildMobileOpenApi } from './openapi-mobile';

const doc = buildMobileOpenApi();

function refs(node: unknown, out: string[] = []): string[] {
  if (Array.isArray(node)) for (const n of node) refs(n, out);
  else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if (k === '$ref' && typeof v === 'string') out.push(v);
      else refs(v, out);
    }
  }
  return out;
}

describe('OpenAPI aplikacji mobilnej', () => {
  it('ma wszystkie endpointy z planu (ADR-022)', () => {
    const routes = Object.entries(doc.paths).flatMap(([p, ops]) =>
      Object.keys(ops)
        .filter((m) => m !== 'parameters')
        .map((m) => `${m.toUpperCase()} ${p}`),
    );
    expect(routes.sort()).toEqual(
      [
        'GET /mobile/server',
        'POST /mobile/handshake',
        'POST /mobile/attest/challenge',
        'POST /mobile/auth/login',
        'POST /mobile/auth/login/totp',
        'POST /mobile/auth/refresh',
        'POST /mobile/auth/step-up',
        'POST /mobile/auth/logout',
        'GET /mobile/bootstrap',
        'GET /mobile/devices',
        'PUT /mobile/devices/current/push',
        'DELETE /mobile/devices/current/push',
        'PATCH /mobile/devices/current/preferences',
        'DELETE /mobile/devices/{id}',
        'GET /mobile/push/{pushId}',
        'POST /mobile/notifications/{id}/actions',
        'GET /mobile/admin/keys',
        'POST /mobile/admin/keys',
        'POST /mobile/admin/keys/{id}/rotate',
        'POST /mobile/admin/keys/{id}/revoke',
        'GET /mobile/admin/settings',
        'PATCH /mobile/admin/settings',
        'PUT /mobile/admin/push-credentials',
        'DELETE /mobile/admin/push-credentials',
        'POST /mobile/admin/push-credentials/test',
        // ADR-031: przekaźnik push wydawcy
        'PUT /mobile/admin/push-relay',
        'DELETE /mobile/admin/push-relay',
        'PUT /mobile/admin/push-mode',
        'GET /mobile/admin/devices',
        'POST /mobile/admin/devices/{id}/revoke',
      ].sort(),
    );
  });

  it('każde odwołanie $ref wskazuje istniejący element', () => {
    const c = doc.components as unknown as Record<string, Record<string, unknown>>;
    for (const r of refs(doc)) {
      const [, , section, name] = r.split('/');
      expect(c[section!]?.[name!], r).toBeDefined();
    }
  });

  it('każda operacja ma wymagania bezpieczeństwa, a publiczna jest tylko wizytówka', () => {
    const open: string[] = [];
    for (const [p, ops] of Object.entries(doc.paths)) {
      for (const [m, o] of Object.entries(ops)) {
        if (m === 'parameters') continue;
        const sec = (o as { security?: unknown[] }).security;
        expect(sec, `${m} ${p}`).toBeDefined();
        if (sec!.length === 0) open.push(`${m} ${p}`);
      }
    }
    expect(open).toEqual(['get /mobile/server']);
  });

  it('operacje administratora zmieniające dane wymagają DPoP', () => {
    for (const [p, ops] of Object.entries(doc.paths)) {
      if (!p.startsWith('/mobile/admin/') || p.endsWith('/test')) continue;
      for (const [m, o] of Object.entries(ops)) {
        if (m === 'get' || m === 'parameters') continue;
        const sec = (o as unknown as { security: Record<string, unknown>[] }).security;
        expect(Object.keys(sec[0]!), `${m} ${p}`).toContain('dpop');
      }
    }
  });
});

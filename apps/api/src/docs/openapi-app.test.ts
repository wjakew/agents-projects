import { describe, expect, it } from 'vitest';
import { buildAppOpenApi, OPERATION_IDS } from './openapi-app';

const doc = buildAppOpenApi();
const METHODS = ['get', 'post', 'put', 'patch', 'delete'];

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

const ops = Object.entries(doc.paths).flatMap(([p, item]) =>
  Object.entries(item)
    .filter(([m]) => METHODS.includes(m))
    .map(([m, o]) => ({ route: `${m.toUpperCase()} ${p}`, op: o as Record<string, unknown> })),
);

describe('kontrakt aplikacji (ADR-025)', () => {
  it('każda operacja ma unikalny operationId', () => {
    const ids = ops.map((o) => o.op.operationId as string);
    expect(
      ids.every((id) => /^[a-z][A-Za-z0-9]+$/.test(id)),
      ids.join(', '),
    ).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('mapa operationId nie ma wpisów bez operacji', () => {
    const routes = new Set(ops.map((o) => o.route));
    expect(Object.keys(OPERATION_IDS).filter((r) => !routes.has(r))).toEqual([]);
  });

  it('każde odwołanie $ref wskazuje istniejący element', () => {
    const c = doc.components as unknown as Record<string, Record<string, unknown>>;
    for (const r of refs(doc)) {
      const [, , section, name] = r.split('/');
      expect(c[section!]?.[name!], r).toBeDefined();
    }
  });

  it('każda operacja ma odpowiedź sukcesu i wymagania bezpieczeństwa', () => {
    for (const { route, op } of ops) {
      const codes = Object.keys(op.responses as object);
      expect(
        codes.some((c) => c.startsWith('2')),
        route,
      ).toBe(true);
      expect(op.security, route).toBeDefined();
    }
  });

  it('zawiera moduł mobile, API wspólne i operacje interfejsu, bez operacji tylko dla agentów', () => {
    const routes = ops.map((o) => o.route);
    expect(routes).toContain('POST /mobile/auth/login');
    expect(routes).toContain('GET /tasks/{key}');
    expect(routes).not.toContain('GET /me/skill');
    expect(routes).not.toContain('GET /health/agent');
  });
});

import {
  AGENT_ALLOWED_ACTIONS,
  AGENT_RESOURCES,
  type AgentPermissions,
  type ChangeRequestDto,
  type DiagramDoc,
  type DiagramDto,
  type DiagramWriteDto,
  type ProposedDto,
  type SearchResultDto,
} from '@ap/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, type TestApp } from './helpers';

const PW = 'bardzo-tajne-haslo-1';
let t: TestApp;
let admin: string;
let adminId: string;
let member: string;
let viewer: string;

const FULL: AgentPermissions = Object.fromEntries(
  AGENT_RESOURCES.map((r) => [r, [...AGENT_ALLOWED_ACTIONS[r]]]),
) as AgentPermissions;

beforeAll(async () => {
  t = await startApp();
});
afterAll(() => t.close());
beforeEach(async () => {
  await t.reset();
  adminId = await t.createUser('anna@firma.pl', PW, 'admin', 'Anna Nowak');
  await t.createUser('piotr@firma.pl', PW, 'member', 'Piotr Kowal');
  await t.createUser('ola@firma.pl', PW, 'viewer', 'Ola Wiśniewska');
  admin = await t.login('anna@firma.pl', PW);
  member = await t.login('piotr@firma.pl', PW);
  viewer = await t.login('ola@firma.pl', PW);
});

const as = (auth: string) => {
  const h = <T extends { set: (k: string, v: string) => T }>(r: T) =>
    auth.startsWith('ap_live_') ? r.set('Authorization', `Bearer ${auth}`) : r.set('Cookie', auth);
  return {
    get: (p: string) => h(t.http().get(`/api/v1${p}`)),
    post: (p: string, b?: object) => h(t.http().post(`/api/v1${p}`)).send(b),
    put: (p: string, b: object) => h(t.http().put(`/api/v1${p}`)).send(b),
    patch: (p: string, b: object) => h(t.http().patch(`/api/v1${p}`)).send(b),
    del: (p: string) => h(t.http().delete(`/api/v1${p}`)),
  };
};
async function project(key = 'WEB') {
  await as(admin)
    .post('/projects', { key, name: `Projekt ${key}` })
    .expect(201);
}
async function agent(body: object = {}) {
  const r = await as(admin)
    .post('/agents', { name: 'Hermes', permissions: FULL, scope: { mode: 'all', standalone: true }, ...body })
    .expect(201);
  return r.body as { agent: { id: string }; secret: string };
}

const FLOW = `flowchart LR
  u((Klient)) -->|wypełnia| f(Formularz)
  f --> v{Dane poprawne?}
  v -->|tak| api[POST /contact]
  v -.->|nie| err[Pokaż błędy]
  subgraph be [Backend]
    api --> crm[Integracja z CRM]
  end
  crm --> db[(Baza leadów)]`;

type Box = { x: number; y: number; w: number; h: number };
const box = (d: DiagramDoc, id: string) => d.nodes.find((n) => n.id === id) as unknown as Box;
const overlap = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

async function created(auth = member, body: object = {}): Promise<DiagramWriteDto> {
  const r = await as(auth).post('/diagrams', {
    title: 'Formularz kontaktowy',
    projectKey: 'WEB',
    mermaid: FLOW,
    ...body,
  });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body;
}

describe('diagramy: tworzenie i odczyt', () => {
  it('tworzy diagram z Mermaid i układa go bez nakładania węzłów', async () => {
    await project();
    const d = await created();
    expect(d).toMatchObject({ key: 'D-1', version: 1, project: { key: 'WEB' }, warnings: [] });
    expect(d.changes.nodes.added).toHaveLength(8);
    const leaves = d.doc.nodes.filter((n) => n.shape !== 'group');
    for (const n of d.doc.nodes) expect([n.x, n.y, n.w, n.h].every((v) => typeof v === 'number')).toBe(true);
    for (const a of leaves)
      for (const b of leaves)
        if (a !== b) expect(overlap(box(d.doc, a.id), box(d.doc, b.id)), `${a.id}/${b.id}`).toBe(false);
    // Ramka obejmuje swoje węzły, kierunek LR: kolejne warstwy na prawo.
    const g = box(d.doc, 'be');
    for (const id of ['api', 'crm']) {
      const n = box(d.doc, id);
      expect(n.x >= g.x && n.y >= g.y && n.x + n.w <= g.x + g.w && n.y + n.h <= g.y + g.h).toBe(true);
    }
    expect(box(d.doc, 'f').x).toBeGreaterThan(box(d.doc, 'u').x);

    const ev = (await as(admin).get('/events?types=diagram.created').expect(200)).body.items[0];
    expect(ev).toMatchObject({ objectType: 'diagram', objectKey: 'D-1', data: { nodes: 8, edges: 6 } });
    const revs = (await as(viewer).get('/diagrams/D-1/revisions').expect(200)).body;
    expect(revs).toHaveLength(1);
    expect(JSON.parse(revs[0].content).nodes).toHaveLength(8);
  });

  it('pusty diagram, doc z pozycjami zostaje jak podano, ostrzeżenia Mermaid wracają w odpowiedzi', async () => {
    const empty = (await as(member).post('/diagrams', { title: 'Pusty' }).expect(201))
      .body as DiagramWriteDto;
    expect(empty.doc).toEqual({ schema: 1, direction: 'LR', nodes: [], edges: [] });
    const placed = await created(member, {
      projectKey: null,
      mermaid: undefined,
      doc: { nodes: [{ id: 'a', label: 'A', x: 500, y: 300, w: 120, h: 60 }] },
    });
    expect(placed.doc.nodes[0]).toMatchObject({ x: 500, y: 300, w: 120, h: 60 });
    const w = await created(member, { projectKey: null, mermaid: 'graph TD\n  a-->b\n  style a fill:#f00' });
    expect(w.warnings).toEqual(['Pominięto: style']);
    expect(w.doc.direction).toBe('TB');
  });

  it('błędy wejścia: zły Mermaid 422, niespójny dokument 400, za dużo węzłów', async () => {
    const bad = await as(member)
      .post('/diagrams', { title: 'X', mermaid: 'sequenceDiagram\n A->>B: hi' })
      .expect(422);
    expect(bad.body.detail).toContain('Obsługiwany jest tylko „flowchart”');
    expect(bad.body.errors[0].path).toBe('mermaid');
    const r = await as(member)
      .post('/diagrams', {
        title: 'X',
        doc: { nodes: [{ id: 'a' }], edges: [{ id: 'e', from: 'a', to: 'b' }] },
      })
      .expect(400);
    expect(r.body.errors[0].message).toBe('Połączenie „e”: nie ma węzła „b”');
    const many = Array.from({ length: 501 }, (_, i) => ({ id: `n${i}` }));
    await as(member)
      .post('/diagrams', { title: 'X', doc: { nodes: many } })
      .expect(400);
  });

  it('zwraca Mermaid i bezpieczny SVG; powiązane zadanie pokazuje aktualny status', async () => {
    await project();
    await as(member)
      .post('/tasks', { title: 'Integracja z CRM', projectKey: 'WEB', status: 'in_progress' })
      .expect(201);
    await created(member, { mermaid: `${FLOW}\n  x["<script>alert(1)</script>"]\n  %% task: crm WEB-1` });
    const d = (await as(viewer).get('/diagrams/d-1').expect(200)).body as DiagramDto;
    expect(d.refs).toEqual({ 'WEB-1': { type: 'task', title: 'Integracja z CRM', status: 'in_progress' } });
    const mm = await as(viewer).get('/diagrams/D-1?format=mermaid').expect(200);
    expect(mm.headers['content-type']).toContain('text/plain');
    expect(mm.text).toContain('%% task: crm WEB-1');
    expect(mm.text.startsWith('flowchart LR')).toBe(true);
    const svg = await as(viewer).get('/diagrams/D-1?format=svg').expect(200);
    expect(svg.headers['content-type']).toContain('image/svg+xml');
    expect(svg.headers['content-security-policy']).toContain('sandbox');
    const text = svg.text ?? svg.body.toString();
    expect(text).toContain('&lt;script&gt;');
    expect(text).not.toContain('<script');
    expect(text).toContain('W TOKU');
    const dark = await as(viewer).get('/diagrams/D-1?format=svg&theme=dark').expect(200);
    expect(dark.text ?? dark.body.toString()).toContain('fill="#1d2125"');
    await as(viewer).get('/diagrams/D-1?format=png').expect(400);
    // Podgląd bez zapisu: także dla Viewera, nic nie trafia do bazy.
    const pv = await as(viewer)
      .post('/diagrams/preview', { mermaid: 'graph TD\n a-->b\n style a fill:#f00' })
      .expect(200);
    expect(pv.body).toMatchObject({ nodes: 2, edges: 1, warnings: ['Pominięto: style'] });
    expect(pv.body.svg).toContain('<svg');
    await as(viewer).post('/diagrams/preview', { mermaid: 'pie\n "a": 1' }).expect(422);
    expect((await as(viewer).get('/diagrams').expect(200)).body).toHaveLength(1);
    await as(viewer).get('/diagrams/X-1').expect(404);
  });
});

describe('diagramy: zmiany', () => {
  it('operacje dodają węzeł obok sąsiada bez ruszania reszty; błąd nie zmienia niczego', async () => {
    await project();
    const d = await created();
    const before = Object.fromEntries(d.doc.nodes.map((n) => [n.id, JSON.stringify(n)]));
    const r = await as(member)
      .post('/diagrams/D-1/ops', {
        baseVersion: 1,
        ops: [
          { op: 'add_node', id: 'evt', label: 'Dziennik events', shape: 'cylinder', near: 'crm' },
          { op: 'add_edge', from: 'crm', to: 'evt', label: 'crm.synced' },
          { op: 'update_node', id: 'api', label: 'POST /api/contact' },
        ],
      })
      .expect(200);
    const w = r.body as DiagramWriteDto;
    expect(w.version).toBe(2);
    expect(w.changes).toEqual({
      nodes: { added: ['evt'], changed: ['api'], removed: [] },
      edges: { added: ['e7'], changed: [], removed: [] },
    });
    // Pozostałe węzły bez zmian (ramka „be” mogła urosnąć, bo obejmuje nowy węzeł tylko gdy to jej dziecko).
    for (const n of w.doc.nodes.filter((x) => !['evt', 'api', 'be'].includes(x.id)))
      expect(JSON.stringify(n)).toBe(before[n.id]);
    const evt = box(w.doc, 'evt');
    expect(evt.x).toBeGreaterThan(box(w.doc, 'crm').x);
    for (const n of w.doc.nodes.filter((x) => x.id !== 'evt' && x.shape !== 'group'))
      expect(overlap(evt, box(w.doc, n.id)), n.id).toBe(false);

    // Nieaktualna wersja: 409 z aktualną wersją.
    const c = await as(member)
      .post('/diagrams/D-1/ops', { baseVersion: 1, ops: [{ op: 'remove_node', id: 'u' }] })
      .expect(409);
    expect(c.body.currentVersion).toBe(2);
    // Błąd w drugiej operacji: 422 ze wskazaniem, pierwsza też nie wchodzi.
    const e = await as(member)
      .post('/diagrams/D-1/ops', {
        ops: [
          { op: 'remove_node', id: 'u' },
          { op: 'add_edge', from: 'api', to: 'nie-ma' },
        ],
      })
      .expect(422);
    expect(e.body.detail).toBe('Operacja 2 (add_edge): Nie ma węzła „nie-ma”');
    expect(e.body.errors).toEqual([{ path: 'ops.1', message: 'Nie ma węzła „nie-ma”' }]);
    const now = (await as(member).get('/diagrams/D-1').expect(200)).body as DiagramDto;
    expect(now.version).toBe(2);
    expect(now.doc.nodes.some((n) => n.id === 'u')).toBe(true);
    // Operacja bez skutku nie podnosi wersji.
    const same = await as(member)
      .post('/diagrams/D-1/ops', { ops: [{ op: 'update_node', id: 'u', label: 'Klient' }] })
      .expect(200);
    expect(same.body.version).toBe(2);
  });

  it('zapis całości wymaga aktualnej wersji, Mermaid zachowuje pozycje istniejących węzłów', async () => {
    await project();
    const d = await created();
    await as(member).put('/diagrams/D-1/doc', { doc: d.doc }).expect(400);
    const moved = structuredClone(d.doc);
    box(moved, 'u').x = -400;
    const r = await as(member).put('/diagrams/D-1/doc', { baseVersion: 1, doc: moved }).expect(200);
    expect(r.body.changes.nodes.changed).toEqual(['u']);
    await as(member).put('/diagrams/D-1/doc', { baseVersion: 1, doc: moved }).expect(409);
    const m = await as(member)
      .put('/diagrams/D-1/doc', { baseVersion: 2, mermaid: `${FLOW}\n  db --> rap[Raport]`, layout: 'new' })
      .expect(200);
    const w = m.body as DiagramWriteDto;
    expect(box(w.doc, 'u').x).toBe(-400);
    expect(w.changes.nodes.added).toEqual(['rap']);
    expect(box(w.doc, 'rap').x).toBeGreaterThan(box(w.doc, 'db').x);
    // Układ automatyczny od nowa i zmiana kierunku.
    const l = await as(member).post('/diagrams/D-1/layout', { direction: 'TB' }).expect(200);
    expect(l.body.doc.direction).toBe('TB');
    expect(box(l.body.doc, 'f').y).toBeGreaterThan(box(l.body.doc, 'u').y);
  });

  it('przywraca wersję z historii i zmienia tytuł oraz projekt bez podnoszenia wersji', async () => {
    await project();
    await project('OPS');
    await created();
    await as(member)
      .post('/diagrams/D-1/ops', { ops: [{ op: 'remove_node', id: 'db' }] })
      .expect(200);
    const revs = (await as(member).get('/diagrams/D-1/revisions').expect(200)).body;
    expect(revs.map((r: { current: boolean }) => r.current)).toEqual([true, false]);
    const back = await as(member).post(`/diagrams/D-1/revisions/${revs[1].id}/restore`).expect(200);
    expect(back.body.version).toBe(3);
    expect(back.body.changes.nodes.added).toEqual(['db']);
    const p = await as(member)
      .patch('/diagrams/D-1', { title: 'Nowy tytuł', projectKey: 'OPS', pinned: true })
      .expect(200);
    expect(p.body).toMatchObject({ title: 'Nowy tytuł', project: { key: 'OPS' }, pinned: true, version: 3 });
    const list = (await as(viewer).get('/diagrams?project=OPS').expect(200)).body;
    expect(list).toMatchObject([{ key: 'D-1', nodeCount: 8, edgeCount: 6, pinned: true }]);
  });
});

describe('diagramy: uprawnienia, kosz, wyszukiwanie', () => {
  it('Viewer czyta; agent bez uprawnienia dostaje 403, spoza zakresu 404', async () => {
    await project();
    await project('OPS');
    await created();
    await as(viewer).get('/diagrams/D-1').expect(200);
    await as(viewer)
      .post('/diagrams/D-1/ops', { ops: [{ op: 'remove_node', id: 'u' }] })
      .expect(403);
    await as(viewer).post('/diagrams', { title: 'X' }).expect(403);
    const reader = await agent({
      name: 'Czytelnik',
      permissions: { ...FULL, diagrams: ['read'], tasks: [] },
    });
    await as(reader.secret).get('/diagrams/D-1').expect(200);
    const denied = await as(reader.secret)
      .post('/diagrams/D-1/ops', { ops: [{ op: 'remove_node', id: 'u' }] })
      .expect(403);
    expect(denied.body.detail).toBe('Agent nie ma uprawnienia: Diagramy – edycja');
    const ops = await agent({
      name: 'Ops',
      scope: { mode: 'projects', projectKeys: ['OPS'], standalone: false },
    });
    await as(ops.secret).get('/diagrams/D-1').expect(404);
    expect((await as(ops.secret).get('/diagrams').expect(200)).body).toEqual([]);
    await as(ops.secret).post('/diagrams', { title: 'Bez projektu' }).expect(403);
  });

  it('agent tworzy diagram, zdarzenie widzi w feedzie, a cofnięcie jego zmiany przywraca dokument', async () => {
    await project();
    const hermes = await agent();
    await created(hermes.secret);
    const feed = (await as(hermes.secret).get('/events').expect(200)).body.items;
    expect(feed.map((e: { type: string }) => e.type)).toContain('diagram.created');
    await as(hermes.secret)
      .post('/diagrams/D-1/ops', { ops: [{ op: 'update_node', id: 'u', label: 'Klient B2B', color: 'red' }] })
      .expect(200);
    const [ev] = (await as(admin).get('/events?types=diagram.updated').expect(200)).body.items;
    expect(ev.data).toMatchObject({ doc: true, version: [1, 2], ops: 1 });
    const r = await as(member).post(`/events/${ev.seq}/revert`).expect(200);
    expect(r.body.message).toBe('Cofnięto zmianę w D-1');
    const d = (await as(member).get('/diagrams/D-1').expect(200)).body as DiagramDto;
    expect(d.version).toBe(3);
    expect(d.doc.nodes.find((n) => n.id === 'u')).toMatchObject({ label: 'Klient' });
    expect(d.doc.nodes.find((n) => n.id === 'u')).not.toHaveProperty('color');
    // Cofnięcie utworzenia: do kosza.
    const [made] = (await as(admin).get('/events?types=diagram.created').expect(200)).body.items;
    await as(admin).post(`/events/${made.seq}/revert`).expect(200);
    await as(member).get('/diagrams/D-1').expect(404);
  });

  it('agent w trybie draft: operacje czekają na akceptację i wykonują się po niej', async () => {
    await project();
    await created();
    const draft = await agent({ name: 'Scribe', mode: 'draft', ownerId: adminId });
    const bad = await as(draft.secret).post('/diagrams/D-1/ops', {
      ops: [{ op: 'remove_node', id: 'brak' }],
    });
    expect(bad.status).toBe(422);
    const p = (
      await as(draft.secret)
        .post('/diagrams/D-1/ops', {
          ops: [
            { op: 'add_node', id: 'inf', label: 'Influencerzy', near: 'f' },
            { op: 'add_edge', from: 'f', to: 'inf' },
          ],
        })
        .expect(202)
    ).body as ProposedDto;
    expect(p.changeRequest).toMatchObject({
      objectType: 'diagram',
      objectKey: 'D-1',
      summary: 'Zmiana D-1: dodanie węzła, dodanie połączenia',
      changes: [{ field: 'ops', label: 'Operacje', after: 'dodanie węzła, dodanie połączenia' }],
      stale: false,
    });
    expect((await as(member).get('/diagrams/D-1').expect(200)).body.version).toBe(1);
    const acc = (await as(admin).post(`/proposals/${p.changeRequest.id}/accept`).expect(200))
      .body as ChangeRequestDto;
    expect(acc.status).toBe('accepted');
    const d = (await as(member).get('/diagrams/D-1').expect(200)).body as DiagramDto;
    expect(d.version).toBe(2);
    expect(d.updatedBy?.name).toBe('Scribe');
    expect(d.doc.nodes.some((n) => n.id === 'inf')).toBe(true);
    // Nowy diagram w trybie draft też jest propozycją.
    const np = (
      await as(draft.secret)
        .post('/diagrams', { title: 'Mapa', projectKey: 'WEB', mermaid: 'graph LR\n a-->b' })
        .expect(202)
    ).body as ProposedDto;
    const done = (await as(admin).post(`/proposals/${np.changeRequest.id}/accept`).expect(200))
      .body as ChangeRequestDto;
    expect(done.resultKey).toBe('D-2');
  });

  it('kosz, przywracanie i wyszukiwanie po etykietach węzłów', async () => {
    await project();
    await created();
    const hits = (await as(member).get('/search?q=leadów').expect(200)).body as SearchResultDto[];
    expect(hits.map((h) => `${h.type}:${h.key}`)).toEqual(['diagram:D-1']);
    expect((await as(member).get('/diagrams?q=crm').expect(200)).body).toHaveLength(1);
    await as(viewer).del('/diagrams/D-1').expect(403);
    await as(member).del('/diagrams/D-1').expect(204);
    await as(member).get('/diagrams/D-1').expect(404);
    const trash = (await as(admin).get('/trash').expect(200)).body;
    expect(trash).toMatchObject([{ type: 'diagram', key: 'D-1', title: 'Formularz kontaktowy' }]);
    await as(admin).post(`/trash/diagram/${trash[0].id}/restore`).expect(204);
    await as(member).get('/diagrams/D-1').expect(200);
  });
});

describe('diagramy: współpraca (D4)', () => {
  it('edycje człowieka łączą się w sesję historii, zmiana agenta i przywrócenie to osobne wersje', async () => {
    await project();
    const c = await created();
    const put = async (version: number, label: string) => {
      const d = (await as(member).get('/diagrams/D-1').expect(200)).body as DiagramDto;
      const doc = { ...d.doc, nodes: d.doc.nodes.map((n) => (n.id === 'f' ? { ...n, label } : n)) };
      return as(member).put('/diagrams/D-1/doc', { baseVersion: version, doc }).expect(200);
    };
    expect(c.version).toBe(1);
    await put(1, 'Formularz A');
    await put(2, 'Formularz B');
    const revs = async () =>
      (await as(member).get('/diagrams/D-1/revisions').expect(200)).body as {
        id: number;
        actor: { name: string } | null;
        eventSeq: number;
      }[];
    // Utworzenie + jedna sesja edycji (dwa zapisy).
    expect((await revs()).map((r) => r.actor?.name)).toEqual(['Piotr Kowal', 'Piotr Kowal']);
    const a = await agent();
    await as(a.secret)
      .post('/diagrams/D-1/ops', { ops: [{ op: 'update_node', id: 'f', label: 'Formularz agenta' }] })
      .expect(200);
    await put(4, 'Formularz C');
    const r = await revs();
    expect(r.map((x) => x.actor?.name)).toEqual(['Piotr Kowal', 'Hermes', 'Piotr Kowal', 'Piotr Kowal']);
    // Przywrócenie nie nadpisuje bieżącej sesji, a kolejna edycja nie łączy się z przywróceniem.
    await as(member).post(`/diagrams/D-1/revisions/${r[3]!.id}/restore`).expect(200);
    await put(6, 'Formularz D');
    expect(await revs()).toHaveLength(6);
  });

  it('komentarze pod diagramem z @wzmianką; Viewer czyta, ale nie pisze', async () => {
    await project();
    await created();
    const c = await as(member)
      .post('/diagrams/D-1/comments', { body: 'Czy @Anna Nowak zatwierdza ten przepływ?' })
      .expect(201);
    expect(c.body.mentions).toMatchObject([{ name: 'Anna Nowak' }]);
    expect((await as(viewer).get('/diagrams/D-1/comments').expect(200)).body).toHaveLength(1);
    await as(viewer).post('/diagrams/D-1/comments', { body: 'Nie wolno' }).expect(403);
    const n = (await as(admin).get('/notifications').expect(200)).body;
    expect(n.items[0]).toMatchObject({ type: 'mention', objectType: 'diagram', objectKey: 'D-1' });
    // Agent komentuje diagram (np. przez MCP add_comment z kluczem D-…).
    const a = await agent();
    await as(a.secret).post('/diagrams/D-1/comments', { body: 'Dodałem integrację z CRM.' }).expect(201);
    await as(member).del('/diagrams/D-1').expect(204);
    await as(member).get('/diagrams/D-1/comments').expect(404);
  });

  it('podgląd propozycji draft: obrysy zmian na bieżącej wersji i błąd po kolizji', async () => {
    await project();
    await created();
    const draft = await agent({ name: 'Scribe', mode: 'draft', ownerId: adminId });
    const p = (
      await as(draft.secret)
        .post('/diagrams/D-1/ops', {
          ops: [
            { op: 'add_node', id: 'inf', label: 'Influencerzy', near: 'f' },
            { op: 'add_edge', from: 'f', to: 'inf' },
            { op: 'update_node', id: 'db', label: 'Baza klientów' },
          ],
        })
        .expect(202)
    ).body as ProposedDto;
    const id = p.changeRequest.id;
    const v = (await as(member).get(`/proposals/${id}/preview?theme=dark`).expect(200)).body;
    expect(v).toMatchObject({
      summary: 'dodano 1 węzeł i 1 połączenie, zmieniono 1 węzeł',
      changes: { nodes: { added: ['inf'], changed: ['db'] } },
      baseVersion: 1,
      currentVersion: 1,
      error: null,
    });
    expect(v.svg).toContain('#4bce97'); // obrys dodanego (ciemny motyw)
    expect(v.svg).toContain('Influencerzy');
    // Podgląd niczego nie zapisuje.
    expect((await as(member).get('/diagrams/D-1').expect(200)).body.version).toBe(1);
    // Ktoś usunął węzeł, przy którym agent chciał dodać nowy: podgląd pokazuje błąd.
    await as(member)
      .post('/diagrams/D-1/ops', { ops: [{ op: 'remove_node', id: 'f' }] })
      .expect(200);
    const late = (await as(member).get(`/proposals/${id}/preview`).expect(200)).body;
    expect(late.currentVersion).toBe(2);
    expect(late.error).toMatch(/Operacja/);
    // Agent widzi podgląd tylko własnych propozycji; inne obiekty nie mają podglądu.
    const other = await agent({ name: 'Inny' });
    await as(other.secret).get(`/proposals/${id}/preview`).expect(404);
    const tp = (await as(draft.secret).post('/tasks', { title: 'Zadanie', projectKey: 'WEB' }).expect(202))
      .body as ProposedDto;
    await as(member).get(`/proposals/${tp.changeRequest.id}/preview`).expect(404);
  });
});

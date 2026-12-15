import { FILTER_KEYS, rejectChangeRequestSchema, savedFilterSchema, updateLabelSchema } from '@ap/shared';
import { arr, body, dateTime, input, type Json, nullable, obj, ok, op, problem, ref, str } from '../openapi';
import type { UiPart } from '../openapi-app';

/*
 * Kontrakt aplikacji (ADR-025). Praca: pulpit, decyzje o propozycjach, cofanie zmian, zapisane filtry,
 * etykiety, kosz. Operacje tylko dla ludzi (agent dostaje 403); kształty odpowiedzi jak DTO z @ap/shared.
 */

const TRASH_TYPES = ['project', 'task', 'note', 'diagram', 'artifact', 'attachment'] as const;
const DRAFT_OBJECTS = ['project', 'task', 'note', 'diagram'] as const;

const uuid = str(undefined, { format: 'uuid' });
const int = (description?: string) => ({ type: 'integer', ...(description ? { description } : {}) });
const pathParam = (name: string, schema: Json, description?: string) => ({
  name,
  in: 'path',
  required: true,
  ...(description ? { description } : {}),
  schema,
});
const noContent = { '204': { description: 'Gotowe' } };

const e400 = { '400': problem('Błąd walidacji (errors: lista pól)') };
const e401 = { '401': problem('Brak albo wygasła sesja') };
const e403 = { '403': problem('Brak uprawnienia (np. rola Viewer albo agent)') };
const e404 = (what: string) => ({ '404': problem(what) });
const e409 = (what: string) => ({ '409': problem(what) });

const tags = {
  dash: 'Pulpit',
  prop: 'Propozycje',
  ev: 'Zdarzenia',
  filters: 'Zapisane filtry',
  labels: 'Etykiety',
  trash: 'Kosz',
};

const schemas: Record<string, Json> = {
  DashboardDay: obj({
    date: str('YYYY-MM-DD', { format: 'date' }),
    due: int('Moje niezrobione zadania z terminem w tym dniu'),
  }),
  DashboardChange: {
    ...obj({
      actor: nullable(ref('PrincipalRef')),
      project: nullable(ref('ProjectRef')),
      at: { ...dateTime, description: 'Czas najnowszego zdarzenia w grupie' },
      events: { ...arr(ref('Event')), minItems: 1, description: 'Od najnowszego; zawsze co najmniej jedno' },
    }),
    description: 'Jedno zdarzenie albo seria zmian tego samego autora w tym samym projekcie w krótkim czasie',
  },
  DashboardProject: obj({
    key: str(undefined, { examples: ['WEB'] }),
    name: str(),
    total: int('Zadania w projekcie (bez kosza)'),
    done: int(),
    inReview: int(),
    overdue: int('Niezrobione po terminie'),
  }),
  DashboardAgent: obj({
    agent: ref('PrincipalRef'),
    status: str(undefined, { enum: ['active', 'suspended'] }),
    lastSeenAt: nullable(dateTime),
    callsToday: int('Wywołania API od początku dnia'),
    errorsToday: int('Błędy API od początku dnia'),
  }),
  Dashboard: {
    ...obj({
      today: str('Dzisiejsza data serwera: wszystkie terminy liczone są względem niej', { format: 'date' }),
      since: { ...dateTime, description: 'Początek okna „Co się zmieniło”: koniec poprzedniej wizyty' },
      tasks: {
        ...arr(ref('Task')),
        description:
          'Do zrobienia: moje niezrobione po terminie albo z terminem w ciągu 7 dni oraz zadania w przeglądzie (moje albo z prowadzonych projektów); rosnąco po terminie',
      },
      days: { ...arr(ref('DashboardDay')), description: '7 dni od dziś, dla paska terminów' },
      proposals: {
        ...arr(ref('ChangeRequest')),
        description: 'Oczekujące propozycje agentów, które mogę rozpatrzyć (najstarsze pierwsze, do 20)',
      },
      mentions: { ...arr(ref('Notification')), description: 'Nieprzeczytane wzmianki i komentarze (do 10)' },
      changes: { ...arr(ref('DashboardChange')), description: 'Cudze zmiany od poprzedniej wizyty' },
      projects: {
        ...arr(ref('DashboardProject')),
        description: 'Aktywne projekty, które prowadzę albo w których jestem członkiem (do 8)',
      },
      agents: {
        ...nullable(arr(ref('DashboardAgent'))),
        description: 'Tylko dla administratorów; dla innych null',
      },
    }),
    description: 'Pulpit „Mój dzień”',
  },
  ProposalCount: obj({ pending: int('Oczekujące propozycje, które mogę rozpatrzyć') }),
  RejectProposal: input(rejectChangeRequestSchema),
  RevertResult: obj({
    objectType: str(undefined, { enum: [...DRAFT_OBJECTS] }),
    objectKey: nullable(str(undefined, { examples: ['WEB-12'] })),
    message: str('Komunikat dla człowieka, np. pominięte pola zmienione od tamtej pory'),
  }),
  SavedFilter: obj({
    id: uuid,
    name: str(),
    query: {
      ...obj(Object.fromEntries(FILTER_KEYS.map((k) => [k, str()])), []),
      additionalProperties: false,
      description: 'Parametry listy zadań (GET /tasks); tylko niepuste',
    },
    createdAt: dateTime,
  }),
  CreateSavedFilter: input(savedFilterSchema),
  UpdateLabel: input(updateLabelSchema),
  TrashItem: obj({
    type: str(undefined, { enum: [...TRASH_TYPES] }),
    id: uuid,
    key: nullable(str('Dla załącznika null')),
    title: str('Tytuł, nazwa projektu albo nazwa pliku'),
    deletedAt: dateTime,
    deletedBy: nullable(ref('PrincipalRef')),
    purgeAt: { ...dateTime, description: 'Po tym czasie obiekt zniknie z kosza na stałe' },
  }),
};

const proposalId = [pathParam('id', uuid)];

const paths: Record<string, Json> = {
  '/dashboard': {
    get: op('Pulpit „Mój dzień”', {
      operationId: 'getDashboard',
      tags: [tags.dash],
      description:
        'Jedno wywołanie po otwarciu ekranu: pilne zadania, propozycje do decyzji, wzmianki, zmiany od poprzedniej wizyty, projekty i (dla administratora) agenci. Wywołanie zapisuje wizytę: okno `since` przesuwa się po ponad 30 minutach przerwy.',
      responses: { ...ok(ref('Dashboard')), ...e401, ...e403 },
    }),
  },
  '/proposals/count': {
    get: op('Liczba oczekujących propozycji', {
      operationId: 'countProposals',
      tags: [tags.prop],
      description: 'Propozycje agentów, które ten człowiek może rozpatrzyć (plakietka w nawigacji).',
      responses: { ...ok(ref('ProposalCount')), ...e401, ...e403 },
    }),
  },
  '/proposals/{id}/accept': {
    parameters: proposalId,
    post: op('Zaakceptuj propozycję agenta', {
      operationId: 'acceptProposal',
      tags: [tags.prop],
      description:
        'Rozpatruje administrator, właściciel agenta albo lider projektu. Gdy zmiany nie da się zastosować, odpowiedź ma `status: failed` i `reason`.',
      responses: {
        ...ok(ref('ChangeRequest')),
        ...e401,
        ...e403,
        ...e404('Nie znaleziono propozycji'),
        ...e409('Propozycja została już rozpatrzona'),
      },
    }),
  },
  '/proposals/{id}/reject': {
    parameters: proposalId,
    post: op('Odrzuć propozycję agenta', {
      operationId: 'rejectProposal',
      tags: [tags.prop],
      requestBody: body('RejectProposal'),
      responses: {
        ...ok(ref('ChangeRequest')),
        ...e400,
        ...e401,
        ...e403,
        ...e404('Nie znaleziono propozycji'),
        ...e409('Propozycja została już rozpatrzona'),
      },
    }),
  },
  '/events/{seq}/revert': {
    parameters: [pathParam('seq', { type: 'integer' }, 'Numer zdarzenia (Event.seq)')],
    post: op('Cofnij zmianę agenta', {
      operationId: 'revertEvent',
      tags: [tags.ev],
      description:
        'Utworzony obiekt trafia do kosza, komentarz agenta jest usuwany, edycja wraca do poprzednich wartości pól niezmienionych od tamtej pory.',
      responses: {
        ...ok(ref('RevertResult')),
        '400': problem('Zmiana nie pochodzi od agenta albo jej nie można cofnąć'),
        ...e401,
        ...e403,
        ...e404('Nie znaleziono zdarzenia albo obiektu'),
        ...e409('Zmiana już cofnięta albo wszystkie pola zmieniono od tamtej pory'),
      },
    }),
  },
  '/saved-filters': {
    get: op('Moje zapisane filtry', {
      operationId: 'listSavedFilters',
      tags: [tags.filters],
      description: 'Prywatne filtry listy zadań, alfabetycznie.',
      responses: { ...ok(arr(ref('SavedFilter'))), ...e401, ...e403 },
    }),
    post: op('Zapisz filtr', {
      operationId: 'createSavedFilter',
      tags: [tags.filters],
      requestBody: body('CreateSavedFilter'),
      responses: {
        ...ok(ref('SavedFilter'), 'Utworzono', '201'),
        ...e400,
        ...e401,
        ...e403,
        ...e409('Filtr o tej nazwie już istnieje albo przekroczono limit 50 filtrów'),
      },
    }),
  },
  '/saved-filters/{id}': {
    parameters: [pathParam('id', uuid)],
    delete: op('Usuń zapisany filtr', {
      operationId: 'deleteSavedFilter',
      tags: [tags.filters],
      responses: { ...noContent, ...e401, ...e403, ...e404('Nie znaleziono filtra') },
    }),
  },
  '/labels/{id}': {
    parameters: [pathParam('id', uuid)],
    patch: op('Zmień etykietę', {
      operationId: 'updateLabel',
      tags: [tags.labels],
      description: 'Nazwa albo kolor; co najmniej jedno pole.',
      requestBody: body('UpdateLabel'),
      responses: {
        ...ok(ref('Label')),
        ...e400,
        ...e401,
        ...e403,
        ...e404('Nie znaleziono etykiety'),
        ...e409('Etykieta o tej nazwie już istnieje'),
      },
    }),
    delete: op('Usuń etykietę', {
      operationId: 'deleteLabel',
      tags: [tags.labels],
      description: 'Tylko administrator; etykieta znika ze wszystkich zadań.',
      responses: { ...noContent, ...e401, ...e403, ...e404('Nie znaleziono etykiety') },
    }),
  },
  '/trash': {
    get: op('Kosz', {
      operationId: 'listTrash',
      tags: [tags.trash],
      description: 'Obiekty usunięte w ciągu ostatnich 30 dni.',
      responses: { ...ok(arr(ref('TrashItem'))), ...e401, ...e403 },
    }),
  },
  '/trash/{type}/{id}/restore': {
    parameters: [pathParam('type', str(undefined, { enum: [...TRASH_TYPES] })), pathParam('id', uuid)],
    post: op('Przywróć z kosza', {
      operationId: 'restoreFromTrash',
      tags: [tags.trash],
      responses: {
        ...noContent,
        ...e401,
        ...e403,
        ...e404('Nie ma tego obiektu w koszu'),
        ...e409('Najpierw przywróć projekt, do którego należy ten obiekt'),
      },
    }),
  },
};

/** Kontrakt aplikacji (ADR-025). Praca: pulpit, decyzje o propozycjach, cofanie zmian, zapisane filtry, etykiety, kosz. */
export const workUi: UiPart = { schemas, paths };

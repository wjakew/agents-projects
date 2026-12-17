import {
  AGENT_ACTIONS,
  AGENT_RESOURCES,
  ARTIFACT_LIMITS,
  CHAT_CHANNEL_KINDS,
  CHAT_REACTIONS,
  CHAT_REF_TYPES,
  CHAT_SOURCES,
  createArtifactSchema,
  createChatChannelSchema,
  createChatMessageSchema,
  createCommentSchema,
  createDiagramSchema,
  createNoteSchema,
  createProjectSchema,
  createTaskSchema,
  createWebhookSchema,
  DIAGRAM_LIMITS,
  DUE_FILTERS,
  diagramDocSchema,
  diagramLayoutSchema,
  diagramOpsSchema,
  LABEL_COLORS,
  MAX_ATTACHMENT_BYTES,
  markNotificationsSchema,
  NOTIFICATION_TYPES,
  previewDiagramSchema,
  putDiagramDocSchema,
  TASK_PRIORITIES,
  TASK_STATUSES,
  updateArtifactSchema,
  updateChatChannelSchema,
  updateChatMessageSchema,
  updateDiagramSchema,
  updateNoteSchema,
  updateProjectSchema,
  updateTaskSchema,
  updateWebhookSchema,
  WEBHOOK_EVENT_TYPES,
} from '@ap/shared';
import { z } from 'zod';

/*
 * OpenAPI 3.1 dla API agentów. Schematy wejścia powstają z tych samych schematów Zod, które walidują
 * żądania (jedno źródło prawdy), schematy odpowiedzi opisują DTO z @ap/shared.
 */

export type Json = Record<string, unknown>;
export const input = (s: z.ZodType): Json => {
  const { $schema: _, ...rest } = z.toJSONSchema(s, { io: 'input', unrepresentable: 'any' }) as Json;
  return rest;
};
export const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
export const str = (description?: string, extra: Json = {}) => ({
  type: 'string',
  ...(description ? { description } : {}),
  ...extra,
});
export const nullable = (s: Json) => ({ anyOf: [s, { type: 'null' }] });
export const dateTime = str(undefined, { format: 'date-time' });
export const obj = (properties: Json, required = Object.keys(properties)) => ({
  type: 'object',
  properties,
  required,
});
export const arr = (items: Json) => ({ type: 'array', items });

const schemas: Record<string, Json> = {
  Problem: obj(
    {
      type: str(),
      title: str('Krótki opis kodu błędu'),
      status: { type: 'integer' },
      detail: str('Komunikat dla człowieka (po polsku)'),
      errors: arr(obj({ path: str('Pole, np. title albo scope.leadId'), message: str() })),
    },
    ['type', 'title', 'status'],
  ),
  PrincipalRef: obj({
    id: str(undefined, { format: 'uuid' }),
    name: str(),
    avatarColor: str(),
    kind: str('Człowiek albo agent', { enum: ['user', 'agent'] }),
  }),
  ProjectRef: obj({ key: str(undefined, { examples: ['WEB'] }), name: str() }),
  Attachment: obj({
    id: str(undefined, { format: 'uuid' }),
    fileName: str(),
    mime: str(),
    size: { type: 'integer' },
    isImage: { type: 'boolean' },
    url: str('Pobranie: GET z tym samym nagłówkiem Authorization'),
    uploadedBy: nullable(ref('PrincipalRef')),
    createdAt: dateTime,
  }),
  Project: obj({
    id: str(undefined, { format: 'uuid' }),
    key: str(undefined, { examples: ['WEB'] }),
    name: str(),
    description: str('Markdown'),
    status: str(undefined, { enum: ['active', 'archived'] }),
    lead: nullable(ref('PrincipalRef')),
    members: arr(ref('PrincipalRef')),
    stats: obj({
      tasks: { type: 'integer' },
      done: { type: 'integer' },
      notes: { type: 'integer' },
      files: { type: 'integer' },
    }),
    createdAt: dateTime,
    updatedAt: dateTime,
  }),
  Task: obj({
    id: str(undefined, { format: 'uuid' }),
    key: str('WEB-12 w projekcie, T-3 bez projektu', { examples: ['WEB-128'] }),
    title: str(),
    status: str(undefined, { enum: [...TASK_STATUSES] }),
    priority: str(undefined, { enum: [...TASK_PRIORITIES] }),
    assignee: nullable(ref('PrincipalRef')),
    project: nullable(ref('ProjectRef')),
    dueDate: nullable(str(undefined, { format: 'date' })),
    position: { type: 'number', description: 'Kolejność na tablicy (rosnąco)' },
    createdBy: nullable(ref('PrincipalRef')),
    createdAt: dateTime,
    updatedAt: dateTime,
    attachmentCount: { type: 'integer' },
    labels: arr(ref('Label')),
    parent: nullable(obj({ key: str(), title: str() })),
    subtasks: obj({ total: { type: 'integer' }, done: { type: 'integer' } }),
    comments: { type: 'integer', description: 'Liczba komentarzy' },
  }),
  TaskDetail: {
    allOf: [
      ref('Task'),
      obj({
        description: str('Markdown'),
        projectLeadId: nullable(str(undefined, { format: 'uuid' })),
        updatedBy: nullable(ref('PrincipalRef')),
        attachments: arr(ref('Attachment')),
        subtaskList: arr(ref('Task')),
        pendingProposals: { type: 'integer', description: 'Oczekujące propozycje agentów (tryb draft)' },
      }),
    ],
  },
  NoteListItem: obj({
    id: str(undefined, { format: 'uuid' }),
    key: str(undefined, { examples: ['N-8'] }),
    title: str(),
    excerpt: str('Początek treści bez znaczników markdown'),
    pinned: { type: 'boolean' },
    project: nullable(ref('ProjectRef')),
    updatedBy: nullable(ref('PrincipalRef')),
    updatedAt: dateTime,
  }),
  Note: obj({
    id: str(undefined, { format: 'uuid' }),
    key: str(undefined, { examples: ['N-8'] }),
    title: str(),
    body: str('Markdown'),
    pinned: { type: 'boolean' },
    project: nullable(ref('ProjectRef')),
    createdBy: nullable(ref('PrincipalRef')),
    updatedBy: nullable(ref('PrincipalRef')),
    createdAt: dateTime,
    updatedAt: dateTime,
    attachments: arr(ref('Attachment')),
    comments: { type: 'integer' },
    pendingProposals: { type: 'integer' },
  }),
  Label: obj({
    id: str(undefined, { format: 'uuid' }),
    name: str(undefined, { examples: ['release'] }),
    color: str(undefined, { enum: [...LABEL_COLORS] }),
  }),
  LabelWithCount: { allOf: [ref('Label'), obj({ tasks: { type: 'integer' } })] },
  Comment: obj({
    id: str(undefined, { format: 'uuid' }),
    body: str('Markdown'),
    author: nullable(ref('PrincipalRef')),
    mentions: arr(ref('PrincipalRef')),
    createdAt: dateTime,
    editedAt: nullable(dateTime),
  }),
  CreateComment: input(createCommentSchema),
  ChatChannel: obj({
    id: str(undefined, { format: 'uuid' }),
    slug: str('Adres kanału', { examples: ['ogolny', 'tablica'] }),
    name: str(),
    topic: str(),
    kind: str('wall = Tablica z postami, channel = kanał rozmów', { enum: [...CHAT_CHANNEL_KINDS] }),
    createdBy: nullable(ref('PrincipalRef')),
    createdAt: dateTime,
    archived: { type: 'boolean' },
    unread: { type: 'integer', description: 'Nieprzeczytane wiadomości główne innych osób' },
    mentions: { type: 'integer', description: 'Nieprzeczytane wzmianki o mnie' },
    lastMessageAt: nullable(dateTime),
    canManage: { type: 'boolean', description: 'Zmiana kanału i przypinanie (twórca albo administrator)' },
  }),
  ChatRef: obj({
    type: str(undefined, { enum: [...CHAT_REF_TYPES] }),
    key: str(undefined, { examples: ['WEB-12'] }),
    available: { type: 'boolean', description: 'false: obiekt w koszu albo poza zakresem (bez tytułu)' },
    title: nullable(str()),
    status: nullable(str(undefined, { enum: [...TASK_STATUSES] })),
    project: nullable(ref('ProjectRef')),
  }),
  ChatReaction: obj({
    code: str(undefined, { enum: [...CHAT_REACTIONS] }),
    count: { type: 'integer' },
    mine: { type: 'boolean' },
    by: arr(str()),
  }),
  ChatMessage: obj({
    id: str('UUIDv7, rośnie z czasem (kursor stron)', { format: 'uuid' }),
    channel: obj({ slug: str(), name: str(), kind: str(undefined, { enum: [...CHAT_CHANNEL_KINDS] }) }),
    parentId: nullable(str('Wiadomość główna wątku', { format: 'uuid' })),
    author: nullable(ref('PrincipalRef')),
    title: nullable(str('Tytuł posta na Tablicy')),
    body: str('Markdown; pusty dla usuniętej'),
    mentions: arr(ref('PrincipalRef')),
    refs: arr(ref('ChatRef')),
    reactions: arr(ref('ChatReaction')),
    replyCount: { type: 'integer' },
    lastReplyAt: nullable(dateTime),
    replyAuthors: arr(ref('PrincipalRef')),
    pinned: nullable(obj({ by: nullable(ref('PrincipalRef')), at: dateTime })),
    source: str(undefined, { enum: [...CHAT_SOURCES] }),
    createdAt: dateTime,
    editedAt: nullable(dateTime),
    deleted: { type: 'boolean' },
  }),
  ChatMessagePage: obj({
    items: arr(ref('ChatMessage')),
    hasMore: { type: 'boolean', description: 'Są kolejne wiadomości w kierunku zapytania' },
    lastReadAt: nullable(dateTime),
  }),
  ChatUnread: obj({ unread: { type: 'integer' }, mentions: { type: 'integer' } }),
  CreateChatChannel: input(createChatChannelSchema),
  UpdateChatChannel: input(updateChatChannelSchema),
  CreateChatMessage: input(createChatMessageSchema),
  UpdateChatMessage: input(updateChatMessageSchema),
  Notification: obj({
    id: str(undefined, { format: 'uuid' }),
    type: str(undefined, { enum: [...NOTIFICATION_TYPES] }),
    actor: nullable(ref('PrincipalRef')),
    objectType: str('task, note, project albo proposal'),
    objectKey: nullable(str()),
    title: str(),
    excerpt: str(),
    createdAt: dateTime,
    readAt: nullable(dateTime),
  }),
  NotificationPage: obj({ items: arr(ref('Notification')), unread: { type: 'integer' } }),
  MarkNotifications: input(markNotificationsSchema),
  SearchResult: obj({
    type: str(undefined, { enum: ['task', 'note', 'project', 'diagram'] }),
    key: str(),
    title: str(),
    subtitle: str(),
    project: nullable(ref('ProjectRef')),
  }),
  Revision: obj({
    id: { type: 'integer' },
    title: str(),
    content: str('Markdown; dla diagramu dokument JSON'),
    actor: nullable(ref('PrincipalRef')),
    createdAt: dateTime,
    eventSeq: nullable({ type: 'integer' }),
    current: { type: 'boolean' },
  }),
  ChangeRequest: obj({
    id: str(undefined, { format: 'uuid' }),
    agent: ref('PrincipalRef'),
    action: str(undefined, { enum: ['create', 'update', 'delete'] }),
    objectType: str(undefined, { enum: ['project', 'task', 'note', 'diagram'] }),
    objectKey: nullable(str()),
    project: nullable(ref('ProjectRef')),
    summary: str(),
    changes: arr(obj({ field: str(), label: str(), before: nullable(str()), after: nullable(str()) })),
    status: str(undefined, { enum: ['pending', 'accepted', 'rejected', 'failed'] }),
    stale: { type: 'boolean', description: 'Obiekt zmienił się od czasu propozycji' },
    decidedBy: nullable(ref('PrincipalRef')),
    decidedAt: nullable(dateTime),
    reason: nullable(str()),
    resultKey: nullable(str('Klucz utworzonego obiektu po akceptacji')),
    createdAt: dateTime,
  }),
  DiagramDoc: input(diagramDocSchema),
  Diagram: obj({
    id: str(undefined, { format: 'uuid' }),
    key: str(undefined, { examples: ['D-4'] }),
    title: str(),
    description: str(),
    pinned: { type: 'boolean' },
    project: nullable(ref('ProjectRef')),
    version: { type: 'integer', description: 'Rośnie przy każdej zmianie dokumentu; podaj jako baseVersion' },
    doc: ref('DiagramDoc'),
    refs: {
      type: 'object',
      description: 'Klucz zadania lub notatki wskazanej przez węzeł → aktualny tytuł i status',
      additionalProperties: obj(
        {
          type: str(undefined, { enum: ['task', 'note'] }),
          title: str(),
          status: str(),
        },
        ['type', 'title'],
      ),
    },
    createdBy: nullable(ref('PrincipalRef')),
    updatedBy: nullable(ref('PrincipalRef')),
    createdAt: dateTime,
    updatedAt: dateTime,
    pendingProposals: { type: 'integer' },
  }),
  DiagramWrite: {
    allOf: [
      ref('Diagram'),
      obj({
        changes: obj({
          nodes: obj({ added: arr(str()), changed: arr(str()), removed: arr(str()) }),
          edges: obj({ added: arr(str()), changed: arr(str()), removed: arr(str()) }),
        }),
        warnings: arr(str('Np. pominięte konstrukcje Mermaid')),
      }),
    ],
  },
  DiagramListItem: obj({
    id: str(undefined, { format: 'uuid' }),
    key: str(),
    title: str(),
    pinned: { type: 'boolean' },
    project: nullable(ref('ProjectRef')),
    version: { type: 'integer' },
    nodeCount: { type: 'integer' },
    edgeCount: { type: 'integer' },
    createdBy: nullable(ref('PrincipalRef')),
    updatedBy: nullable(ref('PrincipalRef')),
    updatedAt: dateTime,
  }),
  CreateArtifact: input(createArtifactSchema),
  UpdateArtifact: input(updateArtifactSchema),
  ArtifactListItem: obj({
    id: str(undefined, { format: 'uuid' }),
    key: str(undefined, { examples: ['A-5'] }),
    title: str(),
    description: str('Markdown'),
    project: nullable(ref('ProjectRef')),
    task: nullable(obj({ key: str(), title: str() })),
    version: { type: 'integer' },
    size: { type: 'integer', description: 'Rozmiar HTML bieżącej wersji (bajty)' },
    createdBy: nullable(ref('PrincipalRef')),
    updatedBy: nullable(ref('PrincipalRef')),
    createdAt: dateTime,
    updatedAt: dateTime,
  }),
  Artifact: {
    allOf: [
      ref('ArtifactListItem'),
      obj(
        {
          versions: arr(
            obj({
              version: { type: 'integer' },
              size: { type: 'integer' },
              createdBy: nullable(ref('PrincipalRef')),
              createdAt: dateTime,
            }),
          ),
          rawUrl: str('Ścieżka do HTML w piaskownicy'),
          canEdit: { type: 'boolean' },
          canDelete: { type: 'boolean' },
          html: str('Tylko z includeHtml=1'),
        },
        ['versions', 'rawUrl', 'canEdit', 'canDelete'],
      ),
    ],
  },
  PermissionsReport: obj(
    {
      kind: str(undefined, { enum: ['agent', 'user'] }),
      id: str(undefined, { format: 'uuid' }),
      name: str(),
      role: nullable(str(undefined, { enum: ['admin', 'member', 'viewer'] })),
      permissions: {
        type: 'object',
        description: 'Macierz zasób → akcje',
        additionalProperties: arr(str(undefined, { enum: [...AGENT_ACTIONS] })),
      },
      scope: nullable({ type: 'object' }),
      mode: nullable(str(undefined, { enum: ['full', 'draft'] })),
      limits: nullable(obj({ requestsPerMinute: { type: 'integer' }, writesPerMinute: { type: 'integer' } })),
      key: nullable(obj({ prefix: str(), expiresAt: nullable(dateTime) })),
      webhooks: nullable(ref('AgentWebhooksInfo')),
      summary: str(),
      capabilities: arr(
        obj({
          id: str(),
          kind: str(undefined, { enum: ['rest', 'mcp'] }),
          call: str(),
          resource: nullable(str()),
          action: nullable(str()),
          summary: str(),
          allowed: { type: 'boolean' },
        }),
      ),
      check: nullable(
        obj({
          resource: str(),
          action: str(),
          allowed: { type: 'boolean' },
          inScope: nullable({ type: 'boolean' }),
          reason: str(),
        }),
      ),
    },
    ['kind', 'id', 'name', 'permissions', 'summary', 'capabilities', 'check'],
  ),
  AgentHealth: obj({
    status: str(undefined, { enum: ['ok', 'degraded'] }),
    version: str(),
    time: dateTime,
    checks: obj({ database: { type: 'boolean' }, redis: { type: 'boolean' } }),
    auth: obj(
      {
        kind: str(undefined, { enum: ['agent', 'user'] }),
        id: str(),
        name: str(),
        keyPrefix: nullable(str()),
        keyExpiresAt: nullable(dateTime),
        keyExpiresInDays: nullable({ type: 'integer' }),
        mode: nullable(str()),
      },
      ['kind', 'id', 'name'],
    ),
    skillVersion: nullable(
      str('Aktualna wersja skilla agenta (porównaj z plikiem VERSION); null dla człowieka'),
    ),
    warnings: arr(str()),
  }),
  AgentActivity: obj({
    me: obj({
      id: str(undefined, { format: 'uuid' }),
      name: str(),
      kind: str(undefined, { enum: ['user', 'agent'] }),
      mode: nullable(str(undefined, { enum: ['full', 'draft'] })),
    }),
    cursor: nullable({ type: 'integer' }),
    nextCursor: { type: 'integer', description: 'Podaj jako ?after= w kolejnym wywołaniu' },
    summary: obj(
      Object.fromEntries(
        [
          'unreadNotifications',
          'unreadMentions',
          'assignedOpen',
          'overdue',
          'inReview',
          'pendingProposals',
          'decidedProposals',
          'relatedChanges',
        ].map((k) => [k, { type: 'integer' }]),
      ),
    ),
    mentions: arr(ref('Notification')),
    notifications: arr(ref('Notification')),
    tasks: arr({ allOf: [ref('Task'), obj({ overdue: { type: 'boolean' } })] }),
    reviews: arr(ref('Task')),
    changes: arr(ref('Event')),
    proposals: obj({ pending: arr(ref('ChangeRequest')), decided: arr(ref('ChangeRequest')) }),
    nextActions: arr(
      obj({
        kind: str(undefined, {
          enum: [
            'reply_mention',
            'reply_comment',
            'overdue_task',
            'start_task',
            'review_task',
            'proposal_rejected',
            'mark_read',
          ],
        }),
        objectType: nullable(str()),
        objectKey: nullable(str()),
        title: str(),
        call: str('Wywołanie REST, które wykonuje krok'),
        notificationId: nullable(str(undefined, { format: 'uuid' })),
      }),
    ),
  }),
  SkillVersion: obj({
    latest: str('Aktualna wersja skilla: <wersja aplikacji>+<skrót>, np. 1.0.0+3f9a1c0b2e'),
    appVersion: str(),
    current: nullable(str()),
    upToDate: { type: 'boolean' },
    reason: nullable(
      str('app_updated, agent_changed albo unknown_version', {
        enum: ['app_updated', 'agent_changed', 'unknown_version'],
      }),
    ),
    bundleUrl: str(),
  }),
  SkillBundle: obj({
    version: str(),
    appVersion: str(),
    dir: str('Katalog skilla, np. agents-project'),
    files: arr(obj({ path: str('Ścieżka względem katalogu nadrzędnego skilla'), content: str() })),
    keep: arr(str('Pliki lokalne, których nie nadpisujesz (sekrety)')),
  }),
  PrincipalSearchItem: {
    allOf: [
      ref('PrincipalRef'),
      obj({ mention: str('Gotowa @wzmianka, np. @Anna Nowak'), assignable: { type: 'boolean' } }),
    ],
  },
  CreateDiagram: input(createDiagramSchema),
  UpdateDiagram: input(updateDiagramSchema),
  PutDiagramDoc: input(putDiagramDocSchema),
  DiagramOps: input(diagramOpsSchema),
  DiagramLayout: input(diagramLayoutSchema),
  PreviewDiagram: input(previewDiagramSchema),
  DiagramPreview: obj({
    svg: str('Dokument SVG'),
    nodes: { type: 'integer' },
    edges: { type: 'integer' },
    warnings: arr(str()),
  }),
  DiagramProposalPreview: obj({
    svg: str('SVG stanu po zmianie; obrysy: zielony dodane, bursztynowy zmienione, czerwony usunięte'),
    changes: obj({
      nodes: obj({ added: arr(str()), changed: arr(str()), removed: arr(str()) }),
      edges: obj({ added: arr(str()), changed: arr(str()), removed: arr(str()) }),
    }),
    summary: str('Np. „dodano 2 węzły, zmieniono 1 połączenie”'),
    baseVersion: nullable({ type: 'integer' }),
    currentVersion: nullable({ type: 'integer' }),
    error: nullable(str('Propozycji nie da się zastosować na bieżącej wersji')),
  }),
  Proposed: obj({
    proposed: { type: 'boolean', const: true },
    changeRequest: ref('ChangeRequest'),
    message: str(),
  }),
  Event: obj({
    seq: { type: 'integer', description: 'Rosnący numer zdarzenia: kursor' },
    type: str('np. task.created, task.status_changed, task.assigned, note.updated, attachment.added'),
    at: dateTime,
    actor: nullable(ref('PrincipalRef')),
    objectType: str(undefined, { enum: ['project', 'task', 'note', 'diagram', 'artifact'] }),
    objectId: str(),
    objectKey: nullable(str(undefined, { examples: ['WEB-12'] })),
    project: nullable(ref('ProjectRef')),
    data: { type: 'object', description: 'Szczegóły zmiany, np. status: ["todo", "done"]' },
  }),
  EventPage: obj({
    items: arr(ref('Event')),
    nextCursor: { type: 'integer', description: 'Podaj jako ?after= w następnym wywołaniu' },
  }),
  EventHeatmap: obj({
    from: str('Pierwszy dzień (poniedziałek), YYYY-MM-DD', { format: 'date' }),
    to: str('Ostatni dzień (dziś w strefie tz), YYYY-MM-DD', { format: 'date' }),
    tz: str(undefined, { examples: ['Europe/Warsaw'] }),
    days: arr(
      obj({
        date: str(undefined, { format: 'date' }),
        count: { type: 'integer', description: 'Wszystkie zmiany tego dnia' },
        agents: { type: 'integer', description: 'W tym zmiany agentów' },
      }),
    ),
    total: { type: 'integer' },
    max: { type: 'integer', description: 'Największa liczba zmian jednego dnia' },
  }),
  Permissions: obj(
    Object.fromEntries(AGENT_RESOURCES.map((r) => [r, arr(str(undefined, { enum: [...AGENT_ACTIONS] }))])),
    // chat doszedł po wydaniu aplikacji iOS 1.0: opcjonalny, żeby jej klient czytał odpowiedzi starszych serwerów.
    AGENT_RESOURCES.filter((r) => r !== 'chat'),
  ),
  WhoAmI: obj(
    {
      kind: str(undefined, { enum: ['agent', 'user'] }),
      id: str(undefined, { format: 'uuid' }),
      name: str(),
      description: str(),
      permissions: ref('Permissions'),
      scope: obj({
        mode: str('all: wszystko; projects: wybrane projekty; lead: projekty lidera', {
          enum: ['all', 'projects', 'lead'],
        }),
        projects: arr(ref('ProjectRef')),
        lead: nullable(ref('PrincipalRef')),
        standalone: { type: 'boolean', description: 'Dostęp do zadań i notatek bez projektu' },
      }),
      mode: str('full: zapis od razu; draft: zmiany jako propozycje do akceptacji', {
        enum: ['full', 'draft'],
      }),
      key: obj({ prefix: str(), expiresAt: nullable(dateTime) }),
      webhooks: ref('AgentWebhooksInfo'),
    },
    ['kind', 'id', 'name'],
  ),
  AgentWebhooksInfo: obj({
    selfManaged: {
      type: 'boolean',
      description:
        'Agent sam zakłada i zmienia webhooki; false: robi to tylko administrator (403 przy zmianach)',
    },
    max: { type: 'integer' },
    used: { type: 'integer' },
    inactive: { type: 'integer', description: 'Webhooki wyłączone ręcznie albo po serii porażek' },
  }),
  CreateProject: input(createProjectSchema),
  UpdateProject: input(updateProjectSchema),
  CreateTask: input(createTaskSchema),
  UpdateTask: input(updateTaskSchema),
  CreateNote: input(createNoteSchema),
  UpdateNote: input(updateNoteSchema),
  CreateWebhook: input(createWebhookSchema.omit({ agentId: true })),
  UpdateWebhook: input(updateWebhookSchema),
  Webhook: obj({
    id: str(undefined, { format: 'uuid' }),
    agentId: str(undefined, { format: 'uuid' }),
    url: str(undefined, { format: 'uri' }),
    description: str(),
    eventTypes: arr(
      str(
        'Pusta lista: wszystkie zdarzenia z dziennika. Powiadomienia agenta (notification.*) trzeba wskazać jawnie.',
        { enum: [...WEBHOOK_EVENT_TYPES] },
      ),
    ),
    projects: arr(ref('ProjectRef')),
    includeOwn: { type: 'boolean', description: 'Czy wysyłać też zmiany zrobione przez tego agenta' },
    active: { type: 'boolean' },
    disabledReason: nullable(str()),
    createdAt: dateTime,
    lastDelivery: nullable(
      obj({
        status: str(undefined, { enum: ['pending', 'succeeded', 'failed'] }),
        at: dateTime,
        responseStatus: nullable({ type: 'integer' }),
      }),
    ),
  }),
  CreatedWebhook: obj({
    webhook: ref('Webhook'),
    secret: str('Sekret podpisu whsec_…, pokazywany tylko teraz'),
  }),
  WebhookPayload: obj({
    id: str('Identyfikator dostarczenia (także nagłówek X-AP-Delivery): deduplikuj po nim', {
      format: 'uuid',
    }),
    type: str('Typ zdarzenia (np. task.status_changed), notification.<typ> albo ping'),
    createdAt: dateTime,
    webhookId: str(undefined, { format: 'uuid' }),
    event: nullable(ref('Event')),
    notification: nullable(ref('Notification')),
  }),
  WebhookDelivery: obj({
    id: str('Także nagłówek X-AP-Delivery', { format: 'uuid' }),
    eventSeq: nullable({ type: 'integer' }),
    eventType: str(),
    objectKey: nullable(str()),
    status: str(undefined, { enum: ['pending', 'succeeded', 'failed'] }),
    attempts: { type: 'integer' },
    responseStatus: nullable({ type: 'integer' }),
    error: nullable(str()),
    durationMs: nullable({ type: 'integer' }),
    createdAt: dateTime,
    lastAttemptAt: nullable(dateTime),
    nextAttemptAt: nullable(dateTime),
    deliveredAt: nullable(dateTime),
  }),
};

export const problem = (description: string) => ({
  description,
  content: { 'application/problem+json': { schema: ref('Problem') } },
});
const errors = {
  '400': problem('Błąd walidacji (errors: lista pól)'),
  '401': problem('Brak, nieprawidłowy, wygasły lub odwołany klucz'),
  '403': problem('Brak uprawnienia w macierzy agenta'),
  '404': problem('Nie istnieje albo jest poza zakresem agenta'),
  '429': problem('Przekroczony limit żądań klucza'),
};
export const ok = (schema: Json, description = 'OK', status = '200') => ({
  [status]: { description, content: { 'application/json': { schema } } },
});
/** Agent w trybie draft: zapis staje się propozycją do akceptacji (202). */
const proposed = {
  '202': {
    description: 'Agent w trybie draft: propozycja czeka na akceptację człowieka',
    content: { 'application/json': { schema: ref('Proposed') } },
  },
};
export const body = (name: string) => ({
  required: true,
  content: { 'application/json': { schema: ref(name) } },
});
const keyParam = (name: string, example: string) => ({
  name,
  in: 'path',
  required: true,
  schema: { type: 'string' },
  example,
});
export const q = (name: string, description: string, schema: Json = { type: 'string' }) => ({
  name,
  in: 'query',
  required: false,
  description,
  schema,
});
export const idem = { $ref: '#/components/parameters/IdempotencyKey' };
const scope = (s: string) => `Uprawnienie: \`${s}\``;
export const op = (summary: string, extra: Json) => ({ summary, ...extra });

export function buildOpenApi(limits = { read: 120, write: 30 }, serverUrl = '/api/v1') {
  return {
    openapi: '3.1.0',
    info: {
      title: 'Agents Project API',
      version: '1.0.0',
      description: [
        'REST API dla agentów AI (np. Hermes) i skryptów. Każde wywołanie wymaga nagłówka',
        '`Authorization: Bearer ap_live_…` z kluczem wystawionym przez administratora w panelu',
        '**Agenci i klucze API**.',
        '',
        '- Uprawnienia: macierz typ obiektu × akcja (`projects.read`, `tasks.create`…). Brak uprawnienia: **403**.',
        '- Zakres: wszystkie projekty, wybrane projekty albo projekty danego lidera, opcjonalnie obiekty',
        '  bez projektu. Obiekty spoza zakresu nie istnieją dla agenta: **404**.',
        '- Zacznij od `GET /health/agent` (stan usługi i klucza) oraz `GET /me/permissions` (uprawnienia,',
        '  zakres i lista możliwości; `?check=tasks:update&object=WEB-12` sprawdza konkretną akcję).',
        '- Aktywna praca: `GET /me/activity?after=<kursor>` (wzmianki, przypisane zadania, przeglądy, zmiany przy',
        '  Twoich obiektach, propozycje i `nextActions`) na starcie sesji i co kilka minut.',
        '- Osoby do przypisania i @wzmianek: `GET /principals/search?q=…`.',
        '- Artefakty: raporty HTML (`POST /artifacts`), widoczne dla wszystkich użytkowników.',
        '- Zmiany zrobione przez ludzi: webhooki (`POST /webhooks`), strumień `GET /stream` (SSE)',
        '  albo odpytywanie `GET /events?after=<kursor>`.',
        '- Serwer MCP (Streamable HTTP): `POST /api/v1/mcp` z tym samym kluczem; narzędzia odpowiadają uprawnieniom.',
        '- Komentarze z @wzmiankami (`@Imię Nazwisko`) i powiadomienia: `GET /notifications`.',
        '- Czat i Tablica (`chat.*`): kanały rozmów ludzi i agentów, `@wzmianki` i odnośniki `#WEB-12`.',
        '- Tryb draft: zapisy agenta w tym trybie zwracają **202** z propozycją (`proposed: true`), którą akceptuje człowiek.',
        '- Ponowienia: nagłówek `Idempotency-Key` przy POST/PATCH/DELETE (24 h, per agent).',
        `- Limity per klucz: ${limits.read} żądań i ${limits.write} zapisów na minutę (429 po przekroczeniu).`,
        '- Błędy: `application/problem+json` (RFC 9457), komunikaty po polsku.',
      ].join('\n'),
    },
    servers: [{ url: serverUrl }],
    security: [{ apiKey: [] }],
    tags: [
      { name: 'Tożsamość' },
      { name: 'Projekty' },
      { name: 'Zadania' },
      { name: 'Notatki' },
      { name: 'Diagramy' },
      { name: 'Artefakty' },
      { name: 'Pliki' },
      { name: 'Zdarzenia' },
      { name: 'Osoby' },
      { name: 'Webhooki' },
      { name: 'Komentarze' },
      { name: 'Powiadomienia' },
      { name: 'Wyszukiwanie' },
      { name: 'Historia' },
      { name: 'Propozycje' },
      { name: 'Czat' },
    ],
    components: {
      securitySchemes: {
        apiKey: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'ap_live_…',
          description: 'Klucz API agenta',
        },
      },
      parameters: {
        IdempotencyKey: {
          name: 'Idempotency-Key',
          in: 'header',
          required: false,
          description:
            'Dowolny unikalny ciąg (1–255 znaków ASCII). Ponowione żądanie z tym samym kluczem i treścią zwraca zapamiętaną odpowiedź z nagłówkiem Idempotent-Replayed: true.',
          schema: { type: 'string', maxLength: 255 },
        },
      },
      schemas,
    },
    paths: {
      '/me': {
        get: op('Kim jestem i co mogę', {
          tags: ['Tożsamość'],
          responses: { ...ok(ref('WhoAmI')), ...errors },
        }),
      },
      '/me/permissions': {
        get: op('Moje uprawnienia, zakres, limity i możliwości', {
          tags: ['Tożsamość'],
          description:
            'Pełna macierz uprawnień i lista wywołań REST/MCP z flagą `allowed`. `check=zasób:akcja` (np. `tasks:update`) sprawdza akcję, a z `object=WEB-12` także to, czy obiekt jest w zakresie (artefakty: czy jesteś autorem).',
          parameters: [
            q('check', 'zasób:akcja, np. tasks:update, artifacts:create'),
            q('object', 'Klucz obiektu: WEB, WEB-12, T-3, N-8, D-4, A-5'),
          ],
          responses: { ...ok(ref('PermissionsReport')), ...errors },
        }),
      },
      '/me/activity': {
        get: op('Moja skrzynka: wzmianki, zadania, zmiany i następne kroki', {
          tags: ['Tożsamość'],
          description:
            'Jedno wywołanie do aktywnej pracy agenta: nieprzeczytane @wzmianki i inne powiadomienia, otwarte zadania przypisane do Ciebie (`overdue`), zadania do przeglądu, cudze zmiany przy Twoich obiektach od kursora, Twoje propozycje (tryb draft) i `nextActions`. Sekcje respektują uprawnienia i zakres. Bez `after` zmiany z ostatniej doby. Tylko odczyt: powiadomienia oznaczasz przez `POST /notifications/read`.',
          parameters: [
            q('after', 'Kursor: nextCursor z poprzedniej odpowiedzi', { type: 'integer', minimum: 0 }),
            q('limit', '1–100, domyślnie 50', { type: 'integer', minimum: 1, maximum: 100 }),
            q('include', 'Sekcje po przecinku: mentions,notifications,tasks,reviews,changes,proposals'),
          ],
          responses: { ...ok(ref('AgentActivity')), ...errors },
        }),
      },
      '/me/skill': {
        get: op('Skill agenta (markdown)', {
          tags: ['Tożsamość'],
          description:
            'Aktualne instrukcje pracy z systemem wygenerowane dla Twoich uprawnień (SKILL.md, uprawnienia, artefakty).',
          responses: {
            '200': { description: 'OK', content: { 'text/markdown': { schema: str() } } },
            ...errors,
          },
        }),
      },
      '/me/skill/version': {
        get: op('Czy skill agenta jest aktualny', {
          tags: ['Tożsamość'],
          description:
            'Skill jest przypięty do wersji aplikacji: wersja to <wersja aplikacji>+<skrót uprawnień, zakresu i trybu>. Podaj current (zawartość pliku VERSION); przy upToDate: false pobierz /me/skill/bundle. Tylko dla agentów.',
          parameters: [q('current', 'Wersja lokalnego skilla, np. 1.0.0+3f9a1c0b2e')],
          responses: { ...ok(ref('SkillVersion')), ...errors },
        }),
      },
      '/me/skill/bundle': {
        get: op('Pliki aktualnego skilla', {
          tags: ['Tożsamość'],
          description:
            'Pliki skilla (path, content) do nadpisania lokalnej kopii. Bez .env i START_PROMPT.md, bo zawierają klucz. Tylko dla agentów.',
          responses: { ...ok(ref('SkillBundle')), ...errors },
        }),
      },
      '/health/agent': {
        get: op('Stan usługi z perspektywy agenta', {
          tags: ['Tożsamość'],
          description:
            'Baza i Redis, wersja, ważność klucza i ostrzeżenia (klucz wygasa za < 7 dni, tryb draft, brak uprawnień). 503, gdy usługa działa częściowo.',
          responses: {
            ...ok(ref('AgentHealth')),
            ...errors,
            '503': {
              description: 'Usługa działa częściowo',
              content: { 'application/problem+json': { schema: ref('Problem') } },
            },
          },
        }),
      },
      '/artifacts': {
        get: op('Lista artefaktów', {
          tags: ['Artefakty'],
          description: scope('artifacts.read'),
          parameters: [
            q('q', 'Szukaj w tytule, opisie i kluczu'),
            q('project', 'Klucz projektu albo `none`'),
            q('task', 'Klucz zadania'),
            q('author', 'id autora (człowiek albo agent)'),
            q('limit', 'Domyślnie 100, najwyżej 200', { type: 'integer' }),
          ],
          responses: { ...ok(arr(ref('ArtifactListItem'))), ...errors },
        }),
        post: op('Utwórz artefakt HTML', {
          tags: ['Artefakty'],
          description: `${scope('artifacts.create')}. Samodzielna strona HTML (do ${ARTIFACT_LIMITS.bytes / 1024 / 1024} MB) wyświetlana w piaskownicy: style, skrypty i obrazy inline (\`data:\`), bez zasobów z sieci i bez \`fetch\`. Widzą ją wszyscy użytkownicy. Tryb draft nie dotyczy artefaktów.`,
          parameters: [idem],
          requestBody: body('CreateArtifact'),
          responses: { ...ok(ref('Artifact'), 'Utworzono', '201'), ...errors },
        }),
      },
      '/artifacts/{key}': {
        parameters: [keyParam('key', 'A-5')],
        get: op('Artefakt z listą wersji', {
          tags: ['Artefakty'],
          description: scope('artifacts.read'),
          parameters: [
            q('includeHtml', '1 = dołącz HTML', { type: 'string', enum: ['0', '1'] }),
            q('version', 'Wersja HTML dla includeHtml', { type: 'integer' }),
          ],
          responses: { ...ok(ref('Artifact')), ...errors },
        }),
        patch: op('Nowa wersja HTML albo zmiana tytułu, opisu, zadania', {
          tags: ['Artefakty'],
          description: `${scope('artifacts.update')}. Tylko autor (albo administrator). Nowy \`html\` tworzy kolejną wersję; \`baseVersion\` chroni przed nadpisaniem (409).`,
          parameters: [idem],
          requestBody: body('UpdateArtifact'),
          responses: { ...ok(ref('Artifact')), ...errors, '409': problem('Ktoś zapisał nowszą wersję') },
        }),
        delete: op('Przenieś artefakt do kosza (30 dni)', {
          tags: ['Artefakty'],
          description: scope('artifacts.delete'),
          parameters: [idem],
          responses: { '204': { description: 'Przeniesiono do kosza' }, ...errors },
        }),
      },
      '/artifacts/{key}/raw': {
        parameters: [keyParam('key', 'A-5')],
        get: op('HTML artefaktu', {
          tags: ['Artefakty'],
          description: `${scope('artifacts.read')}. Odpowiedź ma CSP \`sandbox allow-scripts\` i \`connect-src 'none'\`. \`download=1\` zwraca plik do pobrania.`,
          parameters: [
            q('version', 'Wersja (domyślnie bieżąca)', { type: 'integer' }),
            q('download', '1 = pobierz jako plik', { type: 'string', enum: ['0', '1'] }),
          ],
          responses: {
            '200': { description: 'OK', content: { 'text/html': { schema: str() } } },
            ...errors,
          },
        }),
      },
      '/projects': {
        get: op('Lista projektów w zakresie', {
          tags: ['Projekty'],
          description: scope('projects.read'),
          parameters: [q('status', 'active | archived | all (domyślnie wszystkie)')],
          responses: { ...ok(arr(ref('Project'))), ...errors },
        }),
        post: op('Załóż projekt', {
          tags: ['Projekty'],
          description: `${scope('projects.create')}. Agent z listą projektów dostaje dostęp do założonego projektu; agent z zakresem lidera zakłada projekty temu liderowi.`,
          parameters: [idem],
          requestBody: body('CreateProject'),
          responses: {
            ...proposed,
            ...ok(ref('Project'), 'Utworzono', '201'),
            ...errors,
            '409': problem('Klucz zajęty'),
          },
        }),
      },
      '/projects/{key}': {
        parameters: [keyParam('key', 'WEB')],
        get: op('Projekt', {
          tags: ['Projekty'],
          description: scope('projects.read'),
          responses: { ...ok(ref('Project')), ...errors },
        }),
        patch: op('Zmień nazwę, opis, lidera, członków lub status', {
          tags: ['Projekty'],
          description: scope('projects.update'),
          parameters: [idem],
          requestBody: body('UpdateProject'),
          responses: { ...proposed, ...ok(ref('Project')), ...errors },
        }),
        delete: op('Przenieś projekt do kosza (30 dni)', {
          tags: ['Projekty'],
          description: scope('projects.delete'),
          parameters: [idem],
          responses: { ...proposed, '204': { description: 'Przeniesiono do kosza' }, ...errors },
        }),
      },
      '/projects/{key}/attachments': {
        parameters: [keyParam('key', 'WEB')],
        get: op('Pliki projektu', {
          tags: ['Pliki'],
          description: `${scope('projects.read')} i ${scope('files.read')}`,
          responses: { ...ok(arr(ref('Attachment'))), ...errors },
        }),
      },
      '/tasks': {
        get: op('Lista zadań', {
          tags: ['Zadania'],
          description: `${scope('tasks.read')}. Z filtrem projektu sortowanie jak na tablicy, bez niego od ostatnio zmienionych.`,
          parameters: [
            q('project', 'Klucz projektu albo `none` (zadania bez projektu)'),
            q('assignee', 'UUID osoby, `me` albo `none`'),
            q('status', 'Status', { type: 'string', enum: [...TASK_STATUSES] }),
            q('q', 'Szukaj w tytule i kluczu'),
            q('label', 'Nazwa etykiety'),
            q('due', 'Termin: po terminie, w ciągu 7 dni albo bez terminu', {
              type: 'string',
              enum: [...DUE_FILTERS],
            }),
            q('parent', 'Klucz zadania: tylko jego podzadania'),
          ],
          responses: { ...ok(arr(ref('Task'))), ...errors },
        }),
        post: op('Utwórz zadanie (z projektem lub bez)', {
          tags: ['Zadania'],
          description: scope('tasks.create'),
          parameters: [idem],
          requestBody: body('CreateTask'),
          responses: { ...proposed, ...ok(ref('TaskDetail'), 'Utworzono', '201'), ...errors },
        }),
      },
      '/tasks/{key}': {
        parameters: [keyParam('key', 'WEB-12')],
        get: op('Zadanie ze szczegółami i załącznikami', {
          tags: ['Zadania'],
          description: scope('tasks.read'),
          responses: { ...ok(ref('TaskDetail')), ...errors },
        }),
        patch: op('Zmień status, osobę, priorytet, termin, opis', {
          tags: ['Zadania'],
          description: scope('tasks.update'),
          parameters: [idem],
          requestBody: body('UpdateTask'),
          responses: { ...proposed, ...ok(ref('TaskDetail')), ...errors },
        }),
        delete: op('Przenieś zadanie do kosza (30 dni)', {
          tags: ['Zadania'],
          description: scope('tasks.delete'),
          parameters: [idem],
          responses: { ...proposed, '204': { description: 'Przeniesiono do kosza' }, ...errors },
        }),
      },
      '/notes': {
        get: op('Lista notatek', {
          tags: ['Notatki'],
          description: scope('notes.read'),
          parameters: [q('project', 'Klucz projektu albo `none`'), q('q', 'Szukaj w tytule i treści')],
          responses: { ...ok(arr(ref('NoteListItem'))), ...errors },
        }),
        post: op('Dodaj notatkę', {
          tags: ['Notatki'],
          description: scope('notes.create'),
          parameters: [idem],
          requestBody: body('CreateNote'),
          responses: { ...proposed, ...ok(ref('Note'), 'Utworzono', '201'), ...errors },
        }),
      },
      '/notes/{key}': {
        parameters: [keyParam('key', 'N-8')],
        get: op('Notatka', {
          tags: ['Notatki'],
          description: scope('notes.read'),
          responses: { ...ok(ref('Note')), ...errors },
        }),
        patch: op('Edytuj notatkę', {
          tags: ['Notatki'],
          description: scope('notes.update'),
          parameters: [idem],
          requestBody: body('UpdateNote'),
          responses: { ...proposed, ...ok(ref('Note')), ...errors },
        }),
        delete: op('Przenieś notatkę do kosza (30 dni)', {
          tags: ['Notatki'],
          description: scope('notes.delete'),
          parameters: [idem],
          responses: { ...proposed, '204': { description: 'Przeniesiono do kosza' }, ...errors },
        }),
      },
      '/diagrams': {
        get: op('Lista diagramów', {
          tags: ['Diagramy'],
          description: scope('diagrams.read'),
          parameters: [
            q('project', 'Klucz projektu albo `none`'),
            q('q', 'Szukaj w tytule, etykietach i kluczu'),
          ],
          responses: { ...ok(arr(ref('DiagramListItem'))), ...errors },
        }),
        post: op('Utwórz diagram z kodu Mermaid, dokumentu JSON albo pusty', {
          tags: ['Diagramy'],
          description: `${scope('diagrams.create')}. Podaj \`mermaid\` (flowchart: kształty, etykiety krawędzi, subgraph jako ramka; dyrektywy \`%% task: id WEB-12\`, \`%% note: id N-3\`, \`%% shape: id note\`, \`%% color: id blue\`) albo \`doc\` z węzłami i krawędziami. Pozycji nie trzeba podawać: serwer układa diagram (ELK). Nieobsługiwane konstrukcje Mermaid trafiają do \`warnings\`. Limity: ${DIAGRAM_LIMITS.nodes} węzłów, ${DIAGRAM_LIMITS.edges} połączeń, ${DIAGRAM_LIMITS.bytes / 1024} KB.`,
          parameters: [idem],
          requestBody: body('CreateDiagram'),
          responses: { ...proposed, ...ok(ref('DiagramWrite'), 'Utworzono', '201'), ...errors },
        }),
      },
      '/diagrams/preview': {
        post: op('Podgląd bez zapisu: układ i SVG dla Mermaid lub dokumentu', {
          tags: ['Diagramy'],
          description: `${scope('diagrams.read')}. Nic nie zapisuje; pozwala sprawdzić kod Mermaid przed utworzeniem diagramu.`,
          requestBody: body('PreviewDiagram'),
          responses: { ...ok(ref('DiagramPreview')), ...errors },
        }),
      },
      '/diagrams/{key}': {
        parameters: [keyParam('key', 'D-4')],
        get: op('Diagram jako JSON, Mermaid albo SVG', {
          tags: ['Diagramy'],
          description: `${scope('diagrams.read')}. \`format=mermaid\` zwraca text/plain (najmniej tokenów), \`format=svg\` obraz do podglądu.`,
          parameters: [
            q('format', 'json (domyślnie), mermaid albo svg', {
              type: 'string',
              enum: ['json', 'mermaid', 'svg'],
            }),
            q('theme', 'Kolory SVG: light (domyślnie) albo dark', {
              type: 'string',
              enum: ['light', 'dark'],
            }),
          ],
          responses: {
            '200': {
              description: 'OK',
              content: {
                'application/json': { schema: ref('Diagram') },
                'text/plain': { schema: str('Mermaid flowchart') },
                'image/svg+xml': { schema: str() },
              },
            },
            ...errors,
          },
        }),
        patch: op('Zmień tytuł, opis, przypięcie lub projekt', {
          tags: ['Diagramy'],
          description: scope('diagrams.update'),
          parameters: [idem],
          requestBody: body('UpdateDiagram'),
          responses: { ...proposed, ...ok(ref('Diagram')), ...errors },
        }),
        delete: op('Przenieś diagram do kosza (30 dni)', {
          tags: ['Diagramy'],
          description: scope('diagrams.delete'),
          parameters: [idem],
          responses: { ...proposed, '204': { description: 'Przeniesiono do kosza' }, ...errors },
        }),
      },
      '/diagrams/{key}/ops': {
        parameters: [keyParam('key', 'D-4')],
        post: op('Zmień elementy diagramu operacjami', {
          tags: ['Diagramy'],
          description: `${scope('diagrams.update')}. Operacje: add_node, update_node, remove_node (z połączeniami), add_edge, update_edge, remove_edge, set_direction; null w update usuwa wartość. Wszystkie albo żadna: błąd 422 wskazuje operację w \`errors[0].path\` (np. \`ops.2\`). \`layout\`: \`new\` (domyślnie) ustawia tylko nowe węzły obok sąsiada lub węzła \`near\` i nie rusza reszty, \`all\` układa wszystko, \`none\` zostawia podane pozycje. Z \`baseVersion\` zwraca 409 (z \`currentVersion\`), jeśli diagram się zmienił. Najwyżej ${DIAGRAM_LIMITS.ops} operacji.`,
          parameters: [idem],
          requestBody: body('DiagramOps'),
          responses: { ...proposed, ...ok(ref('DiagramWrite')), ...errors },
        }),
      },
      '/diagrams/{key}/doc': {
        parameters: [keyParam('key', 'D-4')],
        put: op('Zastąp cały dokument (JSON lub Mermaid)', {
          tags: ['Diagramy'],
          description: `${scope('diagrams.update')}. Wymaga \`baseVersion\` (409 przy nieaktualnej wersji). Przy Mermaid węzły o tych samych id zachowują pozycje.`,
          parameters: [idem],
          requestBody: body('PutDiagramDoc'),
          responses: { ...proposed, ...ok(ref('DiagramWrite')), ...errors },
        }),
      },
      '/diagrams/{key}/layout': {
        parameters: [keyParam('key', 'D-4')],
        post: op('Ułóż diagram automatycznie', {
          tags: ['Diagramy'],
          description: `${scope('diagrams.update')}. Opcjonalnie zmienia kierunek (LR albo TB).`,
          parameters: [idem],
          requestBody: body('DiagramLayout'),
          responses: { ...proposed, ...ok(ref('DiagramWrite')), ...errors },
        }),
      },
      '/attachments': {
        post: op('Wyślij plik do projektu, zadania lub notatki', {
          tags: ['Pliki'],
          description: `${scope('files.create')} oraz odczyt właściciela. Limit ${MAX_ATTACHMENT_BYTES / 1024 / 1024} MB. Idempotency-Key nie obejmuje uploadu.`,
          requestBody: {
            required: true,
            content: {
              'multipart/form-data': {
                schema: obj({
                  ownerType: str(undefined, { enum: ['project', 'task', 'note'] }),
                  ownerKey: str('WEB, WEB-12 albo N-8'),
                  file: str(undefined, { format: 'binary' }),
                }),
              },
            },
          },
          responses: { ...ok(ref('Attachment'), 'Dodano', '201'), ...errors, '413': problem('Plik za duży') },
        }),
      },
      '/attachments/{id}/content': {
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        get: op('Pobierz plik', {
          tags: ['Pliki'],
          description: `${scope('files.read')}. Obrazy PNG/JPEG/GIF/WebP inline, pozostałe jako załącznik.`,
          responses: {
            '200': { description: 'Treść pliku', content: { 'application/octet-stream': {} } },
            ...errors,
          },
        }),
      },
      '/attachments/{id}': {
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        delete: op('Przenieś plik do kosza', {
          tags: ['Pliki'],
          description: scope('files.delete'),
          parameters: [idem],
          responses: { '204': { description: 'Przeniesiono do kosza' }, ...errors },
        }),
      },
      '/events': {
        get: op('Zmiany od kursora', {
          tags: ['Zdarzenia'],
          description:
            'Zmiany projektów, zadań, notatek i plików w zakresie agenta, także zrobione przez ludzi. Odpytuj z `?after=<nextCursor>`; pierwsze wywołanie bez kursora zwraca najnowsze zdarzenia i bieżący kursor. Typy obiektów ograniczone do tych z uprawnieniem odczytu.',
          parameters: [
            q('after', 'Kursor: zdarzenia nowsze niż ten numer, od najstarszego', {
              type: 'integer',
              minimum: 0,
            }),
            q('before', 'Zdarzenia starsze niż ten numer, od najnowszego', { type: 'integer', minimum: 1 }),
            q('limit', '1–200, domyślnie 50', { type: 'integer', minimum: 1, maximum: 200 }),
            q('actor', 'agents | humans'),
            q('actorId', 'Id autora: tylko zdarzenia tego człowieka albo agenta'),
            q('project', 'Klucz projektu'),
            q('types', 'Lista typów po przecinku, np. task.status_changed,task.assigned'),
          ],
          responses: { ...ok(ref('EventPage')), ...errors },
        }),
      },
      '/events/heatmap': {
        get: op('Mapa aktywności: zmiany dzień po dniu', {
          tags: ['Zdarzenia'],
          description:
            'Liczba zmian w każdym dniu ostatnich tygodni (jak w GET /events: tylko obiekty z uprawnieniem odczytu i z zakresu agenta). Dni bez zmian też są w odpowiedzi.',
          parameters: [
            q('weeks', '1–53, domyślnie 53; pełne tygodnie od poniedziałku', {
              type: 'integer',
              minimum: 1,
              maximum: 53,
            }),
            q('tz', 'Strefa czasowa IANA, w której liczymy dni, domyślnie UTC', {
              type: 'string',
              examples: ['Europe/Warsaw'],
            }),
            q('actor', 'agents | humans'),
            q('actorId', 'Id autora'),
            q('project', 'Klucz projektu'),
          ],
          responses: { ...ok(ref('EventHeatmap')), ...errors },
        }),
      },
      '/stream': {
        get: op('Strumień zmian (Server-Sent Events)', {
          tags: ['Zdarzenia'],
          description:
            'Te same zdarzenia co `GET /events`, na żywo. Każde zdarzenie: `event: change`, `id: <seq>`, `data: <Event>`. Po zerwaniu połączenia wyślij `Last-Event-ID` (albo `?after=`), żeby dostać pominięte. `event: ready` kończy odtwarzanie, `event: reset` oznacza zbyt wiele pominiętych zmian (pobierz stan od nowa). Komentarz `: ping` co 20 s.',
          parameters: [
            q('after', 'Kursor jak w GET /events (alternatywa dla Last-Event-ID)', {
              type: 'integer',
              minimum: 0,
            }),
          ],
          responses: { '200': { description: 'Strumień', content: { 'text/event-stream': {} } }, ...errors },
        }),
      },
      '/webhooks': {
        get: op('Moje webhooki', {
          tags: ['Webhooki'],
          parameters: [
            q(
              'agentId',
              'Tylko administrator (panel agenta): webhooki wskazanego agenta; wymagane dla człowieka',
            ),
          ],
          responses: { ...ok(arr(ref('Webhook'))), ...errors },
        }),
        post: op('Dodaj webhook', {
          tags: ['Webhooki'],
          description:
            'POST z JSON (schemat WebhookPayload) na podany adres przy każdej zmianie w zakresie agenta (domyślnie bez jego własnych) i, gdy w eventTypes są typy `notification.*`, przy każdym powiadomieniu agenta (@wzmianka, przypisanie, komentarz, propozycja, decyzja o propozycji; wtedy `event: null`, a `notification` ma treść). Podpis: `X-AP-Signature: t=<unix>,v1=<hex HMAC-SHA256(secret, t + "." + body)>`. Odpowiedź 2xx w 10 s = dostarczono; inaczej do 8 prób przez ok. 24 h. Najwyżej 10 webhooków na agenta. 403, gdy administrator wyłączył agentowi samodzielne zarządzanie webhookami (odczyt nadal działa).',
          requestBody: body('CreateWebhook'),
          responses: {
            ...ok(ref('CreatedWebhook'), 'Utworzono', '201'),
            ...errors,
            '409': problem('Limit webhooków'),
          },
        }),
      },
      '/webhooks/{id}': {
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        get: op('Webhook', { tags: ['Webhooki'], responses: { ...ok(ref('Webhook')), ...errors } }),
        patch: op('Zmień webhook (także włącz / wyłącz)', {
          tags: ['Webhooki'],
          requestBody: body('UpdateWebhook'),
          responses: { ...ok(ref('Webhook')), ...errors },
        }),
        delete: op('Usuń webhook', {
          tags: ['Webhooki'],
          responses: { '204': { description: 'Usunięto' }, ...errors },
        }),
      },
      '/webhooks/{id}/rotate-secret': {
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        post: op('Nowy sekret podpisu', {
          tags: ['Webhooki'],
          description: 'Stary sekret przestaje działać od razu.',
          responses: { ...ok(ref('CreatedWebhook'), 'Nowy sekret', '201'), ...errors },
        }),
      },
      '/webhooks/{id}/test': {
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        post: op('Wyślij ping', {
          tags: ['Webhooki'],
          description:
            'Dostarczenie typu `ping` z `event: null`, do sprawdzenia adresu i weryfikacji podpisu.',
          responses: { ...ok(ref('WebhookDelivery'), 'Zakolejkowano', '201'), ...errors },
        }),
      },
      '/webhooks/{id}/deliveries': {
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        get: op('Dziennik dostarczeń', {
          tags: ['Webhooki'],
          parameters: [q('limit', '1–200, domyślnie 50', { type: 'integer', minimum: 1, maximum: 200 })],
          responses: { ...ok(arr(ref('WebhookDelivery'))), ...errors },
        }),
      },
      '/webhooks/{id}/deliveries/{deliveryId}/retry': {
        parameters: [
          ...[{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
          { name: 'deliveryId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        post: op('Ponów dostarczenie', {
          tags: ['Webhooki'],
          responses: { ...ok(ref('WebhookDelivery'), 'Zakolejkowano', '201'), ...errors },
        }),
      },
      '/tasks/{key}/comments': {
        parameters: [keyParam('key', 'WEB-12')],
        get: op('Komentarze pod zadaniem', {
          tags: ['Komentarze'],
          description: scope('tasks.read'),
          responses: { ...ok(arr(ref('Comment'))), ...errors },
        }),
        post: op('Dodaj komentarz pod zadaniem', {
          tags: ['Komentarze'],
          description: `${scope('tasks.update')}. Wzmianka: \`@Imię Nazwisko\` (jak w GET /principals) wysyła powiadomienie. Komentarze nie przechodzą przez tryb draft.`,
          parameters: [idem],
          requestBody: body('CreateComment'),
          responses: { ...ok(ref('Comment'), 'Dodano', '201'), ...errors },
        }),
      },
      '/notes/{key}/comments': {
        parameters: [keyParam('key', 'N-8')],
        get: op('Komentarze pod notatką', {
          tags: ['Komentarze'],
          description: scope('notes.read'),
          responses: { ...ok(arr(ref('Comment'))), ...errors },
        }),
        post: op('Dodaj komentarz pod notatką', {
          tags: ['Komentarze'],
          description: scope('notes.update'),
          parameters: [idem],
          requestBody: body('CreateComment'),
          responses: { ...ok(ref('Comment'), 'Dodano', '201'), ...errors },
        }),
      },
      '/diagrams/{key}/comments': {
        parameters: [keyParam('key', 'D-3')],
        get: op('Komentarze pod diagramem', {
          tags: ['Komentarze'],
          description: scope('diagrams.read'),
          responses: { ...ok(arr(ref('Comment'))), ...errors },
        }),
        post: op('Dodaj komentarz pod diagramem', {
          tags: ['Komentarze'],
          description: scope('diagrams.update'),
          parameters: [idem],
          requestBody: body('CreateComment'),
          responses: { ...ok(ref('Comment'), 'Dodano', '201'), ...errors },
        }),
      },
      '/projects/{key}/comments': {
        parameters: [keyParam('key', 'WEB')],
        get: op('Komentarze w projekcie (dyskusja)', {
          tags: ['Komentarze'],
          description: scope('projects.read'),
          responses: { ...ok(arr(ref('Comment'))), ...errors },
        }),
        post: op('Dodaj komentarz w projekcie', {
          tags: ['Komentarze'],
          description: `${scope('projects.update')}. Wzmianka \`@Imię Nazwisko\` powiadamia osobę; wzmianka Agenta AI zleca mu zadanie.`,
          parameters: [idem],
          requestBody: body('CreateComment'),
          responses: { ...ok(ref('Comment'), 'Dodano', '201'), ...errors },
        }),
      },
      '/comments/{id}': {
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        patch: op('Edytuj własny komentarz', {
          tags: ['Komentarze'],
          requestBody: body('CreateComment'),
          responses: { ...ok(ref('Comment')), ...errors },
        }),
        delete: op('Usuń własny komentarz', {
          tags: ['Komentarze'],
          responses: { '204': { description: 'Usunięto' }, ...errors },
        }),
      },
      '/notifications': {
        get: op('Moje powiadomienia', {
          tags: ['Powiadomienia'],
          description:
            'Wzmianki, przypisania, komentarze pod moimi zadaniami i decyzje o moich propozycjach.',
          parameters: [
            q('unread', '`true`: tylko nieprzeczytane', { type: 'string', enum: ['true', 'false'] }),
            q('limit', '1–100, domyślnie 30', { type: 'integer', minimum: 1, maximum: 100 }),
          ],
          responses: { ...ok(ref('NotificationPage')), ...errors },
        }),
      },
      '/notifications/read': {
        post: op('Oznacz jako przeczytane', {
          tags: ['Powiadomienia'],
          requestBody: body('MarkNotifications'),
          responses: { ...ok(obj({ unread: { type: 'integer' } })), ...errors },
        }),
      },
      '/search': {
        get: op('Szukaj w zadaniach, notatkach i projektach', {
          tags: ['Wyszukiwanie'],
          description:
            'Pełnotekstowo po tytułach i treści (prefiksy słów), z tolerancją literówek w tytułach. Tylko obiekty w zakresie.',
          parameters: [
            { ...q('q', 'Fraza'), required: true },
            q('limit', '1–50, domyślnie 20', { type: 'integer', minimum: 1, maximum: 50 }),
          ],
          responses: { ...ok(arr(ref('SearchResult'))), ...errors },
        }),
      },
      '/labels': {
        get: op('Etykiety zadań', {
          tags: ['Zadania'],
          description: `${scope('tasks.read')}. Nowe etykiety powstają przy create/update zadania (pole labels).`,
          responses: { ...ok(arr(ref('LabelWithCount'))), ...errors },
        }),
      },
      ...Object.fromEntries(
        (
          [
            ['tasks', 'WEB-12', 'opisu zadania'],
            ['notes', 'N-8', 'treści notatki'],
            ['projects', 'WEB', 'opisu projektu'],
            ['diagrams', 'D-4', 'diagramu (treść to dokument JSON)'],
          ] as const
        ).flatMap(([type, example, what]) => [
          [
            `/${type}/{key}/revisions`,
            {
              parameters: [keyParam('key', example)],
              get: op(`Historia wersji ${what}`, {
                tags: ['Historia'],
                description: `${scope(`${type}.read`)}. Od najnowszej; pierwsza to stan bieżący.`,
                responses: { ...ok(arr(ref('Revision'))), ...errors },
              }),
            },
          ],
          [
            `/${type}/{key}/revisions/{id}/restore`,
            {
              parameters: [
                keyParam('key', example),
                { name: 'id', in: 'path', required: true, schema: { type: 'integer' } },
              ],
              post: op('Przywróć wersję', {
                tags: ['Historia'],
                description: `${scope(`${type}.update`)}. Zwykła edycja: tworzy nową wersję i zdarzenie.`,
                responses: { ...proposed, ...ok({}), ...errors },
              }),
            },
          ],
        ]),
      ),
      '/proposals': {
        get: op('Moje propozycje (tryb draft)', {
          tags: ['Propozycje'],
          parameters: [
            q('status', 'Domyślnie pending', {
              type: 'string',
              enum: ['pending', 'accepted', 'rejected', 'failed', 'all'],
            }),
          ],
          responses: { ...ok(arr(ref('ChangeRequest'))), ...errors },
        }),
      },
      '/proposals/{id}': {
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        get: op('Propozycja', {
          tags: ['Propozycje'],
          responses: { ...ok(ref('ChangeRequest')), ...errors },
        }),
      },
      '/proposals/{id}/preview': {
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        get: op('Podgląd propozycji zmiany diagramu', {
          tags: ['Propozycje'],
          description: `${scope('diagrams.read')}. Zmiana zastosowana na bieżącej wersji, bez zapisu.`,
          parameters: [
            q('theme', 'Kolory SVG: light (domyślnie) albo dark', {
              type: 'string',
              enum: ['light', 'dark'],
            }),
          ],
          responses: { ...ok(ref('DiagramProposalPreview')), ...errors },
        }),
      },
      '/chat/channels': {
        get: op('Kanały czatu i Tablica', {
          tags: ['Czat'],
          description: `${scope('chat.read')}. Tablica pierwsza, potem kanały wg nazwy; liczniki nieprzeczytanych dla wywołującego.`,
          parameters: [
            q('archived', '`true`: także zarchiwizowane', { type: 'string', enum: ['true', 'false'] }),
          ],
          responses: { ...ok(arr(ref('ChatChannel'))), ...errors },
        }),
        post: op('Załóż kanał', {
          tags: ['Czat'],
          description: 'Tylko ludzie (poza rolą Viewer). Adres kanału powstaje z nazwy.',
          parameters: [idem],
          requestBody: body('CreateChatChannel'),
          responses: {
            ...ok(ref('ChatChannel'), 'Utworzono', '201'),
            '409': problem('Kanał o takiej nazwie już istnieje'),
            ...errors,
          },
        }),
      },
      '/chat/channels/{slug}': {
        parameters: [keyParam('slug', 'ogolny')],
        get: op('Kanał', {
          tags: ['Czat'],
          description: scope('chat.read'),
          responses: { ...ok(ref('ChatChannel')), ...errors },
        }),
        patch: op('Zmień albo zarchiwizuj kanał', {
          tags: ['Czat'],
          description: 'Twórca kanału albo administrator. Tablicy nie można zarchiwizować.',
          parameters: [idem],
          requestBody: body('UpdateChatChannel'),
          responses: { ...ok(ref('ChatChannel')), ...errors },
        }),
      },
      '/chat/channels/{slug}/messages': {
        parameters: [keyParam('slug', 'ogolny')],
        get: op('Wiadomości kanału', {
          tags: ['Czat'],
          description: `${scope('chat.read')}. Wiadomości główne od najstarszej do najnowszej; bez kursora ostatnie \`limit\`. Odpowiedzi: GET /chat/messages/{id}/replies.`,
          parameters: [
            q('before', 'Starsze niż ta wiadomość (id)', { type: 'string', format: 'uuid' }),
            q('after', 'Nowsze niż ta wiadomość (id)', { type: 'string', format: 'uuid' }),
            q('limit', '1–100, domyślnie 50', { type: 'integer', minimum: 1, maximum: 100 }),
          ],
          responses: { ...ok(ref('ChatMessagePage')), ...errors },
        }),
        post: op('Napisz wiadomość albo odpowiedz w wątku', {
          tags: ['Czat'],
          description: `${scope('chat.create')}. \`@Imię Nazwisko\` powiadamia osobę lub agenta (z odczytem czatu), \`#WEB-12\`, \`#N-8\`, \`#D-4\`, \`#A-5\`, \`#WEB\` zapisują odnośnik do obiektu w zakresie autora. \`title\` tylko dla postów na Tablicy. Bez trybu draft.`,
          parameters: [idem],
          requestBody: body('CreateChatMessage'),
          responses: {
            ...ok(ref('ChatMessage'), 'Wysłano', '201'),
            '409': problem('Kanał zarchiwizowany'),
            ...errors,
          },
        }),
      },
      '/chat/channels/{slug}/pinned': {
        parameters: [keyParam('slug', 'ogolny')],
        get: op('Przypięte wiadomości', {
          tags: ['Czat'],
          description: scope('chat.read'),
          responses: { ...ok(arr(ref('ChatMessage'))), ...errors },
        }),
      },
      '/chat/channels/{slug}/read': {
        parameters: [keyParam('slug', 'ogolny')],
        post: op('Oznacz kanał jako przeczytany', {
          tags: ['Czat'],
          description: `${scope('chat.read')}. Bez \`messageId\`: wszystko do teraz. Znacznik przesuwa się tylko do przodu.`,
          requestBody: {
            required: false,
            content: {
              'application/json': { schema: obj({ messageId: str(undefined, { format: 'uuid' }) }, []) },
            },
          },
          responses: { ...ok(ref('ChatUnread')), ...errors },
        }),
      },
      '/chat/unread': {
        get: op('Nieprzeczytane w czacie', {
          tags: ['Czat'],
          description: scope('chat.read'),
          responses: { ...ok(ref('ChatUnread')), ...errors },
        }),
      },
      '/chat/messages/{id}': {
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        get: op('Wiadomość', {
          tags: ['Czat'],
          description: scope('chat.read'),
          responses: { ...ok(ref('ChatMessage')), ...errors },
        }),
        patch: op('Edytuj własną wiadomość', {
          tags: ['Czat'],
          description: scope('chat.update'),
          parameters: [idem],
          requestBody: body('UpdateChatMessage'),
          responses: { ...ok(ref('ChatMessage')), ...errors },
        }),
        delete: op('Usuń wiadomość', {
          tags: ['Czat'],
          description: `${scope('chat.delete')}. Autor albo administrator.`,
          responses: { '204': { description: 'Usunięto' }, ...errors },
        }),
      },
      '/chat/messages/{id}/replies': {
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        get: op('Odpowiedzi w wątku', {
          tags: ['Czat'],
          description: scope('chat.read'),
          responses: { ...ok(arr(ref('ChatMessage'))), ...errors },
        }),
      },
      '/chat/messages/{id}/reactions/{code}': {
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
          { name: 'code', in: 'path', required: true, schema: { type: 'string', enum: [...CHAT_REACTIONS] } },
        ],
        put: op('Dodaj reakcję', {
          tags: ['Czat'],
          description: scope('chat.create'),
          responses: { ...ok(ref('ChatMessage')), ...errors },
        }),
        delete: op('Cofnij reakcję', {
          tags: ['Czat'],
          description: scope('chat.create'),
          responses: { ...ok(ref('ChatMessage')), ...errors },
        }),
      },
      '/chat/messages/{id}/pin': {
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        put: op('Przypnij wiadomość', {
          tags: ['Czat'],
          description: 'Twórca kanału albo administrator (nie agent).',
          responses: { ...ok(ref('ChatMessage')), ...errors },
        }),
        delete: op('Odepnij wiadomość', {
          tags: ['Czat'],
          description: 'Twórca kanału albo administrator (nie agent).',
          responses: { ...ok(ref('ChatMessage')), ...errors },
        }),
      },
      '/principals': {
        get: op('Osoby i agenci do przypisania', {
          tags: ['Osoby'],
          description: scope('users.read'),
          responses: { ...ok(arr(ref('PrincipalRef'))), ...errors },
        }),
      },
      '/principals/search': {
        get: op('Szukaj osób i agentów (wzmianki, przypisania)', {
          tags: ['Osoby'],
          description: `${scope('users.read')}. Najpierw dopasowania od początku nazwy. \`mention\` wstaw do komentarza, \`id\` do \`assigneeId\` / \`leadId\`.`,
          parameters: [
            q('q', 'Fragment nazwy (można z @)'),
            q('kind', 'user albo agent', { type: 'string', enum: ['user', 'agent'] }),
            q('limit', 'Domyślnie 20, najwyżej 50', { type: 'integer' }),
          ],
          responses: { ...ok(arr(ref('PrincipalSearchItem'))), ...errors },
        }),
      },
    },
  };
}

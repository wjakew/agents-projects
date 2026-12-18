import { isDeepStrictEqual } from 'node:util';
import { buildOpenApi, type Json } from './openapi';
import { buildMobileOpenApi } from './openapi-mobile';
import { accountUi } from './openapi-ui/account';
import { adminUi } from './openapi-ui/admin';
import { assistantUi } from './openapi-ui/assistant';
import { workUi } from './openapi-ui/work';

/*
 * Kontrakt natywnej aplikacji (ADR-025): jeden dokument OpenAPI 3.1 ze wszystkimi operacjami, których używa
 * klient Swift. Składa się z modułu mobile (ADR-022), API wspólnego z agentami i operacji, które dotąd
 * opisywał tylko kod interfejsu webowego (pulpit, decyzje o propozycjach, konto, administracja). Dokument
 * niczego nie zmienia w działaniu endpointów; każda operacja ma stabilny `operationId` (nazwa metody
 * w wygenerowanym kliencie). Eksport do pliku: `pnpm --filter @ap/api openapi:export`.
 */

export type UiPart = { schemas: Record<string, Json>; paths: Record<string, Json> };
type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
const METHODS: Method[] = ['get', 'post', 'put', 'patch', 'delete'];

/** Operacje tylko dla agentów (człowiek dostaje 403): w kontrakcie aplikacji ich nie ma. */
const AGENT_ONLY = ['/me/skill', '/me/skill/version', '/me/skill/bundle', '/health/agent'];

/** Nazwy operacji z dokumentu agentów i modułu mobile; operacje z openapi-ui mają je w definicji. */
export const OPERATION_IDS: Record<string, string> = {
  'GET /me': 'getMe',
  'GET /me/permissions': 'getMyPermissions',
  'GET /me/activity': 'getMyActivity',
  'GET /artifacts': 'listArtifacts',
  'POST /artifacts': 'createArtifact',
  'GET /artifacts/{key}': 'getArtifact',
  'PATCH /artifacts/{key}': 'updateArtifact',
  'DELETE /artifacts/{key}': 'deleteArtifact',
  'GET /artifacts/{key}/raw': 'getArtifactRaw',
  'GET /projects': 'listProjects',
  'POST /projects': 'createProject',
  'GET /projects/{key}': 'getProject',
  'PATCH /projects/{key}': 'updateProject',
  'DELETE /projects/{key}': 'deleteProject',
  'GET /projects/{key}/attachments': 'listProjectAttachments',
  'GET /tasks': 'listTasks',
  'POST /tasks': 'createTask',
  'GET /tasks/{key}': 'getTask',
  'PATCH /tasks/{key}': 'updateTask',
  'DELETE /tasks/{key}': 'deleteTask',
  'GET /notes': 'listNotes',
  'POST /notes': 'createNote',
  'GET /notes/{key}': 'getNote',
  'PATCH /notes/{key}': 'updateNote',
  'DELETE /notes/{key}': 'deleteNote',
  'GET /diagrams': 'listDiagrams',
  'POST /diagrams': 'createDiagram',
  'POST /diagrams/preview': 'previewDiagram',
  'GET /diagrams/{key}': 'getDiagram',
  'PATCH /diagrams/{key}': 'updateDiagram',
  'DELETE /diagrams/{key}': 'deleteDiagram',
  'POST /diagrams/{key}/ops': 'applyDiagramOps',
  'PUT /diagrams/{key}/doc': 'putDiagramDoc',
  'POST /diagrams/{key}/layout': 'layoutDiagram',
  'POST /attachments': 'uploadAttachment',
  'GET /attachments/{id}/content': 'getAttachmentContent',
  'DELETE /attachments/{id}': 'deleteAttachment',
  'GET /events': 'listEvents',
  'GET /events/heatmap': 'getEventHeatmap',
  'GET /stream': 'streamEvents',
  'GET /webhooks': 'listWebhooks',
  'POST /webhooks': 'createWebhook',
  'GET /webhooks/{id}': 'getWebhook',
  'PATCH /webhooks/{id}': 'updateWebhook',
  'DELETE /webhooks/{id}': 'deleteWebhook',
  'POST /webhooks/{id}/rotate-secret': 'rotateWebhookSecret',
  'POST /webhooks/{id}/test': 'testWebhook',
  'GET /webhooks/{id}/deliveries': 'listWebhookDeliveries',
  'POST /webhooks/{id}/deliveries/{deliveryId}/retry': 'retryWebhookDelivery',
  'GET /tasks/{key}/comments': 'listTaskComments',
  'POST /tasks/{key}/comments': 'createTaskComment',
  'GET /notes/{key}/comments': 'listNoteComments',
  'POST /notes/{key}/comments': 'createNoteComment',
  'GET /diagrams/{key}/comments': 'listDiagramComments',
  'POST /diagrams/{key}/comments': 'createDiagramComment',
  'GET /projects/{key}/comments': 'listProjectComments',
  'POST /projects/{key}/comments': 'createProjectComment',
  'PATCH /comments/{id}': 'updateComment',
  'GET /chat/channels': 'listChatChannels',
  'POST /chat/channels': 'createChatChannel',
  'GET /chat/channels/{slug}': 'getChatChannel',
  'PATCH /chat/channels/{slug}': 'updateChatChannel',
  'GET /chat/channels/{slug}/messages': 'listChatMessages',
  'POST /chat/channels/{slug}/messages': 'postChatMessage',
  'GET /chat/channels/{slug}/pinned': 'listPinnedChatMessages',
  'POST /chat/channels/{slug}/read': 'markChatChannelRead',
  'GET /chat/unread': 'getChatUnread',
  'GET /chat/messages/{id}': 'getChatMessage',
  'PATCH /chat/messages/{id}': 'updateChatMessage',
  'DELETE /chat/messages/{id}': 'deleteChatMessage',
  'GET /chat/messages/{id}/replies': 'listChatReplies',
  'PUT /chat/messages/{id}/reactions/{code}': 'addChatReaction',
  'DELETE /chat/messages/{id}/reactions/{code}': 'removeChatReaction',
  'PUT /chat/messages/{id}/pin': 'pinChatMessage',
  'DELETE /chat/messages/{id}/pin': 'unpinChatMessage',
  'DELETE /comments/{id}': 'deleteComment',
  'GET /notifications': 'listNotifications',
  'POST /notifications/read': 'markNotificationsRead',
  'GET /search': 'search',
  'GET /labels': 'listLabels',
  'GET /tasks/{key}/revisions': 'listTaskRevisions',
  'POST /tasks/{key}/revisions/{id}/restore': 'restoreTaskRevision',
  'GET /notes/{key}/revisions': 'listNoteRevisions',
  'POST /notes/{key}/revisions/{id}/restore': 'restoreNoteRevision',
  'GET /projects/{key}/revisions': 'listProjectRevisions',
  'POST /projects/{key}/revisions/{id}/restore': 'restoreProjectRevision',
  'GET /diagrams/{key}/revisions': 'listDiagramRevisions',
  'POST /diagrams/{key}/revisions/{id}/restore': 'restoreDiagramRevision',
  'GET /proposals': 'listProposals',
  'GET /proposals/{id}': 'getProposal',
  'GET /proposals/{id}/preview': 'previewProposal',
  'GET /principals': 'listPrincipals',
  'GET /principals/search': 'searchPrincipals',
  'GET /mobile/server': 'getServerInfo',
  'POST /mobile/handshake': 'handshake',
  'POST /mobile/attest/challenge': 'createAttestChallenge',
  'POST /mobile/auth/login': 'mobileLogin',
  'POST /mobile/auth/login/totp': 'mobileLoginTotp',
  'POST /mobile/auth/refresh': 'refreshTokens',
  'POST /mobile/auth/step-up': 'stepUp',
  'POST /mobile/auth/logout': 'mobileLogout',
  'GET /mobile/bootstrap': 'getBootstrap',
  'GET /mobile/devices': 'listMyDevices',
  'PUT /mobile/devices/current/push': 'registerPushToken',
  'DELETE /mobile/devices/current/push': 'unregisterPushToken',
  'PATCH /mobile/devices/current/preferences': 'updateDevicePreferences',
  'DELETE /mobile/devices/{id}': 'signOutDevice',
  'GET /mobile/push/{pushId}': 'getPushContent',
  'POST /mobile/notifications/{id}/actions': 'performNotificationAction',
  'GET /mobile/admin/keys': 'listAppKeys',
  'POST /mobile/admin/keys': 'createAppKey',
  'POST /mobile/admin/keys/{id}/rotate': 'rotateAppKey',
  'POST /mobile/admin/keys/{id}/revoke': 'revokeAppKey',
  'GET /mobile/admin/settings': 'getMobileSettings',
  'PATCH /mobile/admin/settings': 'updateMobileSettings',
  'PUT /mobile/admin/push-credentials': 'putPushCredentials',
  'DELETE /mobile/admin/push-credentials': 'deletePushCredentials',
  'POST /mobile/admin/push-credentials/test': 'testPushCredentials',
  'PUT /mobile/admin/push-relay': 'putPushRelay',
  'DELETE /mobile/admin/push-relay': 'deletePushRelay',
  'PUT /mobile/admin/push-mode': 'putPushMode',
  'GET /mobile/admin/devices': 'listAllDevices',
  'POST /mobile/admin/devices/{id}/revoke': 'revokeDevice',
};

/** Kształt schematu bez opisów i przykładów: tylko to decyduje o typie w kliencie. */
function shape(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(shape);
  if (!node || typeof node !== 'object') return node;
  return Object.fromEntries(
    Object.entries(node)
      .filter(([k]) => k !== 'description' && k !== 'examples' && k !== 'example')
      .map(([k, v]) => [k, shape(v)]),
  );
}

/** Zbiera schematy; ta sama nazwa musi znaczyć ten sam typ, inaczej klient dostałby zły typ. */
function mergeSchemas(target: Record<string, Json>, add: Record<string, Json>, source: string) {
  for (const [name, schema] of Object.entries(add)) {
    const cur = target[name];
    if (cur && !isDeepStrictEqual(shape(cur), shape(schema))) {
      throw new Error(`Schemat ${name} z ${source} różni się od już zdefiniowanego`);
    }
    target[name] ??= schema;
  }
}

/** Operacje bez własnych wymagań dostają sesję aplikacji (klucz aplikacji, token i DPoP). */
const SESSION = [{ appKey: [], session: [], dpop: [] }];

export function buildAppOpenApi(serverUrl = '/api/v1') {
  const agent = buildOpenApi(undefined, serverUrl) as unknown as {
    paths: Record<string, Json>;
    components: { schemas: Record<string, Json> };
  };
  const mobile = buildMobileOpenApi(serverUrl) as unknown as {
    paths: Record<string, Json>;
    components: { schemas: Record<string, Json>; securitySchemes: Json; parameters: Json };
  };
  const schemas: Record<string, Json> = {};
  mergeSchemas(schemas, mobile.components.schemas, 'modułu mobile');
  mergeSchemas(schemas, agent.components.schemas, 'API agentów');

  const paths: Record<string, Record<string, Json>> = {};
  const add = (p: string, item: Json, source: string) => {
    paths[p] ??= {};
    const cur = paths[p];
    for (const [m, o] of Object.entries(item)) {
      if (cur[m] && m !== 'parameters')
        throw new Error(`Operacja ${m.toUpperCase()} ${p} z ${source} już istnieje`);
      cur[m] = o as Json;
    }
  };
  for (const [p, item] of Object.entries(mobile.paths)) add(p, item, 'modułu mobile');
  for (const [p, item] of Object.entries(agent.paths))
    if (!AGENT_ONLY.includes(p)) add(p, item, 'API agentów');
  for (const [name, part] of Object.entries({ accountUi, workUi, adminUi, assistantUi } satisfies Record<
    string,
    UiPart
  >)) {
    mergeSchemas(schemas, part.schemas, name);
    for (const [p, item] of Object.entries(part.paths)) add(p, item, name);
  }

  for (const [p, item] of Object.entries(paths)) {
    for (const m of METHODS) {
      const o = item[m] as Record<string, unknown> | undefined;
      if (!o) continue;
      const id = (o.operationId as string | undefined) ?? OPERATION_IDS[`${m.toUpperCase()} ${p}`];
      if (!id) throw new Error(`Brak operationId dla ${m.toUpperCase()} ${p}`);
      item[m] = { operationId: id, ...o, security: o.security ?? SESSION };
    }
  }

  return {
    openapi: '3.1.0',
    info: {
      title: 'Agents Project · kontrakt aplikacji',
      version: '1.0.0',
      description: [
        'Wszystkie operacje natywnej aplikacji (ADR-025): moduł `mobile` (ADR-022), API wspólne z agentami',
        'i operacje interfejsu (pulpit, propozycje, konto, administracja). Uprawnienia są te same co w',
        'przeglądarce. Każde żądanie: `X-App-Key`, `X-App-Version`, po zalogowaniu `Authorization: Bearer ap_mat_…`',
        'i `DPoP`. Kolejność wywołań i obsługa błędów: `docs/aplikacja-ios.md`.',
      ].join('\n'),
    },
    servers: [{ url: serverUrl }],
    components: {
      securitySchemes: mobile.components.securitySchemes,
      parameters: mobile.components.parameters,
      schemas,
    },
    paths,
  };
}

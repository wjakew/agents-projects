import APCore
import Foundation
import Testing

@testable import APNetworking

private let keyJSON = #"""
  {"id":"k1","name":"produkcja","prefix":"ap_live_7Kq2","status":"active","createdAt":"2026-12-01T10:00:00.000Z",
  "expiresAt":"2026-12-20T10:00:00.000Z","lastUsedAt":null,"revokedAt":null,"allowedIps":["10.0.0.0/24"],
  "rotatedFromId":null}
  """#

private let agentJSON = #"""
  {"id":"a1","name":"Hermes","description":"Asystent","avatarColor":"#6554C0","status":"active",
  "owner":{"id":"u1","name":"Anna Nowak","avatarColor":"#0052CC","kind":"user"},
  "permissions":{"projects":["read"],"tasks":["read","create","update"],"notes":[],"diagrams":[],"artifacts":[],
  "files":["read","create"],"users":["read"]},
  "scope":{"mode":"projects","projects":[{"key":"WEB","name":"Strona"}],"lead":null,"standalone":true},
  "mode":"draft","selfWebhooks":true,"pendingProposals":2,"keys":[\#(keyJSON)],"lastSeenAt":"2026-12-16T09:00:00Z",
  "changes24h":5,"calls24h":120,"errors24h":3,"webhooks":1,"failedDeliveries24h":0,"calls7d":[1,2,3,4,5,6,7],
  "artifacts":4,"createdAt":"2026-12-01T10:00:00.000Z"}
  """#

private let hookJSON = #"""
  {"id":"w1","agentId":"a1","url":"https://hermes.example.com/hooks","description":"","eventTypes":["task.created",
  "notification.mention"],"projects":[{"key":"WEB","name":"Strona"}],"includeOwn":false,"active":true,
  "disabledReason":null,"createdAt":"2026-12-01T10:00:00.000Z",
  "lastDelivery":{"status":"failed","at":"2026-12-16T09:00:00.000Z","responseStatus":500}}
  """#

private let deliveryJSON = #"""
  {"id":"d1","eventSeq":null,"eventType":"ping","objectKey":null,"status":"pending","attempts":0,"responseStatus":null,
  "error":null,"durationMs":null,"createdAt":"2026-12-16T09:00:00.000Z","lastAttemptAt":null,
  "nextAttemptAt":"2026-12-16T09:01:00.000Z","deliveredAt":null}
  """#

private func agentsClient() -> APIClient {
  let configuration = URLSessionConfiguration.ephemeral
  configuration.protocolClasses = [StubProtocol.self]
  return APIClient(
    connection: Connection(server: URL(string: "https://projekty.firma.pl")!, appKey: "ap_app_test"),
    session: URLSession(configuration: configuration), authorizer: FixedAuthorizer())
}

private func agentBody(_ index: Int = 0) throws -> [String: Any] {
  try #require(JSONSerialization.jsonObject(with: StubProtocol.requests[index].body) as? [String: Any])
}

// W szeregowym zestawie WorkTests: atrapa StubProtocol jest wspólna dla wszystkich testów sieciowych.
extension WorkTests {
  @Test("Agenci: lista i szczegóły z kluczami, zakresem i uprawnieniami")
  func agentListDecodes() async throws {
    StubProtocol.reset([.init(json: "[\(agentJSON)]"), .init(json: agentJSON)])
    let api = agentsClient()
    let list = try await api.agents()
    #expect(StubProtocol.requests[0].method == "GET")
    #expect(StubProtocol.requests[0].url.path() == "/api/v1/agents")
    let a = try #require(list.first)
    #expect(a.name == "Hermes" && a.mode == .draft && a.owner?.name == "Anna Nowak")
    #expect(a.permissions[.tasks] == [.read, .create, .update])
    #expect(a.permissions.summary == "Projekty R · Zadania RW · Pliki RW · Użytkownicy R")
    // Starszy serwer bez zasobu „chat”: brak uprawnień do czatu, dekodowanie działa.
    #expect(a.permissions[.chat].isEmpty)
    #expect(a.scope.summary == "WEB + obiekty bez projektu")
    #expect(a.keys.first?.allowedIps == ["10.0.0.0/24"])
    #expect(a.calls7d.count == 7)
    let one = try await api.agent("a1")
    #expect(StubProtocol.requests[1].url.path() == "/api/v1/agents/a1")
    #expect(one.issues(now: ISO8601DateFormatter().date(from: "2026-12-16T10:00:00Z")!).map(\.id) == ["key-k1", "proposals"])
  }

  @Test("Nowy agent: uprawnienia, zakres, tryb i bezterminowy klucz jako null")
  func agentCreateBody() async throws {
    StubProtocol.reset([.init(status: 201, json: #"{"agent":\#(agentJSON),"secret":"ap_live_SECRET"}"#)])
    var input = AgentCreateInput(name: "  Hermes ", description: "Asystent", mode: .draft, keyExpiresInDays: .never)
    input.permissions.set(.notes, .delete, true)
    input.scope = AgentScopeInput(mode: .lead, leadId: "u1", standalone: false)
    let created = try await agentsClient().createAgent(input)
    #expect(created.secret == "ap_live_SECRET")
    #expect(StubProtocol.requests[0].method == "POST")
    #expect(StubProtocol.requests[0].url.path() == "/api/v1/agents")
    let body = try agentBody()
    #expect(body["name"] as? String == "Hermes")
    #expect(body["mode"] as? String == "draft")
    #expect(body["keyExpiresInDays"] is NSNull)
    let perms = try #require(body["permissions"] as? [String: [String]])
    #expect(perms["notes"] == ["read", "create", "update", "delete"])
    #expect(perms["users"] == ["read"])
    let scope = try #require(body["scope"] as? [String: Any])
    #expect(scope["mode"] as? String == "lead" && scope["leadId"] as? String == "u1")
    #expect(scope["standalone"] as? Bool == false)
  }

  @Test("Zmiana agenta: tylko podane pola, null usuwa właściciela")
  func agentUpdateBody() async throws {
    StubProtocol.reset([.init(json: agentJSON), .init(json: agentJSON)])
    let api = agentsClient()
    try await api.updateAgent("a1", AgentUpdate(status: .suspended))
    #expect(StubProtocol.requests[0].method == "PATCH")
    #expect(StubProtocol.requests[0].url.path() == "/api/v1/agents/a1")
    #expect(try agentBody(0).count == 1 && agentBody(0)["status"] as? String == "suspended")
    try await api.updateAgent("a1", AgentUpdate(name: "Hermes 2", ownerId: .some(nil)))
    #expect(try agentBody(1)["ownerId"] is NSNull)
    #expect(try agentBody(1)["name"] as? String == "Hermes 2")
    #expect(try agentBody(1).keys.contains("permissions") == false)
  }

  @Test("Klucze: nowy, adresy IP, rotacja, odwołanie i odwołanie wszystkich")
  func agentKeyEndpoints() async throws {
    StubProtocol.reset([
      .init(status: 201, json: #"{"key":\#(keyJSON),"secret":"ap_live_NEW"}"#),
      .init(json: agentJSON),
      .init(status: 201, json: #"{"key":\#(keyJSON),"secret":"ap_live_ROT"}"#),
      .init(status: 204, json: ""),
      .init(json: #"{"revoked":2}"#),
    ])
    let api = agentsClient()
    let created = try await api.createAgentKey("a1", name: " ci ", expiry: .days30)
    #expect(created.secret == "ap_live_NEW" && created.key.prefix == "ap_live_7Kq2")
    #expect(StubProtocol.requests[0].url.path() == "/api/v1/agents/a1/keys")
    #expect(try agentBody(0)["name"] as? String == "ci" && agentBody(0)["expiresInDays"] as? Int == 30)

    try await api.updateAgentKey("a1", key: "k1", allowedIps: ["203.0.113.7"])
    #expect(StubProtocol.requests[1].method == "PATCH")
    #expect(StubProtocol.requests[1].url.path() == "/api/v1/agents/a1/keys/k1")
    #expect(try agentBody(1)["allowedIps"] as? [String] == ["203.0.113.7"])

    let rotated = try await api.rotateAgentKey("a1", key: "k1", graceHours: 168, expiry: .never)
    #expect(rotated.secret == "ap_live_ROT")
    #expect(StubProtocol.requests[2].url.path() == "/api/v1/agents/a1/keys/k1/rotate")
    #expect(try agentBody(2)["graceHours"] as? Int == 168 && agentBody(2)["expiresInDays"] is NSNull)

    try await api.revokeAgentKey("a1", key: "k1")
    #expect(StubProtocol.requests[3].method == "DELETE")
    #expect(StubProtocol.requests[3].url.path() == "/api/v1/agents/a1/keys/k1")

    #expect(try await api.revokeAllAgentKeys("a1") == 2)
    #expect(StubProtocol.requests[4].method == "POST")
    #expect(StubProtocol.requests[4].url.path() == "/api/v1/agents/a1/keys/revoke-all")
  }

  @Test("Użycie, dziennik konfiguracji, podgląd uprawnień i działania agenta")
  func agentUsageAuditPermissions() async throws {
    StubProtocol.reset([
      .init(json: #"""
        {"days":7,"calls":10,"errors":2,"changes":3,"series":[{"at":"2026-12-16T00:00:00.000Z","calls":10,"errors":2}],
        "byKey":[{"keyId":"k1","prefix":"ap_live_7Kq2","name":"produkcja","calls":10,"errors":2}],
        "recentErrors":[{"at":"2026-12-16T09:00:00.000Z","method":"PATCH","path":"/api/v1/tasks/WEB-1","status":403,
        "detail":"Brak uprawnień","keyPrefix":"ap_live_7Kq2"}],"webhooks":{"succeeded":4,"failed":1,"pending":0},
        "errorsByClass":{"client":2,"server":0}}
        """#),
      .init(json: #"""
        {"items":[{"seq":9,"type":"agent.key_revoked","at":"2026-12-16T09:00:00.000Z","actor":null,
        "data":{"prefix":"ap_live_7Kq2","bulk":true}},{"seq":8,"type":"agent.updated","at":"2026-12-15T09:00:00.000Z",
        "actor":null,"data":{"permissions":{},"mode":"draft"}}],"nextBefore":8}
        """#),
      .init(json: #"""
        {"kind":"agent","id":"a1","name":"Hermes","role":null,"permissions":{},"scope":null,"mode":"draft",
        "limits":{"requestsPerMinute":120,"writesPerMinute":30},"key":null,"webhooks":null,"summary":"Zadania RW",
        "capabilities":[{"id":"t","kind":"mcp","call":"update_task","resource":"tasks","action":"update",
        "summary":"Zmiana zadania","allowed":true}],
        "check":{"resource":"tasks","action":"update","allowed":true,"inScope":false,"reason":"Poza zakresem"}}
        """#),
      .init(json: #"{"items":[],"nextCursor":0}"#),
    ])
    let api = agentsClient()
    let usage = try await api.agentUsage("a1", range: .week)
    #expect(StubProtocol.requests[0].url.path() == "/api/v1/agents/a1/usage")
    #expect(StubProtocol.requests[0].url.query() == "days=7")
    #expect(usage.series.first?.calls == 10 && usage.recentErrors.first?.status == 403)

    let page = try await api.agentAudit("a1", before: 20, limit: 10)
    #expect(StubProtocol.requests[1].url.query()?.contains("before=20") == true)
    #expect(page.nextBefore == 8)
    #expect(page.items[0].summary == "Odwołany klucz ap_live_7Kq2… (wszystkie naraz)")
    #expect(page.items[1].summary == "Zmiana: uprawnienia, tryb zapisu (tryb draft)")

    let report = try await api.agentPermissions("a1", check: (.tasks, .update), object: " WEB-12 ")
    let query = try #require(StubProtocol.requests[2].url.query(percentEncoded: false))
    #expect(query.contains("check=tasks:update") && query.contains("object=WEB-12"))
    #expect(report.check?.ok == false && report.limits?.writesPerMinute == 30)
    #expect(report.capabilities.first?.call == "update_task")

    _ = try await api.agentEvents("a1", before: 50, types: ["comment.created", "comment.deleted"])
    let events = try #require(StubProtocol.requests[3].url.query(percentEncoded: false))
    #expect(events.contains("actorId=a1") && events.contains("before=50"))
    #expect(events.contains("types=comment.created,comment.deleted"))
  }

  @Test("Webhooki: lista, nowy, zmiana, ping, sekret, dostawy z ponowieniem i usunięcie")
  func agentWebhookEndpoints() async throws {
    StubProtocol.reset([
      .init(json: "[\(hookJSON)]"),
      .init(status: 201, json: #"{"webhook":\#(hookJSON),"secret":"whsec_X"}"#),
      .init(json: hookJSON),
      .init(status: 201, json: deliveryJSON),
      .init(status: 201, json: #"{"webhook":\#(hookJSON),"secret":"whsec_Y"}"#),
      .init(json: "[\(deliveryJSON)]"),
      .init(json: deliveryJSON),
      .init(status: 204, json: ""),
    ])
    let api = agentsClient()
    let hooks = try await api.agentWebhooks("a1")
    #expect(StubProtocol.requests[0].url.query() == "agentId=a1")
    let hook = try #require(hooks.first)
    #expect(hook.lastDelivery?.status == .failed && hook.shortURL == "hermes.example.com/hooks")
    #expect(hook.eventsSummary == "Nowe zadanie, Wzmianka o agencie")

    var form = AgentWebhookForm()
    form.url = "https://hermes.example.com/hooks"
    form.feed = .some
    form.types = ["task.created"]
    form.notifications = ["notification.mention"]
    let created = try await api.createAgentWebhook(form.body(agentId: "a1"))
    #expect(created.secret == "whsec_X")
    #expect(StubProtocol.requests[1].method == "POST" && StubProtocol.requests[1].url.path() == "/api/v1/webhooks")
    #expect(try agentBody(1)["agentId"] as? String == "a1")
    #expect(try agentBody(1)["eventTypes"] as? [String] == ["task.created", "notification.mention"])

    try await api.updateAgentWebhook("w1", AgentWebhookBody(agentId: "a1", active: false))
    #expect(StubProtocol.requests[2].method == "PATCH" && StubProtocol.requests[2].url.path() == "/api/v1/webhooks/w1")
    #expect(try agentBody(2).count == 1 && agentBody(2)["active"] as? Bool == false)

    let ping = try await api.testAgentWebhook("w1")
    #expect(ping.eventType == "ping" && ping.status == .pending)
    #expect(StubProtocol.requests[3].url.path() == "/api/v1/webhooks/w1/test")

    #expect(try await api.rotateAgentWebhookSecret("w1").secret == "whsec_Y")
    #expect(StubProtocol.requests[4].url.path() == "/api/v1/webhooks/w1/rotate-secret")

    #expect(try await api.agentWebhookDeliveries("w1").count == 1)
    #expect(StubProtocol.requests[5].url.path() == "/api/v1/webhooks/w1/deliveries")
    #expect(StubProtocol.requests[5].url.query() == "limit=30")

    try await api.retryAgentWebhookDelivery("w1", delivery: "d1")
    #expect(StubProtocol.requests[6].method == "POST")
    #expect(StubProtocol.requests[6].url.path() == "/api/v1/webhooks/w1/deliveries/d1/retry")

    try await api.deleteAgentWebhook("w1")
    #expect(StubProtocol.requests[7].method == "DELETE" && StubProtocol.requests[7].url.path() == "/api/v1/webhooks/w1")
  }

  @Test("Formularz webhooka i walidacja jak w webie")
  func agentFormsValidation() {
    var form = AgentWebhookForm()
    #expect(form.eventTypes.count == AgentWebhookEvents.feedTypes.count + 3)
    form.notifications = []
    #expect(form.eventTypes.isEmpty)
    form.feed = .none
    #expect(form.nothing)
    #expect(AgentWebhookForm(AgentWebhook(id: "w", agentId: "a", url: "https://x.pl", eventTypes: [])).feed == .all)
    let some = AgentWebhookForm(AgentWebhook(id: "w", agentId: "a", url: "https://x.pl", eventTypes: ["task.created"]))
    #expect(some.feed == .some && some.types == ["task.created"] && some.notifications.isEmpty)
    #expect(AgentValidation.webhookURL("ftp://x.pl") == "Podaj adres http(s)://…")
    #expect(AgentValidation.name("H") == "Nazwa musi mieć co najmniej 2 znaki")
    #expect(AgentValidation.isIP("10.20.0.0/16") && AgentValidation.isIP("2001:db8::1"))
    #expect(!AgentValidation.isIP("serwer.local"))
    var p = AgentPermissions.readOnly
    p.set(.tasks, .read, false)
    #expect(p[.tasks].isEmpty)
    p.set(.users, .delete, true)
    #expect(p[.users] == [.read])
    #expect(AgentPermissionPreset.matching(.assistant) == .assistant)
    #expect(AgentResource.chat.label == "Czat i Tablica")
    #expect(AgentResource.chat.allowedActions == AgentAction.allCases)
    #expect(AgentPermissions.assistant[.chat] == [.read, .create, .update])
    p.set(.chat, .delete, true)
    #expect(p[.chat] == [.read, .delete])
    #expect(p.summary.hasSuffix("Czat i Tablica RWD"))
  }
}

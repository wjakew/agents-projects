public import APCore
public import Foundation

// Agenci i klucze API w administracji (faza I7): `/agents`, `/webhooks`, dziennik zmian agenta.
// Tylko dla administratora; zapisy mogą wymagać step-up, o który prosi pośrednik sesji.

extension APIClient {
  // MARK: Agenci

  public func agents() async throws -> [AgentDetail] {
    try json([AgentDetail].self, try await send(.get, "/agents").data)
  }

  public func agent(_ id: String) async throws -> AgentDetail {
    try json(AgentDetail.self, try await send(.get, "/agents/\(Self.enc(id))").data)
  }

  /// Nowy agent z pierwszym kluczem; pełny klucz jest tylko w tej odpowiedzi.
  public func createAgent(_ input: AgentCreateInput) async throws -> AgentCreated {
    try json(AgentCreated.self, try await send(.post, "/agents", body: try Self.encode(input)).data)
  }

  /// Zmiana profilu, dostępu, trybu albo stanu (wstrzymanie i wznowienie).
  @discardableResult
  public func updateAgent(_ id: String, _ update: AgentUpdate) async throws -> AgentDetail {
    try json(AgentDetail.self, try await send(.patch, "/agents/\(Self.enc(id))", body: try Self.encode(update)).data)
  }

  // MARK: Klucze

  public func createAgentKey(_ agentId: String, name: String, expiry: AgentKeyExpiry) async throws -> AgentKeyCreated {
    struct Body: Encodable {
      let name: String
      let expiresInDays: Int?
      func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(name, forKey: .name)
        try c.encode(expiresInDays, forKey: .expiresInDays)
      }
      enum CodingKeys: String, CodingKey { case name, expiresInDays }
    }
    let body = try Self.encode(
      Body(name: name.trimmingCharacters(in: .whitespacesAndNewlines), expiresInDays: expiry.days))
    return try json(AgentKeyCreated.self, try await send(.post, "/agents/\(Self.enc(agentId))/keys", body: body).data)
  }

  /// Lista dozwolonych adresów IP klucza; pusta = dowolny adres. Wraca agent z kluczami.
  @discardableResult
  public func updateAgentKey(_ agentId: String, key keyId: String, allowedIps: [String]) async throws -> AgentDetail {
    struct Body: Encodable { let allowedIps: [String] }
    let body = try Self.encode(Body(allowedIps: allowedIps))
    return try json(
      AgentDetail.self,
      try await send(.patch, "/agents/\(Self.enc(agentId))/keys/\(Self.enc(keyId))", body: body).data)
  }

  /// Rotacja: nowy klucz z tą samą nazwą i listą IP; stary działa jeszcze `graceHours` godzin (0, 1, 24, 168).
  public func rotateAgentKey(
    _ agentId: String, key keyId: String, graceHours: Int, expiry: AgentKeyExpiry
  ) async throws -> AgentKeyCreated {
    struct Body: Encodable {
      let graceHours: Int
      let expiresInDays: Int?
      func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(graceHours, forKey: .graceHours)
        try c.encode(expiresInDays, forKey: .expiresInDays)
      }
      enum CodingKeys: String, CodingKey { case graceHours, expiresInDays }
    }
    let body = try Self.encode(Body(graceHours: graceHours, expiresInDays: expiry.days))
    return try json(
      AgentKeyCreated.self,
      try await send(.post, "/agents/\(Self.enc(agentId))/keys/\(Self.enc(keyId))/rotate", body: body).data)
  }

  /// Odwołanie klucza: natychmiastowe i nieodwracalne.
  public func revokeAgentKey(_ agentId: String, key keyId: String) async throws {
    _ = try await send(.delete, "/agents/\(Self.enc(agentId))/keys/\(Self.enc(keyId))")
  }

  /// Odwołuje wszystkie aktywne klucze; zwraca ich liczbę.
  public func revokeAllAgentKeys(_ agentId: String) async throws -> Int {
    struct Result: Decodable { let revoked: Int }
    return try json(Result.self, try await send(.post, "/agents/\(Self.enc(agentId))/keys/revoke-all").data).revoked
  }

  // MARK: Użycie, dziennik, uprawnienia

  public func agentUsage(_ agentId: String, range: AgentUsageRange) async throws -> AgentUsage {
    let query = [URLQueryItem(name: "days", value: "\(range.rawValue)")]
    return try json(AgentUsage.self, try await send(.get, "/agents/\(Self.enc(agentId))/usage", query: query).data)
  }

  /// Zmiany konfiguracji agenta od najnowszej; `before` z `nextBefore` poprzedniej strony.
  public func agentAudit(_ agentId: String, before: Int? = nil, limit: Int = 30) async throws -> AgentAuditPage {
    var query = [URLQueryItem(name: "limit", value: "\(limit)")]
    if let before { query.append(URLQueryItem(name: "before", value: "\(before)")) }
    return try json(AgentAuditPage.self, try await send(.get, "/agents/\(Self.enc(agentId))/audit", query: query).data)
  }

  /// To samo co `GET /me/permissions` oczami agenta; z `check` sprawdza akcję (opcjonalnie na obiekcie).
  public func agentPermissions(
    _ agentId: String, check: (AgentResource, AgentAction)? = nil, object: String? = nil
  ) async throws -> AgentPermissionsReport {
    var query: [URLQueryItem] = []
    if let check { query.append(URLQueryItem(name: "check", value: "\(check.0.rawValue):\(check.1.rawValue)")) }
    if let object = object?.trimmingCharacters(in: .whitespacesAndNewlines), !object.isEmpty {
      query.append(URLQueryItem(name: "object", value: object))
    }
    return try json(
      AgentPermissionsReport.self, try await send(.get, "/agents/\(Self.enc(agentId))/permissions", query: query).data)
  }

  /// Działania jednego agenta w danych (`GET /events?actorId=`), od najnowszych.
  public func agentEvents(
    _ agentId: String, before: Int? = nil, types: [String] = [], project: String? = nil, limit: Int = 40
  ) async throws -> [ChangeEvent] {
    var query = [URLQueryItem(name: "actorId", value: agentId), URLQueryItem(name: "limit", value: "\(limit)")]
    if !types.isEmpty { query.append(URLQueryItem(name: "types", value: types.joined(separator: ","))) }
    if let project { query.append(URLQueryItem(name: "project", value: project)) }
    if let before { query.append(URLQueryItem(name: "before", value: "\(before)")) }
    struct Page: Decodable { let items: [ChangeEvent] }
    return try json(Page.self, try await send(.get, "/events", query: query).data).items
  }

  // MARK: Webhooki

  public func agentWebhooks(_ agentId: String) async throws -> [AgentWebhook] {
    try json([AgentWebhook].self, try await send(.get, "/webhooks", query: [URLQueryItem(name: "agentId", value: agentId)]).data)
  }

  /// Nowy webhook agenta (`body.agentId` wymagane); sekret podpisu tylko w tej odpowiedzi.
  public func createAgentWebhook(_ body: AgentWebhookBody) async throws -> AgentWebhookCreated {
    try json(AgentWebhookCreated.self, try await send(.post, "/webhooks", body: try Self.encode(body)).data)
  }

  @discardableResult
  public func updateAgentWebhook(_ id: String, _ body: AgentWebhookBody) async throws -> AgentWebhook {
    var patch = body
    patch.agentId = nil
    return try json(AgentWebhook.self, try await send(.patch, "/webhooks/\(Self.enc(id))", body: try Self.encode(patch)).data)
  }

  public func deleteAgentWebhook(_ id: String) async throws {
    _ = try await send(.delete, "/webhooks/\(Self.enc(id))")
  }

  /// Nowy sekret podpisu; stary przestaje działać od razu.
  public func rotateAgentWebhookSecret(_ id: String) async throws -> AgentWebhookCreated {
    try json(AgentWebhookCreated.self, try await send(.post, "/webhooks/\(Self.enc(id))/rotate-secret").data)
  }

  /// Ping testowy: dostarczenie trafia do kolejki.
  @discardableResult
  public func testAgentWebhook(_ id: String) async throws -> AgentWebhookDelivery {
    try json(AgentWebhookDelivery.self, try await send(.post, "/webhooks/\(Self.enc(id))/test").data)
  }

  public func agentWebhookDeliveries(_ id: String, limit: Int = 30) async throws -> [AgentWebhookDelivery] {
    let query = [URLQueryItem(name: "limit", value: "\(limit)")]
    return try json(
      [AgentWebhookDelivery].self, try await send(.get, "/webhooks/\(Self.enc(id))/deliveries", query: query).data)
  }

  @discardableResult
  public func retryAgentWebhookDelivery(_ id: String, delivery deliveryId: String) async throws -> AgentWebhookDelivery {
    try json(
      AgentWebhookDelivery.self,
      try await send(.post, "/webhooks/\(Self.enc(id))/deliveries/\(Self.enc(deliveryId))/retry").data)
  }
}

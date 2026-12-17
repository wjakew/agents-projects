public import APCore
import Foundation

// Administracja → Poczta i powiadomienia (faza I7, ADR-023): `/admin/mail/*` i `/admin/notifications/policy`.
// Tylko administrator; zmiany wymagają step-up (pośrednik sesji). Hasło SMTP nie wraca z serwera.

extension APIClient {
  // MARK: Dostawca

  public func mailAdminOverview() async throws -> MailAdminOverview {
    try json(MailAdminOverview.self, try await send(.get, "/admin/mail/overview").data)
  }

  public func mailAdminSettings() async throws -> MailAdminSettings {
    try json(MailAdminSettings.self, try await send(.get, "/admin/mail/settings").data)
  }

  public func updateMailAdminSettings(_ update: MailAdminSettingsUpdate) async throws -> MailAdminSettings {
    try json(MailAdminSettings.self, try await send(.put, "/admin/mail/settings", body: try Self.encode(update)).data)
  }

  /// Wiadomość testowa na adres administratora.
  public func testMailAdmin() async throws -> MailAdminTestResult {
    try json(MailAdminTestResult.self, try await send(.post, "/admin/mail/test", body: Data("{}".utf8)).data)
  }

  public func mailAdminDns() async throws -> MailAdminDns {
    try json(MailAdminDns.self, try await send(.get, "/admin/mail/dns").data)
  }

  // MARK: Dziennik

  /// Strona dziennika od najnowszych; `before` to `nextBefore` poprzedniej strony.
  public func mailAdminDeliveries(
    filter: MailAdminDeliveryFilter = .all, search: String = "", before: String? = nil, limit: Int = 50
  ) async throws -> MailAdminDeliveryPage {
    var query = [URLQueryItem(name: "filter", value: filter.rawValue), URLQueryItem(name: "limit", value: "\(limit)")]
    let q = search.trimmingCharacters(in: .whitespacesAndNewlines)
    if !q.isEmpty { query.append(URLQueryItem(name: "q", value: q)) }
    if let before { query.append(URLQueryItem(name: "before", value: before)) }
    return try json(MailAdminDeliveryPage.self, try await send(.get, "/admin/mail/deliveries", query: query).data)
  }

  public func retryMailAdminDelivery(_ id: String) async throws -> MailAdminDelivery {
    try json(
      MailAdminDelivery.self,
      try await send(.post, "/admin/mail/deliveries/\(Self.enc(id))/retry", body: Data("{}".utf8)).data)
  }

  // MARK: Blokady

  public func mailAdminSuppressions() async throws -> [MailAdminSuppression] {
    try json([MailAdminSuppression].self, try await send(.get, "/admin/mail/suppressions").data)
  }

  /// Ręczna blokada adresu; wraca pełna lista.
  public func addMailAdminSuppression(_ email: String) async throws -> [MailAdminSuppression] {
    struct Body: Encodable { let email: String }
    let body = try Self.encode(Body(email: email.trimmingCharacters(in: .whitespacesAndNewlines)))
    return try json([MailAdminSuppression].self, try await send(.post, "/admin/mail/suppressions", body: body).data)
  }

  public func removeMailAdminSuppression(_ email: String) async throws -> [MailAdminSuppression] {
    try json(
      [MailAdminSuppression].self, try await send(.delete, "/admin/mail/suppressions/\(Self.enc(email))").data)
  }

  // MARK: Szablony

  public func mailAdminTemplates() async throws -> MailAdminTemplates {
    try json(MailAdminTemplates.self, try await send(.get, "/admin/mail/templates").data)
  }

  public func updateMailAdminTemplate(
    _ kind: MailAdminTemplateKind, subject: String, body: String
  ) async throws -> MailAdminTemplates {
    struct Body: Encodable {
      let subject: String
      let body: String
    }
    let data = try Self.encode(Body(subject: subject, body: body))
    return try json(
      MailAdminTemplates.self, try await send(.put, "/admin/mail/templates/\(kind.rawValue)", body: data).data)
  }

  /// Przywraca treść domyślną.
  public func resetMailAdminTemplate(_ kind: MailAdminTemplateKind) async throws -> MailAdminTemplates {
    try json(MailAdminTemplates.self, try await send(.delete, "/admin/mail/templates/\(kind.rawValue)").data)
  }

  // MARK: Zasady powiadomień

  public func mailAdminPolicy() async throws -> MailAdminPolicy {
    try json(MailAdminPolicy.self, try await send(.get, "/admin/notifications/policy").data)
  }

  public func updateMailAdminPolicy(_ update: MailAdminPolicyUpdate) async throws -> MailAdminPolicy {
    try json(
      MailAdminPolicy.self, try await send(.put, "/admin/notifications/policy", body: try Self.encode(update)).data)
  }
}

public import APCore
import Foundation

// Administracja → Aplikacja mobilna (faza I7): `/mobile/admin/*`. Tylko administrator; zmiany wymagają step-up,
// o który prosi pośrednik sesji. Sekrety (klucz aplikacji, plik .p8) nie trafiają do logów.
// Próbne powiadomienie: `sendTestPush()` w Push.swift.

extension APIClient {
  // MARK: Klucze aplikacji

  public func appKeys() async throws -> [AppKey] {
    try json([AppKey].self, try await send(.get, "/mobile/admin/keys").data)
  }

  /// Nowy klucz; `expiresAt` nil = bezterminowo. Sekret i link połączenia wracają tylko raz.
  public func createAppKey(name: String, expiresAt: Date?) async throws -> AppKeyCreated {
    struct Body: Encodable {
      let name: String
      let expiresAt: String?

      func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(name, forKey: .name)
        try c.encode(expiresAt, forKey: .expiresAt)
      }

      enum CodingKeys: String, CodingKey { case name, expiresAt }
    }
    let body = try Self.encode(
      Body(
        name: name.trimmingCharacters(in: .whitespacesAndNewlines),
        expiresAt: expiresAt?.formatted(Date.ISO8601FormatStyle(includingFractionalSeconds: true))))
    return try json(AppKeyCreated.self, try await send(.post, "/mobile/admin/keys", body: body).data)
  }

  /// Rotacja: nowy klucz o tej samej nazwie, stary działa jeszcze `graceDays` dni.
  public func rotateAppKey(_ id: String, graceDays: Int) async throws -> AppKeyCreated {
    struct Body: Encodable { let graceDays: Int }
    let body = try Self.encode(Body(graceDays: graceDays))
    return try json(
      AppKeyCreated.self, try await send(.post, "/mobile/admin/keys/\(Self.enc(id))/rotate", body: body).data)
  }

  /// Odwołanie; `revokeDevices` wylogowuje też urządzenia zarejestrowane tym kluczem.
  @discardableResult
  public func revokeAppKey(_ id: String, revokeDevices: Bool) async throws -> AppKey {
    struct Body: Encodable { let revokeDevices: Bool }
    let body = try Self.encode(Body(revokeDevices: revokeDevices))
    return try json(AppKey.self, try await send(.post, "/mobile/admin/keys/\(Self.enc(id))/revoke", body: body).data)
  }

  // MARK: Zasady

  public func mobileAdminSettings() async throws -> MobileAdminSettings {
    try json(MobileAdminSettings.self, try await send(.get, "/mobile/admin/settings").data)
  }

  /// Zapis tylko zmienionych pól.
  public func updateMobileAdminSettings(_ update: MobileAdminSettingsUpdate) async throws -> MobileAdminSettings {
    try json(
      MobileAdminSettings.self, try await send(.patch, "/mobile/admin/settings", body: try Self.encode(update)).data)
  }

  // MARK: Urządzenia

  public func mobileAdminDevices(_ filter: MobileAdminDeviceFilter = .active) async throws -> [MobileAdminDevice] {
    let query = [URLQueryItem(name: "status", value: filter.rawValue)]
    return try json([MobileAdminDevice].self, try await send(.get, "/mobile/admin/devices", query: query).data)
  }

  /// Zdalne wylogowanie urządzenia (204).
  public func revokeMobileAdminDevice(_ id: String) async throws {
    _ = try await send(.post, "/mobile/admin/devices/\(Self.enc(id))/revoke", body: Data("{}".utf8))
  }

  // MARK: APNs

  /// Klucz .p8 jest szyfrowany na serwerze i nigdy nie wraca w odpowiedzi.
  public func saveMobileAdminPushCredentials(_ input: MobileAdminPushCredentials) async throws -> MobileAdminPushStatus {
    try json(
      MobileAdminPushStatus.self,
      try await send(.put, "/mobile/admin/push-credentials", body: try Self.encode(input.normalized)).data)
  }

  public func removeMobileAdminPushCredentials() async throws -> MobileAdminPushStatus {
    try json(MobileAdminPushStatus.self, try await send(.delete, "/mobile/admin/push-credentials").data)
  }
}

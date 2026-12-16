public import APCore
import Foundation

// Powiadomienia push (faza I6): token APNs, preferencje urządzenia, treść dla rozszerzenia, akcje.

extension APIClient {
  /// Token APNs tego telefonu; serwer odbiera go innemu urządzeniu, jeśli tam był (ponowne logowanie).
  @discardableResult
  public func registerPush(token: String, environment: PushEnvironment) async throws -> MobileDevice {
    struct Body: Encodable {
      let token: String
      let environment: PushEnvironment
    }
    let body = try Self.encode(Body(token: token, environment: environment))
    return try json(MobileDevice.self, try await send(.put, "/mobile/devices/current/push", body: body).data)
  }

  /// Wyłącza push na tym telefonie (serwer zapomina token).
  public func unregisterPush() async throws {
    _ = try await send(.delete, "/mobile/devices/current/push")
  }

  /// Urządzenie, z którego idzie żądanie (z listy urządzeń osoby).
  public func currentDevice() async throws -> MobileDevice? {
    try json([MobileDevice].self, try await send(.get, "/mobile/devices").data).first { $0.current }
  }

  /// Typy powiadomień i godziny ciszy tego urządzenia; `quietHours: .some(nil)` wyłącza ciszę.
  @discardableResult
  public func updateDevicePreferences(
    pushTypes: [NotificationKind]? = nil, quietHours: QuietHours?? = nil
  ) async throws -> MobileDevice {
    struct Body: Encodable {
      let pushTypes: [NotificationKind]?
      let quietHours: QuietHours??

      func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(pushTypes, forKey: .pushTypes)
        // Podwójny Optional: brak klucza = bez zmian, null = wyłączenie ciszy.
        if let quietHours { try c.encode(quietHours, forKey: .quietHours) }
      }

      enum CodingKeys: String, CodingKey { case pushTypes, quietHours }
    }
    let body = try Self.encode(Body(pushTypes: pushTypes, quietHours: quietHours))
    return try json(
      MobileDevice.self, try await send(.patch, "/mobile/devices/current/preferences", body: body).data)
  }

  /// Treść powiadomienia w trybie prywatnym. 404: starsze niż 24 h albo obiekt niedostępny.
  public func pushContent(_ pushId: String) async throws -> PushContent {
    try json(PushContent.self, try await send(.get, "/mobile/push/\(Self.enc(pushId))").data)
  }

  /// Akcja z ekranu blokady albo z Centrum powiadomień.
  public func perform(_ action: NotificationAction, notification id: String) async throws {
    _ = try await send(.post, "/mobile/notifications/\(Self.enc(id))/actions", body: try Self.encode(action))
  }

  /// Próbne powiadomienie na urządzenia administratora (Administracja → Aplikacja).
  public func sendTestPush() async throws -> Int {
    struct Result: Decodable {
      struct Device: Decodable { let ok: Bool }
      let devices: [Device]
    }
    return try json(Result.self, try await send(.post, "/mobile/admin/push-credentials/test").data).devices
      .filter(\.ok).count
  }
}

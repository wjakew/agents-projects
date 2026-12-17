public import APCore
import Foundation

// Konto i bezpieczeństwo (faza I7): preferencje e-mail, hasło, kody zapasowe, urządzenia, sesje.

/// Typ powiadomienia w e-mailu zbiorczym; `locked` = obowiązkowy w zasadach organizacji.
public struct EmailPreference: Sendable, Hashable, Codable {
  public var type: NotificationKind
  public var enabled: Bool
  public var locked: Bool

  public init(type: NotificationKind, enabled: Bool, locked: Bool = false) {
    self.type = type
    self.enabled = enabled
    self.locked = locked
  }
}

/// Ustawienia konta z `GET /auth/me` potrzebne na ekranie Konto (poza `Me`).
public struct AccountSettings: Sendable, Hashable, Codable {
  public var notifyEmail: Bool
  public var emailTypes: [EmailPreference]
  public var totpEnabled: Bool
  public var recoveryCodesLeft: Int
  /// Konto pokazowe (ADR-026): bez TOTP; starsze serwery nie wysyłają pola.
  public var demo: Bool?

  public init(
    notifyEmail: Bool, emailTypes: [EmailPreference], totpEnabled: Bool = true, recoveryCodesLeft: Int = 10,
    demo: Bool? = nil
  ) {
    self.notifyEmail = notifyEmail
    self.emailTypes = emailTypes
    self.totpEnabled = totpEnabled
    self.recoveryCodesLeft = recoveryCodesLeft
    self.demo = demo
  }

  /// Usunięcie konta wymaga kodu z aplikacji albo kodu zapasowego (poza kontem pokazowym).
  public var deletionNeedsCode: Bool { totpEnabled && demo != true }
}

extension APIClient {
  public func accountSettings() async throws -> AccountSettings {
    try json(AccountSettings.self, try await send(.get, "/auth/me").data)
  }

  /// E-mail zbiorczy: włączenie i typy. `emailTypes` to wybrane typy bez obowiązkowych.
  @discardableResult
  public func updateEmailPreferences(notifyEmail: Bool? = nil, emailTypes: [NotificationKind]? = nil)
    async throws -> AccountSettings
  {
    struct Body: Encodable {
      let notifyEmail: Bool?
      let emailTypes: [NotificationKind]?
    }
    let body = try Self.encode(Body(notifyEmail: notifyEmail, emailTypes: emailTypes))
    return try json(AccountSettings.self, try await send(.patch, "/auth/me/preferences", body: body).data)
  }

  /// Zmiana hasła (z aplikacji wymaga step-up); inne sesje zostają wylogowane.
  public func changePassword(current: String, new: String) async throws {
    struct Body: Encodable {
      let currentPassword: String
      let newPassword: String
    }
    _ = try await send(.post, "/auth/password", body: try Self.encode(Body(currentPassword: current, newPassword: new)))
  }

  /// Nowe kody zapasowe; poprzednie przestają działać.
  public func regenerateRecoveryCodes(code: String) async throws -> [String] {
    struct Body: Encodable { let code: String }
    struct Result: Decodable { let codes: [String] }
    let data = try await send(.post, "/auth/totp/recovery-codes", body: try Self.encode(Body(code: code))).data
    return try json(Result.self, data).codes
  }

  /// Usunięcie własnego konta (ADR-027): anonimizacja na serwerze, koniec wszystkich sesji. Nieodwracalne.
  /// `code` albo `recoveryCode`, gdy konto ma TOTP (konto pokazowe: sam `password`).
  public func deleteAccount(password: String, code: String? = nil, recoveryCode: String? = nil) async throws {
    struct Body: Encodable {
      let password: String
      let code: String?
      let recoveryCode: String?
    }
    let body = try Self.encode(Body(password: password, code: code, recoveryCode: recoveryCode))
    _ = try await send(.post, "/auth/account/delete", body: body)
  }

  /// Wylogowanie ze wszystkich urządzeń, także tego.
  public func logoutAll() async throws {
    _ = try await send(.post, "/auth/logout-all")
  }

  /// Telefony i tablety zalogowane na tym koncie.
  public func myDevices() async throws -> [MobileDevice] {
    try json([MobileDevice].self, try await send(.get, "/mobile/devices").data)
  }

  /// Wylogowuje inne urządzenie tej osoby.
  public func removeDevice(id: String) async throws {
    _ = try await send(.delete, "/mobile/devices/\(Self.enc(id))")
  }
}

/// Reguły hasła z `@ap/shared` (`PASSWORD_MIN`, `isWeakPassword`), sprawdzane lokalnie przed wysłaniem.
public enum PasswordRules {
  public static let minLength = 12
  static let common: Set<String> = [
    "password1234", "password12345", "password123456", "passwordpassword", "qwertyuiopas", "qwertyuiop12",
    "qwerty123456", "123456789012", "1234567890ab", "abcdefghijkl", "iloveyou1234", "administrator",
    "administrator1", "welcome12345", "letmein12345", "zaq12wsxcde3", "1qaz2wsx3edc", "q1w2e3r4t5y6",
    "haslo1234567", "haslohaslo12", "mojehaslo123", "polska123456", "agentsproject", "changeme1234",
  ]

  /// Hasło trywialne: z listy popularnych, jeden powtórzony znak albo ciąg kolejnych znaków.
  public static func isWeak(_ password: String) -> Bool {
    let p = Array(password.lowercased().utf16)
    if common.contains(password.lowercased()) { return true }
    guard let first = p.first else { return true }
    if p.allSatisfy({ $0 == first }) { return true }
    for i in p.indices.dropFirst() {
      let d = Int(p[i]) - Int(p[i - 1])
      if d != 1 && d != -1 { return false }
    }
    return true
  }

  /// Siła 0–3 jak w webie (`strength` w account-security.tsx).
  public static func strength(_ pw: String) -> Int {
    guard !pw.isEmpty, pw.count >= minLength, !isWeak(pw) else { return 0 }
    let kinds = [
      pw.contains { ("a"..."z").contains($0) }, pw.contains { ("A"..."Z").contains($0) },
      pw.contains { ("0"..."9").contains($0) },
      pw.contains { !(("a"..."z").contains($0) || ("A"..."Z").contains($0) || ("0"..."9").contains($0)) },
    ].filter { $0 }.count
    if pw.count >= 20 || (pw.count >= 16 && kinds >= 3) { return 3 }
    return kinds >= 3 || pw.count >= 16 ? 2 : 1
  }
}

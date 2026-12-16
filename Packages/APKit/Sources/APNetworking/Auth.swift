public import APCore
public import APSecurity
public import Foundation

// Logowanie i sesja aplikacji (docs/aplikacja-ios.md, sekcje 3–6) w typach aplikacji. Wygenerowane typy
// zostają w module; reszta pakietu widzi tylko te poniżej.

/// Zasady instancji z handshake i bootstrap.
public struct Policy: Sendable, Equatable, Codable {
  public var idleDays: Int
  public var maxDays: Int
  public var requireBiometric: Bool
  public var requireAttest: Bool
  public var pushContentMode: String
  /// SHA-256 (base64) kluczy publicznych certyfikatów serwera; puste = bez przypinania.
  public var pinnedSpki: [String]

  public init(
    idleDays: Int = 30, maxDays: Int = 0, requireBiometric: Bool = false, requireAttest: Bool = false,
    pushContentMode: String = "private", pinnedSpki: [String] = []
  ) {
    self.idleDays = idleDays
    self.maxDays = maxDays
    self.requireBiometric = requireBiometric
    self.requireAttest = requireAttest
    self.pushContentMode = pushContentMode
    self.pinnedSpki = pinnedSpki
  }

  init(_ p: Components.Schemas.MobilePolicy) {
    self.init(
      idleDays: p.idleDays, maxDays: p.maxDays, requireBiometric: p.requireBiometric,
      requireAttest: p.requireAttest, pushContentMode: p.pushContentMode.rawValue, pinnedSpki: p.pinnedSpki)
  }
}

/// Para tokenów sesji urządzenia. Refresh token działa raz: każde odświeżenie daje nową parę.
public struct SessionTokens: Sendable, Equatable, Codable {
  public var accessToken: String
  public var accessExpiresAt: Date
  public var refreshToken: String
  public var refreshExpiresAt: Date
  public var sessionExpiresAt: Date?
  public var deviceId: String
  public var deviceName: String

  public init(
    accessToken: String, accessExpiresAt: Date, refreshToken: String, refreshExpiresAt: Date,
    sessionExpiresAt: Date? = nil, deviceId: String, deviceName: String
  ) {
    self.accessToken = accessToken
    self.accessExpiresAt = accessExpiresAt
    self.refreshToken = refreshToken
    self.refreshExpiresAt = refreshExpiresAt
    self.sessionExpiresAt = sessionExpiresAt
    self.deviceId = deviceId
    self.deviceName = deviceName
  }

  init(_ t: Components.Schemas.MobileTokens, now: Date = Date()) {
    self.init(
      accessToken: t.accessToken, accessExpiresAt: now.addingTimeInterval(TimeInterval(t.accessExpiresIn)),
      refreshToken: t.refreshToken, refreshExpiresAt: t.refreshExpiresAt, sessionExpiresAt: t.sessionExpiresAt,
      deviceId: t.device.id, deviceName: t.device.name)
  }
}

/// Krok konfiguracji konta, którego wymaga serwer przed pełnym dostępem.
public enum AccountSetup: String, Sendable, Equatable, Codable {
  /// Hasło tymczasowe: trzeba ustawić własne.
  case password
  /// Konto bez weryfikacji dwuetapowej: trzeba włączyć TOTP.
  case totp
}

/// Wynik kroku logowania.
public enum LoginResult: Sendable, Equatable {
  case signedIn(SessionTokens)
  /// Drugi krok: kod z aplikacji uwierzytelniającej (bilet ważny `expiresIn` sekund).
  case totpRequired(ticket: String, expiresIn: Int)
  /// Zalogowano, ale tokeny działają tylko na konfigurację konta.
  case setupRequired(AccountSetup, SessionTokens)
}

/// Opis urządzenia przy logowaniu (lista sesji w przeglądarce).
public struct DeviceInfo: Sendable, Equatable {
  public var name: String
  public var model: String
  public var osVersion: String
  public var appVersion: String

  public init(name: String, model: String, osVersion: String, appVersion: String) {
    self.name = name
    self.model = model
    self.osVersion = osVersion
    self.appVersion = appVersion
  }
}

/// Zalogowana osoba (`GET /auth/me`).
public struct Me: Sendable, Equatable, Codable {
  public let id: String
  public let email: String
  public let name: String
  public let role: Role
  public let avatarColor: String
  public let totpEnabled: Bool
  public let setup: AccountSetup?
  public let recoveryCodesLeft: Int

  public init(
    id: String, email: String, name: String, role: Role, avatarColor: String = "#6b778c",
    totpEnabled: Bool = true, setup: AccountSetup? = nil, recoveryCodesLeft: Int = 10
  ) {
    self.id = id
    self.email = email
    self.name = name
    self.role = role
    self.avatarColor = avatarColor
    self.totpEnabled = totpEnabled
    self.setup = setup
    self.recoveryCodesLeft = recoveryCodesLeft
  }
}

/// Sekret TOTP do dodania w aplikacji Hasła albo innej aplikacji uwierzytelniającej.
public struct TotpSecret: Sendable, Equatable {
  /// Sekret base32 do przepisania ręcznie.
  public let secret: String
  /// Link `otpauth://totp/…`; iOS otwiera go w aplikacji Hasła.
  public let uri: URL?
}

extension APIClient {
  /// Jednorazowe wyzwanie App Attest (5 minut).
  public func attestChallenge() async throws -> String {
    try await client.createAttestChallenge().ok.body.json.challenge
  }

  /// Pierwszy krok logowania: e-mail, hasło, klucz publiczny DPoP i opcjonalnie App Attest.
  public func login(
    email: String, password: String, device: DeviceInfo, jwk: JWK, attestation: AppAttest.Attestation?
  ) async throws -> LoginResult {
    let body = Components.Schemas.MobileLogin(
      email: email, password: password,
      device: .init(
        name: device.name, model: device.model, osVersion: device.osVersion, appVersion: device.appVersion),
      dpopJwk: .init(kty: .ec, crv: .p256, x: jwk.x, y: jwk.y),
      attestation: attestation.map { .init(challenge: $0.challenge, keyId: $0.keyId, attestation: $0.attestation) })
    return Self.result(try await client.mobileLogin(body: .json(body)).ok.body.json)
  }

  /// Drugi krok: kod TOTP albo kod zapasowy z biletem z pierwszego kroku.
  public func loginTotp(ticket: String, code: String? = nil, recoveryCode: String? = nil) async throws
    -> LoginResult
  {
    let body = Components.Schemas.MobileLoginTotp(
      value1: code.map { .init(mfaTicket: ticket, code: $0) },
      value2: recoveryCode.map { .init(mfaTicket: ticket, recoveryCode: $0) })
    return Self.result(try await client.mobileLoginTotp(body: .json(body)).ok.body.json)
  }

  /// Nowa para tokenów; stary refresh token przestaje działać.
  public func refresh(_ refreshToken: String) async throws -> SessionTokens {
    SessionTokens(try await client.refreshTokens(body: .json(.init(refreshToken: refreshToken))).ok.body.json)
  }

  /// Potwierdzenie kodem TOTP przed operacją wrażliwą; zwraca termin ważności potwierdzenia.
  public func stepUp(code: String) async throws -> Date {
    try await client.stepUp(body: .json(.init(code: code))).ok.body.json.validUntil
  }

  /// Wylogowanie tego urządzenia na serwerze.
  public func logout() async throws {
    _ = try await client.mobileLogout().noContent
  }

  public func me() async throws -> Me {
    let m = try await client.getAuthMe().ok.body.json
    return Me(
      id: m.id, email: m.email, name: m.name, role: Role(rawValue: m.role.rawValue) ?? .viewer,
      avatarColor: m.avatarColor, totpEnabled: m.totpEnabled,
      setup: m.setup.flatMap { AccountSetup(rawValue: $0.rawValue) }, recoveryCodesLeft: m.recoveryCodesLeft)
  }

  /// Własne hasło zamiast tymczasowego (konfiguracja konta).
  public func setupPassword(_ newPassword: String) async throws {
    _ = try await client.setupPassword(body: .json(.init(newPassword: newPassword))).noContent
  }

  /// Nowy sekret TOTP (jeszcze nie włączony).
  public func totpSetup() async throws -> TotpSecret {
    let s = try await client.setupTotp().ok.body.json
    return TotpSecret(secret: s.secret, uri: URL(string: s.uri))
  }

  /// Włącza TOTP kodem z aplikacji uwierzytelniającej; zwraca kody zapasowe.
  public func totpEnable(code: String) async throws -> [String] {
    try await client.enableTotp(body: .json(.init(code: code))).ok.body.json.codes
  }

  /// Link do ustawienia nowego hasła na adres e-mail (odpowiedź taka sama, gdy konta nie ma).
  public func requestPasswordReset(email: String) async throws {
    _ = try await client.requestPasswordReset(body: .json(.init(email: email))).noContent
  }

  static func result(_ r: Components.Schemas.MobileLoginResult) -> LoginResult {
    switch r {
    case .ok(let t): .signedIn(SessionTokens(t))
    case .totpRequired(let t): .totpRequired(ticket: t.mfaTicket, expiresIn: t.expiresIn)
    case .setupRequired(let s):
      .setupRequired(AccountSetup(rawValue: s.value2.setup.rawValue) ?? .totp, SessionTokens(s.value1))
    }
  }
}

public import Foundation

// Administracja → Aplikacja mobilna (faza I7): klucze aplikacji, urządzenia, dane APNs i zasady.
// Typy jak `AppKeyDto`, `AdminMobileDeviceDto`, `MobileSettingsDto` w packages/shared/src/mobile.ts.

/// Stan klucza aplikacji (`AppKeyStatus`).
public enum AppKeyStatus: String, Sendable, Codable, CaseIterable {
  case active, grace, expired, revoked

  public var label: String {
    switch self {
    case .active: "Aktywny"
    case .grace: "Zastąpiony"
    case .expired: "Wygasły"
    case .revoked: "Odwołany"
    }
  }

  public var tone: Tone {
    switch self {
    case .active: .green
    case .grace: .amber
    case .expired: .grey
    case .revoked: .red
    }
  }
}

/// Klucz aplikacji bez sekretu (`AppKeyDto`).
public struct AppKey: Sendable, Hashable, Codable, Identifiable {
  public var id: String
  public var name: String
  public var prefix: String
  public var status: AppKeyStatus
  public var expiresAt: Date?
  /// Do kiedy działa po rotacji.
  public var graceUntil: Date?
  public var revokedAt: Date?
  public var lastUsedAt: Date?
  public var devices: Int
  public var rotatedFromId: String?
  public var createdBy: String?
  public var createdAt: Date

  public init(
    id: String, name: String, prefix: String, status: AppKeyStatus = .active, expiresAt: Date? = nil,
    graceUntil: Date? = nil, revokedAt: Date? = nil, lastUsedAt: Date? = nil, devices: Int = 0,
    rotatedFromId: String? = nil, createdBy: String? = nil, createdAt: Date = Date()
  ) {
    self.id = id
    self.name = name
    self.prefix = prefix
    self.status = status
    self.expiresAt = expiresAt
    self.graceUntil = graceUntil
    self.revokedAt = revokedAt
    self.lastUsedAt = lastUsedAt
    self.devices = devices
    self.rotatedFromId = rotatedFromId
    self.createdBy = createdBy
    self.createdAt = createdAt
  }

  /// Dopisek przy statusie (`statusNote` w webie).
  public var statusNote: String {
    let day = { (d: Date) in d.formatted(.dateTime.day().month(.abbreviated).year()) }
    switch status {
    case .grace: return graceUntil.map { "działa do \(day($0))" } ?? ""
    case .active: return expiresAt.map { "wygasa \(day($0))" } ?? "bezterminowo"
    case .revoked: return revokedAt.map(day) ?? ""
    case .expired: return ""
    }
  }
}

/// Nowy albo zrotowany klucz: sekret i link połączenia pokazywane administratorowi jeden raz.
public struct AppKeyCreated: Sendable, Hashable, Codable {
  public var key: AppKey
  public var secret: String
  /// `agentsproject://connect?server=…&key=…` (`buildConnectUri`): treść kodu QR.
  public var connectUri: String

  public init(key: AppKey, secret: String, connectUri: String) {
    self.key = key
    self.secret = secret
    self.connectUri = connectUri
  }

  /// Adres serwera z linku połączenia (pokazywany pod kodem QR).
  public var server: String {
    URLComponents(string: connectUri)?.queryItems?.first { $0.name == "server" }?.value ?? ""
  }
}

/// Okres ważności nowego klucza (`ExpirySelect`: 30, 90, 365 dni albo bezterminowo).
public enum AppKeyExpiry: Int, Sendable, CaseIterable, Identifiable {
  case days30 = 30
  case days90 = 90
  case days365 = 365
  case never = 0

  public var id: Int { rawValue }

  public var label: String { self == .never ? "Bezterminowo" : "\(rawValue) dni" }

  /// Data wygaśnięcia klucza wydanego `now`; nil = bezterminowo.
  public func expiresAt(from now: Date = Date()) -> Date? {
    self == .never ? nil : now.addingTimeInterval(Double(rawValue) * 86_400)
  }

  /// `expiryLabel` w webie: „bezterminowo” albo „do 16 sty 2027”.
  public func hint(from now: Date = Date()) -> String {
    guard let date = expiresAt(from: now) else { return "bezterminowo" }
    return "do \(date.formatted(.dateTime.day().month(.abbreviated).year()))"
  }
}

/// Okres przejściowy przy rotacji (`GRACE` w webie).
public enum AppKeyGrace: Int, Sendable, CaseIterable, Identifiable {
  case week = 7
  case day = 1
  case month = 30
  case none = 0

  public var id: Int { rawValue }

  public var label: String {
    switch self {
    case .week: "7 dni"
    case .day: "1 dzień"
    case .month: "30 dni"
    case .none: "Bez okresu"
    }
  }

  public var detail: String {
    switch self {
    case .week: "Zalecane: czas na rozesłanie nowego klucza."
    case .day: "Gdy wszyscy dostaną nowy klucz od razu."
    case .month: "Duży zespół albo urządzenia rzadko używane."
    case .none: "Stary klucz przestaje działać od razu (np. po wycieku)."
    }
  }
}

/// Tryb treści powiadomień na ekranie blokady (`PUSH_CONTENT_MODES`).
public enum MobileAdminPushMode: String, Sendable, Codable, CaseIterable {
  case `private`, title, full

  public var label: String {
    switch self {
    case .private: "Prywatny: treść pobiera aplikacja (zalecane)"
    case .title: "Tytuł: typ powiadomienia i klucz obiektu"
    case .full: "Pełny: tytuł i fragment treści"
    }
  }

  public var detail: String {
    switch self {
    case .private: "Apple widzi tylko „Nowe powiadomienie”; treść pobiera aplikacja z serwera."
    case .title: "Apple widzi typ powiadomienia i klucz obiektu, np. AP-142."
    case .full: "Apple widzi tytuł i fragment treści."
    }
  }
}

/// Droga powiadomień push (`PUSH_MODES`, ADR-031): bezpośrednio do APNs albo przez przekaźnik push wydawcy.
public enum MobileAdminPushDelivery: String, Sendable, Codable, CaseIterable {
  case direct, relay

  public var label: String {
    switch self {
    case .direct: "Bezpośrednio do Apple (klucz .p8)"
    case .relay: "Przez przekaźnik push"
    }
  }

  public var detail: String {
    switch self {
    case .direct: "Serwer trzyma klucz .p8 i łączy się z Apple sam."
    case .relay: "Klucz .p8 zostaje u wydawcy aplikacji; serwer ma tylko klucz przekaźnika."
    }
  }
}

/// Przekaźnik push bez klucza (`PushRelayStatusDto`).
public struct MobileAdminPushRelayStatus: Sendable, Hashable, Codable {
  public var configured: Bool
  public var url: String?
  /// Nazwa klienta według przekaźnika.
  public var client: String?
  public var updatedAt: Date?

  public init(configured: Bool = false, url: String? = nil, client: String? = nil, updatedAt: Date? = nil) {
    self.configured = configured
    self.url = url
    self.client = client
    self.updatedAt = updatedAt
  }
}

/// Dane APNs bez klucza (`PushCredentialsStatusDto`). `configured` dotyczy klucza .p8, `active`: wysyłka
/// aktywną drogą (`mode`) jest możliwa.
public struct MobileAdminPushStatus: Sendable, Hashable, Codable {
  public var configured: Bool
  public var keyId: String?
  public var teamId: String?
  public var bundleId: String?
  public var updatedAt: Date?
  public var lastTestAt: Date?
  public var lastTestOk: Bool?
  /// Ostatni błąd APNs albo przekaźnika, np. BadDeviceToken, InvalidProviderToken, RelayUnauthorized.
  public var lastError: String?
  public var mode: MobileAdminPushDelivery
  public var active: Bool
  public var relay: MobileAdminPushRelayStatus

  public init(
    configured: Bool = false, keyId: String? = nil, teamId: String? = nil, bundleId: String? = nil,
    updatedAt: Date? = nil, lastTestAt: Date? = nil, lastTestOk: Bool? = nil, lastError: String? = nil,
    mode: MobileAdminPushDelivery = .direct, active: Bool? = nil,
    relay: MobileAdminPushRelayStatus = MobileAdminPushRelayStatus()
  ) {
    self.configured = configured
    self.keyId = keyId
    self.teamId = teamId
    self.bundleId = bundleId
    self.updatedAt = updatedAt
    self.lastTestAt = lastTestAt
    self.lastTestOk = lastTestOk
    self.lastError = lastError
    self.mode = mode
    self.active = active ?? configured
    self.relay = relay
  }

  private enum CodingKeys: String, CodingKey {
    case configured, keyId, teamId, bundleId, updatedAt, lastTestAt, lastTestOk, lastError, mode, active, relay
  }

  /// Serwery sprzed ADR-031 nie wysyłają `mode`, `active` ani `relay`: wtedy działa tylko klucz .p8.
  /// Nieznana przyszła droga też nie psuje ekranu (traktujemy ją jak bezpośrednią).
  public init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    let configured = try c.decode(Bool.self, forKey: .configured)
    let rawMode = try? c.decodeIfPresent(String.self, forKey: .mode)
    self.init(
      configured: configured,
      keyId: try c.decodeIfPresent(String.self, forKey: .keyId),
      teamId: try c.decodeIfPresent(String.self, forKey: .teamId),
      bundleId: try c.decodeIfPresent(String.self, forKey: .bundleId),
      updatedAt: try c.decodeIfPresent(Date.self, forKey: .updatedAt),
      lastTestAt: try c.decodeIfPresent(Date.self, forKey: .lastTestAt),
      lastTestOk: try c.decodeIfPresent(Bool.self, forKey: .lastTestOk),
      lastError: try c.decodeIfPresent(String.self, forKey: .lastError),
      mode: rawMode.flatMap(MobileAdminPushDelivery.init(rawValue:)) ?? .direct,
      active: (try? c.decodeIfPresent(Bool.self, forKey: .active)) ?? nil,
      relay: (try? c.decodeIfPresent(MobileAdminPushRelayStatus.self, forKey: .relay)) ?? MobileAdminPushRelayStatus())
  }

  /// Wysyłka idzie przez przekaźnik wydawcy.
  public var viaRelay: Bool { mode == .relay }

  /// Podpowiedź pod błędem APNs (jak w zakładce Powiadomienia w webie).
  public var errorHint: String? {
    guard let lastError else { return nil }
    if viaRelay {
      return lastError == "RelayUnauthorized"
        ? "Przekaźnik odrzucił klucz: poproś wydawcę o nowy."
        : "Jeśli błąd się powtarza, skontaktuj się z wydawcą aplikacji."
    }
    if lastError.contains("ProviderToken") {
      return "Sprawdź Key ID, Team ID i czy klucz nie został unieważniony w Apple Developer."
    }
    if lastError.contains("Topic") { return "Bundle ID nie pasuje do aplikacji albo klucza." }
    return "Szczegóły w dokumentacji APNs."
  }
}

/// Zasady aplikacji mobilnej i stan APNs (`MobileSettingsDto`).
public struct MobileAdminSettings: Sendable, Hashable, Codable {
  public var instanceId: String
  public var name: String
  public var enabled: Bool
  public var minAppVersion: String
  public var idleDays: Int
  public var maxDays: Int
  public var requireBiometric: Bool
  public var requireAttest: Bool
  public var appId: String?
  public var pushContentMode: MobileAdminPushMode
  public var pinnedSpki: [String]
  public var push: MobileAdminPushStatus
  public var updatedAt: Date?

  public init(
    instanceId: String, name: String, enabled: Bool = true, minAppVersion: String = "1.0.0", idleDays: Int = 30,
    maxDays: Int = 180, requireBiometric: Bool = false, requireAttest: Bool = false, appId: String? = nil,
    pushContentMode: MobileAdminPushMode = .private, pinnedSpki: [String] = [],
    push: MobileAdminPushStatus = MobileAdminPushStatus(), updatedAt: Date? = nil
  ) {
    self.instanceId = instanceId
    self.name = name
    self.enabled = enabled
    self.minAppVersion = minAppVersion
    self.idleDays = idleDays
    self.maxDays = maxDays
    self.requireBiometric = requireBiometric
    self.requireAttest = requireAttest
    self.appId = appId
    self.pushContentMode = pushContentMode
    self.pinnedSpki = pinnedSpki
    self.push = push
    self.updatedAt = updatedAt
  }
}

/// Zmiana zasad (`updateMobileSettingsSchema`): tylko zmienione pola; `appId: .some(nil)` usuwa identyfikator.
public struct MobileAdminSettingsUpdate: Sendable, Equatable, Encodable {
  public var name: String?
  public var enabled: Bool?
  public var minAppVersion: String?
  public var idleDays: Int?
  public var maxDays: Int?
  public var requireBiometric: Bool?
  public var requireAttest: Bool?
  public var appId: String??
  public var pushContentMode: MobileAdminPushMode?
  public var pinnedSpki: [String]?

  public init() {}

  public var isEmpty: Bool { self == MobileAdminSettingsUpdate() }

  enum CodingKeys: String, CodingKey {
    case name, enabled, minAppVersion, idleDays, maxDays, requireBiometric, requireAttest, appId
    case pushContentMode, pinnedSpki
  }

  public func encode(to encoder: any Encoder) throws {
    var c = encoder.container(keyedBy: CodingKeys.self)
    try c.encodeIfPresent(name, forKey: .name)
    try c.encodeIfPresent(enabled, forKey: .enabled)
    try c.encodeIfPresent(minAppVersion, forKey: .minAppVersion)
    try c.encodeIfPresent(idleDays, forKey: .idleDays)
    try c.encodeIfPresent(maxDays, forKey: .maxDays)
    try c.encodeIfPresent(requireBiometric, forKey: .requireBiometric)
    try c.encodeIfPresent(requireAttest, forKey: .requireAttest)
    // Podwójny Optional: brak klucza = bez zmian, null = usuń identyfikator aplikacji.
    if let appId { try c.encode(appId, forKey: .appId) }
    try c.encodeIfPresent(pushContentMode, forKey: .pushContentMode)
    try c.encodeIfPresent(pinnedSpki, forKey: .pinnedSpki)
  }
}

/// Formularz zasad (zakładka Zasady): pola tekstowe jak w webie, `diff` daje tylko zmiany.
public struct MobileAdminSettingsForm: Sendable, Equatable {
  public var name: String
  public var enabled: Bool
  public var minAppVersion: String
  public var idleDays: String
  public var maxDays: String
  public var requireBiometric: Bool
  public var requireAttest: Bool
  public var appId: String
  public var pushContentMode: MobileAdminPushMode
  /// Skróty SPKI, po jednym w linii.
  public var pinnedSpki: String

  public init(_ s: MobileAdminSettings) {
    name = s.name
    enabled = s.enabled
    minAppVersion = s.minAppVersion
    idleDays = String(s.idleDays)
    maxDays = String(s.maxDays)
    requireBiometric = s.requireBiometric
    requireAttest = s.requireAttest
    appId = s.appId ?? ""
    pushContentMode = s.pushContentMode
    pinnedSpki = s.pinnedSpki.joined(separator: "\n")
  }

  /// Tylko zmienione pola: zdarzenie audytu pokazuje dokładnie to, co administrator zmienił.
  public func diff(from s: MobileAdminSettings) -> MobileAdminSettingsUpdate {
    var out = MobileAdminSettingsUpdate()
    let trimmedName = name.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmedName != s.name { out.name = trimmedName }
    if enabled != s.enabled { out.enabled = enabled }
    let version = minAppVersion.trimmingCharacters(in: .whitespacesAndNewlines)
    if version != s.minAppVersion { out.minAppVersion = version }
    let idle = Int(idleDays.trimmingCharacters(in: .whitespaces)) ?? -1
    if idle != s.idleDays { out.idleDays = idle }
    let max = Int(maxDays.trimmingCharacters(in: .whitespaces)) ?? -1
    if max != s.maxDays { out.maxDays = max }
    if requireBiometric != s.requireBiometric { out.requireBiometric = requireBiometric }
    if requireAttest != s.requireAttest { out.requireAttest = requireAttest }
    let id = appId.trimmingCharacters(in: .whitespacesAndNewlines)
    let newAppId: String? = id.isEmpty ? nil : id
    if newAppId != s.appId { out.appId = .some(newAppId) }
    if pushContentMode != s.pushContentMode { out.pushContentMode = pushContentMode }
    let spki = pinnedSpki.split(whereSeparator: \.isWhitespace).map(String.init)
    if spki != s.pinnedSpki { out.pinnedSpki = spki }
    return out
  }

  /// Błędy pól przed wysłaniem (te same reguły i komunikaty co `updateMobileSettingsSchema`).
  public func validate() -> [String: String] {
    var errors: [String: String] = [:]
    let trimmedName = name.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmedName.isEmpty {
      errors["name"] = "Podaj nazwę instancji"
    } else if trimmedName.count > 80 {
      errors["name"] = "Nazwa instancji może mieć najwyżej 80 znaków"
    }
    if !Self.matches(minAppVersion.trimmingCharacters(in: .whitespaces), #"^(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})$"#) {
      errors["minAppVersion"] = "Wersja ma postać 1.2.3"
    }
    let idle = Int(idleDays.trimmingCharacters(in: .whitespaces))
    if let idle {
      if idle < 1 { errors["idleDays"] = "Najmniej 1 dzień" } else if idle > 365 { errors["idleDays"] = "Najwyżej 365 dni" }
    } else {
      errors["idleDays"] = "Podaj liczbę dni bezczynności"
    }
    if let max = Int(maxDays.trimmingCharacters(in: .whitespaces)) {
      if max < 0 {
        errors["maxDays"] = "Najmniej 0 dni"
      } else if max > 3650 {
        errors["maxDays"] = "Najwyżej 3650 dni"
      } else if let idle, max != 0, max < idle {
        errors["maxDays"] = "Limit sesji nie może być krótszy niż czas bezczynności"
      }
    } else {
      errors["maxDays"] = "Podaj limit sesji"
    }
    let id = appId.trimmingCharacters(in: .whitespacesAndNewlines)
    if !id.isEmpty, !Self.matches(id, #"^[A-Z0-9]{10}\.[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$"#) {
      errors["appId"] = "Podaj Team ID i Bundle ID, np. ABCDE12345.pl.firma.agents"
    }
    let spki = pinnedSpki.split(whereSeparator: \.isWhitespace).map(String.init)
    if spki.count > 5 {
      errors["pinnedSpki"] = "Najwyżej 5 skrótów"
    } else if spki.contains(where: { !Self.matches($0, #"^[A-Za-z0-9+/]{43}=$"#) }) {
      errors["pinnedSpki"] = "Skrót SPKI to SHA-256 w base64 (44 znaki)"
    }
    return errors
  }

  static func matches(_ value: String, _ pattern: String) -> Bool {
    value.range(of: pattern, options: .regularExpression) != nil
  }
}

/// Dane klucza APNs z pliku .p8 (`pushCredentialsSchema`); klucz nigdy nie wraca z serwera.
public struct MobileAdminPushCredentials: Sendable, Equatable, Encodable {
  public var keyP8: String
  public var keyId: String
  public var teamId: String
  public var bundleId: String

  public init(keyP8: String = "", keyId: String = "", teamId: String = "", bundleId: String = "") {
    self.keyP8 = keyP8
    self.keyId = keyId
    self.teamId = teamId
    self.bundleId = bundleId
  }

  /// Key ID z nazwy pliku `AuthKey_XXXXXXXXXX.p8`.
  public static func keyId(fromFileName name: String) -> String? {
    guard let match = name.firstMatch(of: /(?i)AuthKey_([A-Z0-9]{10})\.p8$/) else { return nil }
    return String(match.1).uppercased()
  }

  /// Wartości jak po `trim`/`toUpperCase` w schemacie.
  public var normalized: MobileAdminPushCredentials {
    let t = { (s: String) in s.trimmingCharacters(in: .whitespacesAndNewlines) }
    return MobileAdminPushCredentials(
      keyP8: t(keyP8), keyId: t(keyId).uppercased(), teamId: t(teamId).uppercased(), bundleId: t(bundleId))
  }

  /// Błędy pól przed wysłaniem (komunikaty jak w `pushCredentialsSchema`).
  public func validate() -> [String: String] {
    let n = normalized
    var errors: [String: String] = [:]
    if n.keyP8.count > 4000
      || !MobileAdminSettingsForm.matches(n.keyP8, #"^-----BEGIN PRIVATE KEY-----[\s\S]+-----END PRIVATE KEY-----$"#)
    {
      errors["keyP8"] = n.keyP8.isEmpty ? "Wklej zawartość pliku .p8" : "To nie wygląda na plik .p8"
    }
    if !MobileAdminSettingsForm.matches(n.keyId, "^[A-Z0-9]{10}$") { errors["keyId"] = "Key ID ma 10 znaków (litery i cyfry)" }
    if !MobileAdminSettingsForm.matches(n.teamId, "^[A-Z0-9]{10}$") {
      errors["teamId"] = "Team ID ma 10 znaków (litery i cyfry)"
    }
    if n.bundleId.count > 155 || !MobileAdminSettingsForm.matches(n.bundleId, #"^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$"#) {
      errors["bundleId"] = "Bundle ID ma postać np. pl.firma.agentsproject"
    }
    return errors
  }
}

/// Urządzenie w panelu administratora (`AdminMobileDeviceDto`).
public struct MobileAdminDevice: Sendable, Hashable, Codable, Identifiable {
  public struct User: Sendable, Hashable, Codable {
    public var id: String
    public var name: String
    public var email: String

    public init(id: String, name: String, email: String) {
      self.id = id
      self.name = name
      self.email = email
    }
  }

  public struct KeyRef: Sendable, Hashable, Codable {
    public var id: String
    public var name: String
    public var prefix: String

    public init(id: String, name: String, prefix: String) {
      self.id = id
      self.name = name
      self.prefix = prefix
    }
  }

  /// App Attest przy logowaniu (`development` = build z Xcode).
  public enum Attest: String, Sendable, Codable {
    case production, development
  }

  public var id: String
  public var name: String
  public var model: String
  public var osVersion: String
  public var appVersion: String
  public var push: DevicePush
  public var attest: Attest?
  public var lastSeenAt: Date
  public var createdAt: Date
  public var user: User
  public var appKey: KeyRef
  public var revokedAt: Date?
  public var lastIp: String?

  public init(
    id: String, name: String, model: String, osVersion: String, appVersion: String, push: DevicePush = DevicePush(),
    attest: Attest? = nil, lastSeenAt: Date, createdAt: Date, user: User, appKey: KeyRef, revokedAt: Date? = nil,
    lastIp: String? = nil
  ) {
    self.id = id
    self.name = name
    self.model = model
    self.osVersion = osVersion
    self.appVersion = appVersion
    self.push = push
    self.attest = attest
    self.lastSeenAt = lastSeenAt
    self.createdAt = createdAt
    self.user = user
    self.appKey = appKey
    self.revokedAt = revokedAt
    self.lastIp = lastIp
  }
}

/// Filtr listy urządzeń (`status` w `GET /mobile/admin/devices`).
public enum MobileAdminDeviceFilter: String, Sendable, CaseIterable, Identifiable {
  case active, revoked, all

  public var id: String { rawValue }

  public var label: String {
    switch self {
    case .active: "Zalogowane"
    case .revoked: "Wylogowane"
    case .all: "Wszystkie"
    }
  }
}

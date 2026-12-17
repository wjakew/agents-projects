public import Foundation

// Administracja → Poczta i powiadomienia (faza I7, ADR-023): dostawca e-mail, DNS, zasady powiadomień,
// szablony, blokady adresów i dziennik wysyłek. Typy jak w packages/shared/src/mail.ts.

/// Gotowe ustawienia dostawcy (`MAIL_PRESETS`, `MAIL_PRESET_INFO`); `env` = SMTP_URL z pliku .env.
public enum MailAdminPreset: String, Sendable, Codable, CaseIterable, Identifiable {
  case env, brevo, resend, ses, smtp, mailpit

  public var id: String { rawValue }

  public var label: String {
    switch self {
    case .env: "Z pliku .env"
    case .brevo: "Brevo"
    case .resend: "Resend"
    case .ses: "Amazon SES"
    case .smtp: "Własny SMTP"
    case .mailpit: "Mailpit"
    }
  }

  public var hint: String {
    switch self {
    case .env: "SMTP_URL i MAIL_FROM"
    case .brevo: "Darmowy, 300 dziennie, UE"
    case .resend: "Darmowy, 100 dziennie"
    case .ses: "0,10 USD za 1000"
    case .smtp: "Dowolny serwer"
    case .mailpit: "Tylko lokalnie"
    }
  }

  /// Nazwa dostawcy w przeglądzie.
  public var overviewName: String { self == .env ? "Serwer z konfiguracji (.env)" : label }

  public var host: String {
    switch self {
    case .brevo: "smtp-relay.brevo.com"
    case .resend: "smtp.resend.com"
    case .ses: "email-smtp.eu-central-1.amazonaws.com"
    case .mailpit: "localhost"
    case .env, .smtp: ""
    }
  }

  public var port: Int {
    switch self {
    case .resend: 465
    case .mailpit: 1025
    default: 587
    }
  }

  public var security: MailAdminSecurity {
    switch self {
    case .resend: .tls
    case .mailpit: .none
    default: .starttls
    }
  }

  public var username: String { self == .resend ? "resend" : "" }

  /// Darmowy limit dzienny (0 = bez limitu).
  public var dailyLimit: Int {
    switch self {
    case .brevo: 300
    case .resend: 100
    default: 0
    }
  }
}

/// Szyfrowanie połączenia SMTP (`MAIL_SECURITY`).
public enum MailAdminSecurity: String, Sendable, Codable, CaseIterable, Identifiable {
  case starttls, tls, none

  public var id: String { rawValue }

  public var label: String {
    switch self {
    case .starttls: "STARTTLS (port 587)"
    case .tls: "TLS (port 465)"
    case .none: "Bez szyfrowania (tylko lokalnie)"
    }
  }
}

/// Rodzaj wiadomości (`MAIL_KINDS`).
public enum MailAdminKind: String, Sendable, Codable, CaseIterable {
  case invite
  case passwordReset = "password_reset"
  case digest
  case keyExpiry = "key_expiry"
  case test

  public var label: String {
    switch self {
    case .invite: "Zaproszenie"
    case .passwordReset: "Reset hasła"
    case .digest: "E-mail zbiorczy"
    case .keyExpiry: "Klucze API"
    case .test: "Test"
    }
  }
}

/// Status wysyłki (`MAIL_DELIVERY_STATUSES`).
public enum MailAdminDeliveryStatus: String, Sendable, Codable, CaseIterable {
  case queued, sent, failed, suppressed, bounced, complained

  public var label: String {
    switch self {
    case .queued: "W kolejce"
    case .sent: "Wysłano"
    case .failed: "Nie wysłano"
    case .suppressed: "Zablokowany adres"
    case .bounced: "Zwrot"
    case .complained: "Zgłoszony jako spam"
    }
  }

  public var tone: Tone {
    switch self {
    case .sent: .green
    case .queued: .blue
    case .failed, .bounced: .red
    case .complained: .amber
    case .suppressed: .grey
    }
  }
}

/// Powód blokady adresu (`MAIL_SUPPRESSION_REASONS`).
public enum MailAdminSuppressionReason: String, Sendable, Codable, CaseIterable {
  case hardBounce = "hard_bounce"
  case complaint, manual

  public var label: String {
    switch self {
    case .hardBounce: "Zwrot twardy"
    case .complaint: "Zgłoszenie spamu"
    case .manual: "Ręcznie"
    }
  }

  public var tone: Tone {
    switch self {
    case .hardBounce: .red
    case .complaint: .amber
    case .manual: .grey
    }
  }
}

/// Ustawienia poczty (`MailSettingsDto`); hasło SMTP nigdy nie wraca, jest tylko `hasPassword`.
public struct MailAdminSettings: Sendable, Hashable, Codable {
  public var preset: MailAdminPreset
  public var host: String?
  public var port: Int?
  public var security: MailAdminSecurity
  public var username: String?
  public var hasPassword: Bool
  public var fromName: String
  public var fromAddress: String
  public var replyTo: String?
  public var dailyLimit: Int
  public var footer: String?
  /// Adres webhooka zwrotów do wklejenia u dostawcy (null, gdy dostawca ich nie wysyła).
  public var webhookUrl: String?
  public var lastTestAt: Date?
  public var lastTestOk: Bool?
  public var lastError: String?
  public var updatedAt: Date?

  public init(
    preset: MailAdminPreset = .env, host: String? = nil, port: Int? = nil, security: MailAdminSecurity = .starttls,
    username: String? = nil, hasPassword: Bool = false, fromName: String = "Agents Project",
    fromAddress: String = "", replyTo: String? = nil, dailyLimit: Int = 0, footer: String? = nil,
    webhookUrl: String? = nil, lastTestAt: Date? = nil, lastTestOk: Bool? = nil, lastError: String? = nil,
    updatedAt: Date? = nil
  ) {
    self.preset = preset
    self.host = host
    self.port = port
    self.security = security
    self.username = username
    self.hasPassword = hasPassword
    self.fromName = fromName
    self.fromAddress = fromAddress
    self.replyTo = replyTo
    self.dailyLimit = dailyLimit
    self.footer = footer
    self.webhookUrl = webhookUrl
    self.lastTestAt = lastTestAt
    self.lastTestOk = lastTestOk
    self.lastError = lastError
    self.updatedAt = updatedAt
  }
}

/// Zmiana ustawień poczty (`updateMailSettingsSchema`). Pola nil nie są wysyłane; `password` puste = bez zmiany,
/// `replyTo`/`footer` jako `.some(nil)` = usuń.
public struct MailAdminSettingsUpdate: Sendable, Equatable, Encodable {
  public var preset: MailAdminPreset?
  public var host: String?
  public var port: Int?
  public var security: MailAdminSecurity?
  public var username: String?
  public var password: String?
  public var fromName: String?
  public var fromAddress: String?
  public var replyTo: String??
  public var dailyLimit: Int?
  public var footer: String??

  public init() {}

  enum CodingKeys: String, CodingKey {
    case preset, host, port, security, username, password, fromName, fromAddress, replyTo, dailyLimit, footer
  }

  public func encode(to encoder: any Encoder) throws {
    var c = encoder.container(keyedBy: CodingKeys.self)
    try c.encodeIfPresent(preset, forKey: .preset)
    try c.encodeIfPresent(host, forKey: .host)
    try c.encodeIfPresent(port, forKey: .port)
    try c.encodeIfPresent(security, forKey: .security)
    try c.encodeIfPresent(username, forKey: .username)
    if let password, !password.isEmpty { try c.encode(password, forKey: .password) }
    try c.encodeIfPresent(fromName, forKey: .fromName)
    try c.encodeIfPresent(fromAddress, forKey: .fromAddress)
    if let replyTo { try c.encode(replyTo, forKey: .replyTo) }
    try c.encodeIfPresent(dailyLimit, forKey: .dailyLimit)
    if let footer { try c.encode(footer, forKey: .footer) }
  }
}

/// Formularz dostawcy (zakładka Dostawca): pola tekstowe jak w webie.
public struct MailAdminProviderForm: Sendable, Equatable {
  public var preset: MailAdminPreset
  public var host: String
  public var port: String
  public var security: MailAdminSecurity
  public var username: String
  /// Nowe hasło; puste = bez zmiany. Nie trafia do logów.
  public var password: String
  public var fromName: String
  public var fromAddress: String
  public var replyTo: String
  public var dailyLimit: String

  public init(_ s: MailAdminSettings) {
    preset = s.preset
    host = s.host ?? ""
    port = s.port.map(String.init) ?? ""
    security = s.security
    username = s.username ?? ""
    password = ""
    fromName = s.fromName
    fromAddress = s.fromAddress
    replyTo = s.replyTo ?? ""
    dailyLimit = String(s.dailyLimit)
  }

  /// Wybór gotowego dostawcy wypełnia pola (`pick` w webie).
  public mutating func pick(_ next: MailAdminPreset) {
    guard next != .env else {
      preset = next
      return
    }
    let same = next == preset
    host = next.host.isEmpty ? (same ? host : "") : next.host
    port = String(next.port)
    security = next.security
    username = next.username.isEmpty ? (same ? username : "") : next.username
    dailyLimit = String(next.dailyLimit)
    preset = next
  }

  /// Treść `PUT /admin/mail/settings` (dla `.env` bez danych SMTP).
  public var update: MailAdminSettingsUpdate {
    var u = MailAdminSettingsUpdate()
    u.preset = preset
    if preset != .env {
      u.host = host
      u.port = Int(port.trimmingCharacters(in: .whitespaces))
      u.security = security
      u.username = username
      if !password.isEmpty { u.password = password }
    }
    u.fromName = fromName
    u.fromAddress = fromAddress
    u.replyTo = .some(replyTo.isEmpty ? nil : replyTo)
    u.dailyLimit = Int(dailyLimit.trimmingCharacters(in: .whitespaces)) ?? 0
    return u
  }
}

/// Przegląd poczty (`MailOverviewDto`).
public struct MailAdminOverview: Sendable, Hashable, Codable {
  public struct Week: Sendable, Hashable, Codable {
    public var sent: Int
    public var problems: Int
    public var queued: Int

    public init(sent: Int = 0, problems: Int = 0, queued: Int = 0) {
      self.sent = sent
      self.problems = problems
      self.queued = queued
    }
  }

  public var settings: MailAdminSettings
  /// Wysłane dziś (strefa Europe/Warsaw).
  public var sentToday: Int
  public var last7Days: Week
  public var suppressions: Int

  public init(settings: MailAdminSettings, sentToday: Int = 0, last7Days: Week = Week(), suppressions: Int = 0) {
    self.settings = settings
    self.sentToday = sentToday
    self.last7Days = last7Days
    self.suppressions = suppressions
  }
}

/// Rekordy DNS domeny nadawcy (`MailDnsDto`).
public struct MailAdminDns: Sendable, Hashable, Codable {
  public enum Check: String, Sendable, Codable {
    case ok, missing, unknown
  }

  public enum Record: String, Sendable, CaseIterable {
    case spf, dkim, dmarc

    /// Wskazówka przy brakującym rekordzie (`DNS_HELP`).
    public var help: String {
      switch self {
      case .spf: "Dodaj rekord TXT z include dostawcy (Brevo: include:spf.brevo.com)."
      case .dkim: "Dodaj rekordy DKIM z panelu dostawcy (Brevo: Senders, Domains & Dedicated IPs → Domains)."
      case .dmarc: "Dodaj rekord TXT _dmarc z wartością v=DMARC1; p=none"
      }
    }
  }

  public var domain: String
  public var spf: Check
  public var dkim: Check
  public var dmarc: Check

  public init(domain: String, spf: Check = .unknown, dkim: Check = .unknown, dmarc: Check = .unknown) {
    self.domain = domain
    self.spf = spf
    self.dkim = dkim
    self.dmarc = dmarc
  }

  public func check(_ record: Record) -> Check {
    switch record {
    case .spf: spf
    case .dkim: dkim
    case .dmarc: dmarc
    }
  }

  public var missing: [Record] { Record.allCases.filter { check($0) == .missing } }
  public var allUnknown: Bool { Record.allCases.allSatisfy { check($0) == .unknown } }
}

/// Wynik wiadomości testowej (`MailTestResultDto`).
public struct MailAdminTestResult: Sendable, Hashable, Codable {
  public var ok: Bool
  public var error: String?
  public var ms: Double
  public var settings: MailAdminSettings

  public init(ok: Bool, error: String? = nil, ms: Double = 0, settings: MailAdminSettings) {
    self.ok = ok
    self.error = error
    self.ms = ms
    self.settings = settings
  }
}

/// Wpis dziennika wysyłek (`MailDeliveryDto`).
public struct MailAdminDelivery: Sendable, Hashable, Codable, Identifiable {
  public var id: String
  public var kind: MailAdminKind
  public var to: String
  public var subject: String
  public var status: MailAdminDeliveryStatus
  public var attempts: Int
  public var providerId: String?
  public var error: String?
  public var createdAt: Date
  public var sentAt: Date?
  public var eventAt: Date?
  /// Nieudana wiadomość, której treść jeszcze przechowujemy (3 dni).
  public var canRetry: Bool

  public init(
    id: String, kind: MailAdminKind, to: String, subject: String, status: MailAdminDeliveryStatus, attempts: Int = 1,
    providerId: String? = nil, error: String? = nil, createdAt: Date = Date(), sentAt: Date? = nil,
    eventAt: Date? = nil, canRetry: Bool = false
  ) {
    self.id = id
    self.kind = kind
    self.to = to
    self.subject = subject
    self.status = status
    self.attempts = attempts
    self.providerId = providerId
    self.error = error
    self.createdAt = createdAt
    self.sentAt = sentAt
    self.eventAt = eventAt
    self.canRetry = canRetry
  }

  /// Etykieta statusu z liczbą prób w kolejce („W kolejce 2/5”).
  public var statusLabel: String {
    status == .queued && attempts > 0 ? "\(status.label) \(attempts)/5" : status.label
  }
}

public struct MailAdminDeliveryPage: Sendable, Hashable, Codable {
  public var items: [MailAdminDelivery]
  public var nextBefore: String?

  public init(items: [MailAdminDelivery], nextBefore: String? = nil) {
    self.items = items
    self.nextBefore = nextBefore
  }
}

/// Filtr dziennika (`filter` w `GET /admin/mail/deliveries`).
public enum MailAdminDeliveryFilter: String, Sendable, CaseIterable, Identifiable {
  case all, problem, queued

  public var id: String { rawValue }

  public var label: String {
    switch self {
    case .all: "Wszystkie"
    case .problem: "Nie doszło"
    case .queued: "W kolejce"
    }
  }
}

/// Zablokowany adres (`MailSuppressionDto`).
public struct MailAdminSuppression: Sendable, Hashable, Codable, Identifiable {
  public var email: String
  public var reason: MailAdminSuppressionReason
  public var detail: String?
  public var createdAt: Date

  public var id: String { email }

  public init(email: String, reason: MailAdminSuppressionReason, detail: String? = nil, createdAt: Date = Date()) {
    self.email = email
    self.reason = reason
    self.detail = detail
    self.createdAt = createdAt
  }
}

/// Szablon wiadomości (`MAIL_TEMPLATE_KINDS`, `MAIL_TEMPLATES`): stały tytuł, przycisk i zmienne podglądu.
public enum MailAdminTemplateKind: String, Sendable, Codable, CaseIterable, Identifiable {
  case invite
  case passwordReset = "password_reset"
  case digest
  case keyExpiry = "key_expiry"

  public var id: String { rawValue }

  public var label: String {
    switch self {
    case .invite: "Zaproszenie"
    case .passwordReset: "Reset hasła"
    case .digest: "E-mail zbiorczy"
    case .keyExpiry: "Wygasające klucze API"
    }
  }

  /// Zmienne z przykładowymi wartościami (kolejność jak w webie).
  public var vars: KeyValuePairs<String, String> {
    switch self {
    case .invite: ["app": "Agents Project", "inviter": "Anna Nowak", "hours": "72"]
    case .passwordReset: ["app": "Agents Project"]
    case .digest: ["app": "Agents Project", "count": "3"]
    case .keyExpiry: ["app": "Agents Project", "agent": "Hermes"]
    }
  }

  public var title: String {
    switch self {
    case .invite: "Zaproszenie do {{app}}"
    case .passwordReset: "Reset hasła"
    case .digest: "Nowe powiadomienia ({{count}})"
    case .keyExpiry: "Klucze agenta {{agent}} wkrótce wygasną"
    }
  }

  public var cta: String {
    switch self {
    case .invite: "Załóż konto"
    case .passwordReset: "Ustaw nowe hasło"
    case .digest: "Otwórz aplikację"
    case .keyExpiry: "Otwórz agenta"
    }
  }

  /// Podstawia {{zmienne}} przykładowymi wartościami (`fillTemplate`); nieznane zostają bez zmian.
  public func fill(_ text: String) -> String {
    let values = Dictionary(uniqueKeysWithValues: vars.map { ($0.key, $0.value) })
    return text.replacing(/\{\{\s*(\w+)\s*\}\}/) { match in
      values[String(match.1)] ?? String(match.0)
    }
  }
}

public struct MailAdminTemplate: Sendable, Hashable, Codable, Identifiable {
  public var kind: MailAdminTemplateKind
  public var subject: String
  public var body: String
  public var custom: Bool
  public var updatedAt: Date?

  public var id: MailAdminTemplateKind { kind }

  public init(kind: MailAdminTemplateKind, subject: String, body: String, custom: Bool = false, updatedAt: Date? = nil) {
    self.kind = kind
    self.subject = subject
    self.body = body
    self.custom = custom
    self.updatedAt = updatedAt
  }
}

/// Szablony i wspólna stopka (`MailTemplatesDto`).
public struct MailAdminTemplates: Sendable, Hashable, Codable {
  public var templates: [MailAdminTemplate]
  public var footer: String?

  public init(templates: [MailAdminTemplate], footer: String? = nil) {
    self.templates = templates
    self.footer = footer
  }

  public func template(_ kind: MailAdminTemplateKind) -> MailAdminTemplate? {
    templates.first { $0.kind == kind }
  }
}

/// Limity treści szablonów (`MAIL_LIMITS`).
public enum MailAdminLimits {
  public static let subjectMax = 200
  public static let bodyMax = 2000
  public static let footerMax = 500
  public static let attempts = 5
}

// MARK: Zasady powiadomień

/// Kanały typu powiadomienia (`NotificationChannelRule`).
public struct MailAdminChannelRule: Sendable, Hashable, Codable {
  /// Domyślnie włączone dla osób, które nie zmieniły ustawień.
  public var email: Bool
  public var push: Bool
  /// Obowiązkowe: osoba nie może zmienić.
  public var locked: Bool

  public init(email: Bool = true, push: Bool = true, locked: Bool = false) {
    self.email = email
    self.push = push
    self.locked = locked
  }
}

/// Zasady powiadomień organizacji (`NotificationPolicyDto`).
public struct MailAdminPolicy: Sendable, Hashable, Codable {
  public struct Quiet: Sendable, Hashable, Codable {
    public var start: String
    public var end: String

    public init(start: String, end: String) {
      self.start = start
      self.end = end
    }
  }

  /// Kanały według typu (`mention`, `proposal_decided`…).
  public var channels: [String: MailAdminChannelRule]
  public var digestDelayMin: Int
  public var quietHours: Quiet?
  public var timeZone: String
  public var updatedAt: Date?

  public init(
    channels: [String: MailAdminChannelRule] = [:], digestDelayMin: Int = 15, quietHours: Quiet? = nil,
    timeZone: String = "Europe/Warsaw", updatedAt: Date? = nil
  ) {
    self.channels = channels
    self.digestDelayMin = digestDelayMin
    self.quietHours = quietHours
    self.timeZone = timeZone
    self.updatedAt = updatedAt
  }

  /// Kanały typu; brak w odpowiedzi = domyślne (`DEFAULT_NOTIFICATION_CHANNELS`).
  public func rule(_ kind: NotificationKind) -> MailAdminChannelRule {
    channels[kind.rawValue] ?? MailAdminChannelRule()
  }

  /// Opóźnienia e-maila zbiorczego (`DIGEST_DELAYS_MIN`).
  public static let digestDelays = [5, 15, 60, 1440]

  public static func delayLabel(_ minutes: Int) -> String {
    switch minutes {
    case 60: "1 godz."
    case 1440: "Raz dziennie"
    default: "\(minutes) min"
    }
  }
}

/// Zmiana zasad (`updateNotificationPolicySchema`); `quietHours: .some(nil)` wyłącza ciszę.
public struct MailAdminPolicyUpdate: Sendable, Equatable, Encodable {
  public var channels: [String: MailAdminChannelRule]?
  public var digestDelayMin: Int?
  public var quietHours: MailAdminPolicy.Quiet??

  public init(
    channels: [String: MailAdminChannelRule]? = nil, digestDelayMin: Int? = nil,
    quietHours: MailAdminPolicy.Quiet?? = nil
  ) {
    self.channels = channels
    self.digestDelayMin = digestDelayMin
    self.quietHours = quietHours
  }

  enum CodingKeys: String, CodingKey { case channels, digestDelayMin, quietHours }

  public func encode(to encoder: any Encoder) throws {
    var c = encoder.container(keyedBy: CodingKeys.self)
    try c.encodeIfPresent(channels, forKey: .channels)
    try c.encodeIfPresent(digestDelayMin, forKey: .digestDelayMin)
    if let quietHours { try c.encode(quietHours, forKey: .quietHours) }
  }
}

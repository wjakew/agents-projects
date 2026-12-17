public import Foundation

// Agenci i klucze API w administracji (faza I7): te same DTO i etykiety co `@ap/shared` (agents.ts,
// realtime.ts) i apps/web/app/(app)/admin/agents. Pola nazywają się jak w JSON-ie serwera.

// MARK: Macierz uprawnień

/// Rodzaj obiektu w macierzy uprawnień agenta (`AGENT_RESOURCES`).
public enum AgentResource: String, Sendable, Hashable, Codable, CaseIterable {
  case projects, tasks, notes, diagrams, artifacts, files, users, chat

  public var label: String {
    switch self {
    case .projects: "Projekty"
    case .tasks: "Zadania"
    case .notes: "Notatki"
    case .diagrams: "Diagramy"
    case .artifacts: "Artefakty"
    case .files: "Pliki"
    case .users: "Użytkownicy"
    case .chat: "Czat i Tablica"
    }
  }

  /// Komórki macierzy, które mają sens: plików się nie edytuje, użytkowników agent tylko czyta.
  public var allowedActions: [AgentAction] {
    switch self {
    case .files: [.read, .create, .delete]
    case .users: [.read]
    default: AgentAction.allCases
    }
  }
}

/// Akcja w macierzy uprawnień (`AGENT_ACTIONS`).
public enum AgentAction: String, Sendable, Hashable, Codable, CaseIterable {
  case read, create, update, delete

  public var label: String {
    switch self {
    case .read: "Odczyt"
    case .create: "Tworzenie"
    case .update: "Edycja"
    case .delete: "Usuwanie"
    }
  }
}

/// Uprawnienia agenta: dla każdego rodzaju obiektu lista akcji w kolejności `AgentAction.allCases`.
public struct AgentPermissions: Sendable, Hashable, Codable {
  private var actions: [AgentResource: [AgentAction]]

  public init(_ actions: [AgentResource: [AgentAction]] = [:]) {
    self.actions = [:]
    for r in AgentResource.allCases {
      let set = Set(actions[r] ?? [])
      self.actions[r] = AgentAction.allCases.filter { set.contains($0) && r.allowedActions.contains($0) }
    }
  }

  public subscript(_ resource: AgentResource) -> [AgentAction] { actions[resource] ?? [] }

  public func allows(_ resource: AgentResource, _ action: AgentAction) -> Bool {
    self[resource].contains(action)
  }

  /// Zaznaczenie komórki jak w webie: zapis dokłada odczyt, odznaczenie odczytu czyści wiersz.
  public mutating func set(_ resource: AgentResource, _ action: AgentAction, _ on: Bool) {
    guard resource.allowedActions.contains(action) else { return }
    var set = Set(self[resource])
    if on {
      set.insert(action)
      set.insert(.read)
    } else if action == .read {
      set.removeAll()
    } else {
      set.remove(action)
    }
    actions[resource] = AgentAction.allCases.filter { set.contains($0) }
  }

  /// Agent coś zmienia (nie tylko czyta).
  public var writes: Bool { AgentResource.allCases.contains { self[$0].contains { $0 != .read } } }

  /// Skrót do list: „Projekty RW · Pliki R” (`permissionsSummary`).
  public var summary: String {
    let parts = AgentResource.allCases.filter { !self[$0].isEmpty }.map { r in
      let a = self[r]
      let code =
        (a.contains(.read) ? "R" : "") + (a.contains { $0 != .read } ? "W" : "") + (a.contains(.delete) ? "D" : "")
      return "\(r.label) \(code)"
    }
    return parts.isEmpty ? "Brak uprawnień" : parts.joined(separator: " · ")
  }

  /// Uprawnienia startowe („Hermes – asystent”, `DEFAULT_AGENT_PERMISSIONS`).
  public static let assistant = AgentPermissions([
    .projects: [.read, .create, .update], .tasks: [.read, .create, .update], .notes: [.read, .create, .update],
    .diagrams: [.read, .create, .update], .artifacts: [.read, .create, .update], .files: [.read, .create],
    .users: [.read], .chat: [.read, .create, .update],
  ])
  public static let readOnly = AgentPermissions(
    Dictionary(uniqueKeysWithValues: AgentResource.allCases.map { ($0, [AgentAction.read]) }))
  public static let full = AgentPermissions(
    Dictionary(uniqueKeysWithValues: AgentResource.allCases.map { ($0, $0.allowedActions) }))

  public init(from decoder: any Decoder) throws {
    let raw = try decoder.singleValueContainer().decode([String: [String]].self)
    var map: [AgentResource: [AgentAction]] = [:]
    for (k, v) in raw {
      guard let r = AgentResource(rawValue: k) else { continue }
      map[r] = v.compactMap(AgentAction.init(rawValue:))
    }
    self.init(map)
  }

  public func encode(to encoder: any Encoder) throws {
    var c = encoder.singleValueContainer()
    try c.encode(
      Dictionary(uniqueKeysWithValues: AgentResource.allCases.map { ($0.rawValue, self[$0].map(\.rawValue)) }))
  }
}

/// Gotowe zestawy uprawnień nad macierzą (`AGENT_PERMISSION_PRESETS`).
public enum AgentPermissionPreset: String, Sendable, CaseIterable, Identifiable {
  case readOnly, assistant, full

  public var id: String { rawValue }
  public var label: String {
    switch self {
    case .readOnly: "Tylko odczyt"
    case .assistant: "Asystent"
    case .full: "Pełny dostęp"
    }
  }
  public var hint: String {
    switch self {
    case .readOnly: "Czyta wszystko, nic nie zmienia"
    case .assistant: "Tworzy i edytuje, nie usuwa"
    case .full: "Wszystkie akcje, także usuwanie"
    }
  }
  public var permissions: AgentPermissions {
    switch self {
    case .readOnly: .readOnly
    case .assistant: .assistant
    case .full: .full
    }
  }

  /// Zestaw pasujący do uprawnień; nil = własne.
  public static func matching(_ p: AgentPermissions) -> AgentPermissionPreset? {
    allCases.first { $0.permissions == p }
  }
}

// MARK: Zakres i tryb zapisu

public enum AgentScopeMode: String, Sendable, Hashable, Codable, CaseIterable {
  case projects, lead, all

  public var label: String {
    switch self {
    case .projects: "Wybrane projekty"
    case .lead: "Projekty lidera"
    case .all: "Wszystkie projekty"
    }
  }
  /// Krótka nazwa do przełącznika segmentowego na telefonie.
  public var shortLabel: String {
    switch self {
    case .projects: "Wybrane"
    case .lead: "Lidera"
    case .all: "Wszystkie"
    }
  }
  public var hint: String {
    switch self {
    case .projects: "Plus projekty, które agent sam założy."
    case .lead: "Projekty prowadzone przez wybraną osobę, także przyszłe."
    case .all: "Pełny dostęp w ramach uprawnień."
    }
  }
}

/// Zakres agenta z serwera (`AgentScopeDto`).
public struct AgentScope: Sendable, Hashable, Codable {
  public var mode: AgentScopeMode
  public var projects: [ProjectRef]
  public var lead: Principal?
  public var standalone: Bool

  public init(mode: AgentScopeMode, projects: [ProjectRef] = [], lead: Principal? = nil, standalone: Bool = true) {
    self.mode = mode
    self.projects = projects
    self.lead = lead
    self.standalone = standalone
  }

  /// `scopeSummary` z @ap/shared.
  public var summary: String {
    let extra = standalone ? " + obiekty bez projektu" : ""
    switch mode {
    case .all: return "Wszystkie projekty i obiekty"
    case .lead: return "Projekty lidera: \(lead?.name ?? "—")\(extra)"
    case .projects:
      if projects.isEmpty { return standalone ? "Tylko obiekty bez projektu" : "Brak projektów" }
      return projects.map(\.key).joined(separator: ", ") + extra
    }
  }
}

/// Zakres w formularzu (`agentScopeSchema`): klucze projektów i id lidera zamiast odwołań.
public struct AgentScopeInput: Sendable, Hashable, Codable {
  public var mode: AgentScopeMode
  public var projectKeys: [String]
  public var leadId: String?
  public var standalone: Bool

  public init(mode: AgentScopeMode = .projects, projectKeys: [String] = [], leadId: String? = nil, standalone: Bool = true) {
    self.mode = mode
    self.projectKeys = projectKeys
    self.leadId = leadId
    self.standalone = standalone
  }

  public init(_ scope: AgentScope) {
    self.init(
      mode: scope.mode, projectKeys: scope.projects.map(\.key).sorted(), leadId: scope.lead?.id,
      standalone: scope.standalone)
  }

  public func encode(to encoder: any Encoder) throws {
    var c = encoder.container(keyedBy: CodingKeys.self)
    try c.encode(mode, forKey: .mode)
    try c.encode(projectKeys, forKey: .projectKeys)
    try c.encode(leadId, forKey: .leadId)
    try c.encode(mode == .all ? true : standalone, forKey: .standalone)
  }

  enum CodingKeys: String, CodingKey { case mode, projectKeys, leadId, standalone }

  /// Błąd jak w `agentScopeSchema` (lider wymagany w trybie lidera).
  public var validationMessage: String? {
    mode == .lead && leadId == nil ? "Wybierz lidera projektów" : nil
  }
}

/// Tryb zapisu agenta (`AGENT_MODES`).
public enum AgentWriteMode: String, Sendable, Hashable, Codable, CaseIterable {
  case full, draft

  public var label: String {
    switch self {
    case .full: "Pełny zapis"
    case .draft: "Tryb draft"
    }
  }
  public var hint: String {
    switch self {
    case .full: "Zmiany wchodzą od razu. Każdą można cofnąć w Aktywności."
    case .draft: "Agent zgłasza zmiany jako propozycje; akceptuje je właściciel, lider projektu albo admin."
    }
  }
  public var summary: String {
    switch self {
    case .full: "Pełny: zmiany od razu"
    case .draft: "Draft: zmiany jako propozycje"
    }
  }
}

// MARK: Klucze

/// Ważność nowego klucza (`KEY_EXPIRY_DAYS` i „bezterminowo”).
public enum AgentKeyExpiry: Sendable, Hashable, CaseIterable, Identifiable {
  case days30, days90, days365, never

  public var id: Int { days ?? 0 }
  public var days: Int? {
    switch self {
    case .days30: 30
    case .days90: 90
    case .days365: 365
    case .never: nil
    }
  }
  public var label: String { days.map { "\($0) dni" } ?? "Bezterminowo" }

  /// Data wygaśnięcia klucza wydanego teraz (`expiryLabel`).
  public func until(from now: Date = Date()) -> String {
    guard let days else { return "bezterminowo" }
    return "do " + now.addingTimeInterval(TimeInterval(days) * 86_400).formatted(AgentDay.style)
  }
}

/// Dzień jak w webie („16 gru 2026”).
public enum AgentDay {
  public static let style = Date.FormatStyle(date: .abbreviated, time: .omitted).locale(Locale(identifier: "pl_PL"))

  public static func text(_ date: Date?) -> String { date.map { $0.formatted(style) } ?? "bezterminowo" }
}

/// Klucz API agenta (`ApiKeyDto`).
public struct AgentAPIKey: Sendable, Hashable, Codable, Identifiable {
  public enum Status: String, Sendable, Hashable, Codable {
    case active, expired, revoked
  }

  public let id: String
  public var name: String
  /// Początek klucza do rozpoznania, np. `ap_live_7Kq2`.
  public let prefix: String
  public var status: Status
  public let createdAt: Date
  public var expiresAt: Date?
  public var lastUsedAt: Date?
  public var revokedAt: Date?
  /// Dozwolone adresy IP / sieci; pusta lista = bez ograniczeń.
  public var allowedIps: [String]
  public var rotatedFromId: String?

  public init(
    id: String, name: String, prefix: String, status: Status = .active, createdAt: Date = Date(),
    expiresAt: Date? = nil, lastUsedAt: Date? = nil, revokedAt: Date? = nil, allowedIps: [String] = [],
    rotatedFromId: String? = nil
  ) {
    self.id = id
    self.name = name
    self.prefix = prefix
    self.status = status
    self.createdAt = createdAt
    self.expiresAt = expiresAt
    self.lastUsedAt = lastUsedAt
    self.revokedAt = revokedAt
    self.allowedIps = allowedIps
    self.rotatedFromId = rotatedFromId
  }

  /// Nazwa do list: „produkcja” albo „bez nazwy”.
  public var displayName: String { name.isEmpty ? "bez nazwy" : name }

  /// Pełne dni do wygaśnięcia (zaokrąglone w górę); nil dla bezterminowego.
  public func daysLeft(now: Date = Date()) -> Int? {
    expiresAt.map { Int((($0.timeIntervalSince(now)) / 86_400).rounded(.up)) }
  }

  /// Aktywny i wygasa w ciągu 7 dni.
  public func expiringSoon(now: Date = Date()) -> Bool {
    guard status == .active, let d = daysLeft(now: now) else { return false }
    return d <= 7
  }
}

// MARK: Agent

/// Agent z listy i szczegółów (`AgentDto`).
public struct AgentDetail: Sendable, Hashable, Codable, Identifiable {
  public enum Status: String, Sendable, Hashable, Codable {
    case active, suspended
  }

  public let id: String
  public var name: String
  public var description: String
  public var avatarColor: String
  public var status: Status
  public var owner: Principal?
  public var permissions: AgentPermissions
  public var scope: AgentScope
  public var mode: AgentWriteMode
  public var selfWebhooks: Bool
  public var pendingProposals: Int
  public var keys: [AgentAPIKey]
  public var lastSeenAt: Date?
  public var changes24h: Int
  public var calls24h: Int
  public var errors24h: Int
  public var webhooks: Int
  public var failedDeliveries24h: Int
  /// Wywołania API dziennie z 7 dni, od najstarszego (ostatni = dziś).
  public var calls7d: [Int]
  public var artifacts: Int
  public let createdAt: Date

  public init(
    id: String, name: String, description: String = "", avatarColor: String = "#6554C0",
    status: Status = .active, owner: Principal? = nil, permissions: AgentPermissions = .assistant,
    scope: AgentScope = AgentScope(mode: .all), mode: AgentWriteMode = .full, selfWebhooks: Bool = true,
    pendingProposals: Int = 0, keys: [AgentAPIKey] = [], lastSeenAt: Date? = nil, changes24h: Int = 0,
    calls24h: Int = 0, errors24h: Int = 0, webhooks: Int = 0, failedDeliveries24h: Int = 0,
    calls7d: [Int] = Array(repeating: 0, count: 7), artifacts: Int = 0, createdAt: Date = Date()
  ) {
    self.id = id
    self.name = name
    self.description = description
    self.avatarColor = avatarColor
    self.status = status
    self.owner = owner
    self.permissions = permissions
    self.scope = scope
    self.mode = mode
    self.selfWebhooks = selfWebhooks
    self.pendingProposals = pendingProposals
    self.keys = keys
    self.lastSeenAt = lastSeenAt
    self.changes24h = changes24h
    self.calls24h = calls24h
    self.errors24h = errors24h
    self.webhooks = webhooks
    self.failedDeliveries24h = failedDeliveries24h
    self.calls7d = calls7d
    self.artifacts = artifacts
    self.createdAt = createdAt
  }

  public var activeKeys: [AgentAPIKey] { keys.filter { $0.status == .active } }
  public var suspended: Bool { status == .suspended }

  /// Co wymaga uwagi administratora, od najważniejszego (`agentIssues`). Pusta lista: agent działa normalnie.
  public func issues(now: Date = Date()) -> [AgentIssue] {
    var out: [AgentIssue] = []
    let active = activeKeys
    if suspended {
      out.append(.init(id: "suspended", tone: .red, symbol: "lock", text: "Agent jest wstrzymany: wszystkie jego klucze dostają 401", action: "Ustawienia", target: .settings))
    } else if active.isEmpty {
      out.append(.init(id: "no-key", tone: .amber, symbol: "key", text: "Agent nie ma aktywnego klucza", action: "Utwórz klucz", target: .keys))
    } else if lastSeenAt == nil {
      out.append(.init(id: "waiting", tone: .blue, symbol: "terminal", text: "Agent czeka na pierwsze połączenie", action: "Połącz agenta", target: .connect))
    }
    for k in active where k.expiringSoon(now: now) {
      let d = k.daysLeft(now: now) ?? 0
      let when = d <= 0 ? "dziś" : d == 1 ? "jutro" : "za \(d) dni"
      out.append(.init(id: "key-\(k.id)", tone: .amber, symbol: "key", text: "Klucz \(k.name.isEmpty ? "\(k.prefix)…" : k.name) wygasa \(when)", action: "Zrób rotację", target: .keys))
    }
    if failedDeliveries24h > 0 {
      out.append(.init(id: "webhooks", tone: .amber, symbol: "arrow.triangle.branch", text: "Nieudane dostawy webhooków w ciągu doby: \(failedDeliveries24h)", action: "Zobacz dostawy", target: .webhooks))
    }
    if pendingProposals > 0 {
      out.append(.init(id: "proposals", tone: .agent, symbol: "tray", text: "Propozycje czekające na decyzję: \(pendingProposals)", action: "Przejrzyj", target: .proposals))
    }
    return out
  }
}

/// Sprawa do uwagi na liście i w przeglądzie agenta.
public struct AgentIssue: Sendable, Hashable, Identifiable {
  public enum Target: Sendable, Hashable { case settings, keys, connect, webhooks, proposals }

  public let id: String
  public let tone: Tone
  /// Symbol SF.
  public let symbol: String
  public let text: String
  public let action: String
  public let target: Target
}

/// Utworzony agent z pierwszym kluczem (pełny klucz tylko w tej odpowiedzi).
public struct AgentCreated: Sendable, Decodable {
  public let agent: AgentDetail
  public let secret: String
}

/// Nowy albo zrotowany klucz z pełną wartością.
public struct AgentKeyCreated: Sendable, Decodable {
  public let key: AgentAPIKey
  public let secret: String
}

/// Nowy agent (`createAgentSchema`).
public struct AgentCreateInput: Sendable, Hashable, Encodable {
  public var name: String
  public var description: String
  public var permissions: AgentPermissions
  public var scope: AgentScopeInput
  public var mode: AgentWriteMode
  public var keyExpiresInDays: AgentKeyExpiry

  public init(
    name: String = "", description: String = "", permissions: AgentPermissions = .assistant,
    scope: AgentScopeInput = AgentScopeInput(), mode: AgentWriteMode = .full, keyExpiresInDays: AgentKeyExpiry = .days90
  ) {
    self.name = name
    self.description = description
    self.permissions = permissions
    self.scope = scope
    self.mode = mode
    self.keyExpiresInDays = keyExpiresInDays
  }

  public func encode(to encoder: any Encoder) throws {
    var c = encoder.container(keyedBy: CodingKeys.self)
    try c.encode(name.trimmingCharacters(in: .whitespacesAndNewlines), forKey: .name)
    try c.encode(description.trimmingCharacters(in: .whitespacesAndNewlines), forKey: .description)
    try c.encode(permissions, forKey: .permissions)
    try c.encode(scope, forKey: .scope)
    try c.encode(mode, forKey: .mode)
    // null = bezterminowo; brak pola serwer zamienia na 90 dni.
    try c.encode(keyExpiresInDays.days, forKey: .keyExpiresInDays)
  }

  enum CodingKeys: String, CodingKey { case name, description, permissions, scope, mode, keyExpiresInDays }
}

/// Zmiana agenta (`updateAgentSchema`): wysyłane są tylko podane pola.
public struct AgentUpdate: Sendable, Hashable, Encodable {
  public var name: String?
  public var description: String?
  /// `.some(nil)` usuwa właściciela.
  public var ownerId: String??
  public var status: AgentDetail.Status?
  public var permissions: AgentPermissions?
  public var scope: AgentScopeInput?
  public var mode: AgentWriteMode?
  public var selfWebhooks: Bool?

  public init(
    name: String? = nil, description: String? = nil, ownerId: String?? = nil, status: AgentDetail.Status? = nil,
    permissions: AgentPermissions? = nil, scope: AgentScopeInput? = nil, mode: AgentWriteMode? = nil,
    selfWebhooks: Bool? = nil
  ) {
    self.name = name
    self.description = description
    self.ownerId = ownerId
    self.status = status
    self.permissions = permissions
    self.scope = scope
    self.mode = mode
    self.selfWebhooks = selfWebhooks
  }

  public func encode(to encoder: any Encoder) throws {
    var c = encoder.container(keyedBy: CodingKeys.self)
    try c.encodeIfPresent(name?.trimmingCharacters(in: .whitespacesAndNewlines), forKey: .name)
    try c.encodeIfPresent(description?.trimmingCharacters(in: .whitespacesAndNewlines), forKey: .description)
    if let ownerId { try c.encode(ownerId, forKey: .ownerId) }
    try c.encodeIfPresent(status, forKey: .status)
    try c.encodeIfPresent(permissions, forKey: .permissions)
    try c.encodeIfPresent(scope, forKey: .scope)
    try c.encodeIfPresent(mode, forKey: .mode)
    try c.encodeIfPresent(selfWebhooks, forKey: .selfWebhooks)
  }

  enum CodingKeys: String, CodingKey { case name, description, ownerId, status, permissions, scope, mode, selfWebhooks }
}

/// Walidacja formularzy jak w schematach Zod (komunikaty po polsku, te same co na serwerze).
public enum AgentValidation {
  public static func name(_ value: String) -> String? {
    let v = value.trimmingCharacters(in: .whitespacesAndNewlines)
    if v.isEmpty { return "Podaj nazwę agenta" }
    if v.count < 2 { return "Nazwa musi mieć co najmniej 2 znaki" }
    if v.count > 60 { return "Nazwa może mieć najwyżej 60 znaków" }
    return nil
  }

  public static func description(_ value: String) -> String? {
    value.trimmingCharacters(in: .whitespacesAndNewlines).count > 500 ? "Opis może mieć najwyżej 500 znaków" : nil
  }

  public static func keyName(_ value: String) -> String? {
    value.trimmingCharacters(in: .whitespacesAndNewlines).count > 60
      ? "Nazwa klucza może mieć najwyżej 60 znaków" : nil
  }

  /// Wpisy listy adresów IP: po jednym w wierszu, przecinki i spacje też rozdzielają.
  public static func ipEntries(_ text: String) -> [String] {
    text.split(whereSeparator: { $0.isWhitespace || $0 == "," }).map(String.init)
  }

  /// Adres IPv4/IPv6 albo sieć CIDR (ta sama reguła co `IP_RE` w webie).
  public static func isIP(_ entry: String) -> Bool {
    entry.wholeMatch(of: /(\d{1,3}(\.\d{1,3}){3}(\/\d{1,2})?|[0-9a-fA-F:]+:[0-9a-fA-F:]*(\/\d{1,3})?)/) != nil
  }

  public static let ipMessage = "Podaj adres IP lub sieć CIDR, np. 203.0.113.7 albo 10.0.0.0/24"

  /// Adres odbiorcy webhooka: http(s), do 2000 znaków.
  public static func webhookURL(_ value: String) -> String? {
    let v = value.trimmingCharacters(in: .whitespacesAndNewlines)
    if v.isEmpty { return "Podaj adres URL" }
    if v.count > 2000 { return "Adres URL może mieć najwyżej 2000 znaków" }
    guard let url = URL(string: v), let scheme = url.scheme?.lowercased(), ["http", "https"].contains(scheme),
      url.host()?.isEmpty == false
    else { return "Podaj adres http(s)://…" }
    return nil
  }

  public static func webhookDescription(_ value: String) -> String? {
    value.trimmingCharacters(in: .whitespacesAndNewlines).count > 200 ? "Opis może mieć najwyżej 200 znaków" : nil
  }
}

// MARK: Użycie API

/// Użycie API agenta (`AgentUsageDto`).
public struct AgentUsage: Sendable, Hashable, Codable {
  public struct Point: Sendable, Hashable, Codable {
    /// Początek przedziału (godzina dla 1 dnia, dzień dla 7 i 30 dni).
    public let at: Date
    public let calls: Int
    public let errors: Int

    public init(at: Date, calls: Int, errors: Int) {
      self.at = at
      self.calls = calls
      self.errors = errors
    }
  }

  public struct ByKey: Sendable, Hashable, Codable, Identifiable {
    public let keyId: String
    public let prefix: String
    public let name: String
    public let calls: Int
    public let errors: Int
    public var id: String { keyId }
  }

  public struct RecentError: Sendable, Hashable, Codable {
    public let at: Date
    public let method: String
    public let path: String
    public let status: Int
    public let detail: String
    public let keyPrefix: String?
  }

  public struct Webhooks: Sendable, Hashable, Codable {
    public let succeeded: Int
    public let failed: Int
    public let pending: Int
  }

  public struct ErrorsByClass: Sendable, Hashable, Codable {
    public let client: Int
    public let server: Int
  }

  public let days: Int
  public let calls: Int
  public let errors: Int
  public let changes: Int
  public let series: [Point]
  public let byKey: [ByKey]
  public let recentErrors: [RecentError]
  public let webhooks: Webhooks
  public let errorsByClass: ErrorsByClass
}

/// Okres wykresu użycia.
public enum AgentUsageRange: Int, Sendable, Hashable, CaseIterable, Identifiable {
  case day = 1
  case week = 7
  case month = 30

  public var id: Int { rawValue }
  public var label: String {
    switch self {
    case .day: "24 h"
    case .week: "7 dni"
    case .month: "30 dni"
    }
  }
}

// MARK: Dziennik konfiguracji

/// Zmiana konfiguracji agenta (`AgentAuditEntryDto`).
public struct AgentAuditEntry: Sendable, Hashable, Codable, Identifiable {
  public let seq: Int
  public let type: String
  public let at: Date
  public let actor: Principal?
  public let data: [String: JSONValue]
  public var id: Int { seq }

  public init(seq: Int, type: String, at: Date = Date(), actor: Principal? = nil, data: [String: JSONValue] = [:]) {
    self.seq = seq
    self.type = type
    self.at = at
    self.actor = actor
    self.data = data
  }

  private static let fields: [(String, String)] = [
    ("name", "nazwa"), ("description", "opis"), ("ownerId", "właściciel"), ("permissions", "uprawnienia"),
    ("scope", "zakres"), ("mode", "tryb zapisu"),
  ]

  /// Opis jak `describeAudit` w webie.
  public var summary: String {
    let prefix = data["prefix"]?.string ?? ""
    let key = prefix.isEmpty ? "" : "\(prefix)…"
    switch type {
    case "agent.created": return "Utworzenie agenta"
    case "agent.updated":
      let changed = Self.fields.filter { data[$0.0] != nil }.map(\.1)
      let mode = data["mode"]?.string == "draft" ? " (tryb draft)" : data["mode"]?.string == "full" ? " (pełny zapis)" : ""
      return changed.isEmpty ? "Zmiana ustawień" : "Zmiana: \(changed.joined(separator: ", "))\(mode)"
    case "agent.suspended": return "Agent wstrzymany"
    case "agent.active": return "Agent wznowiony"
    case "agent.key_created": return "Nowy klucz \(key)"
    case "agent.key_rotated": return "Rotacja klucza: nowy \(key)"
    case "agent.key_updated":
      if case .array(let ips)? = data["allowedIps"] {
        let list = ips.compactMap(\.string)
        return "Adresy IP klucza \(key): \(list.isEmpty ? "dowolne" : list.joined(separator: ", "))"
      }
      return "Zmiana klucza \(key)"
    case "agent.key_revoked":
      return "Odwołany klucz \(key)\(data["bulk"] == .bool(true) ? " (wszystkie naraz)" : "")"
    case "webhook.created": return "Nowy webhook \(data["url"]?.string ?? "")"
    case "webhook.updated": return "Zmiana webhooka"
    case "webhook.deleted": return "Usunięty webhook \(data["url"]?.string ?? "")"
    case "webhook.secret_rotated": return "Nowy sekret webhooka"
    default: return type
    }
  }

  public var isKeyChange: Bool { type.hasPrefix("agent.key_") }
}

public struct AgentAuditPage: Sendable, Hashable, Codable {
  public let items: [AgentAuditEntry]
  /// Podaj jako `before`, żeby dostać starsze; nil: nie ma starszych.
  public let nextBefore: Int?
}

extension JSONValue {
  /// Wartość czytelna dla człowieka (`show` w webie).
  public var readable: String {
    switch self {
    case .null: return "—"
    case .string(let s): return s.isEmpty ? "—" : s
    case .number(let n): return n.rounded() == n ? String(Int(n)) : String(n)
    case .bool(let b): return b ? "true" : "false"
    case .array(let a): return a.isEmpty ? "—" : a.map(\.readable).joined(separator: ", ")
    case .object(let o):
      return o.sorted { $0.key < $1.key }
        .filter { if case .array(let a) = $0.value { return !a.isEmpty } else { return true } }
        .map { "\($0.key): \($0.value.readable)" }.joined(separator: "; ")
    }
  }
}

// MARK: Podgląd uprawnień

/// Raport uprawnień agenta oczami serwera (`PermissionsReportDto`, tylko używane pola).
public struct AgentPermissionsReport: Sendable, Hashable, Codable {
  public struct Capability: Sendable, Hashable, Codable, Identifiable {
    public let id: String
    public let kind: String
    public let call: String
    public let summary: String
    public let allowed: Bool
  }

  public struct Check: Sendable, Hashable, Codable {
    public let resource: AgentResource
    public let action: AgentAction
    public let allowed: Bool
    public let inScope: Bool?
    public let reason: String

    /// Może: macierz pozwala i obiekt (jeśli podany) jest w zakresie.
    public var ok: Bool { allowed && inScope != false }
  }

  public struct RateLimits: Sendable, Hashable, Codable {
    public let requestsPerMinute: Int
    public let writesPerMinute: Int
  }

  public let summary: String
  public let limits: RateLimits?
  public let capabilities: [Capability]
  public let check: Check?
}

// MARK: Webhooki

/// Typy zdarzeń webhooka: zmiany z dziennika (`FEED_EVENT_TYPES`) i powiadomienia agenta.
public enum AgentWebhookEvents {
  public static let feed: [(String, String)] = [
    ("project.created", "Nowy projekt"), ("project.updated", "Zmiana projektu"),
    ("project.deleted", "Projekt w koszu"), ("project.restored", "Projekt przywrócony"),
    ("task.created", "Nowe zadanie"), ("task.updated", "Edycja zadania"),
    ("task.status_changed", "Zmiana statusu zadania"), ("task.assigned", "Zmiana osoby przypisanej"),
    ("task.deleted", "Zadanie w koszu"), ("task.restored", "Zadanie przywrócone"),
    ("note.created", "Nowa notatka"), ("note.updated", "Edycja notatki"), ("note.deleted", "Notatka w koszu"),
    ("note.restored", "Notatka przywrócona"), ("diagram.created", "Nowy diagram"),
    ("diagram.updated", "Zmiana diagramu"), ("diagram.deleted", "Diagram w koszu"),
    ("diagram.restored", "Diagram przywrócony"), ("artifact.created", "Nowy artefakt"),
    ("artifact.updated", "Zmiana artefaktu"), ("artifact.deleted", "Artefakt w koszu"),
    ("artifact.restored", "Artefakt przywrócony"), ("attachment.added", "Dodany plik"),
    ("attachment.deleted", "Plik w koszu"), ("comment.created", "Nowy komentarz"),
    ("comment.updated", "Edycja komentarza"), ("comment.deleted", "Komentarz usunięty"),
    ("proposal.created", "Propozycja agenta"), ("proposal.accepted", "Propozycja zaakceptowana"),
    ("proposal.rejected", "Propozycja odrzucona"), ("proposal.failed", "Propozycja nieudana"),
  ]

  public static let notifications: [(String, String)] = [
    ("notification.mention", "Wzmianka o agencie"),
    ("notification.assigned", "Przypisanie zadania agentowi"),
    ("notification.comment", "Komentarz pod zadaniem agenta"),
    ("notification.proposal", "Propozycja do przeglądu"),
    ("notification.proposal_decided", "Decyzja o propozycji agenta"),
  ]

  public static let feedTypes = feed.map(\.0)
  public static let notificationTypes = notifications.map(\.0)
  private static let labels = Dictionary(uniqueKeysWithValues: feed + notifications)

  public static func label(_ type: String) -> String {
    type == "ping" ? "Ping" : labels[type] ?? type
  }

  /// Najwięcej webhooków na agenta (`WEBHOOK_LIMIT`).
  public static let limit = 10
}

/// Webhook agenta (`WebhookDto`).
public struct AgentWebhook: Sendable, Hashable, Codable, Identifiable {
  public struct LastDelivery: Sendable, Hashable, Codable {
    public let status: AgentWebhookDelivery.Status
    public let at: Date
    public let responseStatus: Int?
  }

  public let id: String
  public let agentId: String
  public var url: String
  public var description: String
  public var eventTypes: [String]
  public var projects: [ProjectRef]
  public var includeOwn: Bool
  public var active: Bool
  public var disabledReason: String?
  public let createdAt: Date
  public var lastDelivery: LastDelivery?

  public init(
    id: String, agentId: String, url: String, description: String = "", eventTypes: [String] = [],
    projects: [ProjectRef] = [], includeOwn: Bool = false, active: Bool = true, disabledReason: String? = nil,
    createdAt: Date = Date(), lastDelivery: LastDelivery? = nil
  ) {
    self.id = id
    self.agentId = agentId
    self.url = url
    self.description = description
    self.eventTypes = eventTypes
    self.projects = projects
    self.includeOwn = includeOwn
    self.active = active
    self.disabledReason = disabledReason
    self.createdAt = createdAt
    self.lastDelivery = lastDelivery
  }

  public var eventsSummary: String {
    eventTypes.isEmpty ? "wszystkie zmiany" : eventTypes.map(AgentWebhookEvents.label).joined(separator: ", ")
  }

  /// Adres bez schematu do list.
  public var shortURL: String { url.replacing(/^https?:\/\//, with: "") }
}

public struct AgentWebhookCreated: Sendable, Decodable {
  public let webhook: AgentWebhook
  /// Sekret podpisu (`whsec_…`): tylko przy tworzeniu i rotacji.
  public let secret: String
}

/// Dostarczenie webhooka (`WebhookDeliveryDto`).
public struct AgentWebhookDelivery: Sendable, Hashable, Codable, Identifiable {
  public enum Status: String, Sendable, Hashable, Codable {
    case pending, succeeded, failed

    public var label: String {
      switch self {
      case .pending: "W kolejce"
      case .succeeded: "Dostarczono"
      case .failed: "Nieudane"
      }
    }
    public var tone: Tone {
      switch self {
      case .pending: .amber
      case .succeeded: .green
      case .failed: .red
      }
    }
  }

  public let id: String
  public let eventSeq: Int?
  public let eventType: String
  public let objectKey: String?
  public let status: Status
  public let attempts: Int
  public let responseStatus: Int?
  public let error: String?
  public let durationMs: Int?
  public let createdAt: Date
  public let lastAttemptAt: Date?
  public let nextAttemptAt: Date?
  public let deliveredAt: Date?
}

/// Zakres zmian w formularzu webhooka: wszystkie, wybrane typy albo tylko powiadomienia.
public enum AgentWebhookFeed: String, Sendable, Hashable, CaseIterable {
  case all, some, none

  public var label: String {
    switch self {
    case .all: "Wszystkie zmiany"
    case .some: "Wybrane typy"
    case .none: "Bez zmian"
    }
  }
}

/// Formularz webhooka (nowy i edycja). `eventTypes` składa listę jak web: pusta = wszystkie zmiany bez
/// powiadomień; z powiadomieniami typy zmian trzeba wypisać.
public struct AgentWebhookForm: Sendable, Hashable {
  public var url = ""
  public var description = ""
  public var feed = AgentWebhookFeed.all
  public var notifications: Set<String> = ["notification.mention", "notification.assigned", "notification.comment"]
  public var types: Set<String> = ["task.created", "task.status_changed", "task.assigned"]
  public var projectKeys: Set<String> = []
  public var includeOwn = false

  public init() {}

  /// Formularz z istniejącego webhooka.
  public init(_ hook: AgentWebhook) {
    url = hook.url
    description = hook.description
    let notifs = Set(hook.eventTypes.filter { $0.hasPrefix("notification.") })
    let changes = Set(hook.eventTypes.filter { !$0.hasPrefix("notification.") })
    notifications = notifs
    if hook.eventTypes.isEmpty || changes == Set(AgentWebhookEvents.feedTypes) {
      feed = .all
    } else if changes.isEmpty {
      feed = .none
    } else {
      feed = .some
      types = changes
    }
    projectKeys = Set(hook.projects.map(\.key))
    includeOwn = hook.includeOwn
  }

  /// Nic nie zostałoby wysłane.
  public var nothing: Bool { feed != .all && notifications.isEmpty && (feed == .none || types.isEmpty) }

  public var eventTypes: [String] {
    let changes: [String] =
      switch feed {
      case .all: notifications.isEmpty ? [] : AgentWebhookEvents.feedTypes
      case .some: AgentWebhookEvents.feedTypes.filter(types.contains)
      case .none: []
      }
    return changes + AgentWebhookEvents.notificationTypes.filter(notifications.contains)
  }

  public var validationMessage: String? {
    if let e = AgentValidation.webhookURL(url) { return e }
    if let e = AgentValidation.webhookDescription(description) { return e }
    if nothing { return "Wybierz co najmniej jeden typ zdarzenia albo powiadomienia." }
    return nil
  }

  /// Treść `POST /webhooks` (z `agentId`) albo `PATCH /webhooks/:id` (bez).
  public func body(agentId: String?) -> AgentWebhookBody {
    AgentWebhookBody(
      agentId: agentId, url: url.trimmingCharacters(in: .whitespacesAndNewlines),
      description: description.trimmingCharacters(in: .whitespacesAndNewlines), eventTypes: eventTypes,
      projectKeys: projectKeys.sorted(), includeOwn: includeOwn, active: nil)
  }
}

/// Treść tworzenia albo zmiany webhooka; nil = pole pominięte.
public struct AgentWebhookBody: Sendable, Hashable, Encodable {
  public var agentId: String?
  public var url: String?
  public var description: String?
  public var eventTypes: [String]?
  public var projectKeys: [String]?
  public var includeOwn: Bool?
  public var active: Bool?

  public init(
    agentId: String? = nil, url: String? = nil, description: String? = nil, eventTypes: [String]? = nil,
    projectKeys: [String]? = nil, includeOwn: Bool? = nil, active: Bool? = nil
  ) {
    self.agentId = agentId
    self.url = url
    self.description = description
    self.eventTypes = eventTypes
    self.projectKeys = projectKeys
    self.includeOwn = includeOwn
    self.active = active
  }
}

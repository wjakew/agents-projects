public import Foundation

/// Dowolna wartość JSON (pole `data` zdarzeń, zapytania zapisanych filtrów).
public enum JSONValue: Sendable, Hashable, Codable {
  case string(String)
  case number(Double)
  case bool(Bool)
  case array([JSONValue])
  case object([String: JSONValue])
  case null

  public init(from decoder: any Decoder) throws {
    let c = try decoder.singleValueContainer()
    if c.decodeNil() { self = .null }
    else if let v = try? c.decode(Bool.self) { self = .bool(v) }
    else if let v = try? c.decode(Double.self) { self = .number(v) }
    else if let v = try? c.decode(String.self) { self = .string(v) }
    else if let v = try? c.decode([JSONValue].self) { self = .array(v) }
    else { self = .object(try c.decode([String: JSONValue].self)) }
  }

  public func encode(to encoder: any Encoder) throws {
    var c = encoder.singleValueContainer()
    switch self {
    case .string(let v): try c.encode(v)
    case .number(let v): try c.encode(v)
    case .bool(let v): try c.encode(v)
    case .array(let v): try c.encode(v)
    case .object(let v): try c.encode(v)
    case .null: try c.encodeNil()
    }
  }

  public var string: String? { if case .string(let v) = self { v } else { nil } }
  public var number: Double? { if case .number(let v) = self { v } else { nil } }
}

/// Etykieta zadania (`Label`).
public struct TaskLabel: Sendable, Hashable, Codable, Identifiable {
  public let id: String
  public let name: String
  public let color: LabelColor
  /// Liczba zadań z etykietą (tylko w `GET /labels`).
  public let tasks: Int?

  public init(id: String, name: String, color: LabelColor, tasks: Int? = nil) {
    self.id = id
    self.name = name
    self.color = color
    self.tasks = tasks
  }
}

/// Plik dołączony do zadania, projektu albo notatki.
public struct Attachment: Sendable, Hashable, Codable, Identifiable {
  public let id: String
  public let fileName: String
  public let mime: String
  public let size: Int
  public let isImage: Bool
  /// Ścieżka pobrania względem serwera; wymaga tych samych nagłówków co API.
  public let url: String
  public let uploadedBy: Principal?
  public let createdAt: Date

  public init(
    id: String, fileName: String, mime: String = "application/octet-stream", size: Int = 0, isImage: Bool = false,
    url: String = "", uploadedBy: Principal? = nil, createdAt: Date = Date()
  ) {
    self.id = id
    self.fileName = fileName
    self.mime = mime
    self.size = size
    self.isImage = isImage
    self.url = url
    self.uploadedBy = uploadedBy
    self.createdAt = createdAt
  }
}

/// Pełne zadanie (`TaskDetail`): pola listy, opis, załączniki i podzadania.
public struct TaskDetail: Sendable, Hashable, Codable {
  public var task: TaskItem
  public var description: String
  public var attachments: [Attachment]
  public var subtaskList: [TaskItem]
  public var pendingProposals: Int
  public var projectLeadId: String?
  public var updatedBy: Principal?

  enum CodingKeys: String, CodingKey {
    case description, attachments, subtaskList, pendingProposals, projectLeadId, updatedBy
  }

  public init(
    task: TaskItem, description: String = "", attachments: [Attachment] = [], subtaskList: [TaskItem] = [],
    pendingProposals: Int = 0, projectLeadId: String? = nil, updatedBy: Principal? = nil
  ) {
    self.task = task
    self.description = description
    self.attachments = attachments
    self.subtaskList = subtaskList
    self.pendingProposals = pendingProposals
    self.projectLeadId = projectLeadId
    self.updatedBy = updatedBy
  }

  public init(from decoder: any Decoder) throws {
    task = try TaskItem(from: decoder)
    let c = try decoder.container(keyedBy: CodingKeys.self)
    description = try c.decodeIfPresent(String.self, forKey: .description) ?? ""
    attachments = try c.decodeIfPresent([Attachment].self, forKey: .attachments) ?? []
    subtaskList = try c.decodeIfPresent([TaskItem].self, forKey: .subtaskList) ?? []
    pendingProposals = try c.decodeIfPresent(Int.self, forKey: .pendingProposals) ?? 0
    projectLeadId = try c.decodeIfPresent(String.self, forKey: .projectLeadId)
    updatedBy = try c.decodeIfPresent(Principal.self, forKey: .updatedBy)
  }

  public func encode(to encoder: any Encoder) throws {
    try task.encode(to: encoder)
    var c = encoder.container(keyedBy: CodingKeys.self)
    try c.encode(description, forKey: .description)
    try c.encode(attachments, forKey: .attachments)
    try c.encode(subtaskList, forKey: .subtaskList)
    try c.encode(pendingProposals, forKey: .pendingProposals)
    try c.encodeIfPresent(projectLeadId, forKey: .projectLeadId)
    try c.encodeIfPresent(updatedBy, forKey: .updatedBy)
  }
}

/// Komentarz do zadania.
public struct Comment: Sendable, Hashable, Codable, Identifiable {
  public let id: String
  public var body: String
  public let author: Principal?
  public let createdAt: Date
  public var editedAt: Date?

  public init(id: String, body: String, author: Principal? = nil, createdAt: Date = Date(), editedAt: Date? = nil) {
    self.id = id
    self.body = body
    self.author = author
    self.createdAt = createdAt
    self.editedAt = editedAt
  }
}

/// Wersja obiektu w historii zmian.
public struct Revision: Sendable, Hashable, Codable, Identifiable {
  public let id: Int
  public let title: String
  public let content: String
  public let actor: Principal?
  public let createdAt: Date
  public let current: Bool

  public init(id: Int, title: String, content: String = "", actor: Principal? = nil, createdAt: Date = Date(), current: Bool = false) {
    self.id = id
    self.title = title
    self.content = content
    self.actor = actor
    self.createdAt = createdAt
    self.current = current
  }
}

/// Filtr listy zadań (parametry `GET /tasks`, te same co w webie i w zapisanych filtrach).
public struct TaskFilter: Sendable, Hashable, Codable {
  /// Klucz projektu albo `none` (bez projektu).
  public var project: String?
  /// UUID osoby, `me` albo `none` (nieprzypisane).
  public var assignee: String?
  public var status: TaskStatus?
  public var label: String?
  public var due: Due?
  public var q: String?
  /// Priorytet filtrujemy na telefonie: serwer nie ma takiego parametru (jak w webie).
  public var priority: TaskPriority?

  public enum Due: String, Sendable, Hashable, Codable, CaseIterable {
    case overdue, week, none
    public var label: String {
      switch self {
      case .overdue: "Po terminie"
      case .week: "W ciągu 7 dni"
      case .none: "Bez terminu"
      }
    }
  }

  public init(
    project: String? = nil, assignee: String? = nil, status: TaskStatus? = nil, label: String? = nil,
    due: Due? = nil, q: String? = nil, priority: TaskPriority? = nil
  ) {
    self.project = project
    self.assignee = assignee
    self.status = status
    self.label = label
    self.due = due
    self.q = q
    self.priority = priority
  }

  public var isEmpty: Bool { query.isEmpty && priority == nil }

  /// Parametry zapytania (tylko niepuste, kolejność stała), np. do zapisanego filtra.
  public var query: [String: String] {
    var out: [String: String] = [:]
    func put(_ key: String, _ value: String?) {
      if let v = value?.trimmingCharacters(in: .whitespaces), !v.isEmpty { out[key] = v }
    }
    put("project", project)
    put("assignee", assignee)
    put("status", status?.rawValue)
    put("label", label)
    put("due", due?.rawValue)
    put("q", q)
    return out
  }

  public var queryItems: [URLQueryItem] {
    query.sorted { $0.key < $1.key }.map { URLQueryItem(name: $0.key, value: $0.value) }
  }

  /// Filtr z parametrów zapisanego filtra; nieznane wartości są pomijane.
  public init(query: [String: String]) {
    self.init(
      project: query["project"], assignee: query["assignee"], status: query["status"].flatMap(TaskStatus.init),
      label: query["label"], due: query["due"].flatMap(Due.init), q: query["q"])
  }

  /// Zastosowanie filtra do zadań z pamięci podręcznej (bez sieci); `today` w formacie `2026-12-31`.
  public func matches(_ task: TaskItem, me: String?, today: String) -> Bool {
    if let project {
      if project == "none" { if task.project != nil { return false } }
      else if task.project?.key != project { return false }
    }
    if let assignee {
      switch assignee {
      case "none": if task.assignee != nil { return false }
      case "me": if task.assignee?.id != me { return false }
      default: if task.assignee?.id != assignee { return false }
      }
    }
    if let status, task.status != status { return false }
    if let priority, task.priority != priority { return false }
    if let label, !(task.labels ?? []).contains(where: { $0.name == label }) { return false }
    if let due {
      switch due {
      case .none: if task.dueDate != nil { return false }
      case .overdue:
        guard let d = task.dueDate, d < today, task.status != .done else { return false }
      case .week:
        guard let d = task.dueDate, d >= today, d <= DateText.adding(days: 7, to: today) else { return false }
      }
    }
    if let q = q?.trimmingCharacters(in: .whitespaces), !q.isEmpty {
      let hit = task.title.localizedCaseInsensitiveContains(q) || task.key.localizedCaseInsensitiveContains(q)
      if !hit { return false }
    }
    return true
  }
}

/// Zapisany filtr zadań.
public struct SavedFilter: Sendable, Hashable, Codable, Identifiable {
  public let id: String
  public let name: String
  public let query: [String: String]

  public init(id: String, name: String, query: [String: String]) {
    self.id = id
    self.name = name
    self.query = query
  }

  public var filter: TaskFilter { TaskFilter(query: query) }
}

/// Kolejność na tablicy: pozycja między sąsiadami (`positionBetween` z `@ap/shared`).
public func positionBetween(_ before: Double?, _ after: Double?) -> Double {
  switch (before, after) {
  case (nil, nil): 1024
  case (nil, let a?): a - 1024
  case (let b?, nil): b + 1024
  case (let b?, let a?): (b + a) / 2
  }
}

/// Daty `YYYY-MM-DD` (terminy) liczone w UTC jak w webie.
public enum DateText {
  public static let calendar: Calendar = {
    var c = Calendar(identifier: .gregorian)
    c.timeZone = TimeZone(identifier: "UTC")!
    return c
  }()

  public static func date(_ text: String) -> Date? {
    try? Date(text + "T00:00:00Z", strategy: .iso8601)
  }

  public static func text(_ date: Date) -> String {
    let c = calendar.dateComponents([.year, .month, .day], from: date)
    return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
  }

  /// Dzisiejsza data w strefie telefonu jako `YYYY-MM-DD`.
  public static func today(_ now: Date = Date()) -> String {
    let c = Calendar.current.dateComponents([.year, .month, .day], from: now)
    return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
  }

  public static func adding(days: Int, to text: String) -> String {
    guard let d = date(text), let r = calendar.date(byAdding: .day, value: days, to: d) else { return text }
    return Self.text(r)
  }

  public static func days(from a: String, to b: String) -> Int {
    guard let x = dayNumber(a), let y = dayNumber(b) else { return 0 }
    return y - x
  }

  /// Numer dnia od 1970-01-01 dla `YYYY-MM-DD` (kalendarz gregoriański) bez parsera dat Foundation:
  /// wiersze list liczą termin przy każdym rysowaniu, a parser ISO 8601 był tu najdroższy.
  static func dayNumber(_ text: String) -> Int? {
    let u = Array(text.utf8)
    guard u.count == 10, u[4] == UInt8(ascii: "-"), u[7] == UInt8(ascii: "-") else { return nil }
    func number(_ range: Range<Int>) -> Int? {
      var value = 0
      for i in range {
        let digit = Int(u[i]) - 48
        guard (0...9).contains(digit) else { return nil }
        value = value * 10 + digit
      }
      return value
    }
    guard var y = number(0..<4), let m = number(5..<7), let d = number(8..<10), (1...12).contains(m), (1...31).contains(d)
    else { return nil }
    // Algorytm „days from civil” (H. Hinnant): rok zaczyna się w marcu, ery po 400 lat.
    if m <= 2 { y -= 1 }
    let era = (y >= 0 ? y : y - 399) / 400
    let yoe = y - era * 400
    let doy = (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + d - 1
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy
    return era * 146_097 + doe - 719_468
  }

  /// „pt 18 gru”: styl tworzony raz (lokalizacja i strefa nie zmieniają się).
  private static let dueStyle = Date.FormatStyle(locale: Locale(identifier: "pl_PL"), timeZone: TimeZone(identifier: "UTC")!)
    .weekday(.abbreviated).day().month(.abbreviated)

  /// „dziś”, „jutro”, „wczoraj”, „3 dni temu” albo „pt 18 gru” (`dueLabel` w webie).
  public static func dueLabel(_ due: String, today: String) -> String {
    let n = days(from: today, to: due)
    switch n {
    case 0: return "dziś"
    case 1: return "jutro"
    case -1: return "wczoraj"
    case ..<0: return "\(-n) dni temu"
    default:
      guard let day = dayNumber(due) else { return due }
      return Date(timeIntervalSince1970: Double(day) * 86_400).formatted(dueStyle)
    }
  }
}

// MARK: Pulpit

/// Pulpit „Mój dzień” (`GET /dashboard`).
public struct Dashboard: Sendable, Hashable, Codable {
  public var today: String
  public var since: Date
  public var tasks: [TaskItem]
  public var days: [Day]
  public var proposals: [ChangeRequest]
  public var mentions: [NotificationItem]
  public var changes: [Change]
  public var projects: [Project]

  public struct Day: Sendable, Hashable, Codable {
    public let date: String
    public let due: Int
    public init(date: String, due: Int) {
      self.date = date
      self.due = due
    }
  }

  /// Seria zmian jednego autora w projekcie.
  public struct Change: Sendable, Hashable, Codable {
    public let actor: Principal?
    public let project: ProjectRef?
    public let at: Date
    public let events: [ChangeEvent]
    public init(actor: Principal?, project: ProjectRef?, at: Date, events: [ChangeEvent]) {
      self.actor = actor
      self.project = project
      self.at = at
      self.events = events
    }
  }

  public struct Project: Sendable, Hashable, Codable, Identifiable {
    public let key: String
    public let name: String
    public let total: Int
    public let done: Int
    public let inReview: Int
    public let overdue: Int
    public var id: String { key }
    public init(key: String, name: String, total: Int, done: Int, inReview: Int = 0, overdue: Int = 0) {
      self.key = key
      self.name = name
      self.total = total
      self.done = done
      self.inReview = inReview
      self.overdue = overdue
    }
  }

  public init(
    today: String, since: Date = Date(), tasks: [TaskItem] = [], days: [Day] = [], proposals: [ChangeRequest] = [],
    mentions: [NotificationItem] = [], changes: [Change] = [], projects: [Project] = []
  ) {
    self.today = today
    self.since = since
    self.tasks = tasks
    self.days = days
    self.proposals = proposals
    self.mentions = mentions
    self.changes = changes
    self.projects = projects
  }

  /// Zdanie pod powitaniem (`summary` w webie).
  public func summary(me: String) -> String {
    let mine = tasks.filter { $0.assignee?.id == me && $0.dueDate != nil }
    let dueToday = mine.filter { $0.dueDate == today }.count
    let overdue = mine.filter { $0.dueDate! < today }.count
    var parts: [String] = []
    if dueToday > 0 { parts.append("\(Text.plural(dueToday, ("zadanie", "zadania", "zadań"))) z terminem na dziś") }
    if overdue > 0 { parts.append(Text.plural(overdue, ("zaległe zadanie", "zaległe zadania", "zaległych zadań"))) }
    if !proposals.isEmpty {
      parts.append("\(Text.plural(proposals.count, ("propozycję", "propozycje", "propozycji"))) agentów do decyzji")
    }
    guard let last = parts.popLast() else { return "Nic pilnego: brak terminów na dziś i decyzji do podjęcia." }
    return parts.isEmpty ? "Masz \(last)." : "Masz \(parts.joined(separator: ", ")) i \(last)."
  }
}

/// Mapa aktywności (`GET /events/heatmap`).
public struct Heatmap: Sendable, Hashable, Codable {
  public struct Day: Sendable, Hashable, Codable {
    public let date: String
    public let count: Int
    public let agents: Int
    public init(date: String, count: Int, agents: Int = 0) {
      self.date = date
      self.count = count
      self.agents = agents
    }
  }
  public let from: String
  public let to: String
  public let days: [Day]
  public let total: Int
  public let max: Int

  public init(from: String, to: String, days: [Day], total: Int, max: Int) {
    self.from = from
    self.to = to
    self.days = days
    self.total = total
    self.max = max
  }
}

extension ChangeEvent {
  static let fieldLabels: [String: String] = [
    "title": "tytuł", "name": "nazwa", "description": "opis", "body": "treść", "priority": "priorytet",
    "dueDate": "termin", "projectId": "projekt", "leadId": "lider", "members": "członkowie", "status": "status",
    "pinned": "przypięcie", "assigneeId": "osoba",
  ]
  static let fieldOrder = [
    "title", "name", "description", "body", "priority", "dueDate", "projectId", "leadId", "members", "status",
    "pinned", "assigneeId",
  ]

  /// Opis zmiany bez czasownika w osobie (`describeEvent` w webie).
  public var summary: String {
    let d = data ?? [:]
    func s(_ key: String) -> String { d[key]?.string ?? "" }
    func q(_ text: String) -> String { text.isEmpty ? "" : " „\(text)”" }
    let changed = Self.fieldOrder.filter { d[$0] != nil }.compactMap { Self.fieldLabels[$0] }
    let object: String =
      switch objectType {
      case .project: "Projekt"
      case .task: "Zadanie"
      case .note: "Notatka"
      case .diagram: "Diagram"
      case .artifact: "Artefakt"
      }
    switch type {
    case "project.created": return "Nowy projekt\(q(s("name")))"
    case "project.updated": return changed.isEmpty ? "Zmiana w projekcie" : "Zmiana w projekcie: \(changed.joined(separator: ", "))"
    case "task.created": return "Nowe zadanie\(q(s("title")))"
    case "task.status_changed": return "Status: \(s("statusLabel").isEmpty ? "zmieniony" : s("statusLabel"))"
    case "task.assigned": return "Zmiana osoby przypisanej"
    case "task.updated": return changed.isEmpty ? "Edycja zadania" : "Edycja: \(changed.joined(separator: ", "))"
    case "note.created": return "Nowa notatka\(q(s("title")))"
    case "note.updated": return changed.isEmpty ? "Edycja notatki" : "Edycja notatki: \(changed.joined(separator: ", "))"
    case "comment.created": return "Komentarz\(q(s("excerpt")))"
    case "comment.updated": return "Edycja komentarza\(q(s("excerpt")))"
    case "comment.deleted": return "Usunięty komentarz"
    case "proposal.created": return "Propozycja zmiany\(q(s("summary")))"
    case "proposal.accepted": return "Zaakceptowana propozycja\(q(s("summary")))"
    case "proposal.rejected": return "Odrzucona propozycja\(q(s("summary")))"
    case "proposal.failed": return "Nieudana propozycja\(q(s("summary")))"
    case "artifact.created": return "Nowy artefakt\(q(s("title")))"
    case "artifact.updated":
      if let v = d["version"]?.number { return "Nowa wersja artefaktu (v\(Int(v)))" }
      return "Zmiana artefaktu"
    case "attachment.added": return "Dodany plik\(q(s("fileName")))"
    case "attachment.deleted": return "Plik\(q(s("fileName"))) w koszu"
    default:
      if type.hasSuffix(".deleted") { return "\(object) w koszu\(q(s("title").isEmpty ? s("name") : s("title")))" }
      if type.hasSuffix(".restored") {
        return switch objectType {
        case .project: "Projekt przywrócony z kosza"
        case .task: "Zadanie przywrócone z kosza"
        case .note: "Notatka przywrócona z kosza"
        case .diagram: "Diagram przywrócony z kosza"
        case .artifact: "Artefakt przywrócony z kosza"
        }
      }
      return objectKey.map { "Zmiana \($0)" } ?? type
    }
  }
}

/// Klucz projektu (`projectKeySchema`): 2–10 wielkich liter i cyfr, zaczyna się literą.
public enum ProjectKey {
  public static func isValid(_ key: String) -> Bool {
    key.range(of: #"^[A-Z][A-Z0-9]{1,9}$"#, options: .regularExpression) != nil
  }

  /// Podpowiedź z nazwy: pierwsze litery słów (albo jedno słowo), bez polskich znaków, do 10 znaków.
  public static func suggest(_ name: String) -> String {
    let folded = name.replacingOccurrences(of: "ł", with: "l").replacingOccurrences(of: "Ł", with: "L")
      .folding(options: [.diacriticInsensitive], locale: Locale(identifier: "pl_PL")).uppercased()
    let words = folded.split { !$0.isLetter && !$0.isNumber }
    let base = words.count > 1 ? words.compactMap(\.first).map(String.init).joined() : words.first.map(String.init) ?? ""
    var key = String(base.filter { $0.isASCII && ($0.isLetter || $0.isNumber) }.prefix(10))
    while let first = key.first, !first.isLetter { key.removeFirst() }
    return key
  }
}

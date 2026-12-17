public import Foundation

// Współpraca z agentami (faza I4): propozycje trybu draft, aktywność z cofaniem zmian, Kosz.

// MARK: Propozycje

/// Propozycja agenta w trybie draft (`ChangeRequestDto`).
public struct ChangeRequest: Sendable, Hashable, Codable, Identifiable {
  public enum Status: String, Sendable, Hashable, Codable, CaseIterable {
    case pending, accepted, rejected, failed

    public var label: String {
      switch self {
      case .pending: "Oczekuje"
      case .accepted: "Zaakceptowana"
      case .rejected: "Odrzucona"
      case .failed: "Nie udało się zastosować"
      }
    }

    public var tone: Tone {
      switch self {
      case .pending: .amber
      case .accepted: .green
      case .rejected: .grey
      case .failed: .red
      }
    }
  }

  /// Jedno pole przed i po zmianie (wartości jako tekst, `nil` to brak wartości).
  public struct Field: Sendable, Hashable, Codable {
    public let field: String
    public let label: String
    public let before: String?
    public let after: String?

    public init(field: String, label: String, before: String?, after: String?) {
      self.field = field
      self.label = label
      self.before = before
      self.after = after
    }
  }

  public let id: String
  public let agent: Principal
  /// `create`, `update` albo `delete`.
  public let action: String
  /// `project`, `task`, `note` albo `diagram`.
  public let objectType: String
  public let objectKey: String?
  public let project: ProjectRef?
  public let summary: String
  public let createdAt: Date
  public var changes: [Field]
  public var status: Status
  /// Obiekt zmienił się od czasu propozycji: akceptacja nadpisze nowsze zmiany.
  public var stale: Bool
  public var decidedBy: Principal?
  public var decidedAt: Date?
  public var reason: String?
  /// Klucz obiektu utworzonego po akceptacji (np. nowe zadanie).
  public var resultKey: String?

  public init(
    id: String, agent: Principal, action: String = "update", objectType: String = "task", objectKey: String? = nil,
    project: ProjectRef? = nil, summary: String, createdAt: Date = Date(), changes: [Field] = [],
    status: Status = .pending, stale: Bool = false, decidedBy: Principal? = nil, decidedAt: Date? = nil,
    reason: String? = nil, resultKey: String? = nil
  ) {
    self.id = id
    self.agent = agent
    self.action = action
    self.objectType = objectType
    self.objectKey = objectKey
    self.project = project
    self.summary = summary
    self.createdAt = createdAt
    self.changes = changes
    self.status = status
    self.stale = stale
    self.decidedBy = decidedBy
    self.decidedAt = decidedAt
    self.reason = reason
    self.resultKey = resultKey
  }

  enum CodingKeys: String, CodingKey {
    case id, agent, action, objectType, objectKey, project, summary, createdAt, changes, status, stale, decidedBy
    case decidedAt, reason, resultKey
  }

  /// Pola spoza pulpitu są opcjonalne: pulpit i starsze wpisy pamięci podręcznej ich nie mają.
  public init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    id = try c.decode(String.self, forKey: .id)
    agent = try c.decode(Principal.self, forKey: .agent)
    action = try c.decode(String.self, forKey: .action)
    objectType = try c.decode(String.self, forKey: .objectType)
    objectKey = try c.decodeIfPresent(String.self, forKey: .objectKey)
    project = try c.decodeIfPresent(ProjectRef.self, forKey: .project)
    summary = try c.decode(String.self, forKey: .summary)
    createdAt = try c.decode(Date.self, forKey: .createdAt)
    changes = try c.decodeIfPresent([Field].self, forKey: .changes) ?? []
    status = try c.decodeIfPresent(Status.self, forKey: .status) ?? .pending
    stale = try c.decodeIfPresent(Bool.self, forKey: .stale) ?? false
    decidedBy = try c.decodeIfPresent(Principal.self, forKey: .decidedBy)
    decidedAt = try c.decodeIfPresent(Date.self, forKey: .decidedAt)
    reason = try c.decodeIfPresent(String.self, forKey: .reason)
    resultKey = try c.decodeIfPresent(String.self, forKey: .resultKey)
  }

  /// „Zmiana”, „Utworzenie”, „Przeniesienie do kosza” (jak w webie).
  public var actionLabel: String {
    switch action {
    case "create": "Utworzenie"
    case "delete": "Przeniesienie do kosza"
    default: "Zmiana"
    }
  }

  /// Klucz do otwarcia: utworzony obiekt po akceptacji, inaczej obiekt, którego dotyczy propozycja.
  public var targetKey: String? { resultKey ?? objectKey }

  public var isDiagram: Bool { objectType == "diagram" }

  /// Rodzaje propozycji na liście (zakładki jak w webie).
  public enum Filter: String, Sendable, CaseIterable {
    case pending, accepted, rejected, failed, all

    public var title: String {
      switch self {
      case .pending: "Oczekujące"
      case .accepted: "Zaakceptowane"
      case .rejected: "Odrzucone"
      case .failed: "Nieudane"
      case .all: "Wszystkie"
      }
    }
  }
}

/// Podgląd propozycji zmiany diagramu (`GET /proposals/:id/preview`).
public struct DiagramPreview: Sendable, Hashable, Codable {
  /// SVG stanu po zmianie z obrysami dodanych, zmienionych i usuniętych elementów.
  public let svg: String
  public let summary: String
  public let baseVersion: Int?
  public let currentVersion: Int?
  /// Zmiany nie da się zastosować na bieżącej wersji.
  public let error: String?

  public init(svg: String, summary: String, baseVersion: Int? = nil, currentVersion: Int? = nil, error: String? = nil) {
    self.svg = svg
    self.summary = summary
    self.baseVersion = baseVersion
    self.currentVersion = currentVersion
    self.error = error
  }

  /// „bazuje na v3 (aktualna)” albo „bazuje na v3, aktualna v5”.
  public var versionNote: String? {
    guard let base = baseVersion, let current = currentVersion else { return nil }
    return base == current ? "bazuje na v\(base) (aktualna)" : "bazuje na v\(base), aktualna v\(current)"
  }
}

// MARK: Aktywność

/// Wynik cofnięcia zmiany agenta (`POST /events/:seq/revert`).
public struct RevertResult: Sendable, Hashable, Codable {
  public let objectType: String
  public let objectKey: String?
  public let message: String

  public init(objectType: String, objectKey: String?, message: String) {
    self.objectType = objectType
    self.objectKey = objectKey
    self.message = message
  }
}

extension ChangeEvent {
  /// Zmianę agenta da się cofnąć (serwer i tak sprawdza, czy to jeszcze możliwe). Ta sama reguła co w webie.
  public var isRevertible: Bool {
    guard actor?.kind == .agent, revertOf == nil else { return false }
    if type == "comment.created" { return true }
    let parts = type.split(separator: ".")
    guard parts.count == 2 else { return false }
    return ["project", "task", "note"].contains(String(parts[0]))
      && ["created", "updated", "status_changed", "assigned"].contains(String(parts[1]))
  }

  /// Numer zdarzenia, które to zdarzenie cofnęło.
  public var revertOf: Int? { data?["revertOf"]?.number.map { Int($0) } }
}

/// Strumień aktywności: dni, a w nich serie zmian jednego autora w jednym projekcie.
public enum ActivityFeed {
  /// Kolejne zmiany tej samej osoby w tym samym projekcie (od najnowszej).
  public struct Run: Sendable, Hashable, Identifiable {
    public var events: [ChangeEvent]
    public var id: Int { events[0].seq }
    public var first: ChangeEvent { events[0] }
    /// Pozostałe zmiany serii, zwinięte pod pierwszą.
    public var rest: ArraySlice<ChangeEvent> { events.dropFirst() }
  }

  public struct Day: Sendable, Hashable, Identifiable {
    public var label: String
    public var runs: [Run]
    public var id: String { label }
  }

  /// Seria zaczyna się od `minRun` zmian; krótsze zostają osobnymi wierszami.
  public static func group(
    _ events: [ChangeEvent], calendar: Calendar = .current, minRun: Int = 3
  ) -> [Day] {
    let format = Date.FormatStyle(locale: Locale(identifier: "pl_PL"), calendar: calendar, timeZone: calendar.timeZone)
      .weekday(.wide).day().month(.wide)
    var days: [Day] = []
    var lastDay: Date?
    for event in events.sorted(by: { $0.seq > $1.seq }) {
      let start = calendar.startOfDay(for: event.at)
      if start != lastDay {
        days.append(Day(label: event.at.formatted(format), runs: []))
        lastDay = start
      }
      var runs = days[days.count - 1].runs
      if let last = runs.last, last.first.actor?.id == event.actor?.id, event.actor != nil,
        last.first.project?.key == event.project?.key, event.project != nil
      {
        runs[runs.count - 1].events.append(event)
      } else {
        runs.append(Run(events: [event]))
      }
      days[days.count - 1].runs = runs
    }
    // Za krótkie serie rozbijamy z powrotem na pojedyncze zmiany.
    return days.map { day in
      Day(
        label: day.label,
        runs: day.runs.flatMap { $0.events.count >= minRun ? [$0] : $0.events.map { Run(events: [$0]) } })
    }
  }
}

// MARK: Kosz

/// Usunięty obiekt (`TrashItemDto`).
public struct TrashItem: Sendable, Hashable, Codable, Identifiable {
  public enum Kind: String, Sendable, Hashable, Codable, CaseIterable {
    case project, task, note, diagram, artifact, attachment

    public var label: String {
      switch self {
      case .project: "Projekt"
      case .task: "Zadanie"
      case .note: "Notatka"
      case .diagram: "Diagram"
      case .artifact: "Artefakt"
      case .attachment: "Plik"
      }
    }

    /// Nagłówek grupy na liście.
    public var plural: String {
      switch self {
      case .project: "Projekty"
      case .task: "Zadania"
      case .note: "Notatki"
      case .diagram: "Diagramy"
      case .artifact: "Artefakty"
      case .attachment: "Pliki"
      }
    }
  }

  public let type: Kind
  public let id: String
  public let key: String?
  public let title: String
  public let deletedAt: Date
  public let deletedBy: Principal?
  /// Kiedy obiekt zniknie z Kosza na stałe.
  public let purgeAt: Date

  public init(
    type: Kind, id: String, key: String?, title: String, deletedAt: Date = Date(), deletedBy: Principal? = nil,
    purgeAt: Date = Date()
  ) {
    self.type = type
    self.id = id
    self.key = key
    self.title = title
    self.deletedAt = deletedAt
    self.deletedBy = deletedBy
    self.purgeAt = purgeAt
  }

  /// Ekran przywróconego obiektu (pliki nie mają własnego ekranu).
  public var route: Route? { Route(objectType: type.rawValue, key: key) }

  /// Grupy według typu w stałej kolejności, najnowsze usunięcia na górze.
  public static func grouped(_ items: [TrashItem]) -> [(kind: Kind, items: [TrashItem])] {
    Kind.allCases.compactMap { kind in
      let list = items.filter { $0.type == kind }.sorted { $0.deletedAt > $1.deletedAt }
      return list.isEmpty ? nil : (kind, list)
    }
  }
}

extension Date {
  /// „5 minut temu”, „wczoraj” po polsku niezależnie od języka systemu (interfejs jest po polsku).
  public var relativeText: String {
    formatted(.relative(presentation: .named).locale(Locale(identifier: "pl_PL")))
  }
}

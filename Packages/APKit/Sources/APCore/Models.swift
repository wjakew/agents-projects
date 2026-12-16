public import Foundation

// Obiekty z serwera w typach aplikacji. Pola nazywają się jak w kontrakcie (JSON), więc te same wartości
// trafiają do pamięci podręcznej bez osobnego mapowania. Dekodowanie pomija pola, których aplikacja nie używa.

/// Osoba albo agent (`PrincipalRef`).
public struct Principal: Sendable, Hashable, Codable, Identifiable {
  public let id: String
  public let name: String
  public let avatarColor: String
  public let kind: Kind

  public enum Kind: String, Sendable, Hashable, Codable {
    case user, agent
  }

  public init(id: String, name: String, avatarColor: String, kind: Kind = .user) {
    self.id = id
    self.name = name
    self.avatarColor = avatarColor
    self.kind = kind
  }
}

/// Odwołanie do projektu: klucz i nazwa.
public struct ProjectRef: Sendable, Hashable, Codable {
  public let key: String
  public let name: String

  public init(key: String, name: String) {
    self.key = key
    self.name = name
  }
}

/// Zadanie na liście (`Task`).
public struct TaskItem: Sendable, Hashable, Codable, Identifiable {
  public let id: String
  public let key: String
  public var title: String
  public var status: TaskStatus
  public var priority: TaskPriority
  public var assignee: Principal?
  public var project: ProjectRef?
  /// Termin `2026-12-31`.
  public var dueDate: String?
  public var position: Double?
  public var updatedAt: Date
  public var comments: Int?
  public var labels: [TaskLabel]?
  public var attachmentCount: Int?
  public var subtasks: SubtaskCount?
  public var parent: ParentRef?

  public struct SubtaskCount: Sendable, Hashable, Codable {
    public var total: Int
    public var done: Int
    public init(total: Int, done: Int) {
      self.total = total
      self.done = done
    }
  }

  public struct ParentRef: Sendable, Hashable, Codable {
    public let key: String
    public let title: String
    public init(key: String, title: String) {
      self.key = key
      self.title = title
    }
  }

  public init(
    id: String, key: String, title: String, status: TaskStatus = .todo, priority: TaskPriority = .medium,
    assignee: Principal? = nil, project: ProjectRef? = nil, dueDate: String? = nil, position: Double? = nil,
    updatedAt: Date = Date(), comments: Int? = nil, labels: [TaskLabel]? = nil, attachmentCount: Int? = nil,
    subtasks: SubtaskCount? = nil, parent: ParentRef? = nil
  ) {
    self.labels = labels
    self.attachmentCount = attachmentCount
    self.subtasks = subtasks
    self.parent = parent
    self.id = id
    self.key = key
    self.title = title
    self.status = status
    self.priority = priority
    self.assignee = assignee
    self.project = project
    self.dueDate = dueDate
    self.position = position
    self.updatedAt = updatedAt
    self.comments = comments
  }
}

/// Projekt (`Project`).
public struct ProjectItem: Sendable, Hashable, Codable, Identifiable {
  public let id: String
  public let key: String
  public var name: String
  public var description: String
  public var status: Status
  public var lead: Principal?
  public var stats: Stats
  public var updatedAt: Date

  public enum Status: String, Sendable, Hashable, Codable {
    case active, archived
  }

  public struct Stats: Sendable, Hashable, Codable {
    public var tasks: Int
    public var done: Int
    public var notes: Int
    public var files: Int

    public init(tasks: Int = 0, done: Int = 0, notes: Int = 0, files: Int = 0) {
      self.tasks = tasks
      self.done = done
      self.notes = notes
      self.files = files
    }
  }

  public init(
    id: String, key: String, name: String, description: String = "", status: Status = .active,
    lead: Principal? = nil, stats: Stats = Stats(), updatedAt: Date = Date()
  ) {
    self.id = id
    self.key = key
    self.name = name
    self.description = description
    self.status = status
    self.lead = lead
    self.stats = stats
    self.updatedAt = updatedAt
  }
}

/// Powiadomienie (`Notification`).
public struct NotificationItem: Sendable, Hashable, Codable, Identifiable {
  public let id: String
  public let type: NotificationKind
  public let actor: Principal?
  public let objectType: String
  public let objectKey: String?
  public let title: String
  public let excerpt: String
  public let createdAt: Date
  public var readAt: Date?

  public init(
    id: String, type: NotificationKind, actor: Principal? = nil, objectType: String, objectKey: String?,
    title: String, excerpt: String = "", createdAt: Date = Date(), readAt: Date? = nil
  ) {
    self.id = id
    self.type = type
    self.actor = actor
    self.objectType = objectType
    self.objectKey = objectKey
    self.title = title
    self.excerpt = excerpt
    self.createdAt = createdAt
    self.readAt = readAt
  }

  /// Ekran, który otwiera powiadomienie (jak `objectHref` w webie).
  public var route: Route? { Route(objectType: objectType, key: objectKey) }
}

/// Rodzaj obiektu w zdarzeniach i w pamięci podręcznej.
public enum ObjectKind: String, Sendable, Hashable, Codable, CaseIterable {
  case project, task, note, diagram, artifact
}

/// Zdarzenie z dziennika zmian (`Event`, `/events`, `/stream`).
public struct ChangeEvent: Sendable, Hashable, Codable {
  public let seq: Int
  public let type: String
  public let at: Date
  public let actor: Principal?
  public let objectType: ObjectKind
  public let objectId: String
  public let objectKey: String?
  public let project: ProjectRef?
  /// Szczegóły zmiany (np. `title`, `statusLabel`, zmienione pola).
  public let data: [String: JSONValue]?

  public init(
    seq: Int, type: String, at: Date = Date(), actor: Principal? = nil, objectType: ObjectKind, objectId: String,
    objectKey: String?, project: ProjectRef? = nil, data: [String: JSONValue]? = nil
  ) {
    self.data = data
    self.seq = seq
    self.type = type
    self.at = at
    self.actor = actor
    self.objectType = objectType
    self.objectId = objectId
    self.objectKey = objectKey
    self.project = project
  }

  /// Obiekt usunięty (do kosza albo na stałe): pamięć podręczna go zapomina.
  public var isDeletion: Bool { type.hasSuffix(".deleted") || type.hasSuffix(".trashed") }
}

/// Wynik wyszukiwania (`SearchResult`).
public struct SearchHit: Sendable, Hashable, Codable, Identifiable {
  public let type: Kind
  public let key: String
  public let title: String
  public let subtitle: String
  public let project: ProjectRef?

  public enum Kind: String, Sendable, Hashable, Codable, CaseIterable {
    case task, note, project, diagram
  }

  public var id: String { "\(type.rawValue):\(key)" }

  public init(type: Kind, key: String, title: String, subtitle: String = "", project: ProjectRef? = nil) {
    self.type = type
    self.key = key
    self.title = title
    self.subtitle = subtitle
    self.project = project
  }

  public var route: Route { Route(objectType: type.rawValue, key: key) ?? .search }
}

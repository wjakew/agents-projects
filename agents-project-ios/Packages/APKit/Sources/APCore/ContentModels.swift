import Foundation

// MARK: Notatki

/// Notatka na liście: przypięte na górze, potem ostatnio zmienione (kolejność z serwera).
public struct NoteListItem: Sendable, Hashable, Codable, Identifiable {
  public let id: String
  public let key: String
  public let title: String
  public let excerpt: String
  public let pinned: Bool
  public let project: ProjectRef?
  public let updatedBy: Principal?
  public let updatedAt: Date

  public init(
    id: String, key: String, title: String, excerpt: String = "", pinned: Bool = false, project: ProjectRef? = nil,
    updatedBy: Principal? = nil, updatedAt: Date = Date()
  ) {
    self.id = id
    self.key = key
    self.title = title
    self.excerpt = excerpt
    self.pinned = pinned
    self.project = project
    self.updatedBy = updatedBy
    self.updatedAt = updatedAt
  }
}

/// Notatka z treścią w markdownie (taki sam dialekt jak edytor w webie).
public struct Note: Sendable, Hashable, Codable, Identifiable {
  public let id: String
  public let key: String
  public var title: String
  public var body: String
  public var pinned: Bool
  public var project: ProjectRef?
  public let createdBy: Principal?
  public let updatedBy: Principal?
  public let createdAt: Date
  public let updatedAt: Date
  public var attachments: [Attachment]
  public let comments: Int
  public let pendingProposals: Int

  public init(
    id: String, key: String, title: String, body: String = "", pinned: Bool = false, project: ProjectRef? = nil,
    createdBy: Principal? = nil, updatedBy: Principal? = nil, createdAt: Date = Date(), updatedAt: Date = Date(),
    attachments: [Attachment] = [], comments: Int = 0, pendingProposals: Int = 0
  ) {
    self.id = id
    self.key = key
    self.title = title
    self.body = body
    self.pinned = pinned
    self.project = project
    self.createdBy = createdBy
    self.updatedBy = updatedBy
    self.createdAt = createdAt
    self.updatedAt = updatedAt
    self.attachments = attachments
    self.comments = comments
    self.pendingProposals = pendingProposals
  }

  public init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    id = try c.decode(String.self, forKey: .id)
    key = try c.decode(String.self, forKey: .key)
    title = try c.decode(String.self, forKey: .title)
    body = try c.decodeIfPresent(String.self, forKey: .body) ?? ""
    pinned = try c.decodeIfPresent(Bool.self, forKey: .pinned) ?? false
    project = try c.decodeIfPresent(ProjectRef.self, forKey: .project)
    createdBy = try c.decodeIfPresent(Principal.self, forKey: .createdBy)
    updatedBy = try c.decodeIfPresent(Principal.self, forKey: .updatedBy)
    createdAt = try c.decode(Date.self, forKey: .createdAt)
    updatedAt = try c.decode(Date.self, forKey: .updatedAt)
    attachments = try c.decodeIfPresent([Attachment].self, forKey: .attachments) ?? []
    comments = try c.decodeIfPresent(Int.self, forKey: .comments) ?? 0
    pendingProposals = try c.decodeIfPresent(Int.self, forKey: .pendingProposals) ?? 0
  }
}

/// Zmiana notatki (PATCH): wysyłane są tylko ustawione pola; `projectKey: .some(nil)` wyjmuje z projektu.
public struct NoteChange: Sendable, Hashable, Encodable {
  public var title: String?
  public var body: String?
  public var pinned: Bool?
  public var projectKey: String??

  public init(title: String? = nil, body: String? = nil, pinned: Bool? = nil, projectKey: String?? = nil) {
    self.title = title
    self.body = body
    self.pinned = pinned
    self.projectKey = projectKey
  }

  public var isEmpty: Bool { title == nil && body == nil && pinned == nil && projectKey == nil }

  /// Łączy kolejne zmiany czekające na zapis (późniejsze wygrywają).
  public func merged(with later: NoteChange) -> NoteChange {
    NoteChange(
      title: later.title ?? title, body: later.body ?? body, pinned: later.pinned ?? pinned,
      projectKey: later.projectKey ?? projectKey)
  }

  enum CodingKeys: String, CodingKey { case title, body, pinned, projectKey }

  public func encode(to encoder: any Encoder) throws {
    var c = encoder.container(keyedBy: CodingKeys.self)
    try c.encodeIfPresent(title, forKey: .title)
    try c.encodeIfPresent(body, forKey: .body)
    try c.encodeIfPresent(pinned, forKey: .pinned)
    if let projectKey {
      if let key = projectKey { try c.encode(key, forKey: .projectKey) } else { try c.encodeNil(forKey: .projectKey) }
    }
  }
}

// MARK: Artefakty

public struct TaskRef: Sendable, Hashable, Codable {
  public let key: String
  public let title: String

  public init(key: String, title: String) {
    self.key = key
    self.title = title
  }
}

/// Artefakt (samodzielna strona HTML od agenta albo człowieka) na liście.
public struct ArtifactListItem: Sendable, Hashable, Codable, Identifiable {
  public let id: String
  public let key: String
  public let title: String
  public let description: String
  public let project: ProjectRef?
  public let task: TaskRef?
  public let version: Int
  public let size: Int
  public let createdBy: Principal?
  public let updatedBy: Principal?
  public let createdAt: Date
  public let updatedAt: Date

  public init(
    id: String, key: String, title: String, description: String = "", project: ProjectRef? = nil, task: TaskRef? = nil,
    version: Int = 1, size: Int = 0, createdBy: Principal? = nil, updatedBy: Principal? = nil, createdAt: Date = Date(),
    updatedAt: Date = Date()
  ) {
    self.id = id
    self.key = key
    self.title = title
    self.description = description
    self.project = project
    self.task = task
    self.version = version
    self.size = size
    self.createdBy = createdBy
    self.updatedBy = updatedBy
    self.createdAt = createdAt
    self.updatedAt = updatedAt
  }
}

public struct Artifact: Sendable, Hashable, Codable, Identifiable {
  public struct Version: Sendable, Hashable, Codable, Identifiable {
    public let version: Int
    public let size: Int
    public let createdBy: Principal?
    public let createdAt: Date
    public var id: Int { version }

    public init(version: Int, size: Int = 0, createdBy: Principal? = nil, createdAt: Date = Date()) {
      self.version = version
      self.size = size
      self.createdBy = createdBy
      self.createdAt = createdAt
    }
  }

  public let id: String
  public let key: String
  public let title: String
  public let description: String
  public let project: ProjectRef?
  public let task: TaskRef?
  public let version: Int
  public let size: Int
  public let createdBy: Principal?
  public let updatedBy: Principal?
  public let createdAt: Date
  public let updatedAt: Date
  public let versions: [Version]
  public let canEdit: Bool
  public let canDelete: Bool

  public init(
    id: String, key: String, title: String, description: String = "", project: ProjectRef? = nil, task: TaskRef? = nil,
    version: Int = 1, size: Int = 0, createdBy: Principal? = nil, updatedBy: Principal? = nil, createdAt: Date = Date(),
    updatedAt: Date = Date(), versions: [Version] = [], canEdit: Bool = false, canDelete: Bool = false
  ) {
    self.id = id
    self.key = key
    self.title = title
    self.description = description
    self.project = project
    self.task = task
    self.version = version
    self.size = size
    self.createdBy = createdBy
    self.updatedBy = updatedBy
    self.createdAt = createdAt
    self.updatedAt = updatedAt
    self.versions = versions
    self.canEdit = canEdit
    self.canDelete = canDelete
  }

  public init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    id = try c.decode(String.self, forKey: .id)
    key = try c.decode(String.self, forKey: .key)
    title = try c.decode(String.self, forKey: .title)
    description = try c.decodeIfPresent(String.self, forKey: .description) ?? ""
    project = try c.decodeIfPresent(ProjectRef.self, forKey: .project)
    task = try c.decodeIfPresent(TaskRef.self, forKey: .task)
    version = try c.decode(Int.self, forKey: .version)
    size = try c.decodeIfPresent(Int.self, forKey: .size) ?? 0
    createdBy = try c.decodeIfPresent(Principal.self, forKey: .createdBy)
    updatedBy = try c.decodeIfPresent(Principal.self, forKey: .updatedBy)
    createdAt = try c.decode(Date.self, forKey: .createdAt)
    updatedAt = try c.decode(Date.self, forKey: .updatedAt)
    versions = try c.decodeIfPresent([Version].self, forKey: .versions) ?? []
    canEdit = try c.decodeIfPresent(Bool.self, forKey: .canEdit) ?? false
    canDelete = try c.decodeIfPresent(Bool.self, forKey: .canDelete) ?? false
  }
}

extension Int {
  /// Rozmiar pliku po polsku: „12 KB”, „1,4 MB”.
  public var byteText: String {
    ByteCountFormatter.string(fromByteCount: Int64(self), countStyle: .file)
  }
}

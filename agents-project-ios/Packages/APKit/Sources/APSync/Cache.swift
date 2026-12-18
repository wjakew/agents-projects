public import APCore
public import APNetworking
public import Foundation
public import SwiftData

/// Obiekt z serwera w pamięci podręcznej: ostatnia znana wersja jako JSON typu z APCore i kilka pól do
/// filtrowania. Jedna tabela na wszystkie rodzaje: nowe pola w kontrakcie nie wymagają migracji bazy.
@Model
public final class CachedRecord {
  /// `task:WEB-12`, `project:WEB`.
  @Attribute(.unique) public var id: String
  public var kind: String
  public var key: String
  public var projectKey: String?
  public var assigneeId: String?
  public var payload: Data
  public var updatedAt: Date

  init(id: String, kind: String, key: String, projectKey: String?, assigneeId: String?, payload: Data, updatedAt: Date) {
    self.id = id
    self.kind = kind
    self.key = key
    self.projectKey = projectKey
    self.assigneeId = assigneeId
    self.payload = payload
    self.updatedAt = updatedAt
  }

  static func id(_ kind: ObjectKind, _ key: String) -> String { "\(kind.rawValue):\(key)" }
}

/// Zapis czekający na wysłanie (kolejka bez sieci).
@Model
public final class OutboxItem {
  @Attribute(.unique) public var id: UUID
  public var createdAt: Date
  public var operation: Data
  /// Ten sam klucz przy każdej próbie: serwer nie wykona zapisu dwa razy.
  public var idempotencyKey: String
  public var attempts: Int

  init(operation: Data, idempotencyKey: String? = nil, createdAt: Date = Date()) {
    id = UUID()
    self.createdAt = createdAt
    self.operation = operation
    self.idempotencyKey = idempotencyKey ?? UUID().uuidString.lowercased()
    attempts = 0
  }
}

/// Wpis kolejki w typach aplikacji.
public struct PendingWrite: Sendable, Equatable, Identifiable {
  public let id: UUID
  public let operation: WriteOperation
  public let idempotencyKey: String
  public let attempts: Int
}

/// Dostęp do bazy SwiftData z jednego aktora. Baza leży w katalogu Application Support aplikacji
/// (`ap-cache.store`) i jest czyszczona przy wylogowaniu i zmianie serwera.
@ModelActor
public actor CacheStore {
  static let encoder = JSONEncoder()
  static let decoder = JSONDecoder()

  /// Baza na dysku; `inMemory` w testach i podglądach.
  public static func make(inMemory: Bool = false) throws -> CacheStore {
    let schema = Schema([CachedRecord.self, OutboxItem.self])
    let configuration =
      inMemory
      ? ModelConfiguration("ap-cache", schema: schema, isStoredInMemoryOnly: true)
      : ModelConfiguration("ap-cache", schema: schema, url: storeURL)
    return CacheStore(modelContainer: try ModelContainer(for: schema, configurations: [configuration]))
  }

  static var storeURL: URL {
    URL.applicationSupportDirectory.appending(path: "ap-cache.store")
  }

  // MARK: Obiekty

  public func upsert(_ tasks: [TaskItem]) throws {
    for task in tasks {
      try put(
        .task, task.key, task, project: task.project?.key, assignee: task.assignee?.id, updatedAt: task.updatedAt)
    }
    try modelContext.save()
  }

  public func upsert(_ projects: [ProjectItem]) throws {
    for project in projects {
      try put(.project, project.key, project, project: project.key, assignee: nil, updatedAt: project.updatedAt)
    }
    try modelContext.save()
  }

  /// Zastępuje wszystkie obiekty danego rodzaju (pełne odświeżenie): usunięte na serwerze znikają.
  public func replaceAll(_ tasks: [TaskItem]) throws {
    try modelContext.delete(model: CachedRecord.self, where: #Predicate { $0.kind == "task" })
    try upsert(tasks)
  }

  public func replaceAll(_ projects: [ProjectItem]) throws {
    try modelContext.delete(model: CachedRecord.self, where: #Predicate { $0.kind == "project" })
    try upsert(projects)
  }

  public func remove(_ kind: ObjectKind, key: String) throws {
    let id = CachedRecord.id(kind, key)
    try modelContext.delete(model: CachedRecord.self, where: #Predicate { $0.id == id })
    try modelContext.save()
  }

  /// Zadania: wszystkie, jednej osoby albo jednego projektu; kolejność jak na tablicy.
  public func tasks(assignee: String? = nil, project: String? = nil) throws -> [TaskItem] {
    let descriptor: FetchDescriptor<CachedRecord> =
      switch (assignee, project) {
      case (let a?, _): FetchDescriptor(predicate: #Predicate { $0.kind == "task" && $0.assigneeId == a })
      case (nil, let p?): FetchDescriptor(predicate: #Predicate { $0.kind == "task" && $0.projectKey == p })
      case (nil, nil): FetchDescriptor(predicate: #Predicate { $0.kind == "task" })
      }
    return try decode(descriptor, as: TaskItem.self).sorted {
      ($0.position ?? .greatestFiniteMagnitude, $0.key) < ($1.position ?? .greatestFiniteMagnitude, $1.key)
    }
  }

  public func task(_ key: String) throws -> TaskItem? {
    let id = CachedRecord.id(.task, key)
    return try decode(FetchDescriptor(predicate: #Predicate { $0.id == id }), as: TaskItem.self).first
  }

  public func projects() throws -> [ProjectItem] {
    try decode(FetchDescriptor(predicate: #Predicate { $0.kind == "project" }), as: ProjectItem.self)
      .sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
  }

  public func project(_ key: String) throws -> ProjectItem? {
    let id = CachedRecord.id(.project, key)
    return try decode(FetchDescriptor(predicate: #Predicate { $0.id == id }), as: ProjectItem.self).first
  }

  // MARK: Kolejka

  /// - Parameter idempotencyKey: klucz z zewnątrz (działanie z widgetu); domyślnie nowy.
  public func enqueue(_ operation: WriteOperation, idempotencyKey: String? = nil) throws -> PendingWrite {
    if let idempotencyKey,
      let existing = try modelContext.fetch(
        FetchDescriptor<OutboxItem>(predicate: #Predicate { $0.idempotencyKey == idempotencyKey })
      ).first
    {
      // To samo działanie przeniesione drugi raz (np. przerwanie aplikacji w trakcie): bez duplikatu.
      return PendingWrite(id: existing.id, operation: operation, idempotencyKey: idempotencyKey, attempts: existing.attempts)
    }
    let item = OutboxItem(operation: try Self.encoder.encode(operation), idempotencyKey: idempotencyKey)
    modelContext.insert(item)
    try modelContext.save()
    return PendingWrite(id: item.id, operation: operation, idempotencyKey: item.idempotencyKey, attempts: 0)
  }

  /// Zapisy w kolejności dodania.
  public func pending() throws -> [PendingWrite] {
    let items = try modelContext.fetch(FetchDescriptor<OutboxItem>(sortBy: [SortDescriptor(\.createdAt)]))
    return items.compactMap { item in
      (try? Self.decoder.decode(WriteOperation.self, from: item.operation)).map {
        PendingWrite(id: item.id, operation: $0, idempotencyKey: item.idempotencyKey, attempts: item.attempts)
      }
    }
  }

  public func completed(_ id: UUID) throws {
    try modelContext.delete(model: OutboxItem.self, where: #Predicate { $0.id == id })
    try modelContext.save()
  }

  public func failedAttempt(_ id: UUID) throws {
    let items = try modelContext.fetch(FetchDescriptor<OutboxItem>(predicate: #Predicate { $0.id == id }))
    items.first?.attempts += 1
    try modelContext.save()
  }

  // MARK: Czyszczenie

  /// Wylogowanie albo zmiana serwera: znikają obiekty i niewysłane zapisy.
  public func clear() throws {
    try modelContext.delete(model: CachedRecord.self)
    try modelContext.delete(model: OutboxItem.self)
    try modelContext.save()
  }

  // MARK: Pomocnicze

  private func put(
    _ kind: ObjectKind, _ key: String, _ value: some Encodable, project: String?, assignee: String?, updatedAt: Date
  ) throws {
    let id = CachedRecord.id(kind, key)
    let payload = try Self.encoder.encode(value)
    if let existing = try modelContext.fetch(FetchDescriptor<CachedRecord>(predicate: #Predicate { $0.id == id }))
      .first
    {
      existing.payload = payload
      existing.projectKey = project
      existing.assigneeId = assignee
      existing.updatedAt = updatedAt
    } else {
      modelContext.insert(
        CachedRecord(
          id: id, kind: kind.rawValue, key: key, projectKey: project, assigneeId: assignee, payload: payload,
          updatedAt: updatedAt))
    }
  }

  private func decode<T: Decodable>(_ descriptor: FetchDescriptor<CachedRecord>, as type: T.Type) throws -> [T] {
    try modelContext.fetch(descriptor).compactMap { try? Self.decoder.decode(type, from: $0.payload) }
  }
}

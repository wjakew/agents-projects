public import APCore
public import Foundation
public import HTTPTypes
import OpenAPIRuntime
import Synchronization

// Zadania, projekty, komentarze, pliki i pulpit (faza I3). Część zapisów idzie przez `send`, a nie przez
// wygenerowanego klienta: generator nie potrafi wysłać `null` (odpięcie osoby, usunięcie terminu).

/// Wynik zapisu: zapisany obiekt albo propozycja do akceptacji (serwer w trybie szkiców zwraca 202).
public enum SaveResult<Value: Sendable>: Sendable {
  case saved(Value)
  case proposed(String)

  public var value: Value? { if case .saved(let v) = self { v } else { nil } }
}

/// Zmiana pola zadania (`PATCH /tasks/:key`). `nil` w osobie, terminie i rodzicu czyści pole.
public enum TaskChange: Sendable, Hashable {
  case title(String)
  case description(String)
  case status(TaskStatus)
  case priority(TaskPriority)
  case assignee(String?)
  case dueDate(String?)
  case labels([String])
  case parent(String?)
  case position(Double)

  var field: (String, JSONValue) {
    switch self {
    case .title(let v): ("title", .string(v))
    case .description(let v): ("description", .string(v))
    case .status(let v): ("status", .string(v.rawValue))
    case .priority(let v): ("priority", .string(v.rawValue))
    case .assignee(let v): ("assigneeId", v.map(JSONValue.string) ?? .null)
    case .dueDate(let v): ("dueDate", v.map(JSONValue.string) ?? .null)
    case .labels(let v): ("labels", .array(v.map(JSONValue.string)))
    case .parent(let v): ("parentKey", v.map(JSONValue.string) ?? .null)
    case .position(let v): ("position", .number(v))
    }
  }

  static func body(_ changes: [TaskChange]) -> [String: JSONValue] {
    Dictionary(changes.map(\.field), uniquingKeysWith: { _, last in last })
  }
}

/// Nowe zadanie (`POST /tasks`).
public struct NewTask: Sendable, Hashable, Encodable {
  public var title: String
  public var description: String = ""
  public var projectKey: String?
  public var status: TaskStatus = .todo
  public var priority: TaskPriority = .medium
  public var assigneeId: String?
  public var dueDate: String?
  public var labels: [String] = []
  public var parentKey: String?

  public init(
    title: String, projectKey: String? = nil, status: TaskStatus = .todo, priority: TaskPriority = .medium,
    assigneeId: String? = nil, dueDate: String? = nil, parentKey: String? = nil, description: String = "",
    labels: [String] = []
  ) {
    self.title = title
    self.projectKey = projectKey
    self.status = status
    self.priority = priority
    self.assigneeId = assigneeId
    self.dueDate = dueDate
    self.parentKey = parentKey
    self.description = description
    self.labels = labels
  }
}

/// Nowy projekt albo zmiana projektu.
public struct ProjectInput: Sendable, Hashable, Encodable {
  public var key: String?
  public var name: String?
  public var description: String?
  public var status: ProjectItem.Status?
  public var leadId: String?

  public init(
    key: String? = nil, name: String? = nil, description: String? = nil, status: ProjectItem.Status? = nil,
    leadId: String? = nil
  ) {
    self.key = key
    self.name = name
    self.description = description
    self.status = status
    self.leadId = leadId
  }
}

/// Plik do wysłania.
public struct Upload: Sendable {
  public var fileName: String
  public var mime: String
  public var data: Data

  public init(fileName: String, mime: String, data: Data) {
    self.fileName = fileName
    self.mime = mime
    self.data = data
  }

  /// Limit serwera (`MAX_ATTACHMENT_BYTES`), sprawdzany przed wysłaniem.
  public static let maxBytes = 25 * 1024 * 1024
}

struct Proposed: Decodable {
  let message: String
}

extension APIClient {
  // MARK: Żądania poza wygenerowanym klientem

  /// Żądanie przez te same pośredniki co wygenerowany klient (klucz aplikacji, sesja i DPoP, idempotencja,
  /// błędy problem+json, ponowienia). `path` względem `/api/v1`.
  public func send(
    _ method: HTTPRequest.Method, _ path: String, query: [URLQueryItem] = [], body: Data? = nil,
    contentType: String = "application/json", progress: (@Sendable (Double) -> Void)? = nil
  ) async throws -> (status: Int, data: Data) {
    var components = URLComponents()
    components.percentEncodedPath = path
    components.queryItems = query.isEmpty ? nil : query
    var request = HTTPRequest(method: method, scheme: nil, authority: nil, path: components.string ?? path)
    request.headerFields[.accept] = "application/json"
    var requestBody: HTTPBody?
    if let body {
      request.headerFields[.contentType] = contentType
      requestBody = Self.body(body, progress: progress)
    }
    let operation = "\(method.rawValue) \(path)"
    let transport = self.transport
    var next: @Sendable (HTTPRequest, HTTPBody?, URL) async throws -> (HTTPResponse, HTTPBody?) = {
      try await transport.send($0, body: $1, baseURL: $2, operationID: operation)
    }
    for middleware in middlewares.reversed() {
      let inner = next
      next = { try await middleware.intercept($0, body: $1, baseURL: $2, operationID: operation, next: inner) }
    }
    let (response, responseBody) = try await next(request, requestBody, apiURL)
    var data = Data()
    if let responseBody { data = try await Data(collecting: responseBody, upTo: 50 * 1024 * 1024) }
    return (response.status.code, data)
  }

  /// Treść wysyłana w kawałkach: postęp liczy przekazane bajty (pliki do 25 MB).
  static func body(_ data: Data, progress: (@Sendable (Double) -> Void)?) -> HTTPBody {
    guard let progress, data.count > 64 * 1024 else { return HTTPBody(data) }
    let total = data.count
    let chunk = 64 * 1024
    let stream = AsyncStream<ArraySlice<UInt8>> { continuation in
      var offset = 0
      while offset < total {
        let end = min(offset + chunk, total)
        continuation.yield(ArraySlice(data[offset..<end]))
        offset = end
      }
      continuation.finish()
    }
    let counter = ProgressCounter(total: total, report: progress)
    return HTTPBody(
      stream.map { slice in
        counter.add(slice.count)
        return slice
      }, length: .known(Int64(total)), iterationBehavior: .single)
  }

  func json<T: Decodable>(_ type: T.Type, _ data: Data) throws -> T {
    try Convert.streamDecoder.decode(type, from: data)
  }

  static func encode(_ value: some Encodable) throws -> Data {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.withoutEscapingSlashes]
    return try encoder.encode(value)
  }

  func saveResult<T: Decodable>(_ type: T.Type, _ response: (status: Int, data: Data)) throws -> SaveResult<T> {
    if response.status == 202 { return .proposed(try json(Proposed.self, response.data).message) }
    return .saved(try json(type, response.data))
  }

  static func enc(_ key: String) -> String {
    key.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed.subtracting(CharacterSet(charactersIn: "/")))
      ?? key
  }

  // MARK: Zadania

  public func tasks(_ filter: TaskFilter) async throws -> [TaskItem] {
    try json([TaskItem].self, try await send(.get, "/tasks", query: filter.queryItems).data)
  }

  public func taskDetail(_ key: String) async throws -> TaskDetail {
    try json(TaskDetail.self, try await send(.get, "/tasks/\(Self.enc(key))").data)
  }

  public func updateTask(_ key: String, _ changes: [TaskChange]) async throws -> SaveResult<TaskDetail> {
    let body = try Self.encode(TaskChange.body(changes))
    return try saveResult(TaskDetail.self, try await send(.patch, "/tasks/\(Self.enc(key))", body: body))
  }

  public func createTask(_ task: NewTask) async throws -> SaveResult<TaskDetail> {
    try saveResult(TaskDetail.self, try await send(.post, "/tasks", body: try Self.encode(task)))
  }

  /// Zadanie trafia do Kosza (30 dni); `restore` je przywraca.
  public func deleteTask(_ key: String) async throws -> SaveResult<Void> {
    let r = try await send(.delete, "/tasks/\(Self.enc(key))")
    return r.status == 202 ? .proposed(try json(Proposed.self, r.data).message) : .saved(())
  }

  /// Przywrócenie z Kosza (`type`: task, project, note…; `id` to UUID obiektu).
  public func restoreFromTrash(type: String, id: String) async throws {
    _ = try await send(.post, "/trash/\(type)/\(Self.enc(id))/restore")
  }

  // MARK: Komentarze

  public func comments(task key: String) async throws -> [Comment] {
    try json([Comment].self, try await send(.get, "/tasks/\(Self.enc(key))/comments").data)
  }

  public func addComment(task key: String, body text: String) async throws -> Comment {
    let body = try Self.encode(["body": text])
    return try json(Comment.self, try await send(.post, "/tasks/\(Self.enc(key))/comments", body: body).data)
  }

  public func editComment(_ id: String, body text: String) async throws -> Comment {
    let body = try Self.encode(["body": text])
    return try json(Comment.self, try await send(.patch, "/comments/\(Self.enc(id))", body: body).data)
  }

  public func deleteComment(_ id: String) async throws {
    _ = try await send(.delete, "/comments/\(Self.enc(id))")
  }

  // MARK: Historia

  public func revisions(_ kind: ObjectKind, key: String) async throws -> [Revision] {
    try json([Revision].self, try await send(.get, "/\(kind.rawValue)s/\(Self.enc(key))/revisions").data)
  }

  public func restoreRevision(_ kind: ObjectKind, key: String, id: Int) async throws -> SaveResult<Void> {
    let r = try await send(.post, "/\(kind.rawValue)s/\(Self.enc(key))/revisions/\(id)/restore")
    return r.status == 202 ? .proposed(try json(Proposed.self, r.data).message) : .saved(())
  }

  // MARK: Etykiety i filtry

  public func labels() async throws -> [TaskLabel] {
    try json([TaskLabel].self, try await send(.get, "/labels").data)
  }

  public func savedFilters() async throws -> [SavedFilter] {
    try json([SavedFilter].self, try await send(.get, "/saved-filters").data)
  }

  public func saveFilter(name: String, filter: TaskFilter) async throws -> SavedFilter {
    struct Body: Encodable {
      let name: String
      let query: [String: String]
    }
    let body = try Self.encode(Body(name: name, query: filter.query))
    return try json(SavedFilter.self, try await send(.post, "/saved-filters", body: body).data)
  }

  public func deleteSavedFilter(_ id: String) async throws {
    _ = try await send(.delete, "/saved-filters/\(Self.enc(id))")
  }

  // MARK: Projekty

  public func createProject(_ input: ProjectInput) async throws -> SaveResult<ProjectItem> {
    try saveResult(ProjectItem.self, try await send(.post, "/projects", body: try Self.encode(input)))
  }

  public func updateProject(_ key: String, _ input: ProjectInput) async throws -> SaveResult<ProjectItem> {
    try saveResult(ProjectItem.self, try await send(.patch, "/projects/\(Self.enc(key))", body: try Self.encode(input)))
  }

  public func deleteProject(_ key: String) async throws -> SaveResult<Void> {
    let r = try await send(.delete, "/projects/\(Self.enc(key))")
    return r.status == 202 ? .proposed(try json(Proposed.self, r.data).message) : .saved(())
  }

  public func projectAttachments(_ key: String) async throws -> [Attachment] {
    try json([Attachment].self, try await send(.get, "/projects/\(Self.enc(key))/attachments").data)
  }

  // MARK: Pliki

  /// Wysyła plik do zadania, projektu albo notatki (`multipart/form-data`).
  public func upload(
    _ file: Upload, ownerType: String, ownerKey: String, progress: (@Sendable (Double) -> Void)? = nil
  ) async throws -> Attachment {
    guard file.data.count <= Upload.maxBytes else {
      throw APIProblem(
        type: "about:blank", title: "Plik jest za duży", status: 413,
        detail: "Plik może mieć najwyżej 25 MB.")
    }
    let boundary = "ap-\(UUID().uuidString)"
    var body = Data()
    func field(_ name: String, _ value: String) {
      body.append(Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"\(name)\"\r\n\r\n\(value)\r\n".utf8))
    }
    field("ownerType", ownerType)
    field("ownerKey", ownerKey)
    let safeName = file.fileName.replacingOccurrences(of: "\"", with: "'")
    body.append(
      Data(
        "--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"\(safeName)\"\r\nContent-Type: \(file.mime)\r\n\r\n"
          .utf8))
    body.append(file.data)
    body.append(Data("\r\n--\(boundary)--\r\n".utf8))
    let r = try await send(
      .post, "/attachments", body: body, contentType: "multipart/form-data; boundary=\(boundary)", progress: progress)
    return try json(Attachment.self, r.data)
  }

  public func deleteAttachment(_ id: String) async throws {
    _ = try await send(.delete, "/attachments/\(Self.enc(id))")
  }

  /// Pobiera plik (z nagłówkami sesji) do katalogu tymczasowego; zwraca adres do podglądu.
  public func download(_ attachment: Attachment) async throws -> URL {
    var path = URL(string: attachment.url)?.path() ?? attachment.url
    if path.hasPrefix("/api/v1") { path.removeFirst("/api/v1".count) }
    let r = try await send(.get, path)
    let dir = URL.temporaryDirectory.appending(path: "attachments/\(attachment.id)", directoryHint: .isDirectory)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    let file = dir.appending(path: attachment.fileName.replacingOccurrences(of: "/", with: "_"))
    try r.data.write(to: file, options: .atomic)
    return file
  }

  // MARK: Pulpit

  public func dashboard() async throws -> Dashboard {
    try json(Dashboard.self, try await send(.get, "/dashboard").data)
  }

  public func heatmap(weeks: Int = 26, project: String? = nil) async throws -> Heatmap {
    var query = [URLQueryItem(name: "weeks", value: "\(weeks)"), URLQueryItem(name: "tz", value: TimeZone.current.identifier)]
    if let project { query.append(URLQueryItem(name: "project", value: project)) }
    return try json(Heatmap.self, try await send(.get, "/events/heatmap", query: query).data)
  }
}

/// Licznik postępu wysyłki (wołany z wątku transportu).
final class ProgressCounter: Sendable {
  let total: Int
  let report: @Sendable (Double) -> Void
  private let sent = Mutex(0)

  init(total: Int, report: @escaping @Sendable (Double) -> Void) {
    self.total = total
    self.report = report
  }

  func add(_ n: Int) {
    let value = sent.withLock { s in
      s += n
      return s
    }
    report(min(1, Double(value) / Double(max(total, 1))))
  }
}

/// Notatka na liście (zakładka Notatki projektu; edytor notatek w I5).
public struct NoteSummary: Sendable, Hashable, Codable, Identifiable {
  public let id: String
  public let key: String
  public let title: String
  public let excerpt: String
  public let pinned: Bool
  public let updatedAt: Date
}

extension APIClient {
  public func notes(project: String) async throws -> [NoteSummary] {
    try json([NoteSummary].self, try await send(.get, "/notes", query: [URLQueryItem(name: "project", value: project)]).data)
  }
}

extension APIClient {
  /// Akceptacja propozycji agenta (zmiana zostaje wykonana).
  public func acceptProposal(_ id: String) async throws {
    _ = try await send(.post, "/proposals/\(Self.enc(id))/accept")
  }

  /// Odrzucenie propozycji z opcjonalnym powodem dla agenta.
  public func rejectProposal(_ id: String, reason: String? = nil) async throws {
    struct Body: Encodable { let reason: String? }
    _ = try await send(.post, "/proposals/\(Self.enc(id))/reject", body: try Self.encode(Body(reason: reason)))
  }
}

extension Error {
  /// Przerwane żądanie (zadanie Swift anulowane, np. ekran wczytuje nowszą wersję): to nie brak sieci.
  public var isCancellation: Bool {
    if self is CancellationError { return true }
    if let url = self as? URLError, url.code == .cancelled { return true }
    if let client = self as? ClientError { return client.underlyingError.isCancellation }
    return false
  }
}

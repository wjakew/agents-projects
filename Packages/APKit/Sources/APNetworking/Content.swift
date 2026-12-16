public import APCore
public import Foundation
import HTTPTypes

/// Konflikt wersji diagramu: ktoś zapisał zmianę od czasu, gdy ją wczytaliśmy.
public struct DiagramConflict: Error, Sendable {
  public let message: String
}

/// Notatki, diagramy i artefakty (faza I5).
extension APIClient {
  // MARK: Notatki

  /// Notatki: `project` to klucz projektu albo `none` (bez projektu); `q` szuka w tytule i treści.
  public func noteList(project: String? = nil, query: String? = nil) async throws -> [NoteListItem] {
    var items: [URLQueryItem] = []
    if let project { items.append(URLQueryItem(name: "project", value: project)) }
    if let query, !query.isEmpty { items.append(URLQueryItem(name: "q", value: query)) }
    return try json([NoteListItem].self, try await send(.get, "/notes", query: items).data)
  }

  public func note(_ key: String) async throws -> Note {
    try json(Note.self, try await send(.get, "/notes/\(Self.enc(key))").data)
  }

  public func createNote(title: String, body: String = "", projectKey: String? = nil) async throws -> SaveResult<Note> {
    struct Input: Encodable {
      let title: String
      let body: String
      let projectKey: String?
    }
    let data = try Self.encode(Input(title: title, body: body, projectKey: projectKey))
    return try saveResult(Note.self, try await send(.post, "/notes", body: data))
  }

  public func updateNote(_ key: String, _ change: NoteChange) async throws -> SaveResult<Note> {
    try saveResult(Note.self, try await send(.patch, "/notes/\(Self.enc(key))", body: try Self.encode(change)))
  }

  public func deleteNote(_ key: String) async throws -> SaveResult<Void> {
    let r = try await send(.delete, "/notes/\(Self.enc(key))")
    return r.status == 202 ? .proposed(try json(Proposed.self, r.data).message) : .saved(())
  }

  // MARK: Diagramy

  public func diagramList(project: String? = nil, query: String? = nil) async throws -> [DiagramListItem] {
    var items: [URLQueryItem] = []
    if let project { items.append(URLQueryItem(name: "project", value: project)) }
    if let query, !query.isEmpty { items.append(URLQueryItem(name: "q", value: query)) }
    return try json([DiagramListItem].self, try await send(.get, "/diagrams", query: items).data)
  }

  public func diagram(_ key: String) async throws -> Diagram {
    try json(Diagram.self, try await send(.get, "/diagrams/\(Self.enc(key))").data)
  }

  /// Nowy diagram: pusty albo z tekstu Mermaid (ostrzeżenia importu w `warnings`).
  public func createDiagram(title: String, projectKey: String? = nil, mermaid: String? = nil) async throws
    -> SaveResult<Diagram>
  {
    struct Input: Encodable {
      let title: String
      let projectKey: String?
      let mermaid: String?
    }
    let source = mermaid?.trimmingCharacters(in: .whitespacesAndNewlines)
    let data = try Self.encode(
      Input(title: title, projectKey: projectKey, mermaid: source?.isEmpty == false ? source : nil))
    return try saveResult(Diagram.self, try await send(.post, "/diagrams", body: data))
  }

  /// Operacje na diagramie względem wersji `baseVersion`; inna wersja na serwerze daje `DiagramConflict`.
  public func applyDiagramOps(
    _ key: String, baseVersion: Int, ops: [DiagramOp], layout: String = "new"
  ) async throws -> SaveResult<Diagram> {
    let body = JSONValue.object([
      "baseVersion": .number(Double(baseVersion)), "layout": .string(layout), "ops": .array(ops.map(\.json)),
    ])
    return try await diagramWrite { try await send(.post, "/diagrams/\(Self.enc(key))/ops", body: try Self.encode(body)) }
  }

  /// Auto-układ całego diagramu (opcjonalnie ze zmianą kierunku).
  public func layoutDiagram(_ key: String, baseVersion: Int, direction: DiagramDoc.Direction? = nil) async throws
    -> SaveResult<Diagram>
  {
    var body: [String: JSONValue] = ["baseVersion": .number(Double(baseVersion))]
    if let direction { body["direction"] = .string(direction.rawValue) }
    return try await diagramWrite {
      try await send(.post, "/diagrams/\(Self.enc(key))/layout", body: try Self.encode(JSONValue.object(body)))
    }
  }

  public func updateDiagramInfo(_ key: String, title: String? = nil, pinned: Bool? = nil) async throws
    -> SaveResult<Diagram>
  {
    var body: [String: JSONValue] = [:]
    if let title { body["title"] = .string(title) }
    if let pinned { body["pinned"] = .bool(pinned) }
    return try saveResult(
      Diagram.self, try await send(.patch, "/diagrams/\(Self.enc(key))", body: try Self.encode(JSONValue.object(body))))
  }

  public func deleteDiagram(_ key: String) async throws -> SaveResult<Void> {
    let r = try await send(.delete, "/diagrams/\(Self.enc(key))")
    return r.status == 202 ? .proposed(try json(Proposed.self, r.data).message) : .saved(())
  }

  private func diagramWrite(_ request: () async throws -> (status: Int, data: Data)) async throws -> SaveResult<Diagram> {
    do {
      return try saveResult(Diagram.self, try await request())
    } catch let error where APIProblem.from(error)?.kind == .conflict {
      throw DiagramConflict(message: APIProblem.from(error)?.message ?? "Diagram zmienił się w międzyczasie.")
    }
  }

  // MARK: Artefakty

  public func artifactList(project: String? = nil, query: String? = nil) async throws -> [ArtifactListItem] {
    var items = [URLQueryItem(name: "limit", value: "200")]
    if let project { items.append(URLQueryItem(name: "project", value: project)) }
    if let query, !query.isEmpty { items.append(URLQueryItem(name: "q", value: query)) }
    return try json([ArtifactListItem].self, try await send(.get, "/artifacts", query: items).data)
  }

  public func artifact(_ key: String) async throws -> Artifact {
    try json(Artifact.self, try await send(.get, "/artifacts/\(Self.enc(key))").data)
  }

  /// Treść HTML wersji artefaktu z polityką CSP serwera (do podglądu w izolowanym widoku).
  public func artifactHTML(_ key: String, version: Int? = nil) async throws -> (html: Data, csp: String?) {
    var query: [URLQueryItem] = []
    if let version { query.append(URLQueryItem(name: "version", value: String(version))) }
    let r = try await fetch(.get, "/artifacts/\(Self.enc(key))/raw", query: query, accept: "text/html")
    return (r.data, r.headers[.contentSecurityPolicy])
  }

  public func createArtifact(title: String, html: String, projectKey: String? = nil) async throws -> Artifact {
    struct Input: Encodable {
      let title: String
      let html: String
      let projectKey: String?
    }
    let data = try Self.encode(Input(title: title, html: html, projectKey: projectKey))
    return try json(Artifact.self, try await send(.post, "/artifacts", body: data).data)
  }

  /// Nowa wersja artefaktu z pliku HTML (autor albo administrator).
  public func uploadArtifactVersion(_ key: String, html: String, baseVersion: Int) async throws -> Artifact {
    struct Input: Encodable {
      let html: String
      let baseVersion: Int
    }
    let data = try Self.encode(Input(html: html, baseVersion: baseVersion))
    return try json(Artifact.self, try await send(.patch, "/artifacts/\(Self.enc(key))", body: data).data)
  }

  public func deleteArtifact(_ key: String) async throws {
    _ = try await send(.delete, "/artifacts/\(Self.enc(key))")
  }
}

extension HTTPField.Name {
  static let contentSecurityPolicy = HTTPField.Name("Content-Security-Policy")!
}

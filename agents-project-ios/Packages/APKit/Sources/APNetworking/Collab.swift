public import APCore
import Foundation

// Współpraca z agentami (faza I4): propozycje, aktywność z cofaniem zmian, Kosz, powiadomienia.
// Akceptacja, odrzucenie, cofnięcie i Kosz nie są w kontrakcie aplikacji (ADR-025), więc idą przez `send`.

extension APIClient {
  // MARK: Propozycje

  public func proposals(_ filter: ChangeRequest.Filter = .pending) async throws -> [ChangeRequest] {
    let query = [URLQueryItem(name: "status", value: filter.rawValue)]
    return try json([ChangeRequest].self, try await send(.get, "/proposals", query: query).data)
  }

  public func proposal(_ id: String) async throws -> ChangeRequest {
    try json(ChangeRequest.self, try await send(.get, "/proposals/\(Self.enc(id))").data)
  }

  /// Podgląd zmiany diagramu w motywie aplikacji (SVG bez zewnętrznych zasobów).
  public func proposalPreview(_ id: String, dark: Bool) async throws -> DiagramPreview {
    let query = [URLQueryItem(name: "theme", value: dark ? "dark" : "light")]
    return try json(DiagramPreview.self, try await send(.get, "/proposals/\(Self.enc(id))/preview", query: query).data)
  }

  /// Akceptacja wykonuje zmianę w imieniu agenta; wraca propozycja z nowym statusem.
  @discardableResult
  public func acceptProposal(_ id: String) async throws -> ChangeRequest {
    try json(ChangeRequest.self, try await send(.post, "/proposals/\(Self.enc(id))/accept").data)
  }

  /// Odrzucenie z opcjonalnym uzasadnieniem dla agenta (do 500 znaków).
  @discardableResult
  public func rejectProposal(_ id: String, reason: String? = nil) async throws -> ChangeRequest {
    struct Body: Encodable { let reason: String? }
    let reason = reason?.trimmingCharacters(in: .whitespacesAndNewlines)
    let body = try Self.encode(Body(reason: reason?.isEmpty == false ? reason : nil))
    return try json(ChangeRequest.self, try await send(.post, "/proposals/\(Self.enc(id))/reject", body: body).data)
  }

  // MARK: Aktywność

  public enum ActorFilter: String, Sendable, CaseIterable {
    case all, humans, agents

    public var title: String {
      switch self {
      case .all: "Wszyscy"
      case .humans: "Ludzie"
      case .agents: "Agenci"
      }
    }
  }

  /// Strona strumienia aktywności od najnowszych; `before` to numer najstarszego zdarzenia poprzedniej strony.
  public func activity(
    before: Int? = nil, actor: ActorFilter = .all, project: String? = nil, limit: Int = 50
  ) async throws -> [ChangeEvent] {
    var query = [URLQueryItem(name: "limit", value: "\(limit)")]
    if let before { query.append(URLQueryItem(name: "before", value: "\(before)")) }
    if actor != .all { query.append(URLQueryItem(name: "actor", value: actor.rawValue)) }
    if let project { query.append(URLQueryItem(name: "project", value: project)) }
    struct Page: Decodable { let items: [ChangeEvent] }
    return try json(Page.self, try await send(.get, "/events", query: query).data).items
  }

  /// Cofa zmianę agenta: serwer zapisuje odwrotną zmianę jako nowe zdarzenie.
  public func revertEvent(_ seq: Int) async throws -> RevertResult {
    try json(RevertResult.self, try await send(.post, "/events/\(seq)/revert").data)
  }

  // MARK: Kosz

  public func trash() async throws -> [TrashItem] {
    try json([TrashItem].self, try await send(.get, "/trash").data)
  }

  // MARK: Powiadomienia

  /// Oznacza wybrane albo wszystkie powiadomienia jako przeczytane; zwraca liczbę nieprzeczytanych.
  @discardableResult
  public func markNotificationsRead(ids: [String]? = nil, all: Bool = false) async throws -> Int {
    struct Body: Encodable {
      let ids: [String]?
      let all: Bool?
    }
    struct Unread: Decodable { let unread: Int }
    let body = try Self.encode(Body(ids: all ? nil : ids, all: all ? true : nil))
    return try json(Unread.self, try await send(.post, "/notifications/read", body: body).data).unread
  }
}

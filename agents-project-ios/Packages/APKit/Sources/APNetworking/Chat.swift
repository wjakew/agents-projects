public import APCore
public import Foundation

// Czat i Tablica (ADR-028): `/chat/*`. Te same endpointy co w webie i dla agentów; uprawnienia (rola,
// autor, twórca kanału) sprawdza serwer, a jego odmowa wraca jako `APIProblem` z polskim komunikatem.

extension APIClient {
  // MARK: Kanały

  /// Kanały z licznikami; Tablica pierwsza, reszta alfabetycznie.
  public func chatChannels(archived: Bool = false) async throws -> [ChatChannel] {
    let query = archived ? [URLQueryItem(name: "archived", value: "true")] : []
    return try json([ChatChannel].self, try await send(.get, "/chat/channels", query: query).data)
  }

  public func chatChannel(_ slug: String) async throws -> ChatChannel {
    try json(ChatChannel.self, try await send(.get, "/chat/channels/\(Self.enc(slug))").data)
  }

  /// Nowy kanał (tylko ludzie poza rolą Viewer); adres powstaje z nazwy na serwerze.
  public func createChatChannel(name: String, topic: String = "") async throws -> ChatChannel {
    struct Input: Encodable {
      let name: String
      let topic: String
    }
    let body = try Self.encode(
      Input(
        name: name.trimmingCharacters(in: .whitespacesAndNewlines),
        topic: topic.trimmingCharacters(in: .whitespacesAndNewlines)))
    return try json(ChatChannel.self, try await send(.post, "/chat/channels", body: body).data)
  }

  /// Zmiana nazwy, opisu albo archiwizacja (twórca kanału albo administrator).
  public func updateChatChannel(
    _ slug: String, name: String? = nil, topic: String? = nil, archived: Bool? = nil
  ) async throws -> ChatChannel {
    struct Input: Encodable {
      let name: String?
      let topic: String?
      let archived: Bool?
    }
    let body = try Self.encode(Input(name: name, topic: topic, archived: archived))
    return try json(ChatChannel.self, try await send(.patch, "/chat/channels/\(Self.enc(slug))", body: body).data)
  }

  // MARK: Wiadomości

  /// Strona wiadomości głównych od najstarszej: bez kursora najnowsze, `before` starsze, `after` nowsze.
  public func chatMessages(
    _ slug: String, before: String? = nil, after: String? = nil, limit: Int = 50
  ) async throws -> ChatMessagePage {
    var query = [URLQueryItem(name: "limit", value: "\(min(max(limit, 1), ChatLimits.page))")]
    if let before { query.append(URLQueryItem(name: "before", value: before)) }
    if let after { query.append(URLQueryItem(name: "after", value: after)) }
    return try json(
      ChatMessagePage.self, try await send(.get, "/chat/channels/\(Self.enc(slug))/messages", query: query).data)
  }

  /// Nowa wiadomość, post na Tablicy (`title`) albo odpowiedź w wątku (`parentId`).
  public func postChatMessage(
    _ slug: String, body: String, title: String? = nil, parentId: String? = nil
  ) async throws -> ChatMessage {
    struct Input: Encodable {
      let body: String
      let title: String?
      let parentId: String?
    }
    let title = title?.trimmingCharacters(in: .whitespacesAndNewlines)
    let data = try Self.encode(Input(body: body, title: title?.isEmpty == false ? title : nil, parentId: parentId))
    return try json(ChatMessage.self, try await send(.post, "/chat/channels/\(Self.enc(slug))/messages", body: data).data)
  }

  public func chatPinned(_ slug: String) async throws -> [ChatMessage] {
    try json([ChatMessage].self, try await send(.get, "/chat/channels/\(Self.enc(slug))/pinned").data)
  }

  /// Znacznik przeczytania do wiadomości (bez niej: wszystko do teraz); zwraca liczniki całego czatu.
  @discardableResult
  public func markChatRead(_ slug: String, messageId: String? = nil) async throws -> ChatUnread {
    struct Input: Encodable { let messageId: String? }
    let body = try Self.encode(Input(messageId: messageId))
    return try json(ChatUnread.self, try await send(.post, "/chat/channels/\(Self.enc(slug))/read", body: body).data)
  }

  public func chatUnread() async throws -> ChatUnread {
    try json(ChatUnread.self, try await send(.get, "/chat/unread").data)
  }

  public func chatMessage(_ id: String) async throws -> ChatMessage {
    try json(ChatMessage.self, try await send(.get, "/chat/messages/\(Self.enc(id))").data)
  }

  /// Odpowiedzi w wątku od najstarszej.
  public func chatReplies(_ id: String) async throws -> [ChatMessage] {
    try json([ChatMessage].self, try await send(.get, "/chat/messages/\(Self.enc(id))/replies").data)
  }

  /// Edycja przez autora; `title` tylko dla postów na Tablicy.
  public func updateChatMessage(_ id: String, body: String, title: String? = nil) async throws -> ChatMessage {
    struct Input: Encodable {
      let body: String
      let title: String?
    }
    let data = try Self.encode(Input(body: body, title: title))
    return try json(ChatMessage.self, try await send(.patch, "/chat/messages/\(Self.enc(id))", body: data).data)
  }

  public func deleteChatMessage(_ id: String) async throws {
    _ = try await send(.delete, "/chat/messages/\(Self.enc(id))")
  }

  /// Dodaje (`on`) albo cofa moją reakcję; wraca wiadomość z aktualnymi licznikami.
  public func reactToChatMessage(_ id: String, _ code: ChatReactionCode, on: Bool) async throws -> ChatMessage {
    try json(
      ChatMessage.self,
      try await send(on ? .put : .delete, "/chat/messages/\(Self.enc(id))/reactions/\(code.rawValue)").data)
  }

  /// Przypina albo odpina wiadomość główną (twórca kanału albo administrator).
  public func pinChatMessage(_ id: String, on: Bool) async throws -> ChatMessage {
    try json(ChatMessage.self, try await send(on ? .put : .delete, "/chat/messages/\(Self.enc(id))/pin").data)
  }
}

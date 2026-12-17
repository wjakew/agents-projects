import APCore
import APNetworking
import Foundation
import Observation

/// Rozmowa w kanale (albo posty Tablicy): wiadomości główne od najstarszej, przewijanie w górę stronami
/// (`before`), dociąganie nowych po zdarzeniu na żywo (`after`) i znacznik przeczytania. Czat działa tylko
/// z siecią: nic nie trafia do pamięci podręcznej.
@MainActor @Observable
final class ChatConversation {
  let slug: String
  private(set) var channel: ChatChannel?
  private(set) var messages: [ChatMessage] = []
  /// Są starsze wiadomości do wczytania.
  private(set) var hasMore = false
  /// Znacznik przeczytania z chwili wejścia (linia „Nowe” nie skacze po oznaczeniu kanału).
  private(set) var lastReadAt: Date?
  private(set) var pinned: [ChatMessage] = []
  private(set) var loaded = false
  private(set) var loadingOlder = false
  private(set) var error: String?
  /// Kanał nie istnieje albo nie mamy dostępu.
  private(set) var missing = false
  @ObservationIgnored private var markedId: String?
  @ObservationIgnored private var firstLoad = true

  init(slug: String) { self.slug = slug }

  var newest: ChatMessage? { messages.last }

  // MARK: Odczyt

  func load(_ data: AppData) async {
    guard let client = data.client else {
      loaded = true
      return
    }
    do {
      async let channel = client.chatChannel(slug)
      async let page = client.chatMessages(slug, limit: 50)
      let (c, p) = try await (channel, page)
      self.channel = c
      if firstLoad {
        lastReadAt = p.lastReadAt
        firstLoad = false
        messages = Self.sorted(p.items)
        hasMore = p.hasMore
      } else {
        // Odświeżenie: najnowsza strona łączy się z wczytaną historią (nowsze wygrywa).
        merge(p.items)
        if messages.count <= p.items.count { hasMore = p.hasMore }
      }
      if c.isWall { pinned = (try? await client.chatPinned(slug)) ?? pinned }
      error = nil
      missing = false
    } catch where error.isCancellation {
      return
    } catch {
      if let problem = APIProblem.from(error), problem.isGone { missing = true }
      self.error = TaskEditor.message(error)
    }
    loaded = true
  }

  func loadOlder(_ data: AppData) async {
    guard hasMore, !loadingOlder, let first = messages.first, let client = data.client else { return }
    loadingOlder = true
    defer { loadingOlder = false }
    do {
      let page = try await client.chatMessages(slug, before: first.id, limit: 50)
      merge(page.items)
      hasMore = page.hasMore
    } catch {
      if !error.isCancellation { data.banner = TaskEditor.message(error) }
    }
  }

  /// Nowsze niż ostatnia wczytana (po zdarzeniu albo powrocie do ekranu), kilka stron najwyżej.
  func loadNewer(_ data: AppData) async {
    guard let client = data.client else { return }
    guard let last = messages.last else {
      await load(data)
      return
    }
    var after = last.id
    for _ in 0..<5 {
      guard let page = try? await client.chatMessages(slug, after: after, limit: 100) else { return }
      merge(page.items)
      guard page.hasMore, let newest = page.items.last else { return }
      after = newest.id
    }
  }

  func loadPinned(_ data: AppData) async {
    guard let client = data.client else { return }
    if let list = try? await client.chatPinned(slug) { pinned = list }
  }

  /// Jedna wiadomość od nowa (zdarzenie edycji, reakcji, przypięcia, odpowiedzi w wątku).
  func reload(_ id: String, data: AppData) async {
    guard let client = data.client else { return }
    do {
      let message = try await client.chatMessage(id)
      if message.isRoot { upsert(message) }
    } catch where APIProblem.from(error)?.isGone == true {
      remove(id)
    } catch {}
  }

  // MARK: Zmiany na żywo

  /// Zdarzenie czatu ze strumienia: nowe wiadomości przez `after`, zmienione pojedynczo.
  func handle(_ event: ChatEvent, data: AppData) async {
    if event.objectType == "chat_channel" {
      if event.channel == slug, let client = data.client, let c = try? await client.chatChannel(slug) { channel = c }
      return
    }
    guard event.channel == slug, let id = event.messageId else { return }
    switch event.action {
    case "created":
      if let parent = event.parentId { await reload(parent, data: data) } else { await loadNewer(data) }
    case "deleted":
      if let parent = event.parentId {
        await reload(parent, data: data)
      } else {
        await reload(id, data: data)
      }
    case "pinned":
      await reload(id, data: data)
      await loadPinned(data)
    default:
      if event.parentId == nil { await reload(id, data: data) }
    }
  }

  // MARK: Pamięć ekranu

  func upsert(_ message: ChatMessage) {
    guard message.isRoot, message.channel.slug == slug else { return }
    if let i = messages.firstIndex(where: { $0.id == message.id }) {
      messages[i] = message
    } else {
      messages = Self.sorted(messages + [message])
    }
    if let i = pinned.firstIndex(where: { $0.id == message.id }) {
      if message.pinned == nil { pinned.remove(at: i) } else { pinned[i] = message }
    } else if message.pinned != nil {
      pinned.insert(message, at: 0)
    }
  }

  func remove(_ id: String) {
    messages.removeAll { $0.id == id }
    pinned.removeAll { $0.id == id }
  }

  private func merge(_ items: [ChatMessage]) {
    var byId = Dictionary(messages.map { ($0.id, $0) }, uniquingKeysWith: { _, new in new })
    for m in items { byId[m.id] = m }
    messages = Self.sorted(Array(byId.values))
  }

  static func sorted(_ items: [ChatMessage]) -> [ChatMessage] {
    items.sorted { ($0.createdAt, $0.id) < ($1.createdAt, $1.id) }
  }

  // MARK: Zapisy

  /// Kanał przeczytany do najnowszej wiadomości (raz dla każdej nowej wiadomości).
  func markRead(_ data: AppData) async {
    guard let newest, let client = data.client else { return }
    guard markedId != newest.id || (channel?.unread ?? 0) > 0 else { return }
    markedId = newest.id
    try? await Task.sleep(for: .milliseconds(600))
    guard !Task.isCancelled, let unread = try? await client.markChatRead(slug, messageId: newest.id) else { return }
    channel?.unread = 0
    channel?.mentions = 0
    data.setChatUnread(unread)
  }

  /// Wysyła wiadomość; po sukcesie od razu na liście. Błąd trafia do banera, a tekst zostaje w kompozytorze.
  func send(_ body: String, title: String? = nil, data: AppData) async -> Bool {
    guard let client = data.client else { return false }
    do {
      let message = try await client.postChatMessage(slug, body: body, title: title)
      upsert(message)
      markedId = nil
      return true
    } catch {
      data.banner = TaskEditor.message(error)
      return false
    }
  }

  /// Usunięcie: wiadomość z odpowiedziami zostaje śladem wątku, reszta znika od razu.
  func deleted(_ message: ChatMessage) {
    if message.isRoot, message.replyCount > 0 { upsert(message.tombstone) } else { remove(message.id) }
  }
}

/// Wątek: wiadomość główna i odpowiedzi (jeden poziom).
@MainActor @Observable
final class ChatThread {
  let rootId: String
  private(set) var root: ChatMessage?
  private(set) var replies: [ChatMessage] = []
  private(set) var loaded = false
  private(set) var error: String?

  init(root: ChatMessage) {
    rootId = root.id
    self.root = root
  }

  init(rootId: String) { self.rootId = rootId }

  var slug: String? { root?.channel.slug }

  func load(_ data: AppData) async {
    guard let client = data.client else {
      loaded = true
      return
    }
    do {
      async let root = client.chatMessage(rootId)
      async let replies = client.chatReplies(rootId)
      let (r, list) = try await (root, replies)
      self.root = r
      self.replies = ChatConversation.sorted(list)
      error = nil
    } catch where error.isCancellation {
      return
    } catch {
      self.error = TaskEditor.message(error)
    }
    loaded = true
  }

  func handle(_ event: ChatEvent, data: AppData) async {
    guard event.isMessage, let id = event.messageId else { return }
    if id == rootId || event.parentId == rootId { await load(data) }
  }

  func upsert(_ message: ChatMessage) {
    if message.id == rootId {
      root = message
    } else if message.parentId == rootId {
      if let i = replies.firstIndex(where: { $0.id == message.id }) {
        replies[i] = message
      } else {
        replies = ChatConversation.sorted(replies + [message])
        root?.replyCount += 1
        root?.lastReplyAt = message.createdAt
      }
    }
  }

  func deleted(_ message: ChatMessage) {
    if message.id == rootId {
      root = message.replyCount > 0 ? message.tombstone : nil
    } else {
      replies.removeAll { $0.id == message.id }
      root?.replyCount = max(0, (root?.replyCount ?? 1) - 1)
    }
  }

  func send(_ body: String, data: AppData) async -> ChatMessage? {
    guard let client = data.client, let slug else { return nil }
    do {
      let message = try await client.postChatMessage(slug, body: body, parentId: rootId)
      upsert(message)
      return message
    } catch {
      data.banner = TaskEditor.message(error)
      return nil
    }
  }
}

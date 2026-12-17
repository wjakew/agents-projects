public import Foundation

// Czat i Tablica (ADR-028, `packages/shared/src/chat.ts`). Modele są tolerancyjne: brakujące pole
// z innej wersji serwera dostaje wartość domyślną, nieznana wartość słownika nie psuje dekodowania.

/// Limity i stałe czatu (`CHAT_LIMITS`, `CHAT_WALL_SLUG`, `CHAT_DEFAULT_CHANNEL`).
public enum ChatLimits {
  public static let body = 8000
  public static let title = 200
  public static let channelName = 60
  public static let topic = 300
  public static let page = 100
  /// Kanał Tablicy (posty z tytułem).
  public static let wallSlug = "tablica"
  public static let defaultChannel = "ogolny"
  /// Kolejne wiadomości tej samej osoby w tym odstępie są grupowane (bez powtórzonego nagłówka).
  public static let groupInterval: TimeInterval = 5 * 60
}

/// Rodzaj kanału: Tablica albo zwykły kanał.
public enum ChatChannelKind: String, Sendable, Hashable, Codable {
  case wall, channel

  public init(from decoder: any Decoder) throws {
    self = ChatChannelKind(rawValue: try decoder.singleValueContainer().decode(String.self)) ?? .channel
  }
}

/// Kanał z licznikami (`ChatChannelDto`).
public struct ChatChannel: Sendable, Hashable, Codable, Identifiable {
  public let id: String
  public var slug: String
  public var name: String
  public var topic: String
  public var kind: ChatChannelKind
  public var createdBy: Principal?
  public var createdAt: Date?
  public var archived: Bool
  /// Nieprzeczytane wiadomości innych osób (bez odpowiedzi w wątkach).
  public var unread: Int
  /// W tym wzmianki o mnie.
  public var mentions: Int
  public var lastMessageAt: Date?
  /// Twórca kanału albo administrator: zmienia kanał i przypina wiadomości.
  public var canManage: Bool

  public var isWall: Bool { kind == .wall }

  public init(
    id: String, slug: String, name: String, topic: String = "", kind: ChatChannelKind = .channel,
    createdBy: Principal? = nil, createdAt: Date? = nil, archived: Bool = false, unread: Int = 0, mentions: Int = 0,
    lastMessageAt: Date? = nil, canManage: Bool = false
  ) {
    self.id = id
    self.slug = slug
    self.name = name
    self.topic = topic
    self.kind = kind
    self.createdBy = createdBy
    self.createdAt = createdAt
    self.archived = archived
    self.unread = unread
    self.mentions = mentions
    self.lastMessageAt = lastMessageAt
    self.canManage = canManage
  }

  enum CodingKeys: String, CodingKey {
    case id, slug, name, topic, kind, createdBy, createdAt, archived, unread, mentions, lastMessageAt, canManage
  }

  public init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    slug = try c.decode(String.self, forKey: .slug)
    id = try c.decodeIfPresent(String.self, forKey: .id) ?? slug
    name = try c.decodeIfPresent(String.self, forKey: .name) ?? slug
    topic = try c.decodeIfPresent(String.self, forKey: .topic) ?? ""
    kind = try c.decodeIfPresent(ChatChannelKind.self, forKey: .kind) ?? (slug == ChatLimits.wallSlug ? .wall : .channel)
    createdBy = try? c.decodeIfPresent(Principal.self, forKey: .createdBy)
    createdAt = try? c.decodeIfPresent(Date.self, forKey: .createdAt)
    archived = try c.decodeIfPresent(Bool.self, forKey: .archived) ?? false
    unread = try c.decodeIfPresent(Int.self, forKey: .unread) ?? 0
    mentions = try c.decodeIfPresent(Int.self, forKey: .mentions) ?? 0
    lastMessageAt = try? c.decodeIfPresent(Date.self, forKey: .lastMessageAt)
    canManage = try c.decodeIfPresent(Bool.self, forKey: .canManage) ?? false
  }
}

/// Typ obiektu w odnośniku `#KLUCZ` (`CHAT_REF_TYPES`).
public enum ChatRefType: String, Sendable, Hashable, Codable, CaseIterable {
  case project, task, note, diagram, artifact

  public var label: String {
    switch self {
    case .project: "Projekt"
    case .task: "Zadanie"
    case .note: "Notatka"
    case .diagram: "Diagram"
    case .artifact: "Artefakt"
    }
  }

  /// Typ z klucza jak `chatRefType`: N/D/A to notatka, diagram, artefakt; inny klucz z numerem to zadanie.
  public init(key: String) {
    guard let dash = key.firstIndex(of: "-") else {
      self = .project
      return
    }
    switch key[..<dash] {
    case "N": self = .note
    case "D": self = .diagram
    case "A": self = .artifact
    default: self = .task
    }
  }
}

/// Odnośnik do obiektu w wiadomości (`ChatRefDto`).
public struct ChatRef: Sendable, Hashable, Codable, Identifiable {
  public let type: ChatRefType
  public let key: String
  /// false: obiekt w koszu albo poza moim zakresem (bez tytułu i szczegółów).
  public let available: Bool
  public let title: String?
  /// Zadanie: aktualny status.
  public let status: TaskStatus?
  public let project: ProjectRef?

  public var id: String { key }

  public init(
    type: ChatRefType, key: String, available: Bool = true, title: String? = nil, status: TaskStatus? = nil,
    project: ProjectRef? = nil
  ) {
    self.type = type
    self.key = key
    self.available = available
    self.title = title
    self.status = status
    self.project = project
  }

  enum CodingKeys: String, CodingKey { case type, key, available, title, status, project }

  public init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    key = try c.decode(String.self, forKey: .key)
    type = (try? c.decodeIfPresent(ChatRefType.self, forKey: .type)) ?? ChatRefType(key: key)
    available = try c.decodeIfPresent(Bool.self, forKey: .available) ?? false
    title = try c.decodeIfPresent(String.self, forKey: .title)
    status = try? c.decodeIfPresent(TaskStatus.self, forKey: .status)
    project = try? c.decodeIfPresent(ProjectRef.self, forKey: .project)
  }

  /// Ekran obiektu (zadanie w arkuszu, reszta na stosie).
  public var route: Route? { Route(objectType: type.rawValue, key: key) }
}

/// Reakcja: stały zestaw kodów zamiast emoji (`CHAT_REACTIONS`).
public enum ChatReactionCode: String, Sendable, Hashable, Codable, CaseIterable, Identifiable {
  case like, done, eyes, question, celebrate, blocked

  public var id: String { rawValue }

  public var label: String {
    switch self {
    case .like: "Lubię"
    case .done: "Zrobione"
    case .eyes: "Patrzę"
    case .question: "Pytanie"
    case .celebrate: "Brawo"
    case .blocked: "Blokada"
    }
  }
}

/// Reakcje jednego rodzaju pod wiadomością (`ChatReactionDto`).
public struct ChatReaction: Sendable, Hashable, Codable, Identifiable {
  public let code: ChatReactionCode
  public var count: Int
  /// Czy reakcja jest moja.
  public var mine: Bool
  /// Pierwsze osoby, do podpowiedzi „Anna, Hermes i 3 inne”.
  public var by: [String]

  public var id: String { code.rawValue }

  public init(code: ChatReactionCode, count: Int, mine: Bool = false, by: [String] = []) {
    self.code = code
    self.count = count
    self.mine = mine
    self.by = by
  }

  enum CodingKeys: String, CodingKey { case code, count, mine, by }

  public init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    code = try c.decode(ChatReactionCode.self, forKey: .code)
    count = try c.decodeIfPresent(Int.self, forKey: .count) ?? 0
    mine = try c.decodeIfPresent(Bool.self, forKey: .mine) ?? false
    by = try c.decodeIfPresent([String].self, forKey: .by) ?? []
  }

  /// „Anna Kowalska, Piotr Nowak i 3 inne”.
  public var whoText: String {
    guard !by.isEmpty else { return Text.plural(count, ("osoba", "osoby", "osób")) }
    let rest = count - by.count
    let names = by.joined(separator: ", ")
    return rest > 0 ? "\(names) i \(rest) \(rest == 1 ? "inna" : "inne")" : names
  }
}

/// Skąd przyszła wiadomość (`CHAT_SOURCES`).
public enum ChatSource: String, Sendable, Hashable, Codable {
  case web, mobile, api, mcp

  public init(from decoder: any Decoder) throws {
    self = ChatSource(rawValue: try decoder.singleValueContainer().decode(String.self)) ?? .web
  }

  /// Dopisek przy autorze („przez API”).
  public var hint: String? {
    switch self {
    case .api: "przez API"
    case .mcp: "przez MCP"
    case .mobile: "z telefonu"
    case .web: nil
    }
  }
}

/// Wiadomość albo post na Tablicy (`ChatMessageDto`).
public struct ChatMessage: Sendable, Hashable, Codable, Identifiable {
  public struct ChannelInfo: Sendable, Hashable, Codable {
    public let slug: String
    public let name: String
    public let kind: ChatChannelKind

    public init(slug: String, name: String, kind: ChatChannelKind = .channel) {
      self.slug = slug
      self.name = name
      self.kind = kind
    }
  }

  public struct Pin: Sendable, Hashable, Codable {
    public let by: Principal?
    public let at: Date

    public init(by: Principal?, at: Date) {
      self.by = by
      self.at = at
    }
  }

  public let id: String
  public let channel: ChannelInfo
  public let parentId: String?
  public let author: Principal?
  public var title: String?
  /// Markdown; pusty dla usuniętej wiadomości.
  public var body: String
  public var mentions: [Principal]
  public var refs: [ChatRef]
  public var reactions: [ChatReaction]
  public var replyCount: Int
  public var lastReplyAt: Date?
  /// Ostatni autorzy odpowiedzi (do 3).
  public var replyAuthors: [Principal]
  public var pinned: Pin?
  public var source: ChatSource
  public let createdAt: Date
  public var editedAt: Date?
  public var deleted: Bool

  public init(
    id: String, channel: ChannelInfo, parentId: String? = nil, author: Principal?, title: String? = nil,
    body: String, mentions: [Principal] = [], refs: [ChatRef] = [], reactions: [ChatReaction] = [],
    replyCount: Int = 0, lastReplyAt: Date? = nil, replyAuthors: [Principal] = [], pinned: Pin? = nil,
    source: ChatSource = .web, createdAt: Date = Date(), editedAt: Date? = nil, deleted: Bool = false
  ) {
    self.id = id
    self.channel = channel
    self.parentId = parentId
    self.author = author
    self.title = title
    self.body = body
    self.mentions = mentions
    self.refs = refs
    self.reactions = reactions
    self.replyCount = replyCount
    self.lastReplyAt = lastReplyAt
    self.replyAuthors = replyAuthors
    self.pinned = pinned
    self.source = source
    self.createdAt = createdAt
    self.editedAt = editedAt
    self.deleted = deleted
  }

  enum CodingKeys: String, CodingKey {
    case id, channel, parentId, author, title, body, mentions, refs, reactions, replyCount, lastReplyAt, replyAuthors
    case pinned, source, createdAt, editedAt, deleted
  }

  public init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    id = try c.decode(String.self, forKey: .id)
    channel = try c.decode(ChannelInfo.self, forKey: .channel)
    parentId = try c.decodeIfPresent(String.self, forKey: .parentId)
    author = try? c.decodeIfPresent(Principal.self, forKey: .author)
    title = try c.decodeIfPresent(String.self, forKey: .title)
    body = try c.decodeIfPresent(String.self, forKey: .body) ?? ""
    mentions = (try? c.decodeIfPresent([Principal].self, forKey: .mentions)) ?? []
    refs = (try? c.decodeIfPresent([ChatRef].self, forKey: .refs)) ?? []
    // Nieznany kod reakcji z nowszego serwera pomijamy, reszta zostaje.
    reactions = ((try? c.decodeIfPresent([Lossy<ChatReaction>].self, forKey: .reactions)) ?? []).compactMap(\.value)
    replyCount = try c.decodeIfPresent(Int.self, forKey: .replyCount) ?? 0
    lastReplyAt = try? c.decodeIfPresent(Date.self, forKey: .lastReplyAt)
    replyAuthors = (try? c.decodeIfPresent([Principal].self, forKey: .replyAuthors)) ?? []
    pinned = try? c.decodeIfPresent(Pin.self, forKey: .pinned)
    source = try c.decodeIfPresent(ChatSource.self, forKey: .source) ?? .web
    createdAt = try c.decode(Date.self, forKey: .createdAt)
    editedAt = try? c.decodeIfPresent(Date.self, forKey: .editedAt)
    deleted = try c.decodeIfPresent(Bool.self, forKey: .deleted) ?? false
  }

  /// Ta sama wiadomość po stronie serwera, ale bez treści (usunięta z odpowiedziami zostaje śladem wątku).
  public var tombstone: ChatMessage {
    var m = self
    m.deleted = true
    m.body = ""
    m.title = nil
    m.refs = []
    m.reactions = []
    m.pinned = nil
    return m
  }

  /// Wiadomość główna (nie odpowiedź w wątku).
  public var isRoot: Bool { parentId == nil }

  /// Pierwszy dostępny artefakt: karta podglądu pod treścią.
  public var artifactPreview: ChatRef? { refs.first { $0.type == .artifact && $0.available } }
}

/// Element tablicy JSON, który może się nie zdekodować (nowsza wartość słownika).
struct Lossy<T: Decodable & Sendable>: Decodable, Sendable {
  let value: T?
  init(from decoder: any Decoder) throws { value = try? T(from: decoder) }
}

/// Strona wiadomości od najstarszej do najnowszej (`ChatMessagePageDto`).
public struct ChatMessagePage: Sendable, Hashable, Codable {
  public var items: [ChatMessage]
  /// Są kolejne wiadomości w kierunku zapytania.
  public var hasMore: Bool
  /// Mój znacznik przeczytania w chwili zapytania (linia „Nowe”).
  public var lastReadAt: Date?

  public init(items: [ChatMessage], hasMore: Bool = false, lastReadAt: Date? = nil) {
    self.items = items
    self.hasMore = hasMore
    self.lastReadAt = lastReadAt
  }

  enum CodingKeys: String, CodingKey { case items, hasMore, lastReadAt }

  public init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    items = try c.decodeIfPresent([ChatMessage].self, forKey: .items) ?? []
    hasMore = try c.decodeIfPresent(Bool.self, forKey: .hasMore) ?? false
    lastReadAt = try? c.decodeIfPresent(Date.self, forKey: .lastReadAt)
  }
}

/// Nieprzeczytane w czacie (`ChatUnreadDto`): licznik na karcie Czat.
public struct ChatUnread: Sendable, Hashable, Codable {
  public var unread: Int
  public var mentions: Int

  public init(unread: Int = 0, mentions: Int = 0) {
    self.unread = unread
    self.mentions = mentions
  }
}

/// Zdarzenie czatu ze strumienia `/stream` (`chat_message.*`, `chat_channel.*`). Nie trafia do pamięci
/// podręcznej: otwarte ekrany czatu dociągają zmiany same.
public struct ChatEvent: Sendable, Hashable, Codable {
  public let seq: Int
  public let type: String
  public let objectType: String
  public let objectId: String
  /// Adres kanału.
  public let objectKey: String?
  public let actor: Principal?
  public let data: [String: JSONValue]?

  public init(
    seq: Int, type: String, objectType: String, objectId: String, objectKey: String?, actor: Principal? = nil,
    data: [String: JSONValue]? = nil
  ) {
    self.seq = seq
    self.type = type
    self.objectType = objectType
    self.objectId = objectId
    self.objectKey = objectKey
    self.actor = actor
    self.data = data
  }

  /// Typy obiektów czatu w strumieniu.
  public static func isChat(objectType: String) -> Bool { objectType.hasPrefix("chat_") }

  public var isMessage: Bool { objectType == "chat_message" }

  /// Kanał zdarzenia.
  public var channel: String? { objectKey ?? data?["channel"]?.string }

  /// Wiadomość zdarzenia (dla `chat_message.*`).
  public var messageId: String? { isMessage ? (data?["messageId"]?.string ?? objectId) : nil }

  /// Wiadomość główna, gdy zdarzenie dotyczy odpowiedzi w wątku.
  public var parentId: String? { data?["parentId"]?.string }

  /// Ostatni człon typu: `created`, `updated`, `deleted`, `reacted`, `pinned`.
  public var action: String { type.split(separator: ".").last.map(String.init) ?? type }
}

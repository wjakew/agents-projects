public import APCore
import Foundation
import OpenAPIRuntime

// Operacje synchronizacji (docs/aplikacja-ios.md, sekcja 7) w typach aplikacji. Wygenerowane typy są
// zamieniane na typy z APCore przez JSON: pola nazywają się tak samo, więc nie ma ręcznego mapowania.

/// Stan po starcie albo powrocie aplikacji (`GET /mobile/bootstrap`).
public struct Bootstrap: Sendable, Equatable {
  public var me: Me
  public var unreadNotifications: Int
  public var pendingProposals: Int
  /// Kursor dla `/stream` i `/events?after=`.
  public var lastEventSeq: Int
  public var policy: Policy
  public var deviceName: String

  public init(
    me: Me, unreadNotifications: Int = 0, pendingProposals: Int = 0, lastEventSeq: Int = 0,
    policy: Policy = Policy(), deviceName: String = ""
  ) {
    self.me = me
    self.unreadNotifications = unreadNotifications
    self.pendingProposals = pendingProposals
    self.lastEventSeq = lastEventSeq
    self.policy = policy
    self.deviceName = deviceName
  }
}

/// Strona dziennika zmian: zdarzenia rosnąco i kursor następnej strony.
public struct EventPage: Sendable, Equatable {
  public var items: [ChangeEvent]
  public var nextCursor: Int

  public init(items: [ChangeEvent], nextCursor: Int) {
    self.items = items
    self.nextCursor = nextCursor
  }
}

/// Wiadomość strumienia `/stream`.
public enum StreamMessage: Sendable, Equatable {
  case change(ChangeEvent)
  /// Zdarzenie czatu (`chat_message.*`, `chat_channel.*`): bez pamięci podręcznej, dla otwartych ekranów czatu.
  case chat(ChatEvent)
  /// Serwer nie odtworzy wszystkich pominiętych zdarzeń: trzeba pobrać dane od nowa.
  case reset
  /// Odtwarzanie skończone, dalej tylko zmiany na żywo; `cursor` to ostatni wysłany numer.
  case ready(cursor: Int)
  /// Komentarz albo nieznane zdarzenie: połączenie żyje.
  case heartbeat
}

enum Convert {
  static let encoder = JSONEncoder()
  static let decoder = JSONDecoder()

  /// Wartość wygenerowanego typu jako typ aplikacji o tych samych polach.
  static func value<T: Decodable>(_ source: some Encodable, as type: T.Type = T.self) throws -> T {
    try decoder.decode(type, from: encoder.encode(source))
  }

  /// Dane zdarzenia ze strumienia (daty w ISO 8601 jak w odpowiedziach REST).
  static let streamDecoder: JSONDecoder = {
    let d = JSONDecoder()
    d.dateDecodingStrategy = .custom { decoder in
      let text = try decoder.singleValueContainer().decode(String.self)
      if let date = try? Date(text, strategy: .iso8601.year().month().day().time(includingFractionalSeconds: true)) {
        return date
      }
      return try Date(text, strategy: .iso8601)
    }
    return d
  }()
}

extension APIClient {
  public func bootstrap() async throws -> Bootstrap {
    let b = try await client.getBootstrap().ok.body.json
    return Bootstrap(
      me: try Convert.value(b.me), unreadNotifications: b.unreadNotifications,
      pendingProposals: b.pendingProposals, lastEventSeq: b.lastEventSeq, policy: Policy(b.policy),
      deviceName: b.device.name)
  }

  /// Zdarzenia po numerze `after`, rosnąco (do 500 na stronę).
  public func events(after: Int, limit: Int = 200) async throws -> EventPage {
    let page = try await client.listEvents(query: .init(after: after, limit: limit)).ok.body.json
    return EventPage(items: try page.items.map { try Convert.value($0) }, nextCursor: page.nextCursor)
  }

  /// Zmiany na żywo od numeru `after` (serwer najpierw odtwarza pominięte). Strumień kończy się, gdy serwer
  /// zamknie połączenie; `silence` to najdłuższa cisza (serwer pinguje co 20 s), po której połączenie
  /// uznajemy za martwe.
  public func stream(after: Int, silence: Duration = .seconds(45)) -> AsyncThrowingStream<StreamMessage, any Error> {
    AsyncThrowingStream { continuation in
      let task = Task {
        do {
          let body = try await client.streamEvents(query: .init(after: after > 0 ? after : nil)).ok.body
            .textEventStream
          try await Self.read(body, silence: silence) { continuation.yield($0) }
          continuation.finish()
        } catch {
          continuation.finish(throwing: error)
        }
      }
      continuation.onTermination = { _ in task.cancel() }
    }
  }

  static func read(
    _ body: HTTPBody, silence: Duration, yield: @Sendable @escaping (StreamMessage) -> Void
  ) async throws {
    let watchdog = Watchdog(limit: silence)
    try await withThrowingTaskGroup(of: Void.self) { group in
      group.addTask {
        var parser = ServerSentEventParser()
        for try await chunk in body {
          await watchdog.touch()
          let events = parser.feed(chunk)
          if events.isEmpty { yield(.heartbeat) }
          for event in events { yield(try message(event)) }
        }
      }
      group.addTask { try await watchdog.run() }
      try await group.next()
      group.cancelAll()
    }
  }

  static func message(_ event: ServerSentEvent) throws -> StreamMessage {
    switch event.event {
    case "change":
      let data = Data(event.data.utf8)
      // Typ obiektu najpierw: czat i typy z nowszego serwera nie mogą zerwać strumienia błędem dekodowania.
      struct Head: Decodable { let objectType: String }
      let type = try Convert.streamDecoder.decode(Head.self, from: data).objectType
      if ChatEvent.isChat(objectType: type) {
        return .chat(try Convert.streamDecoder.decode(ChatEvent.self, from: data))
      }
      guard ObjectKind(rawValue: type) != nil else { return .heartbeat }
      return .change(try Convert.streamDecoder.decode(ChangeEvent.self, from: data))
    case "reset":
      return .reset
    case "ready":
      struct Ready: Decodable { let cursor: Int }
      let cursor = (try? JSONDecoder().decode(Ready.self, from: Data(event.data.utf8)).cursor) ?? 0
      return .ready(cursor: cursor)
    default:
      return .heartbeat
    }
  }

  /// Wyszukiwanie jak paleta ⌘K w webie (zadania, notatki, projekty, diagramy).
  public func search(_ query: String, limit: Int = 30) async throws -> [SearchHit] {
    try await client.search(query: .init(q: query, limit: limit)).ok.body.json.map { try Convert.value($0) }
  }

  /// Osoby i agenci do wzmianek i przypisań.
  public func searchPrincipals(_ query: String, limit: Int = 20) async throws -> [Principal] {
    try await client.searchPrincipals(query: .init(q: query, limit: limit)).ok.body.json.map {
      try Convert.value($0.value1)
    }
  }

  public func tasks(assignee: String? = nil, project: String? = nil) async throws -> [TaskItem] {
    try await client.listTasks(query: .init(project: project, assignee: assignee)).ok.body.json.map {
      try Convert.value($0)
    }
  }

  /// Aktualne zadanie; nil, gdy już nie istnieje albo nie mamy do niego dostępu.
  public func task(_ key: String) async throws -> TaskItem? {
    do {
      return try Convert.value(try await client.getTask(path: .init(key: key)).ok.body.json)
    } catch where APIProblem.from(error)?.isGone == true {
      return nil
    }
  }

  public func projects() async throws -> [ProjectItem] {
    try await client.listProjects().ok.body.json.map { try Convert.value($0) }
  }

  public func project(_ key: String) async throws -> ProjectItem? {
    do {
      return try Convert.value(try await client.getProject(path: .init(key: key)).ok.body.json)
    } catch where APIProblem.from(error)?.isGone == true {
      return nil
    }
  }

  public func notifications(unreadOnly: Bool = false, limit: Int = 50) async throws -> (
    items: [NotificationItem], unread: Int
  ) {
    let page = try await client.listNotifications(query: .init(unread: unreadOnly ? ._true : nil, limit: limit)).ok
      .body.json
    let items: [NotificationItem] = try page.items.map { try Convert.value($0) }
    return (items, page.unread)
  }

  public func pendingProposals() async throws -> Int {
    try await client.countProposals().ok.body.json.pending
  }
}

/// Licznik ciszy: `run()` rzuca, gdy od ostatniego `touch()` minęło więcej niż `limit`.
actor Watchdog {
  struct Silence: Error {}
  let limit: Duration
  private var last = ContinuousClock.now

  init(limit: Duration) { self.limit = limit }

  func touch() { last = .now }

  func run() async throws {
    while true {
      try await Task.sleep(for: .seconds(1))
      if ContinuousClock.now - last > limit { throw Silence() }
    }
  }
}

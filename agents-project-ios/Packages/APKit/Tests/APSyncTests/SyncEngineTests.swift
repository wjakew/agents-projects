import APCore
import APNetworking
import Foundation
import Synchronization
import Testing

@testable import APSync

struct NetworkDown: Error {}

/// Atrapa serwera: dziennik zdarzeń, aktualne obiekty, liczniki pobrań i wysłanych zapisów.
final class FakeServer: SyncSource {
  struct State {
    var events: [ChangeEvent] = []
    var tasks: [String: TaskItem] = [:]
    var projects: [String: ProjectItem] = [:]
    var lastSeq = 0
    var taskFetches: [String: Int] = [:]
    var fullFetches = 0
    var stream: [StreamMessage] = []
    var performed: [(WriteOperation, String)] = []
    var failures: [any Error] = []
    var appliedKeys: Set<String> = []
  }

  let state = Mutex(State())

  func bootstrap() async throws -> Bootstrap {
    Bootstrap(me: Me(id: "me", email: "a@b.pl", name: "Anna", role: .member), lastEventSeq: state.withLock { $0.lastSeq })
  }

  func events(after: Int, limit: Int) async throws -> EventPage {
    state.withLock { s in
      let items = Array(s.events.filter { $0.seq > after }.prefix(limit))
      return EventPage(items: items, nextCursor: items.last?.seq ?? after)
    }
  }

  func stream(after: Int, silence: Duration) -> AsyncThrowingStream<StreamMessage, any Error> {
    let messages = state.withLock { s in
      defer { s.stream = [] }
      return s.stream
    }
    return AsyncThrowingStream { continuation in
      for m in messages { continuation.yield(m) }
      // Strumień zostaje otwarty jak prawdziwy; test kończy silnik przez stop().
    }
  }

  func tasks(assignee: String?, project: String?) async throws -> [TaskItem] {
    state.withLock { s in
      s.fullFetches += 1
      return Array(s.tasks.values)
    }
  }

  func task(_ key: String) async throws -> TaskItem? {
    state.withLock { s in
      s.taskFetches[key, default: 0] += 1
      return s.tasks[key]
    }
  }

  func projects() async throws -> [ProjectItem] { state.withLock { Array($0.projects.values) } }
  func project(_ key: String) async throws -> ProjectItem? { state.withLock { $0.projects[key] } }
  func notifications(unreadOnly: Bool, limit: Int) async throws -> (items: [NotificationItem], unread: Int) { ([], 0) }
  func pendingProposals() async throws -> Int { 0 }

  func perform(_ operation: WriteOperation, idempotencyKey: String) async throws {
    try state.withLock { s in
      s.performed.append((operation, idempotencyKey))
      if !s.failures.isEmpty { throw s.failures.removeFirst() }
      // Serwer z kluczem idempotencji: drugi raz ta sama operacja nic nie zmienia.
      s.appliedKeys.insert(idempotencyKey)
    }
  }

  /// Zmiana zadania na serwerze z wpisem w dzienniku.
  func change(_ key: String, title: String, deleted: Bool = false) {
    state.withLock { s in
      s.lastSeq += 1
      if deleted { s.tasks[key] = nil } else { s.tasks[key] = TaskItem(id: key, key: key, title: title) }
      s.events.append(
        ChangeEvent(
          seq: s.lastSeq, type: deleted ? "task.deleted" : "task.updated", objectType: .task, objectId: key,
          objectKey: key))
    }
  }
}

actor Updates {
  var all: [SyncUpdate] = []
  func add(_ u: SyncUpdate) { all.append(u) }
  var rejected: [String] { all.compactMap { if case .rejected(let m) = $0 { m } else { nil } } }
}

func makeEngine(_ server: FakeServer, updates: Updates = Updates()) async throws -> SyncEngine {
  let defaults = UserDefaults(suiteName: "sync-test-\(UUID().uuidString)")!
  return SyncEngine(
    source: server, cache: try CacheStore.make(inMemory: true), cursorKey: "cursor", defaults: defaults,
    maxBackoff: .milliseconds(50)
  ) { await updates.add($0) }
}

@Suite("Synchronizacja")
struct SyncEngineTests {
  @Test func pierwszyStartPobieraListyIUstawiaKursor() async throws {
    let server = FakeServer()
    server.change("WEB-1", title: "A")
    server.change("WEB-2", title: "B")
    let engine = try await makeEngine(server)
    try await engine.bootstrap()
    #expect(await engine.cursor == 2)
    #expect(try await engine.cache.tasks().map(\.key) == ["WEB-1", "WEB-2"])
    #expect(server.state.withLock { $0.fullFetches } == 1)
  }

  @Test func dociąganieStronamiWKolejnościBezDuplikatów() async throws {
    let server = FakeServer()
    let engine = try await makeEngine(server)
    try await engine.bootstrap()  // pusty serwer: kursor 0 → po bootstrapie 0
    // 450 zdarzeń w 3 obiektach: trzy strony po 200.
    for i in 0..<450 { server.change("WEB-\(i % 3)", title: "wersja \(i)") }
    try await engine.catchUp()
    #expect(await engine.cursor == 450)
    let tasks = try await engine.cache.tasks()
    #expect(tasks.count == 3)
    #expect(tasks.first { $0.key == "WEB-2" }?.title == "wersja 449")
    // Każdy obiekt pobrany raz na stronę, nie raz na zdarzenie.
    #expect(server.state.withLock { $0.taskFetches["WEB-0"] } == 3)
    // Ponowne dociąganie i stare zdarzenia ze strumienia nic nie zmieniają.
    try await engine.catchUp()
    try await engine.apply(server.state.withLock { Array($0.events.prefix(10)) })
    #expect(server.state.withLock { $0.taskFetches["WEB-0"] } == 3)
  }

  @Test func usunięteZadanieZnikaZPamięci() async throws {
    let server = FakeServer()
    server.change("WEB-1", title: "A")
    let engine = try await makeEngine(server)
    try await engine.bootstrap()
    server.change("WEB-1", title: "", deleted: true)
    try await engine.catchUp()
    #expect(try await engine.cache.tasks().isEmpty)
  }

  @Test func kursorPrzetrwaRestart() async throws {
    let server = FakeServer()
    server.change("WEB-1", title: "A")
    let suite = "sync-restart-\(UUID().uuidString)"
    let cache = try CacheStore.make(inMemory: true)
    let first = SyncEngine(source: server, cache: cache, cursorKey: "c", defaults: UserDefaults(suiteName: suite)!)
    try await first.bootstrap()
    server.change("WEB-2", title: "B")
    let second = SyncEngine(source: server, cache: cache, cursorKey: "c", defaults: UserDefaults(suiteName: suite)!)
    #expect(await second.cursor == 1)
    try await second.bootstrap()  // kursor > 0 i mała luka: bez pełnego odświeżenia
    try await second.catchUp()
    #expect(await second.cursor == 2)
    #expect(server.state.withLock { $0.fullFetches } == 1)
  }

  @Test func zapisZKolejkiPoOdzyskaniuSieciBezDuplikatu() async throws {
    let server = FakeServer()
    server.state.withLock { $0.failures = [NetworkDown(), NetworkDown()] }
    let engine = try await makeEngine(server)
    try await engine.enqueue(.setTaskStatus(task: "WEB-1", status: .done))  // pierwsza próba: brak sieci
    #expect(try await engine.cache.pending().count == 1)
    await engine.flushOutbox()  // druga: brak sieci
    await engine.flushOutbox()  // trzecia: wysłane
    #expect(try await engine.cache.pending().isEmpty)
    let keys = server.state.withLock { $0.performed.map(\.1) }
    #expect(keys.count == 3)
    #expect(Set(keys).count == 1, "każda próba ma ten sam klucz idempotencji")
    #expect(server.state.withLock { $0.appliedKeys.count } == 1)
  }

  /// Działanie z widgetu przeniesione drugi raz (przerwana aplikacja) nie tworzy drugiego wpisu.
  @Test func kluczZWidgetuBezDuplikatuWKolejce() async throws {
    let server = FakeServer()
    server.state.withLock { $0.failures = [NetworkDown(), NetworkDown()] }
    let engine = try await makeEngine(server)
    try await engine.enqueue(.setTaskStatus(task: "WEB-1", status: .done), idempotencyKey: "widget-1")
    try await engine.enqueue(.setTaskStatus(task: "WEB-1", status: .done), idempotencyKey: "widget-1")
    #expect(try await engine.cache.pending().map(\.idempotencyKey) == ["widget-1"])
    await engine.flushOutbox()
    #expect(server.state.withLock { $0.performed.map(\.1) }.allSatisfy { $0 == "widget-1" })
  }

  @Test func odmowaSerweraUsuwaWpisIPokazujeKomunikat() async throws {
    let server = FakeServer()
    server.change("WEB-1", title: "A")
    let problem = APIProblem(
      type: "/problems/forbidden", title: "Brak uprawnień", status: 403, detail: "Nie możesz zmienić tego zadania")
    server.state.withLock { $0.failures = [problem] }
    let updates = Updates()
    let engine = try await makeEngine(server, updates: updates)
    try await engine.enqueue(.setTaskPriority(task: "WEB-1", priority: .high))
    #expect(try await engine.cache.pending().isEmpty)
    #expect(await updates.rejected == ["Nie możesz zmienić tego zadania"])
    // Obiekt odświeżony z serwera (cofnięcie zmiany zrobionej lokalnie).
    #expect(try await engine.cache.task("WEB-1")?.title == "A")
  }

  @Test func kolejnośćZapisówZachowana() async throws {
    let server = FakeServer()
    server.state.withLock { $0.failures = [NetworkDown()] }
    let engine = try await makeEngine(server)
    try await engine.enqueue(.setTaskStatus(task: "WEB-1", status: .inProgress))
    try await engine.enqueue(.addComment(task: "WEB-1", body: "Zrobione"))
    let sent = server.state.withLock { $0.performed.map(\.0) }
    #expect(
      sent == [
        .setTaskStatus(task: "WEB-1", status: .inProgress), .setTaskStatus(task: "WEB-1", status: .inProgress),
        .addComment(task: "WEB-1", body: "Zrobione"),
      ])
  }

  @Test func resetZeStrumieniaOdświeżaWszystko() async throws {
    let server = FakeServer()
    server.change("WEB-1", title: "A")
    let engine = try await makeEngine(server)
    try await engine.bootstrap()
    server.change("WEB-2", title: "B")
    server.state.withLock { $0.stream = [.reset, .ready(cursor: 2)] }
    await engine.start()
    try await Task.sleep(for: .milliseconds(300))
    await engine.stop()
    #expect(await engine.cursor == 2)
    #expect(try await engine.cache.tasks().map(\.key) == ["WEB-1", "WEB-2"])
    #expect(server.state.withLock { $0.fullFetches } >= 2)
  }

  @Test func zdarzenieCzatuIdzieDoEkranówBezPamięciPodręcznej() async throws {
    let server = FakeServer()
    server.change("WEB-1", title: "A")
    let updates = Updates()
    let engine = try await makeEngine(server, updates: updates)
    try await engine.bootstrap()
    let event = ChatEvent(
      seq: 5, type: "chat_message.created", objectType: "chat_message", objectId: "m-1", objectKey: "ogolny")
    server.state.withLock { $0.stream = [.chat(event), .ready(cursor: 5)] }
    await engine.start()
    try await Task.sleep(for: .milliseconds(300))
    await engine.stop()
    #expect(await engine.cursor == 5)
    #expect(await updates.all.contains(.chat(event)))
    #expect(try await engine.cache.tasks().map(\.key) == ["WEB-1"])
  }

  @Test func wylogowanieCzyściPamięćIKolejkę() async throws {
    let server = FakeServer()
    server.change("WEB-1", title: "A")
    server.state.withLock { $0.failures = [NetworkDown()] }
    let engine = try await makeEngine(server)
    try await engine.bootstrap()
    try await engine.enqueue(.addComment(task: "WEB-1", body: "x"))
    await engine.reset()
    #expect(try await engine.cache.tasks().isEmpty)
    #expect(try await engine.cache.pending().isEmpty)
    #expect(await engine.cursor == 0)
  }
}

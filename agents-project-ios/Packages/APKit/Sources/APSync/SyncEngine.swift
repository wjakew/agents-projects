public import APCore
public import APNetworking
public import Foundation
import Network
import OSLog

private let log = Logger(subsystem: "pl.pakumi.agents-project", category: "sync")

/// Źródło danych synchronizacji: klient API w aplikacji, atrapa w testach.
public protocol SyncSource: Sendable {
  func bootstrap() async throws -> Bootstrap
  func events(after: Int, limit: Int) async throws -> EventPage
  func stream(after: Int, silence: Duration) -> AsyncThrowingStream<StreamMessage, any Error>
  func tasks(assignee: String?, project: String?) async throws -> [TaskItem]
  func task(_ key: String) async throws -> TaskItem?
  func projects() async throws -> [ProjectItem]
  func project(_ key: String) async throws -> ProjectItem?
  func notifications(unreadOnly: Bool, limit: Int) async throws -> (items: [NotificationItem], unread: Int)
  func pendingProposals() async throws -> Int
  func perform(_ operation: WriteOperation, idempotencyKey: String) async throws
}

extension APIClient: SyncSource {}

/// Zmiana, o której silnik informuje interfejs.
public enum SyncUpdate: Sendable, Equatable {
  case state(SyncState)
  case bootstrap(Bootstrap)
  case counts(unread: Int, proposals: Int)
  /// W pamięci podręcznej zmieniły się obiekty tych rodzajów: ekrany odczytują je ponownie.
  case changed(Set<ObjectKind>)
  /// Serwer odrzucił zapis z kolejki; komunikat do pokazania w banerze.
  case rejected(String)
  /// Zdarzenie czatu na żywo (otwarte ekrany czatu i licznik nieprzeczytanych).
  case chat(ChatEvent)
}

/// Synchronizacja z serwerem (docs/aplikacja-ios.md, sekcja 7):
/// 1. bootstrap po starcie i powrocie na pierwszy plan;
/// 2. dociąganie pominiętych zdarzeń z `/events?after=` stronami;
/// 3. strumień `/stream` na żywo, ponawiany z rosnącą przerwą (1 → 30 s);
/// 4. zdarzenie wskazuje obiekt, a silnik pobiera jego aktualną wersję do pamięci podręcznej.
/// Kursor (`seq` ostatniego zastosowanego zdarzenia) jest zapisywany, więc po restarcie nic nie ginie
/// i nic nie jest stosowane dwa razy.
public actor SyncEngine {
  public typealias Updates = @Sendable (SyncUpdate) async -> Void

  /// Przy większej luce taniej pobrać listy od nowa niż odtwarzać zdarzenia.
  static let fullRefreshGap = 2_000
  static let pageSize = 200

  let source: any SyncSource
  public let cache: CacheStore
  private let updates: Updates
  private let cursorKey: String
  private let defaults: UserDefaults
  private let maxBackoff: Duration
  private var loop: Task<Void, Never>?
  private var countsTask: Task<Void, Never>?
  private var flushing = false
  private var monitor: NWPathMonitor?
  private var online = true
  public private(set) var cursor: Int
  public private(set) var state: SyncState = .connecting
  private var pendingCount = 0
  /// Strumień połączony i po odtworzeniu pominiętych zdarzeń.
  private var streamLive = false

  /// - Parameters:
  ///   - cursorKey: klucz kursora w `defaults` (osobny dla każdej instancji serwera).
  public init(
    source: any SyncSource, cache: CacheStore, cursorKey: String = "sync.cursor",
    defaults: UserDefaults = .standard, maxBackoff: Duration = .seconds(30),
    updates: @escaping Updates = { _ in }
  ) {
    self.source = source
    self.cache = cache
    self.cursorKey = cursorKey
    self.defaults = defaults
    self.maxBackoff = maxBackoff
    self.updates = updates
    cursor = defaults.integer(forKey: cursorKey)
  }

  // MARK: Cykl życia

  /// Pierwszy plan: bootstrap, dociągnięcie zmian i strumień. Ponowne wywołanie nic nie robi.
  public func start() {
    guard loop == nil else { return }
    startMonitor()
    loop = Task { await self.run() }
  }

  /// Tło: rozłącza strumień (zdarzenia dociągnie następny `start()`).
  public func stop() {
    loop?.cancel()
    loop = nil
    countsTask?.cancel()
    monitor?.cancel()
    monitor = nil
  }

  /// Przeciągnięcie listy w dół: pełne odświeżenie i liczniki (bez sieci nic się nie zmienia).
  public func startOrRefresh() async {
    start()
    try? await fullRefresh()
    await refreshCounts()
  }

  /// Wylogowanie albo zmiana serwera: zatrzymuje synchronizację i czyści pamięć podręczną i kolejkę.
  public func reset() async {
    stop()
    try? await cache.clear()
    setCursor(0)
  }

  private func run() async {
    var backoff: Duration = .seconds(1)
    var needsBootstrap = true
    while !Task.isCancelled {
      do {
        await emit(.state(.connecting))
        if needsBootstrap {
          try await bootstrap()
          needsBootstrap = false
        }
        try await catchUp()
        await flushOutbox()
        var resetting = false
        for try await message in source.stream(after: cursor, silence: .seconds(45)) {
          switch message {
          case .change(let event):
            try await apply([event])
          case .chat(let event):
            // Czat nie trafia do pamięci podręcznej; kursor idzie dalej, żeby po ponownym połączeniu
            // serwer nie odtwarzał go jeszcze raz.
            if event.seq > cursor { setCursor(event.seq) }
            await emit(.chat(event))
          case .reset:
            resetting = true
            try await fullRefresh()
          case .ready(let readyCursor):
            if resetting {
              setCursor(max(cursor, readyCursor))
              resetting = false
            }
            backoff = .seconds(1)
            streamLive = true
            await emit(.state(currentState))
          case .heartbeat:
            break
          }
        }
        // Serwer zamknął strumień (np. restart): łączymy od razu.
        streamLive = false
      } catch is CancellationError {
        streamLive = false
        return
      } catch let error where APIProblem.from(error).map(Self.stopsSync) == true {
        let problem = APIProblem.from(error)!
        // Sesja albo klucz aplikacji przestały działać: decyduje o tym aplikacja (ekran logowania, blokada).
        log.info("Synchronizacja zatrzymana: \(problem.type, privacy: .public)")
        loop = nil
        return
      } catch {
        streamLive = false
        if Task.isCancelled { return }
        log.info("Strumień: \(String(describing: error), privacy: .public); ponowienie za \(backoff)")
        await emit(.state(.offline(pending: pendingCount)))
        let jitter = Duration.milliseconds(Int.random(in: 0...500))
        try? await Task.sleep(for: backoff + jitter)
        backoff = min(backoff * 2, maxBackoff)
      }
    }
  }

  static func stopsSync(_ problem: APIProblem) -> Bool {
    [.sessionExpired, .appKeyInvalid, .mobileDisabled, .appOutdated, .dpopInvalid].contains(problem.kind)
  }

  // MARK: Dane

  func bootstrap() async throws {
    let b = try await source.bootstrap()
    await emit(.bootstrap(b))
    await emit(.counts(unread: b.unreadNotifications, proposals: b.pendingProposals))
    pendingCount = (try? await cache.pending().count) ?? 0
    if cursor == 0 || b.lastEventSeq - cursor > Self.fullRefreshGap || b.lastEventSeq < cursor {
      try await fullRefresh()
      setCursor(b.lastEventSeq)
    }
  }

  /// Pełne odświeżenie list (pierwsze uruchomienie, `reset` ze strumienia, długa przerwa).
  public func fullRefresh() async throws {
    async let tasks = source.tasks(assignee: nil, project: nil)
    async let projects = source.projects()
    let (t, p) = try await (tasks, projects)
    try await cache.replaceAll(t)
    try await cache.replaceAll(p)
    await emit(.changed([.task, .project]))
  }

  /// Pominięte zdarzenia stronami, rosnąco, do końca dziennika.
  func catchUp() async throws {
    while true {
      let page = try await source.events(after: cursor, limit: Self.pageSize)
      guard !page.items.isEmpty else { return }
      let before = cursor
      try await apply(page.items)
      if cursor == before || page.items.count < Self.pageSize { return }
    }
  }

  /// Stosuje zdarzenia: pomija już zastosowane, każdy obiekt pobiera raz w aktualnej wersji.
  func apply(_ events: [ChangeEvent]) async throws {
    let fresh = events.filter { $0.seq > cursor }.sorted { $0.seq < $1.seq }
    guard let last = fresh.last else { return }
    var targets: [(ObjectKind, String)] = []
    var seen = Set<String>()
    func add(_ kind: ObjectKind, _ key: String?) {
      guard let key, seen.insert("\(kind.rawValue):\(key)").inserted else { return }
      targets.append((kind, key))
    }
    for event in fresh {
      add(event.objectType, event.objectKey)
      // Zmiana zadania zmienia też liczniki projektu.
      if event.objectType == .task { add(.project, event.project?.key) }
    }
    var kinds = Set<ObjectKind>()
    for (kind, key) in targets {
      try await refresh(kind, key: key)
      kinds.insert(kind)
    }
    setCursor(last.seq)
    await emit(.changed(kinds))
    scheduleCounts()
  }

  /// Aktualna wersja obiektu z serwera; brak (usunięty, bez dostępu) usuwa go z pamięci podręcznej.
  public func refresh(_ kind: ObjectKind, key: String) async throws {
    switch kind {
    case .task:
      if let task = try await source.task(key) { try await cache.upsert([task]) }
      else { try await cache.remove(.task, key: key) }
    case .project:
      if let project = try await source.project(key) { try await cache.upsert([project]) }
      else { try await cache.remove(.project, key: key) }
    case .note, .diagram, .artifact:
      // Metadane tych obiektów trafią do pamięci podręcznej razem z ich ekranami (I4, I5).
      try await cache.remove(kind, key: key)
    }
  }

  /// Liczniki (powiadomienia, propozycje) po serii zdarzeń, najwyżej raz na sekundę.
  private func scheduleCounts() {
    countsTask?.cancel()
    countsTask = Task {
      try? await Task.sleep(for: .seconds(1))
      guard !Task.isCancelled else { return }
      await refreshCounts()
    }
  }

  public func refreshCounts() async {
    guard let unread = try? await source.notifications(unreadOnly: true, limit: 1).unread else { return }
    let proposals = (try? await source.pendingProposals()) ?? 0
    await emit(.counts(unread: unread, proposals: proposals))
  }

  // MARK: Kolejka zapisów

  /// Dodaje zapis do kolejki i od razu próbuje go wysłać (bez sieci czeka na jej powrót).
  public func enqueue(_ operation: WriteOperation, idempotencyKey: String? = nil) async throws {
    _ = try await cache.enqueue(operation, idempotencyKey: idempotencyKey)
    pendingCount += 1
    await flushOutbox()
  }

  /// Wysyła zapisy po kolei. Błąd sieci zostawia resztę na później; odmowa serwera usuwa wpis,
  /// pokazuje komunikat i odświeża obiekt, którego dotyczył.
  public func flushOutbox() async {
    guard !flushing, online else {
      await emitPending()
      return
    }
    flushing = true
    defer { flushing = false }
    let items = (try? await cache.pending()) ?? []
    var sent = false
    defer { if sent { Task { await self.emit(.changed([.task])) } } }
    for item in items {
      sent = true
      do {
        try await source.perform(item.operation, idempotencyKey: item.idempotencyKey)
        try? await cache.completed(item.id)
        if let key = item.operation.taskKey { try? await refresh(.task, key: key) }
      } catch let error where APIProblem.from(error).map(Self.rejects) == true {
        let problem = APIProblem.from(error)!
        try? await cache.completed(item.id)
        await emit(.rejected(problem.message))
        if let key = item.operation.taskKey { try? await refresh(.task, key: key) }
      } catch {
        try? await cache.failedAttempt(item.id)
        break
      }
    }
    await emitPending()
  }

  /// Odmowy, po których ponowienie nic nie da.
  static func rejects(_ problem: APIProblem) -> Bool {
    [.validation, .forbidden, .notFound, .conflict, .tooLarge].contains(problem.kind)
  }

  private func emitPending() async {
    pendingCount = (try? await cache.pending().count) ?? pendingCount
    await emit(.state(currentState))
  }

  /// Stan do kropki w pasku: kolejka albo brak sieci > łączenie > na żywo.
  private var currentState: SyncState {
    if pendingCount > 0 || !online { return .offline(pending: pendingCount) }
    return streamLive ? .live : .connecting
  }

  // MARK: Sieć

  private func startMonitor() {
    guard monitor == nil else { return }
    let monitor = NWPathMonitor()
    monitor.pathUpdateHandler = { [weak self] path in
      let satisfied = path.status == .satisfied
      Task { await self?.networkChanged(satisfied) }
    }
    monitor.start(queue: DispatchQueue(label: "pl.pakumi.agents-project.network"))
    self.monitor = monitor
  }

  /// Powrót sieci: od razu wysyła kolejkę i łączy strumień (bez czekania na przerwę ponowienia).
  func networkChanged(_ satisfied: Bool) async {
    let wasOnline = online
    online = satisfied
    guard satisfied, !wasOnline, loop != nil else {
      await emit(.state(currentState))
      return
    }
    loop?.cancel()
    loop = Task { await self.run() }
    await flushOutbox()
  }

  // MARK: Pomocnicze

  private func setCursor(_ value: Int) {
    cursor = value
    defaults.set(value, forKey: cursorKey)
  }

  private func emit(_ update: SyncUpdate) async {
    if case .state(let s) = update {
      guard s != state else { return }
      state = s
    }
    await updates(update)
  }
}

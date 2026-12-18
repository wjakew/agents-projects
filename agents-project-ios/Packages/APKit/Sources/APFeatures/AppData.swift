import APCore
import APNetworking
import APWidgetData
import APSession
import APSync
import Foundation
import Observation
import OSLog
import UserNotifications

private let log = Logger(subsystem: "pl.pakumi.agents-project", category: "data")

/// Dane zalogowanej osoby dla wszystkich ekranów (MeStore z planu): bootstrap, liczniki, stan
/// synchronizacji, pamięć podręczna i kolejka zapisów. Ekrany czytają listy z pamięci podręcznej
/// i odczytują je ponownie, gdy zmieni się `revision` danego rodzaju.
@MainActor @Observable
final class AppData {
  private(set) var bootstrap: Bootstrap?
  private(set) var unreadNotifications = 0
  private(set) var pendingProposals = 0
  /// Rośnie przy każdej zmianie propozycji (licznik z serwera albo decyzja w aplikacji): listy się odświeżają.
  private(set) var proposalRevision = 0
  private(set) var syncState: SyncState = .connecting
  /// Licznik zmian w pamięci podręcznej według rodzaju obiektu.
  private(set) var revision: [ObjectKind: Int] = [:]
  /// Komunikat odrzuconego zapisu z kolejki (baner na górze ekranu).
  var banner: String? {
    didSet { bannerIsSuccess = false }
  }
  /// Baner potwierdza udane działanie (ikona „ok” zamiast ostrzeżenia).
  private(set) var bannerIsSuccess = false
  /// Potwierdzenie udanego działania w banerze.
  func confirm(_ message: String) {
    banner = message
    bannerIsSuccess = true
  }
  /// Ostatnie działanie do cofnięcia (baner z przyciskiem „Cofnij”).
  var undo: UndoAction?
  /// Aktywne projekty do paska bocznego na iPadzie.
  private(set) var activeProjects: [ProjectItem] = []
  /// Nieprzeczytane w czacie (licznik na karcie Czat).
  private(set) var chatUnread = ChatUnread()
  /// Ostatnie zdarzenia czatu ze strumienia (najwyżej 100) i licznik zdarzeń: otwarte ekrany czatu
  /// przetwarzają zdarzenia nowsze niż ostatnio obsłużone (`ChatEventCursor`).
  private(set) var chatEvents: [ChatEvent] = []
  private(set) var chatRevision = 0
  @ObservationIgnored private var chatUnreadTask: Task<Void, Never>?
  /// Agent AI dla tej osoby (`GET /assistant`); `nil`: serwer bez agenta albo jeszcze nie wczytany.
  private(set) var assistant: AssistantStatus?
  /// Rośnie przy nowej albo zmienionej rozmowie z agentem (lista rozmów dokłada ją na górę).
  private(set) var assistantRevision = 0
  @ObservationIgnored private(set) var lastAssistantConversation: AssistantConversation?
  /// Migawka dla widgetów na ekranie startowym (ADR-030).
  @ObservationIgnored private let widgets = WidgetPublisher()

  let engine: SyncEngine
  let api: (any SyncSource)?
  let server: URL?
  /// Wywoływane po bootstrapie (aktualne dane osoby i zasady w modelu aplikacji).
  @ObservationIgnored var onBootstrap: (Bootstrap) -> Void = { _ in }

  init(engine: SyncEngine, api: (any SyncSource)?, server: URL?) {
    self.engine = engine
    self.api = api
    self.server = server
  }

  /// Dane dla serwera: baza na dysku (w razie błędu w pamięci) i kursor osobny dla instancji.
  static func make(environment: ServerEnvironment, instanceId: String) -> AppData {
    let cache: CacheStore
    do {
      cache = try CacheStore.make()
    } catch {
      log.error("Pamięć podręczna: \(String(describing: error), privacy: .public); używam pamięci RAM")
      try? FileManager.default.removeItem(at: URL.applicationSupportDirectory.appending(path: "ap-cache.store"))
      cache = (try? CacheStore.make()) ?? (try! CacheStore.make(inMemory: true))
    }
    return make(source: environment.api, cache: cache, cursorKey: "sync.cursor.\(instanceId)",
      server: environment.connection.server)
  }

  static func make(source: any SyncSource, cache: CacheStore, cursorKey: String, server: URL?) -> AppData {
    let box = WeakBox()
    let engine = SyncEngine(source: source, cache: cache, cursorKey: cursorKey) { update in
      await box.data?.apply(update)
    }
    let data = AppData(engine: engine, api: source, server: server)
    box.data = data
    return data
  }

  var me: Me? { bootstrap?.me }

  /// Klient API do zapisów i ekranów online (nil w scenariuszach pokazowych bez serwera).
  var client: APIClient? { api as? APIClient }

  /// Osoba może zmieniać dane (rola inna niż przeglądająca).
  var canWrite: Bool { me?.role != .viewer }

  var today: String { DateText.today() }

  /// Nowa wersja zadania z serwera do pamięci podręcznej (listy i tablica od razu ją widzą).
  func store(_ task: TaskItem) async {
    try? await engine.cache.upsert([task])
    revision[.task, default: 0] += 1
  }

  func store(_ project: ProjectItem) async {
    try? await engine.cache.upsert([project])
    revision[.project, default: 0] += 1
    await loadProjects()
  }

  func forget(_ key: String) async {
    try? await engine.cache.remove(.task, key: key)
    revision[.task, default: 0] += 1
  }

  func forgetProject(_ key: String) async {
    try? await engine.cache.remove(.project, key: key)
    revision[.project, default: 0] += 1
    await loadProjects()
  }

  /// Zapis do kolejki z natychmiastową zmianą w pamięci podręcznej.
  func enqueue(_ operation: WriteOperation, changed: TaskItem?) async {
    if let changed { await store(changed) }
    do {
      try await engine.enqueue(operation)
    } catch {
      banner = "Nie udało się zapisać zmiany na telefonie. Spróbuj ponownie."
    }
  }

  func start() {
    Task {
      // Projekty z pamięci podręcznej od razu; synchronizacja zgłosi tylko późniejsze zmiany.
      await loadProjects()
      await engine.start()
      await widgets.drainActions(data: self)
    }
    listenForWidgetActions()
  }
  func stop() {
    widgets.flush(data: self)
    widgetListener?.cancel()
    widgetListener = nil
    Task { await engine.stop() }
    BackgroundRefresh.schedule()
  }

  // MARK: Widgety (W3)

  @ObservationIgnored private var widgetListener: Task<Void, Never>?

  /// Działająca aplikacja dostaje sygnał od widgetu i wysyła działanie od razu (np. iPad z widgetem obok okna).
  private func listenForWidgetActions() {
    guard widgetListener == nil else { return }
    widgetListener = Task { [weak self] in
      for await _ in NotificationCenter.default.notifications(named: WidgetSignal.actionsChanged).map({ _ in () }) {
        guard let self else { return }
        await self.widgets.drainActions(data: self)
      }
    }
  }

  /// Działania z widgetu do kolejki zapisów (ten sam klucz idempotencji), ze zmianą w pamięci podręcznej.
  func send(_ actions: [WidgetAction]) async {
    for action in actions {
      if let key = action.taskKey, var task = try? await engine.cache.task(key) {
        task.status = .done
        await store(task)
      }
      do {
        try await engine.enqueue(action.kind.operation, idempotencyKey: action.id)
      } catch {
        banner = "Nie udało się zapisać zmiany z widgetu. Spróbuj ponownie."
      }
    }
    if actions.contains(where: \.isProposalDecision) { proposalRevision += 1 }
    await engine.refreshCounts()
  }

  /// Odświeżanie w tle (BGAppRefreshTask): działania z widgetów, kolejka zapisów, liczniki i nowe migawki.
  func backgroundRefresh() async {
    if bootstrap == nil, let b = try? await api?.bootstrap() {
      bootstrap = b
      onBootstrap(b)
    }
    await widgets.drainActions(data: self)
    await engine.flushOutbox()
    await engine.refreshCounts()
    await widgets.publishNow(self)
  }

  /// Przełącznik „Ukryj tytuły” w Ustawieniach → Widgety.
  func widgetPrivacyChanged() { widgets.privacyChanged(bootstrap?.policy) }

  /// Wylogowanie: synchronizacja stoi, pamięć podręczna i kolejka są puste.
  func reset() async { await engine.reset() }

  /// Wylogowanie, zmiana serwera: widgety tracą treść od razu, zanim wyczyści się pamięć podręczna.
  func dropWidgets() { widgets.clear() }

  /// Ustawienia → Widgety: zapisana albo zmieniona konfiguracja odświeża swoje widgety.
  func widgetPresetChanged(_ preset: WidgetPreset) { widgets.presetChanged(preset, data: self) }

  private func apply(_ update: SyncUpdate) {
    switch update {
    case .state(let state): syncState = state
    case .bootstrap(let b):
      bootstrap = b
      onBootstrap(b)
      Task { await loadProjects() }
      scheduleChatUnread(after: .zero)
      Task { await refreshAssistant() }
      widgets.schedule(after: .zero, data: self)
    case .counts(let unread, let proposals):
      setUnread(unread)
      if proposals != pendingProposals { proposalRevision += 1 }
      pendingProposals = proposals
      widgets.counts(unread: unread, proposals: proposals)
    case .changed(let kinds):
      for kind in kinds { revision[kind, default: 0] += 1 }
      if kinds.contains(.project) { Task { await loadProjects() } }
      if kinds.contains(.task) || kinds.contains(.project) {
        widgets.schedule(after: WidgetPublisher.batchDelay, data: self)
      }
    case .rejected(let message): banner = message
    case .chat(let event):
      chatEvents.append(event)
      if chatEvents.count > 100 { chatEvents.removeFirst(chatEvents.count - 100) }
      chatRevision += 1
      scheduleChatUnread()
    }
  }

  // MARK: Agent AI

  /// Stan agenta: karta Agent, „Zapytaj agenta” i podpowiedź wzmianki. Błąd sieci zostawia poprzedni stan.
  func refreshAssistant() async {
    guard let client else { return }
    do {
      assistant = try await client.assistantStatus()
    } catch {
      log.info("Agent AI: \(String(describing: error), privacy: .public)")
    }
    assistantChecked = true
  }

  /// Status agenta już raz sprawdzony (także gdy serwer go nie ma). Wcześniej nie zamykamy karty Agent
  /// otwartej linkiem przy starcie.
  private(set) var assistantChecked = false

  /// Agent dostępny dla tej osoby (karta i przyciski).
  var assistantAvailable: Bool { assistant?.available ?? false }

  /// Ludzie i agenci po id (dopisek „na prośbę …” przy zmianach agenta); wczytywani raz, gdy potrzebni.
  private(set) var people: [String: Principal] = [:]
  @ObservationIgnored private var peopleLoaded = false

  func loadPeople() async {
    guard !peopleLoaded, let client else { return }
    peopleLoaded = true
    if let list = try? await client.principals() {
      people = Dictionary(list.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
    } else {
      peopleLoaded = false
    }
  }

  /// „na Twoją prośbę” albo „na prośbę Anny N.” dla zmiany agenta.
  func onBehalfText(_ event: ChangeEvent) -> String? {
    guard let id = event.onBehalfOf else { return nil }
    if id == me?.id { return "na Twoją prośbę" }
    return "na prośbę \(people[id]?.name ?? "użytkownika")"
  }

  func assistantChanged(_ conversation: AssistantConversation) {
    lastAssistantConversation = conversation
    assistantRevision += 1
  }

  // MARK: Czat

  /// Licznik nieprzeczytanych z serwera, najwyżej raz na sekundę przy serii zdarzeń.
  func scheduleChatUnread(after delay: Duration = .seconds(1)) {
    chatUnreadTask?.cancel()
    chatUnreadTask = Task {
      if delay > .zero { try? await Task.sleep(for: delay) }
      guard !Task.isCancelled else { return }
      await refreshChatUnread()
    }
  }

  func refreshChatUnread() async {
    guard let client, let unread = try? await client.chatUnread() else { return }
    chatUnread = unread
  }

  /// Zdarzenia czatu po numerze `after` (ekran zapamiętuje ostatni obsłużony).
  func chatEvents(after seq: Int) -> [ChatEvent] { chatEvents.filter { $0.seq > seq } }

  /// Numer ostatniego zdarzenia czatu (ekran otwarty teraz nie obsługuje starszych).
  var lastChatSeq: Int { chatEvents.last?.seq ?? 0 }

  /// Liczniki po oznaczeniu kanału jako przeczytany (odpowiedź serwera).
  func setChatUnread(_ unread: ChatUnread) {
    chatUnread = unread
  }

  func revision(of kind: ObjectKind) -> Int { revision[kind] ?? 0 }

  private func loadProjects() async {
    activeProjects = ((try? await engine.cache.projects()) ?? []).filter { $0.status == .active }
  }

  // MARK: Odczyt z pamięci podręcznej

  func tasks(assignee: String? = nil, project: String? = nil) async -> [TaskItem] {
    (try? await engine.cache.tasks(assignee: assignee, project: project)) ?? []
  }

  func projects() async -> [ProjectItem] { (try? await engine.cache.projects()) ?? [] }

  /// Zadanie z pamięci podręcznej, a potem z serwera (gdy jest sieć).
  func task(_ key: String, refresh: Bool) async -> TaskItem? {
    if refresh { try? await engine.refresh(.task, key: key) }
    return try? await engine.cache.task(key)
  }

  /// Pobiera obiekt z serwera i odświeża ekrany od razu, bez czekania na zdarzenie ze strumienia.
  func reload(_ kind: ObjectKind, key: String) async {
    try? await engine.refresh(kind, key: key)
    revision[kind, default: 0] += 1
    if kind == .project { await loadProjects() }
  }

  func project(_ key: String, refresh: Bool) async -> ProjectItem? {
    if refresh { try? await engine.refresh(.project, key: key) }
    return try? await engine.cache.project(key)
  }

  // MARK: Zapisy

  /// Zmiana statusu działa też bez sieci: pamięć podręczna od razu, serwer z kolejki.
  func setStatus(_ status: TaskStatus, of task: TaskItem) async {
    var changed = task
    changed.status = status
    try? await engine.cache.upsert([changed])
    revision[.task, default: 0] += 1
    do {
      try await engine.enqueue(.setTaskStatus(task: task.key, status: status))
    } catch {
      banner = "Nie udało się zapisać zmiany na telefonie. Spróbuj ponownie."
    }
  }

  func markRead(_ notification: NotificationItem) {
    guard notification.readAt == nil else { return }
    setUnread(max(0, unreadNotifications - 1))
    Task { try? await engine.enqueue(.markNotificationsRead(ids: [notification.id])) }
  }

  /// Wszystkie powiadomienia przeczytane (wymaga sieci: serwer zwraca nowy licznik).
  func markAllRead() async throws {
    guard let client else { return }
    setUnread(try await client.markNotificationsRead(all: true))
  }

  /// Akcja z powiadomienia (przeczytane, akceptacja, odpowiedź): liczniki i listy od serwera.
  func refreshAfterPushAction() async {
    proposalRevision += 1
    await engine.refreshCounts()
  }

  /// Propozycja rozpatrzona w aplikacji: licznik od razu, potem dokładna wartość z serwera.
  func proposalDecided() {
    pendingProposals = max(0, pendingProposals - 1)
    proposalRevision += 1
    widgets.schedule(after: .zero, data: self)
    Task { await engine.refreshCounts() }
  }

  /// Licznik na dzwonku i na ikonie aplikacji (ikona tylko po zgodzie na powiadomienia).
  private func setUnread(_ count: Int) {
    unreadNotifications = count
    UNUserNotificationCenter.current().setBadgeCount(count) { _ in }
  }

  /// Adres obiektu w webie (otwieranie w przeglądarce, udostępnianie).
  func webURL(for route: Route) -> URL? {
    guard let server else { return nil }
    return URL(string: server.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/")) + route.webPath)
  }
}

/// Słabe odwołanie dla zamknięcia silnika (silnik żyje w AppData, więc nie może jej trzymać mocno).
@MainActor private final class WeakBox: Sendable {
  weak var data: AppData?
}

extension WidgetAction.Kind {
  /// Zapis w kolejce aplikacji odpowiadający działaniu z widgetu.
  var operation: WriteOperation {
    switch self {
    case .completeTask(let key): .setTaskStatus(task: key, status: .done)
    case .markRead(let id): .markNotificationsRead(ids: [id])
    case .acceptProposal(let id): .decideProposal(id: id, accept: true)
    case .rejectProposal(let id): .decideProposal(id: id, accept: false)
    }
  }
}

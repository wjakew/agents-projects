import APCore
import APNetworking
import Foundation
import Observation
import OSLog

private let log = Logger(subsystem: "pl.pakumi.agents-project", category: "agent")

/// Rozmowa z Agentem AI (ADR-029): wiadomości z serwera, odpowiedź na żywo ze strumienia przebiegu,
/// potwierdzenia i zatrzymanie. Agent pracuje na serwerze: zamknięcie ekranu niczego nie przerywa, a po
/// powrocie rozmowa wczytuje się od nowa i strumień podłącza się do trwającego przebiegu.
@MainActor @Observable
final class AgentConversationModel {
  /// `nil`: nowa rozmowa (powstaje przy pierwszej wiadomości).
  private(set) var id: String?
  /// Obiekt, z którego otwarto nową rozmowę („Zapytaj agenta”).
  let context: AssistantContext?
  private(set) var conversation: AssistantConversation?
  private(set) var messages: [AssistantMessage] = []
  /// Przebieg w toku albo czekający na decyzję.
  private(set) var run: AssistantRun?
  /// Odpowiedź składana ze strumienia (przed zapisaniem wiadomości).
  private(set) var draft = AssistantDraft()
  private(set) var loaded = false
  private(set) var sending = false
  private(set) var deciding = false
  private(set) var error: String?
  /// Rozmowa usunięta albo bez dostępu.
  private(set) var missing = false
  /// Rośnie przy każdej zmianie treści (przewijanie na dół).
  private(set) var revision = 0
  /// Krótki komunikat dla VoiceOver (krok, potwierdzenie, koniec pracy).
  private(set) var announcement: String?

  @ObservationIgnored private var streamTask: Task<Void, Never>?
  @ObservationIgnored private var streamRunId: String?
  @ObservationIgnored private var lastIndex: Int?
  /// Wywoływane po każdej nowej rozmowie i odpowiedzi (lista rozmów się odświeża).
  @ObservationIgnored var onChange: (AssistantConversation) -> Void = { _ in }

  init(id: String?, context: AssistantContext? = nil) {
    self.id = id
    self.context = context
    if id == nil { loaded = true }
  }

  var isWorking: Bool { run?.status.isActive ?? false }
  var pendingConfirmation: AssistantConfirmation? {
    guard run?.status == .awaitingConfirmation else { return nil }
    for block in draft.blocks.reversed() {
      if case .confirm(let c) = block, c.status == .pending { return c }
    }
    return messages.last?.pendingConfirmation
  }
  var canSend: Bool { !sending && !isWorking && run?.status != .awaitingConfirmation }
  var title: String { conversation?.title ?? "Nowa rozmowa" }

  // MARK: Odczyt

  func load(_ data: AppData) async {
    guard let client = data.client, let id else {
      loaded = true
      return
    }
    do {
      let detail = try await client.assistantConversation(id)
      conversation = detail.conversation
      messages = detail.messages
      run = detail.activeRun
      error = nil
      missing = false
      loaded = true
      revision += 1
      if let run = detail.activeRun, run.status.isActive {
        attach(run.id, data: data, resume: streamRunId == run.id)
      } else {
        stopStream()
        draft = AssistantDraft()
      }
    } catch where error.isCancellation {
      return
    } catch {
      if let problem = APIProblem.from(error), problem.kind == .notFound || problem.isGone { missing = true }
      self.error = TaskEditor.message(error)
      loaded = true
    }
  }

  // MARK: Wysyłanie

  /// Wysyła wiadomość; `true`, gdy serwer ją przyjął (kompozytor czyści pole).
  func send(_ text: String, data: AppData) async -> Bool {
    let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !text.isEmpty, canSend, let client = data.client else { return false }
    sending = true
    defer { sending = false }
    do {
      let start: AssistantStart
      if let id {
        start = try await client.sendAssistantMessage(id, message: text)
      } else {
        start = try await client.startAssistantConversation(message: text, context: context)
        id = start.conversation.id
      }
      conversation = start.conversation
      messages.append(start.message)
      run = start.run
      draft = AssistantDraft()
      error = nil
      revision += 1
      onChange(start.conversation)
      attach(start.run.id, data: data, resume: false)
      return true
    } catch {
      self.error = Self.message(error)
      // 409: agent jeszcze pracuje nad poprzednią wiadomością (np. z innego urządzenia).
      if APIProblem.from(error)?.kind == .conflict { await load(data) }
      return false
    }
  }

  /// Decyzja o zmianie, na którą agent czeka. Przebieg wraca do kolejki i strumień podłącza się od nowa.
  func decide(_ approve: Bool, data: AppData) async {
    guard let client = data.client, let run, let confirm = pendingConfirmation, !deciding else { return }
    deciding = true
    defer { deciding = false }
    do {
      let updated = try await client.confirmAssistantRun(run.id, callId: confirm.callId, approve: approve)
      markConfirmation(confirm.callId, approve ? .approved : .rejected)
      self.run = updated
      error = nil
      if updated.status.isActive { attach(updated.id, data: data, resume: false) } else { await load(data) }
    } catch {
      self.error = Self.message(error)
      await load(data)
    }
  }

  func cancel(data: AppData) async {
    guard let client = data.client, let run, run.status.isActive || run.status == .awaitingConfirmation else { return }
    do {
      self.run = try await client.cancelAssistantRun(run.id)
      // Serwer kończy przebieg zdarzeniem run.finished; gdyby strumień już stał, stan z rozmowy.
      if !(self.run?.status.isActive ?? false) {
        stopStream()
        await load(data)
      }
    } catch {
      self.error = Self.message(error)
    }
  }

  func rename(_ title: String, data: AppData) async {
    guard let client = data.client, let id else { return }
    do {
      let updated = try await client.updateAssistantConversation(id, title: title)
      conversation = updated
      onChange(updated)
    } catch {
      self.error = Self.message(error)
    }
  }

  func clearError() { error = nil }

  // MARK: Strumień

  /// Podłącza strumień przebiegu. `resume`: od ostatniego odebranego zdarzenia (to samo połączenie zerwane).
  func attach(_ runId: String, data: AppData, resume: Bool) {
    guard let client = data.client else { return }
    if streamRunId == runId, streamTask != nil, resume { return }
    stopStream()
    if !resume {
      lastIndex = nil
      draft = AssistantDraft()
    }
    streamRunId = runId
    streamTask = Task { [weak self] in
      var attempt = 0
      while !Task.isCancelled {
        guard let self else { return }
        do {
          for try await (index, event) in client.assistantRunStream(runId, after: self.lastIndex) {
            attempt = 0
            if let index { self.lastIndex = index }
            self.apply(event, data: data)
          }
          // Serwer zamyka połączenie po run.finished.
          if !(self.run?.status.isActive ?? false) { break }
        } catch where error.isCancellation || Task.isCancelled {
          return
        } catch {
          log.info("Strumień agenta przerwany: \(String(describing: error), privacy: .public)")
          if let problem = APIProblem.from(error), problem.kind != .server, problem.kind != .rateLimited {
            await self.load(data)
            return
          }
        }
        attempt += 1
        if attempt > 6 {
          await self.load(data)
          return
        }
        try? await Task.sleep(for: .seconds(min(pow(2, Double(attempt - 1)), 15)))
      }
      // Tylko jeśli w międzyczasie nie ruszył strumień innego przebiegu.
      if self?.streamRunId == runId { self?.streamTask = nil }
    }
  }

  func stopStream() {
    streamTask?.cancel()
    streamTask = nil
    streamRunId = nil
  }

  private func apply(_ event: AssistantRunEvent, data: AppData) {
    switch event {
    case .started:
      if var run, run.status == .queued {
        run.status = .running
        self.run = run
      }
    case .toolStarted(let step):
      draft.apply(event)
      announcement = step.label
    case .confirmRequired(let c):
      draft.apply(event)
      announcement = "Agent czeka na decyzję: \(c.title)"
    case .finished(let finished, let message):
      run = finished.status.isActive || finished.status == .awaitingConfirmation ? finished : nil
      if let message {
        if let i = messages.firstIndex(where: { $0.id == message.id }) {
          messages[i] = message
        } else {
          messages.append(message)
        }
        draft = AssistantDraft()
      }
      announcement = Self.finishedAnnouncement(finished)
      stopStream()
      if message == nil { Task { await self.load(data) } }
      if let conversation { onChange(conversation) }
    default:
      draft.apply(event)
    }
    revision += 1
  }

  private func markConfirmation(_ callId: String, _ state: AssistantConfirmation.State) {
    for (m, message) in messages.enumerated().reversed() {
      for (b, block) in message.content.enumerated() {
        guard case .confirm(var c) = block, c.callId == callId else { continue }
        c.status = state
        messages[m].content[b] = .confirm(c)
        return
      }
    }
    for (b, block) in draft.blocks.enumerated() {
      guard case .confirm(var c) = block, c.callId == callId else { continue }
      c.status = state
      draft.blocks[b] = .confirm(c)
    }
  }

  static func finishedAnnouncement(_ run: AssistantRun) -> String {
    switch run.status {
    case .awaitingConfirmation: "Agent czeka na Twoją decyzję."
    case .failed: "Agent przerwał pracę z błędem."
    case .cancelled: "Agent zatrzymany."
    default: "Agent skończył."
    }
  }

  /// Komunikat błędu z polskim opisem serwera (limit, rola, praca w toku).
  static func message(_ error: any Error) -> String {
    if let problem = APIProblem.from(error) {
      switch problem.kind {
      case .rateLimited: return problem.detail ?? "Dzisiejszy limit zapytań do agenta jest wyczerpany."
      case .conflict: return problem.detail ?? "Agent jeszcze odpowiada na poprzednią wiadomość."
      default: break
      }
    }
    return TaskEditor.message(error)
  }
}

/// Lista rozmów z agentem (karta Agent): strony od najnowszej i wyszukiwanie.
@MainActor @Observable
final class AgentListModel {
  private(set) var items: [AssistantConversation] = []
  private(set) var hasMore = false
  private(set) var loaded = false
  private(set) var loadingMore = false
  private(set) var error: String?
  var query = ""

  func load(_ data: AppData) async {
    guard let client = data.client else {
      loaded = true
      return
    }
    do {
      let page = try await client.assistantConversations(query: query, limit: 30)
      items = page.items
      hasMore = page.hasMore
      error = nil
    } catch where error.isCancellation {
      return
    } catch {
      self.error = TaskEditor.message(error)
    }
    loaded = true
  }

  func loadMore(_ data: AppData) async {
    guard let client = data.client, hasMore, !loadingMore, let last = items.last else { return }
    loadingMore = true
    defer { loadingMore = false }
    if let page = try? await client.assistantConversations(query: query, before: last.id, limit: 30) {
      items += page.items.filter { new in !items.contains { $0.id == new.id } }
      hasMore = page.hasMore
    }
  }

  /// Nowa albo zmieniona rozmowa na górę listy (bez czekania na serwer).
  func upsert(_ conversation: AssistantConversation) {
    items.removeAll { $0.id == conversation.id }
    if !conversation.archived { items.insert(conversation, at: 0) }
  }

  func archive(_ conversation: AssistantConversation, data: AppData) async {
    guard let client = data.client else { return }
    items.removeAll { $0.id == conversation.id }
    do {
      _ = try await client.updateAssistantConversation(conversation.id, archived: true)
    } catch {
      self.error = TaskEditor.message(error)
      await load(data)
    }
  }

  func delete(_ conversation: AssistantConversation, data: AppData) async {
    guard let client = data.client else { return }
    items.removeAll { $0.id == conversation.id }
    do {
      try await client.deleteAssistantConversation(conversation.id)
    } catch {
      self.error = TaskEditor.message(error)
      await load(data)
    }
  }

  /// Grupy listy: dzisiaj, wcześniej (po dacie zmiany).
  func sections(now: Date = Date(), calendar: Calendar = .current) -> [(title: String, items: [AssistantConversation])] {
    let today = items.filter { calendar.isDate($0.updatedAt, inSameDayAs: now) }
    let earlier = items.filter { !calendar.isDate($0.updatedAt, inSameDayAs: now) }
    return [("Dzisiaj", today), ("Wcześniej", earlier)].filter { !$0.1.isEmpty }
  }
}

/// Zgoda na wysyłanie danych do dostawcy modelu (raz na serwer, zapisana na urządzeniu).
enum AgentConsent {
  static func key(_ server: URL?) -> String { "agent.consent.\(server?.host() ?? "demo")" }

  static func given(server: URL?, defaults: UserDefaults = .standard) -> Bool {
    defaults.bool(forKey: key(server))
  }

  static func give(server: URL?, defaults: UserDefaults = .standard) {
    defaults.set(true, forKey: key(server))
  }
}

/// Odnośniki `#KLUCZ` w odpowiedzi agenta (bez kodu): projekt `WEB`, zadanie `WEB-12`, notatka `N-3`.
enum AgentText {
  static let pattern = try! NSRegularExpression(pattern: "(?<![\\p{L}\\p{N}_#/\\[])#([A-Z][A-Z0-9]{1,9}(?:-[0-9]+)?)(?![\\p{L}\\p{N}_-])")

  static func refs(in text: String) -> [ChatRef] {
    let ns = text as NSString
    var seen = Set<String>()
    var out: [ChatRef] = []
    for match in pattern.matches(in: text, range: NSRange(location: 0, length: ns.length)) {
      let key = ns.substring(with: match.range(at: 1))
      guard seen.insert(key).inserted else { continue }
      out.append(ChatRef(type: ChatRefType(key: key), key: key))
    }
    return out
  }

  /// Markdown z odnośnikami jako linkami `apref:` (stuknięcie otwiera obiekt).
  static func decorate(_ text: String) -> String {
    ChatText.decorate(text, mentions: [], refs: refs(in: text))
  }
}

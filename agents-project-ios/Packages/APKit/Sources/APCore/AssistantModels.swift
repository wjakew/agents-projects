public import Foundation

// Agent AI (ADR-029, `packages/shared/src/assistant.ts`): asystent, który robi w aplikacji to samo co osoba,
// w jej imieniu. Modele są tolerancyjne: pole dodane później albo nieznana wartość słownika nie psuje
// dekodowania (starszy i nowszy serwer).

/// Limity rozmowy z agentem (`ASSISTANT_MESSAGE_MAX`).
public enum AssistantLimits {
  public static let message = 8000
  public static let title = 200
}

// MARK: Słowniki

/// Dostawca modelu (`ASSISTANT_PROVIDERS`).
public enum AssistantProvider: String, Sendable, Hashable, Codable, CaseIterable, Identifiable {
  case anthropic, openai, deepseek, compatible

  public var id: String { rawValue }

  public init(from decoder: any Decoder) throws {
    self = AssistantProvider(rawValue: try decoder.singleValueContainer().decode(String.self)) ?? .compatible
  }

  public var label: String {
    switch self {
    case .anthropic: "Claude"
    case .openai: "OpenAI"
    case .deepseek: "DeepSeek"
    case .compatible: "Zgodny z OpenAI"
    }
  }

  /// Firma albo rodzaj serwera (do zgody i ustawień).
  public var hint: String {
    switch self {
    case .anthropic: "Anthropic"
    case .openai: "GPT"
    case .deepseek: "API zgodne z OpenAI"
    case .compatible: "OpenRouter, Ollama, vLLM"
    }
  }

  /// Model domyślny po zmianie dostawcy (pusty: trzeba wybrać).
  public var defaultModel: String {
    switch self {
    case .anthropic: "claude-opus-5-5"
    case .deepseek: "deepseek-chat"
    case .openai, .compatible: ""
    }
  }

  /// Dane wysyłane do firmy zewnętrznej (zgoda): przy własnym serwerze mówimy o serwerze firmy.
  public var isExternal: Bool { self != .compatible }
}

/// Stan przebiegu (`ASSISTANT_RUN_STATUSES`).
public enum AssistantRunStatus: String, Sendable, Hashable, Codable, CaseIterable {
  case queued, running
  case awaitingConfirmation = "awaiting_confirmation"
  case succeeded, failed, cancelled

  public init(from decoder: any Decoder) throws {
    self = AssistantRunStatus(rawValue: try decoder.singleValueContainer().decode(String.self)) ?? .failed
  }

  /// Agent pracuje (w kolejce albo w toku).
  public var isActive: Bool { self == .queued || self == .running }

  public var label: String {
    switch self {
    case .queued: "W kolejce"
    case .running: "Pracuje"
    case .awaitingConfirmation: "Czeka"
    case .succeeded: "OK"
    case .failed: "Błąd"
    case .cancelled: "Przerwano"
    }
  }
}

/// Stan kroku narzędzia.
public enum AssistantToolStatus: String, Sendable, Hashable, Codable {
  case running, ok, error, rejected
  case needsConfirmation = "needs_confirmation"

  public init(from decoder: any Decoder) throws {
    self = AssistantToolStatus(rawValue: try decoder.singleValueContainer().decode(String.self)) ?? .ok
  }
}

/// Etykiety kroków: co agent robi (`ASSISTANT_TOOL_LABELS`).
public enum AssistantTools {
  public static let labels: [String: String] = [
    "list_projects": "Przeglądam projekty", "get_project": "Czytam projekt", "create_project": "Zakładam projekt",
    "update_project": "Zmieniam projekt", "delete_project": "Przenoszę projekt do kosza",
    "search_tasks": "Szukam zadań", "get_task": "Czytam zadanie", "create_task": "Zakładam zadanie",
    "update_task": "Zmieniam zadanie", "delete_task": "Przenoszę zadanie do kosza",
    "search_notes": "Szukam notatek", "get_note": "Czytam notatkę", "add_note": "Tworzę notatkę",
    "update_note": "Zmieniam notatkę", "delete_note": "Przenoszę notatkę do kosza",
    "list_diagrams": "Przeglądam diagramy", "get_diagram": "Czytam diagram", "create_diagram": "Rysuję diagram",
    "edit_diagram": "Zmieniam diagram", "delete_diagram": "Przenoszę diagram do kosza",
    "list_people": "Sprawdzam osoby", "search_people": "Szukam osoby",
    "list_artifacts": "Przeglądam artefakty", "get_artifact": "Czytam artefakt",
    "create_artifact": "Tworzę artefakt", "update_artifact": "Zmieniam artefakt",
    "delete_artifact": "Przenoszę artefakt do kosza",
    "list_comments": "Czytam komentarze", "add_comment": "Piszę komentarz",
    "list_notifications": "Sprawdzam powiadomienia", "mark_notifications_read": "Oznaczam powiadomienia",
    "search": "Szukam", "list_labels": "Sprawdzam etykiety",
    "list_chat_channels": "Przeglądam kanały czatu", "read_chat": "Czytam czat", "read_chat_thread": "Czytam wątek",
    "post_chat_message": "Piszę na czacie", "react_chat_message": "Dodaję reakcję", "attach_file": "Dołączam plik",
  ]

  public static func label(_ tool: String) -> String { labels[tool] ?? tool }
}

// MARK: Stan dla osoby

/// Stan Agenta AI dla zalogowanej osoby (`GET /assistant`).
public struct AssistantStatus: Sendable, Hashable, Codable {
  public var enabled: Bool
  /// Ta osoba może używać karty Agent.
  public var available: Bool
  /// Dlaczego niedostępny (wyłączony, rola, budżet).
  public var reason: String?
  public var name: String
  public var principalId: String?
  public var provider: AssistantProvider
  public var model: String
  public var readOnly: Bool
  public var mentionsEnabled: Bool
  public var limit: Limit

  public struct Limit: Sendable, Hashable, Codable {
    /// 0: bez limitu.
    public var daily: Int
    public var usedToday: Int

    public init(daily: Int = 0, usedToday: Int = 0) {
      self.daily = daily
      self.usedToday = usedToday
    }

    public init(from decoder: any Decoder) throws {
      let c = try decoder.container(keyedBy: CodingKeys.self)
      daily = try c.decodeIfPresent(Int.self, forKey: .daily) ?? 0
      usedToday = try c.decodeIfPresent(Int.self, forKey: .usedToday) ?? 0
    }

    public var reached: Bool { daily > 0 && usedToday >= daily }
  }

  public init(
    enabled: Bool = true, available: Bool = true, reason: String? = nil, name: String = "Agent AI",
    principalId: String? = nil, provider: AssistantProvider = .anthropic, model: String = "",
    readOnly: Bool = false, mentionsEnabled: Bool = true, limit: Limit = Limit()
  ) {
    self.enabled = enabled
    self.available = available
    self.reason = reason
    self.name = name
    self.principalId = principalId
    self.provider = provider
    self.model = model
    self.readOnly = readOnly
    self.mentionsEnabled = mentionsEnabled
    self.limit = limit
  }

  enum CodingKeys: String, CodingKey {
    case enabled, available, reason, name, principalId, provider, model, readOnly, mentionsEnabled, limit
  }

  public init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    enabled = try c.decodeIfPresent(Bool.self, forKey: .enabled) ?? false
    available = try c.decodeIfPresent(Bool.self, forKey: .available) ?? false
    reason = try c.decodeIfPresent(String.self, forKey: .reason)
    name = try c.decodeIfPresent(String.self, forKey: .name) ?? "Agent AI"
    principalId = try c.decodeIfPresent(String.self, forKey: .principalId)
    provider = try c.decodeIfPresent(AssistantProvider.self, forKey: .provider) ?? .anthropic
    model = try c.decodeIfPresent(String.self, forKey: .model) ?? ""
    readOnly = try c.decodeIfPresent(Bool.self, forKey: .readOnly) ?? false
    mentionsEnabled = try c.decodeIfPresent(Bool.self, forKey: .mentionsEnabled) ?? false
    limit = (try? c.decodeIfPresent(Limit.self, forKey: .limit)) ?? Limit()
  }
}

// MARK: Rozmowy

/// Obiekt, z którego otwarto rozmowę (`AssistantContext`).
public struct AssistantContext: Sendable, Hashable, Codable {
  public var type: ChatRefType
  public var key: String

  public init(type: ChatRefType, key: String) {
    self.type = type
    self.key = key
  }
}

/// Obiekt, którego dotyczył krok (`AssistantObjectRef`).
public struct AssistantObjectRef: Sendable, Hashable, Codable {
  public var type: String
  public var key: String
  public var title: String
  public var status: String?

  public init(type: String, key: String, title: String = "", status: String? = nil) {
    self.type = type
    self.key = key
    self.title = title
    self.status = status
  }

  enum CodingKeys: String, CodingKey { case type, key, title, status }

  public init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    type = try c.decodeIfPresent(String.self, forKey: .type) ?? "task"
    key = try c.decode(String.self, forKey: .key)
    title = try c.decodeIfPresent(String.self, forKey: .title) ?? key
    status = try c.decodeIfPresent(String.self, forKey: .status)
  }

  /// Trasa w aplikacji (nieznany typ: brak).
  public var route: Route? { Route(objectType: type, key: key) }
}

/// Krok agenta: wywołanie narzędzia.
public struct AssistantToolStep: Sendable, Hashable, Codable {
  public var callId: String
  public var tool: String
  public var label: String
  public var status: AssistantToolStatus
  /// Krok zmienia dane.
  public var write: Bool
  public var summary: String?
  public var object: AssistantObjectRef?

  public init(
    callId: String, tool: String, label: String? = nil, status: AssistantToolStatus = .running, write: Bool = false,
    summary: String? = nil, object: AssistantObjectRef? = nil
  ) {
    self.callId = callId
    self.tool = tool
    self.label = label ?? AssistantTools.label(tool)
    self.status = status
    self.write = write
    self.summary = summary
    self.object = object
  }
}

/// Prośba o potwierdzenie zmiany.
public struct AssistantConfirmation: Sendable, Hashable, Codable {
  public enum State: String, Sendable, Hashable, Codable {
    case pending, approved, rejected

    public init(from decoder: any Decoder) throws {
      self = State(rawValue: try decoder.singleValueContainer().decode(String.self)) ?? .pending
    }
  }

  public var callId: String
  public var tool: String
  public var title: String
  public var detail: String
  public var status: State

  public init(callId: String, tool: String, title: String, detail: String = "", status: State = .pending) {
    self.callId = callId
    self.tool = tool
    self.title = title
    self.detail = detail
    self.status = status
  }
}

/// Blok wiadomości agenta (`AssistantBlock`). Nieznany typ z nowszego serwera to `.unknown`.
public enum AssistantBlock: Sendable, Hashable, Codable {
  case text(String)
  case tool(AssistantToolStep)
  case confirm(AssistantConfirmation)
  case error(String)
  case unknown(String)

  enum CodingKeys: String, CodingKey {
    case type, text, message, callId, tool, label, status, write, summary, object, title, detail
  }

  public init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    let type = try c.decodeIfPresent(String.self, forKey: .type) ?? ""
    switch type {
    case "text":
      self = .text(try c.decodeIfPresent(String.self, forKey: .text) ?? "")
    case "tool":
      let tool = try c.decodeIfPresent(String.self, forKey: .tool) ?? ""
      self = .tool(
        AssistantToolStep(
          callId: try c.decodeIfPresent(String.self, forKey: .callId) ?? UUID().uuidString, tool: tool,
          label: try c.decodeIfPresent(String.self, forKey: .label),
          status: try c.decodeIfPresent(AssistantToolStatus.self, forKey: .status) ?? .ok,
          write: try c.decodeIfPresent(Bool.self, forKey: .write) ?? false,
          summary: try c.decodeIfPresent(String.self, forKey: .summary),
          object: try? c.decodeIfPresent(AssistantObjectRef.self, forKey: .object)))
    case "confirm":
      self = .confirm(
        AssistantConfirmation(
          callId: try c.decodeIfPresent(String.self, forKey: .callId) ?? "",
          tool: try c.decodeIfPresent(String.self, forKey: .tool) ?? "",
          title: try c.decodeIfPresent(String.self, forKey: .title) ?? "Potwierdź zmianę",
          detail: try c.decodeIfPresent(String.self, forKey: .detail) ?? "",
          status: try c.decodeIfPresent(AssistantConfirmation.State.self, forKey: .status) ?? .pending))
    case "error":
      self = .error(try c.decodeIfPresent(String.self, forKey: .message) ?? "Agent napotkał błąd.")
    default:
      self = .unknown(type)
    }
  }

  public func encode(to encoder: any Encoder) throws {
    var c = encoder.container(keyedBy: CodingKeys.self)
    switch self {
    case .text(let text):
      try c.encode("text", forKey: .type)
      try c.encode(text, forKey: .text)
    case .tool(let step):
      try c.encode("tool", forKey: .type)
      try c.encode(step.callId, forKey: .callId)
      try c.encode(step.tool, forKey: .tool)
      try c.encode(step.label, forKey: .label)
      try c.encode(step.status, forKey: .status)
      try c.encode(step.write, forKey: .write)
      try c.encodeIfPresent(step.summary, forKey: .summary)
      try c.encodeIfPresent(step.object, forKey: .object)
    case .confirm(let confirm):
      try c.encode("confirm", forKey: .type)
      try c.encode(confirm.callId, forKey: .callId)
      try c.encode(confirm.tool, forKey: .tool)
      try c.encode(confirm.title, forKey: .title)
      try c.encode(confirm.detail, forKey: .detail)
      try c.encode(confirm.status, forKey: .status)
    case .error(let message):
      try c.encode("error", forKey: .type)
      try c.encode(message, forKey: .message)
    case .unknown(let type):
      try c.encode(type, forKey: .type)
    }
  }
}

/// Wiadomość w rozmowie (`AssistantMessageDto`).
public struct AssistantMessage: Sendable, Hashable, Codable, Identifiable {
  public enum Role: String, Sendable, Hashable, Codable {
    case user, assistant

    public init(from decoder: any Decoder) throws {
      self = Role(rawValue: try decoder.singleValueContainer().decode(String.self)) ?? .assistant
    }
  }

  public let id: String
  public var role: Role
  public var runId: String?
  public var content: [AssistantBlock]
  public var createdAt: Date

  public init(
    id: String, role: Role, runId: String? = nil, content: [AssistantBlock] = [], createdAt: Date = Date()
  ) {
    self.id = id
    self.role = role
    self.runId = runId
    self.content = content
    self.createdAt = createdAt
  }

  enum CodingKeys: String, CodingKey { case id, role, runId, content, createdAt }

  public init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    id = try c.decode(String.self, forKey: .id)
    role = try c.decodeIfPresent(Role.self, forKey: .role) ?? .assistant
    runId = try c.decodeIfPresent(String.self, forKey: .runId)
    content = try c.decodeIfPresent([AssistantBlock].self, forKey: .content) ?? []
    createdAt = (try? c.decodeIfPresent(Date.self, forKey: .createdAt)) ?? Date()
  }

  /// Cały tekst wiadomości (do podglądu, kopiowania i VoiceOver).
  public var text: String {
    content.compactMap {
      if case .text(let text) = $0 { return text }
      return nil
    }.joined(separator: "\n\n")
  }

  /// Prośba o potwierdzenie, na którą agent czeka.
  public var pendingConfirmation: AssistantConfirmation? {
    for block in content.reversed() {
      if case .confirm(let c) = block, c.status == .pending { return c }
    }
    return nil
  }
}

/// Zużycie przebiegu (`AssistantUsageDto`).
public struct AssistantUsage: Sendable, Hashable, Codable {
  public var inputTokens: Int
  public var cachedTokens: Int
  public var outputTokens: Int
  public var costUsd: Double

  public init(inputTokens: Int = 0, cachedTokens: Int = 0, outputTokens: Int = 0, costUsd: Double = 0) {
    self.inputTokens = inputTokens
    self.cachedTokens = cachedTokens
    self.outputTokens = outputTokens
    self.costUsd = costUsd
  }

  public init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    inputTokens = try c.decodeIfPresent(Int.self, forKey: .inputTokens) ?? 0
    cachedTokens = try c.decodeIfPresent(Int.self, forKey: .cachedTokens) ?? 0
    outputTokens = try c.decodeIfPresent(Int.self, forKey: .outputTokens) ?? 0
    costUsd = try c.decodeIfPresent(Double.self, forKey: .costUsd) ?? 0
  }

  public var tokens: Int { inputTokens + cachedTokens + outputTokens }
}

/// Przebieg agenta: jedna odpowiedź z krokami (`AssistantRunDto`).
public struct AssistantRun: Sendable, Hashable, Codable, Identifiable {
  public enum Trigger: String, Sendable, Hashable, Codable {
    case chat, mention

    public init(from decoder: any Decoder) throws {
      self = Trigger(rawValue: try decoder.singleValueContainer().decode(String.self)) ?? .chat
    }
  }

  public let id: String
  public var trigger: Trigger
  public var status: AssistantRunStatus
  public var conversationId: String?
  public var model: String?
  public var steps: Int
  public var writes: Int
  public var usage: AssistantUsage
  public var latencyMs: Int?
  public var error: String?
  public var createdAt: Date
  public var finishedAt: Date?

  public init(
    id: String, trigger: Trigger = .chat, status: AssistantRunStatus = .queued, conversationId: String? = nil,
    model: String? = nil, steps: Int = 0, writes: Int = 0, usage: AssistantUsage = AssistantUsage(),
    latencyMs: Int? = nil, error: String? = nil, createdAt: Date = Date(), finishedAt: Date? = nil
  ) {
    self.id = id
    self.trigger = trigger
    self.status = status
    self.conversationId = conversationId
    self.model = model
    self.steps = steps
    self.writes = writes
    self.usage = usage
    self.latencyMs = latencyMs
    self.error = error
    self.createdAt = createdAt
    self.finishedAt = finishedAt
  }

  enum CodingKeys: String, CodingKey {
    case id, trigger, status, conversationId, model, steps, writes, usage, latencyMs, error, createdAt, finishedAt
  }

  public init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    id = try c.decode(String.self, forKey: .id)
    trigger = try c.decodeIfPresent(Trigger.self, forKey: .trigger) ?? .chat
    status = try c.decodeIfPresent(AssistantRunStatus.self, forKey: .status) ?? .failed
    conversationId = try c.decodeIfPresent(String.self, forKey: .conversationId)
    model = try c.decodeIfPresent(String.self, forKey: .model)
    steps = try c.decodeIfPresent(Int.self, forKey: .steps) ?? 0
    writes = try c.decodeIfPresent(Int.self, forKey: .writes) ?? 0
    usage = (try? c.decodeIfPresent(AssistantUsage.self, forKey: .usage)) ?? AssistantUsage()
    latencyMs = try c.decodeIfPresent(Int.self, forKey: .latencyMs)
    error = try c.decodeIfPresent(String.self, forKey: .error)
    createdAt = (try? c.decodeIfPresent(Date.self, forKey: .createdAt)) ?? Date()
    finishedAt = try? c.decodeIfPresent(Date.self, forKey: .finishedAt)
  }
}

/// Rozmowa z agentem na liście (`AssistantConversationDto`).
public struct AssistantConversation: Sendable, Hashable, Codable, Identifiable {
  public let id: String
  public var title: String
  public var context: AssistantContext?
  public var source: String
  public var createdAt: Date
  public var updatedAt: Date
  public var archived: Bool
  /// Stan ostatniego przebiegu (np. czeka na potwierdzenie).
  public var lastRunStatus: AssistantRunStatus?

  public init(
    id: String, title: String, context: AssistantContext? = nil, source: String = "app",
    createdAt: Date = Date(), updatedAt: Date = Date(), archived: Bool = false,
    lastRunStatus: AssistantRunStatus? = nil
  ) {
    self.id = id
    self.title = title
    self.context = context
    self.source = source
    self.createdAt = createdAt
    self.updatedAt = updatedAt
    self.archived = archived
    self.lastRunStatus = lastRunStatus
  }

  enum CodingKeys: String, CodingKey {
    case id, title, context, source, createdAt, updatedAt, archived, lastRunStatus
  }

  public init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    id = try c.decode(String.self, forKey: .id)
    title = try c.decodeIfPresent(String.self, forKey: .title) ?? "Rozmowa"
    context = try? c.decodeIfPresent(AssistantContext.self, forKey: .context)
    source = try c.decodeIfPresent(String.self, forKey: .source) ?? "app"
    createdAt = (try? c.decodeIfPresent(Date.self, forKey: .createdAt)) ?? Date()
    updatedAt = (try? c.decodeIfPresent(Date.self, forKey: .updatedAt)) ?? createdAt
    archived = try c.decodeIfPresent(Bool.self, forKey: .archived) ?? false
    lastRunStatus = try c.decodeIfPresent(AssistantRunStatus.self, forKey: .lastRunStatus)
  }
}

/// Rozmowa z wiadomościami (`AssistantConversationDetailDto`).
public struct AssistantConversationDetail: Sendable, Hashable, Decodable {
  public var conversation: AssistantConversation
  public var messages: [AssistantMessage]
  /// Przebieg w toku albo czekający na potwierdzenie (do wznowienia strumienia).
  public var activeRun: AssistantRun?

  public init(conversation: AssistantConversation, messages: [AssistantMessage] = [], activeRun: AssistantRun? = nil) {
    self.conversation = conversation
    self.messages = messages
    self.activeRun = activeRun
  }

  enum CodingKeys: String, CodingKey { case messages, activeRun }

  public init(from decoder: any Decoder) throws {
    conversation = try AssistantConversation(from: decoder)
    let c = try decoder.container(keyedBy: CodingKeys.self)
    messages = try c.decodeIfPresent([AssistantMessage].self, forKey: .messages) ?? []
    activeRun = try? c.decodeIfPresent(AssistantRun.self, forKey: .activeRun)
  }
}

/// Odpowiedź na nową wiadomość (`AssistantStartDto`, 202).
public struct AssistantStart: Sendable, Hashable, Decodable {
  public var conversation: AssistantConversation
  public var message: AssistantMessage
  public var run: AssistantRun

  public init(conversation: AssistantConversation, message: AssistantMessage, run: AssistantRun) {
    self.conversation = conversation
    self.message = message
    self.run = run
  }
}

/// Strona listy rozmów: `before` to id ostatniej, gdy może być więcej.
public struct AssistantConversationPage: Sendable, Hashable {
  public var items: [AssistantConversation]
  public var hasMore: Bool

  public init(items: [AssistantConversation], hasMore: Bool) {
    self.items = items
    self.hasMore = hasMore
  }
}

// MARK: Strumień przebiegu

/// Zdarzenie strumienia przebiegu (`AssistantRunEvent`, SSE `GET /assistant/runs/{id}/stream`).
public enum AssistantRunEvent: Sendable, Hashable {
  case started(runId: String)
  case textDelta(String)
  case toolStarted(AssistantToolStep)
  case toolFinished(callId: String, status: AssistantToolStatus, summary: String, object: AssistantObjectRef?)
  case confirmRequired(AssistantConfirmation)
  case finished(run: AssistantRun, message: AssistantMessage?)
  /// Nieznany typ z nowszego serwera: pomijany.
  case unknown(String)

  private struct Payload: Decodable {
    var type: String
    var runId: String?
    var text: String?
    var callId: String?
    var tool: String?
    var label: String?
    var write: Bool?
    var status: AssistantToolStatus?
    var summary: String?
    var object: AssistantObjectRef?
    var title: String?
    var detail: String?
    var run: AssistantRun?
    var message: AssistantMessage?
  }

  /// Zdarzenie z danych SSE (`data:`); nazwa zdarzenia jest też w polu `type`.
  public static func decode(_ data: Data, decoder: JSONDecoder) throws -> AssistantRunEvent {
    let p = try decoder.decode(Payload.self, from: data)
    switch p.type {
    case "run.started": return .started(runId: p.runId ?? "")
    case "text.delta": return .textDelta(p.text ?? "")
    case "tool.started":
      let tool = p.tool ?? ""
      return .toolStarted(
        AssistantToolStep(
          callId: p.callId ?? "", tool: tool, label: p.label, status: .running, write: p.write ?? false))
    case "tool.finished":
      return .toolFinished(callId: p.callId ?? "", status: p.status ?? .ok, summary: p.summary ?? "", object: p.object)
    case "confirm.required":
      return .confirmRequired(
        AssistantConfirmation(
          callId: p.callId ?? "", tool: p.tool ?? "", title: p.title ?? "Potwierdź zmianę", detail: p.detail ?? ""))
    case "run.finished":
      guard let run = p.run else { return .unknown(p.type) }
      return .finished(run: run, message: p.message)
    default: return .unknown(p.type)
    }
  }
}

/// Odpowiedź agenta w trakcie przebiegu: składa zdarzenia strumienia w bloki jak w zapisanej wiadomości.
public struct AssistantDraft: Sendable, Hashable {
  public var blocks: [AssistantBlock] = []

  public init(blocks: [AssistantBlock] = []) { self.blocks = blocks }

  public var isEmpty: Bool { blocks.isEmpty }

  public mutating func apply(_ event: AssistantRunEvent) {
    switch event {
    case .textDelta(let text):
      if case .text(let previous) = blocks.last {
        blocks[blocks.count - 1] = .text(previous + text)
      } else if !text.isEmpty {
        blocks.append(.text(text))
      }
    case .toolStarted(let step):
      blocks.append(.tool(step))
    case .toolFinished(let callId, let status, let summary, let object):
      for i in blocks.indices.reversed() {
        guard case .tool(var step) = blocks[i], step.callId == callId else { continue }
        step.status = status
        step.summary = summary.isEmpty ? step.summary : summary
        step.object = object ?? step.object
        blocks[i] = .tool(step)
        return
      }
    case .confirmRequired(let confirm):
      blocks.append(.confirm(confirm))
    case .started, .finished, .unknown:
      break
    }
  }
}

// MARK: Administracja

/// Ustawienia Agenta AI (`AssistantSettingsDto`).
public struct AssistantSettings: Sendable, Hashable, Codable {
  public var enabled: Bool
  public var provider: AssistantProvider
  public var model: String
  public var baseUrl: String?
  public var apiKeySet: Bool
  public var apiKeyHint: String?
  public var displayName: String
  public var instructions: String
  public var allowedRoles: [Role]
  public var mentionsEnabled: Bool
  public var answerAgents: Bool
  public var monthlyBudgetUsd: Double
  public var dailyRequestsPerUser: Int
  public var maxSteps: Int
  public var maxWritesPerRun: Int
  public var priceInputUsd: Double
  public var priceOutputUsd: Double
  public var priceCachedUsd: Double
  public var retentionDays: Int
  public var lastTestAt: Date?
  public var lastTestOk: Bool?
  public var lastError: String?
  public var monthCostUsd: Double
  public var principalId: String?
  public var updatedAt: Date?

  public init(
    enabled: Bool = false, provider: AssistantProvider = .anthropic, model: String = "claude-opus-5-5",
    baseUrl: String? = nil, apiKeySet: Bool = false, apiKeyHint: String? = nil, displayName: String = "Agent AI",
    instructions: String = "", allowedRoles: [Role] = [.admin, .member], mentionsEnabled: Bool = true,
    answerAgents: Bool = false, monthlyBudgetUsd: Double = 0, dailyRequestsPerUser: Int = 0, maxSteps: Int = 12,
    maxWritesPerRun: Int = 20, priceInputUsd: Double = 0, priceOutputUsd: Double = 0, priceCachedUsd: Double = 0,
    retentionDays: Int = 90, lastTestAt: Date? = nil, lastTestOk: Bool? = nil, lastError: String? = nil,
    monthCostUsd: Double = 0, principalId: String? = nil, updatedAt: Date? = nil
  ) {
    self.enabled = enabled
    self.provider = provider
    self.model = model
    self.baseUrl = baseUrl
    self.apiKeySet = apiKeySet
    self.apiKeyHint = apiKeyHint
    self.displayName = displayName
    self.instructions = instructions
    self.allowedRoles = allowedRoles
    self.mentionsEnabled = mentionsEnabled
    self.answerAgents = answerAgents
    self.monthlyBudgetUsd = monthlyBudgetUsd
    self.dailyRequestsPerUser = dailyRequestsPerUser
    self.maxSteps = maxSteps
    self.maxWritesPerRun = maxWritesPerRun
    self.priceInputUsd = priceInputUsd
    self.priceOutputUsd = priceOutputUsd
    self.priceCachedUsd = priceCachedUsd
    self.retentionDays = retentionDays
    self.lastTestAt = lastTestAt
    self.lastTestOk = lastTestOk
    self.lastError = lastError
    self.monthCostUsd = monthCostUsd
    self.principalId = principalId
    self.updatedAt = updatedAt
  }

  enum CodingKeys: String, CodingKey {
    case enabled, provider, model, baseUrl, apiKeySet, apiKeyHint, displayName, instructions, allowedRoles
    case mentionsEnabled, answerAgents, monthlyBudgetUsd, dailyRequestsPerUser, maxSteps, maxWritesPerRun
    case priceInputUsd, priceOutputUsd, priceCachedUsd, retentionDays, lastTestAt, lastTestOk, lastError
    case monthCostUsd, principalId, updatedAt
  }

  public init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    let d = AssistantSettings()
    enabled = try c.decodeIfPresent(Bool.self, forKey: .enabled) ?? d.enabled
    provider = try c.decodeIfPresent(AssistantProvider.self, forKey: .provider) ?? d.provider
    model = try c.decodeIfPresent(String.self, forKey: .model) ?? d.model
    baseUrl = try c.decodeIfPresent(String.self, forKey: .baseUrl)
    apiKeySet = try c.decodeIfPresent(Bool.self, forKey: .apiKeySet) ?? false
    apiKeyHint = try c.decodeIfPresent(String.self, forKey: .apiKeyHint)
    displayName = try c.decodeIfPresent(String.self, forKey: .displayName) ?? d.displayName
    instructions = try c.decodeIfPresent(String.self, forKey: .instructions) ?? ""
    allowedRoles = (try? c.decodeIfPresent([Role].self, forKey: .allowedRoles)) ?? d.allowedRoles
    mentionsEnabled = try c.decodeIfPresent(Bool.self, forKey: .mentionsEnabled) ?? d.mentionsEnabled
    answerAgents = try c.decodeIfPresent(Bool.self, forKey: .answerAgents) ?? false
    monthlyBudgetUsd = try c.decodeIfPresent(Double.self, forKey: .monthlyBudgetUsd) ?? 0
    dailyRequestsPerUser = try c.decodeIfPresent(Int.self, forKey: .dailyRequestsPerUser) ?? 0
    maxSteps = try c.decodeIfPresent(Int.self, forKey: .maxSteps) ?? d.maxSteps
    maxWritesPerRun = try c.decodeIfPresent(Int.self, forKey: .maxWritesPerRun) ?? d.maxWritesPerRun
    priceInputUsd = try c.decodeIfPresent(Double.self, forKey: .priceInputUsd) ?? 0
    priceOutputUsd = try c.decodeIfPresent(Double.self, forKey: .priceOutputUsd) ?? 0
    priceCachedUsd = try c.decodeIfPresent(Double.self, forKey: .priceCachedUsd) ?? 0
    retentionDays = try c.decodeIfPresent(Int.self, forKey: .retentionDays) ?? d.retentionDays
    lastTestAt = try? c.decodeIfPresent(Date.self, forKey: .lastTestAt)
    lastTestOk = try c.decodeIfPresent(Bool.self, forKey: .lastTestOk)
    lastError = try c.decodeIfPresent(String.self, forKey: .lastError)
    monthCostUsd = try c.decodeIfPresent(Double.self, forKey: .monthCostUsd) ?? 0
    principalId = try c.decodeIfPresent(String.self, forKey: .principalId)
    updatedAt = try? c.decodeIfPresent(Date.self, forKey: .updatedAt)
  }
}

/// Wynik testu połączenia (`AssistantTestResultDto`).
public struct AssistantTestResult: Sendable, Hashable, Codable {
  public var ok: Bool
  public var model: String
  public var latencyMs: Int
  public var tools: Bool
  public var message: String

  public init(ok: Bool, model: String = "", latencyMs: Int = 0, tools: Bool = false, message: String = "") {
    self.ok = ok
    self.model = model
    self.latencyMs = latencyMs
    self.tools = tools
    self.message = message
  }
}

/// Model z listy dostawcy (`AssistantModelsDto.models`).
public struct AssistantModelInfo: Sendable, Hashable, Codable, Identifiable {
  public var id: String
  public var name: String

  public init(id: String, name: String) {
    self.id = id
    self.name = name
  }
}

/// Zużycie w okresie (`AssistantAdminUsageDto`).
public struct AssistantAdminUsage: Sendable, Hashable, Decodable {
  public struct Totals: Sendable, Hashable, Decodable {
    public var runs = 0
    public var chatRuns = 0
    public var mentionRuns = 0
    public var inputTokens = 0
    public var cachedTokens = 0
    public var outputTokens = 0
    public var costUsd: Double = 0
    public var toolCalls = 0
    public var writes = 0
    public var errors = 0
    public var p95Ms: Int?

    public init() {}

    public var tokens: Int { inputTokens + cachedTokens + outputTokens }
  }

  public struct Day: Sendable, Hashable, Decodable, Identifiable {
    public var day: String
    public var runs: Int
    public var costUsd: Double
    public var tokens: Int
    public var id: String { day }

    public init(day: String, runs: Int = 0, costUsd: Double = 0, tokens: Int = 0) {
      self.day = day
      self.runs = runs
      self.costUsd = costUsd
      self.tokens = tokens
    }
  }

  public struct UserUsage: Sendable, Hashable, Decodable, Identifiable {
    public var user: Principal
    public var runs: Int
    public var costUsd: Double
    public var usedToday: Int
    public var id: String { user.id }

    public init(user: Principal, runs: Int = 0, costUsd: Double = 0, usedToday: Int = 0) {
      self.user = user
      self.runs = runs
      self.costUsd = costUsd
      self.usedToday = usedToday
    }
  }

  public struct ToolUsage: Sendable, Hashable, Decodable, Identifiable {
    public var tool: String
    public var calls: Int
    public var errors: Int
    public var id: String { tool }

    public init(tool: String, calls: Int = 0, errors: Int = 0) {
      self.tool = tool
      self.calls = calls
      self.errors = errors
    }
  }

  public var days: Int
  public var totals: Totals
  public var monthCostUsd: Double
  public var monthlyBudgetUsd: Double
  public var daily: [Day]
  public var users: [UserUsage]
  public var tools: [ToolUsage]

  public init(
    days: Int = 30, totals: Totals = Totals(), monthCostUsd: Double = 0, monthlyBudgetUsd: Double = 0,
    daily: [Day] = [], users: [UserUsage] = [], tools: [ToolUsage] = []
  ) {
    self.days = days
    self.totals = totals
    self.monthCostUsd = monthCostUsd
    self.monthlyBudgetUsd = monthlyBudgetUsd
    self.daily = daily
    self.users = users
    self.tools = tools
  }

  enum CodingKeys: String, CodingKey { case days, totals, monthCostUsd, monthlyBudgetUsd, daily, users, tools }

  public init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    days = try c.decodeIfPresent(Int.self, forKey: .days) ?? 30
    totals = (try? c.decodeIfPresent(Totals.self, forKey: .totals)) ?? Totals()
    monthCostUsd = try c.decodeIfPresent(Double.self, forKey: .monthCostUsd) ?? 0
    monthlyBudgetUsd = try c.decodeIfPresent(Double.self, forKey: .monthlyBudgetUsd) ?? 0
    daily = (try? c.decodeIfPresent([Day].self, forKey: .daily)) ?? []
    users = (try? c.decodeIfPresent([UserUsage].self, forKey: .users)) ?? []
    tools = (try? c.decodeIfPresent([ToolUsage].self, forKey: .tools)) ?? []
  }
}

/// Przebieg w dzienniku administratora (`AssistantAdminRunDto` / `AssistantAdminRunDetailDto`).
public struct AssistantAdminRun: Sendable, Hashable, Decodable, Identifiable {
  public struct ToolCall: Sendable, Hashable, Decodable, Identifiable {
    public var tool: String
    public var status: String
    public var summary: String
    public var write: Bool
    /// Argumenty tylko przy wzmiankach (publicznych); w prywatnych rozmowach brak.
    public var args: JSONValue?
    public var durationMs: Int?
    public var createdAt: Date
    public var id: String { "\(tool)-\(createdAt.timeIntervalSince1970)" }

    public init(
      tool: String, status: String = "ok", summary: String = "", write: Bool = false, args: JSONValue? = nil,
      durationMs: Int? = nil, createdAt: Date = Date()
    ) {
      self.tool = tool
      self.status = status
      self.summary = summary
      self.write = write
      self.args = args
      self.durationMs = durationMs
      self.createdAt = createdAt
    }

    enum CodingKeys: String, CodingKey { case tool, status, summary, write, args, durationMs, createdAt }

    public init(from decoder: any Decoder) throws {
      let c = try decoder.container(keyedBy: CodingKeys.self)
      tool = try c.decodeIfPresent(String.self, forKey: .tool) ?? ""
      status = try c.decodeIfPresent(String.self, forKey: .status) ?? "ok"
      summary = try c.decodeIfPresent(String.self, forKey: .summary) ?? ""
      write = try c.decodeIfPresent(Bool.self, forKey: .write) ?? false
      args = try? c.decodeIfPresent(JSONValue.self, forKey: .args)
      durationMs = try c.decodeIfPresent(Int.self, forKey: .durationMs)
      createdAt = (try? c.decodeIfPresent(Date.self, forKey: .createdAt)) ?? Date()
    }
  }

  public var run: AssistantRun
  public var requestedBy: Principal?
  /// Gdzie: tytuł rozmowy albo obiekt wzmianki.
  public var location: String
  public var objectType: String?
  public var objectKey: String?
  /// Tylko w szczegółach.
  public var toolCalls: [ToolCall]
  /// Treść odpowiedzi tylko przy wzmiankach.
  public var reply: String?

  public var id: String { run.id }

  public init(
    run: AssistantRun, requestedBy: Principal? = nil, location: String = "", objectType: String? = nil,
    objectKey: String? = nil, toolCalls: [ToolCall] = [], reply: String? = nil
  ) {
    self.run = run
    self.requestedBy = requestedBy
    self.location = location
    self.objectType = objectType
    self.objectKey = objectKey
    self.toolCalls = toolCalls
    self.reply = reply
  }

  enum CodingKeys: String, CodingKey { case requestedBy, location = "where", objectType, objectKey, toolCalls, reply }

  public init(from decoder: any Decoder) throws {
    run = try AssistantRun(from: decoder)
    let c = try decoder.container(keyedBy: CodingKeys.self)
    requestedBy = try? c.decodeIfPresent(Principal.self, forKey: .requestedBy)
    location = try c.decodeIfPresent(String.self, forKey: .location) ?? ""
    objectType = try c.decodeIfPresent(String.self, forKey: .objectType)
    objectKey = try c.decodeIfPresent(String.self, forKey: .objectKey)
    toolCalls = (try? c.decodeIfPresent([ToolCall].self, forKey: .toolCalls)) ?? []
    reply = try c.decodeIfPresent(String.self, forKey: .reply)
  }
}

/// Filtr dziennika zapytań administratora.
public struct AssistantRunFilter: Sendable, Hashable {
  public var status: AssistantRunStatus?
  public var trigger: AssistantRun.Trigger?
  public var errorsOnly: Bool

  public init(status: AssistantRunStatus? = nil, trigger: AssistantRun.Trigger? = nil, errorsOnly: Bool = false) {
    self.status = status
    self.trigger = trigger
    self.errorsOnly = errorsOnly
  }
}

extension ChangeEvent {
  /// Zmiana zrobiona przez Agenta AI na prośbę osoby (`data.via = assistant`, `data.onBehalfOf`): jej id.
  public var onBehalfOf: String? {
    guard case .string("assistant")? = data?["via"], case .string(let id)? = data?["onBehalfOf"] else { return nil }
    return id
  }
}

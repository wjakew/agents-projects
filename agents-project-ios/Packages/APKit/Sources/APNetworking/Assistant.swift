public import APCore
import Foundation
import HTTPTypes
import OpenAPIRuntime

// Agent AI (ADR-029): `/assistant/*` dla każdej osoby i `/admin/assistant/*` dla administratora. Serwer
// sprawdza rolę, limit i budżet; odmowa wraca jako `APIProblem` z polskim komunikatem (403 wyłączony albo
// rola, 409 agent jeszcze pracuje, 429 dzienny limit). Starszy serwer bez agenta odpowiada 404.

extension APIClient {
  // MARK: Osoba

  /// Stan agenta dla zalogowanej osoby; `nil`, gdy serwer nie zna agenta (starsza wersja).
  public func assistantStatus() async throws -> AssistantStatus? {
    do {
      return try json(AssistantStatus.self, try await send(.get, "/assistant").data)
    } catch let error where APIProblem.from(error)?.status == 404 {
      return nil
    }
  }

  /// Strona rozmów od najnowszej; `before` to id ostatniej z poprzedniej strony.
  public func assistantConversations(
    query text: String? = nil, before: String? = nil, limit: Int = 30
  ) async throws -> AssistantConversationPage {
    let limit = min(max(limit, 1), 100)
    var query = [URLQueryItem(name: "limit", value: "\(limit)")]
    if let text = text?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty {
      query.append(URLQueryItem(name: "q", value: text))
    }
    if let before { query.append(URLQueryItem(name: "before", value: before)) }
    let items = try json([AssistantConversation].self, try await send(.get, "/assistant/conversations", query: query).data)
    return AssistantConversationPage(items: items, hasMore: items.count >= limit)
  }

  /// Nowa rozmowa od pierwszej wiadomości (opcjonalnie z obiektem, z którego ją otwarto).
  public func startAssistantConversation(
    message: String, context: AssistantContext? = nil
  ) async throws -> AssistantStart {
    struct Input: Encodable {
      let message: String
      let context: AssistantContext?
    }
    let body = try Self.encode(Input(message: Self.trimmed(message), context: context))
    return try json(AssistantStart.self, try await send(.post, "/assistant/conversations", body: body).data)
  }

  public func assistantConversation(_ id: String) async throws -> AssistantConversationDetail {
    try json(AssistantConversationDetail.self, try await send(.get, "/assistant/conversations/\(Self.enc(id))").data)
  }

  /// Zmiana nazwy albo archiwizacja rozmowy.
  public func updateAssistantConversation(
    _ id: String, title: String? = nil, archived: Bool? = nil
  ) async throws -> AssistantConversation {
    struct Input: Encodable {
      let title: String?
      let archived: Bool?
    }
    let body = try Self.encode(Input(title: title.map(Self.trimmed), archived: archived))
    return try json(
      AssistantConversation.self, try await send(.patch, "/assistant/conversations/\(Self.enc(id))", body: body).data)
  }

  public func deleteAssistantConversation(_ id: String) async throws {
    _ = try await send(.delete, "/assistant/conversations/\(Self.enc(id))")
  }

  /// Kolejna wiadomość w rozmowie; 409, gdy agent jeszcze odpowiada na poprzednią.
  public func sendAssistantMessage(_ conversationId: String, message: String) async throws -> AssistantStart {
    let body = try Self.encode(["message": Self.trimmed(message)])
    return try json(
      AssistantStart.self,
      try await send(.post, "/assistant/conversations/\(Self.enc(conversationId))/messages", body: body).data)
  }

  public func assistantRun(_ id: String) async throws -> AssistantRun {
    try json(AssistantRun.self, try await send(.get, "/assistant/runs/\(Self.enc(id))").data)
  }

  /// Decyzja o zmianie, na którą agent czeka; przebieg wraca do kolejki.
  public func confirmAssistantRun(_ id: String, callId: String, approve: Bool) async throws -> AssistantRun {
    struct Input: Encodable {
      let callId: String
      let approve: Bool
    }
    let body = try Self.encode(Input(callId: callId, approve: approve))
    return try json(AssistantRun.self, try await send(.post, "/assistant/runs/\(Self.enc(id))/confirm", body: body).data)
  }

  public func cancelAssistantRun(_ id: String) async throws -> AssistantRun {
    try json(AssistantRun.self, try await send(.post, "/assistant/runs/\(Self.enc(id))/cancel").data)
  }

  /// Postęp przebiegu na żywo (SSE). Kończy się po `run.finished` (serwer zamyka połączenie). `after` to
  /// numer ostatniego odebranego zdarzenia (wznowienie po zerwaniu); bez niego serwer zaczyna od ostatniego
  /// odcinka przebiegu (po ostatnim potwierdzeniu). Każde zdarzenie wraca z numerem do wznowienia.
  public func assistantRunStream(
    _ id: String, after: Int? = nil, silence: Duration = .seconds(45)
  ) -> AsyncThrowingStream<(index: Int?, event: AssistantRunEvent), any Error> {
    AsyncThrowingStream { continuation in
      let task = Task {
        do {
          var query: [URLQueryItem] = []
          if let after { query.append(URLQueryItem(name: "after", value: "\(after)")) }
          let body = try await open(.get, "/assistant/runs/\(Self.enc(id))/stream", query: query)
          try await Self.readRunEvents(body, silence: silence) { continuation.yield($0) }
          continuation.finish()
        } catch {
          continuation.finish(throwing: error)
        }
      }
      continuation.onTermination = { _ in task.cancel() }
    }
  }

  static func readRunEvents(
    _ body: HTTPBody, silence: Duration,
    yield: @Sendable @escaping ((index: Int?, event: AssistantRunEvent)) -> Void
  ) async throws {
    let watchdog = Watchdog(limit: silence)
    try await withThrowingTaskGroup(of: Void.self) { group in
      group.addTask {
        var parser = ServerSentEventParser()
        for try await chunk in body {
          await watchdog.touch()
          for event in parser.feed(chunk) {
            guard !event.data.isEmpty else { continue }
            let decoded = try AssistantRunEvent.decode(Data(event.data.utf8), decoder: Convert.streamDecoder)
            if case .unknown = decoded { continue }
            yield((event.id.flatMap(Int.init), decoded))
          }
        }
      }
      group.addTask { try await watchdog.run() }
      try await group.next()
      group.cancelAll()
    }
  }

  /// Żądanie z odpowiedzią czytaną w kawałkach (SSE) przez te same pośredniki co `send` (sesja i DPoP).
  func open(_ method: HTTPRequest.Method, _ path: String, query: [URLQueryItem] = []) async throws -> HTTPBody {
    var components = URLComponents()
    components.percentEncodedPath = path
    components.queryItems = query.isEmpty ? nil : query
    var request = HTTPRequest(method: method, scheme: nil, authority: nil, path: components.string ?? path)
    request.headerFields[.accept] = "text/event-stream"
    let operation = "\(method.rawValue) \(path)"
    let transport = self.transport
    var next: @Sendable (HTTPRequest, HTTPBody?, URL) async throws -> (HTTPResponse, HTTPBody?) = {
      try await transport.send($0, body: $1, baseURL: $2, operationID: operation)
    }
    for middleware in middlewares.reversed() {
      let inner = next
      next = { try await middleware.intercept($0, body: $1, baseURL: $2, operationID: operation, next: inner) }
    }
    let (response, body) = try await next(request, nil, apiURL)
    guard response.status.code == 200, let body else {
      throw APIProblem(
        type: "about:blank", title: "Nie udało się połączyć z agentem.", status: response.status.code)
    }
    return body
  }

  static func trimmed(_ text: String) -> String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

  // MARK: Administracja

  public func assistantSettings() async throws -> AssistantSettings {
    try json(AssistantSettings.self, try await send(.get, "/admin/assistant/settings").data)
  }

  /// Zapis całych ustawień. `apiKey` tylko przy zmianie klucza (wysyłany raz, nie wraca w odpowiedzi);
  /// `clearApiKey` usuwa zapisany klucz.
  public func updateAssistantSettings(
    _ s: AssistantSettings, apiKey: String? = nil, clearApiKey: Bool = false
  ) async throws -> AssistantSettings {
    let body = try Self.encode(AssistantSettingsInput(s, apiKey: apiKey, clearApiKey: clearApiKey))
    return try json(AssistantSettings.self, try await send(.put, "/admin/assistant/settings", body: body).data)
  }

  /// Test połączenia: zapisane ustawienia albo dane z formularza przed zapisem.
  public func testAssistantConnection(_ connection: AssistantConnection? = nil) async throws -> AssistantTestResult {
    let body = try connection.map { try Self.encode($0) }
    return try json(AssistantTestResult.self, try await send(.post, "/admin/assistant/test", body: body).data)
  }

  public func assistantModels(_ connection: AssistantConnection? = nil) async throws -> [AssistantModelInfo] {
    struct Output: Decodable { let models: [AssistantModelInfo] }
    let body = try connection.map { try Self.encode($0) }
    return try json(Output.self, try await send(.post, "/admin/assistant/models", body: body).data).models
  }

  public func assistantUsage(days: Int = 30) async throws -> AssistantAdminUsage {
    let query = [URLQueryItem(name: "days", value: "\(min(max(days, 1), 366))")]
    return try json(AssistantAdminUsage.self, try await send(.get, "/admin/assistant/usage", query: query).data)
  }

  public func assistantAdminRuns(
    _ filter: AssistantRunFilter = AssistantRunFilter(), before: String? = nil, limit: Int = 50
  ) async throws -> [AssistantAdminRun] {
    var query = [URLQueryItem(name: "limit", value: "\(min(max(limit, 1), 100))")]
    if let before { query.append(URLQueryItem(name: "before", value: before)) }
    if let status = filter.status { query.append(URLQueryItem(name: "status", value: status.rawValue)) }
    if let trigger = filter.trigger { query.append(URLQueryItem(name: "trigger", value: trigger.rawValue)) }
    if filter.errorsOnly { query.append(URLQueryItem(name: "errors", value: "true")) }
    return try json([AssistantAdminRun].self, try await send(.get, "/admin/assistant/runs", query: query).data)
  }

  public func assistantAdminRun(_ id: String) async throws -> AssistantAdminRun {
    try json(AssistantAdminRun.self, try await send(.get, "/admin/assistant/runs/\(Self.enc(id))").data)
  }
}

/// Dane połączenia do testu i listy modeli przed zapisem.
public struct AssistantConnection: Sendable, Hashable, Encodable {
  public var provider: AssistantProvider
  public var model: String
  /// Pusty: adres domyślny dostawcy.
  public var baseUrl: String?
  /// Nowy klucz; brak: zapisany.
  public var apiKey: String?

  public init(provider: AssistantProvider, model: String, baseUrl: String? = nil, apiKey: String? = nil) {
    self.provider = provider
    self.model = model
    self.baseUrl = baseUrl
    self.apiKey = apiKey
  }

  public func encode(to encoder: any Encoder) throws {
    var c = encoder.container(keyedBy: AssistantSettingsInput.CodingKeys.self)
    try c.encode(provider, forKey: .provider)
    // Model jest wymagany; przy liście modeli przed wyborem wystarczy dowolna niepusta nazwa.
    try c.encode(model.isEmpty ? "-" : model, forKey: .model)
    try c.encode(baseUrl ?? "", forKey: .baseUrl)
    if let apiKey, !apiKey.isEmpty { try c.encode(apiKey, forKey: .apiKey) }
  }
}

/// Treść `PUT /admin/assistant/settings` (`updateAssistantSettingsSchema`).
struct AssistantSettingsInput: Encodable {
  let s: AssistantSettings
  let apiKey: String?
  let clearApiKey: Bool

  init(_ s: AssistantSettings, apiKey: String?, clearApiKey: Bool) {
    self.s = s
    self.apiKey = apiKey?.trimmingCharacters(in: .whitespacesAndNewlines)
    self.clearApiKey = clearApiKey
  }

  enum CodingKeys: String, CodingKey {
    case provider, model, baseUrl, apiKey, enabled, displayName, instructions, allowedRoles, mentionsEnabled
    case answerAgents, monthlyBudgetUsd, dailyRequestsPerUser, maxSteps, maxWritesPerRun, priceInputUsd
    case priceOutputUsd, priceCachedUsd, retentionDays, clearApiKey
  }

  func encode(to encoder: any Encoder) throws {
    var c = encoder.container(keyedBy: CodingKeys.self)
    try c.encode(s.provider, forKey: .provider)
    try c.encode(s.model.trimmingCharacters(in: .whitespacesAndNewlines), forKey: .model)
    try c.encode(s.baseUrl?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "", forKey: .baseUrl)
    if let apiKey, !apiKey.isEmpty { try c.encode(apiKey, forKey: .apiKey) }
    try c.encode(s.enabled, forKey: .enabled)
    try c.encode(s.displayName.trimmingCharacters(in: .whitespacesAndNewlines), forKey: .displayName)
    try c.encode(s.instructions, forKey: .instructions)
    try c.encode(s.allowedRoles, forKey: .allowedRoles)
    try c.encode(s.mentionsEnabled, forKey: .mentionsEnabled)
    try c.encode(s.answerAgents, forKey: .answerAgents)
    try c.encode(s.monthlyBudgetUsd, forKey: .monthlyBudgetUsd)
    try c.encode(s.dailyRequestsPerUser, forKey: .dailyRequestsPerUser)
    try c.encode(s.maxSteps, forKey: .maxSteps)
    try c.encode(s.maxWritesPerRun, forKey: .maxWritesPerRun)
    try c.encode(s.priceInputUsd, forKey: .priceInputUsd)
    try c.encode(s.priceOutputUsd, forKey: .priceOutputUsd)
    try c.encode(s.priceCachedUsd, forKey: .priceCachedUsd)
    try c.encode(s.retentionDays, forKey: .retentionDays)
    if clearApiKey { try c.encode(true, forKey: .clearApiKey) }
  }
}

extension APIClient {
  /// Wszyscy aktywni ludzie i agenci (`GET /principals`): nazwy do dopisku „na prośbę” w Aktywności.
  public func principals() async throws -> [Principal] {
    try json([Principal].self, try await send(.get, "/principals").data)
  }
}

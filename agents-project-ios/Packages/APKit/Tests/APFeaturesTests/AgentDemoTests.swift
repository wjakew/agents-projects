import APCore
import APNetworking
import Foundation
import Testing

@testable import APFeatures

/// Agent AI w trybie pokazowym przez prawdziwy klient API: rozmowa, strumień przebiegu, potwierdzenie
/// i panel administratora. To też scenariusz dla recenzenta App Store.
extension DemoServerSuite {
  @Suite("Agent AI: tryb pokazowy", .serialized)
  struct AgentDemoTests {
    let api: APIClient

    init() {
      DemoMode.server = DemoServer(scale: .small)
      api = DemoMode.client()
    }

    /// Zdarzenia przebiegu do `run.finished`.
    func events(_ run: String, after: Int? = nil) async throws -> [(index: Int?, event: AssistantRunEvent)] {
      var out: [(index: Int?, event: AssistantRunEvent)] = []
      for try await item in api.assistantRunStream(run, after: after, silence: .seconds(5)) {
        out.append(item)
        if case .finished = item.event { break }
      }
      return out
    }

    @Test func statusILista() async throws {
      let status = try #require(try await api.assistantStatus())
      #expect(status.available)
      #expect(status.name == "Agent AI")
      let page = try await api.assistantConversations()
      #expect(page.items.count == 3)
      #expect(try await api.assistantConversations(query: "sprint").items.count == 1)
      #expect(try await api.searchPrincipals("agent", limit: 10).contains { $0.name == "Agent AI" })
    }

    @Test func rozmowaZeStrumieniem() async throws {
      let start = try await api.startAssistantConversation(
        message: "Co jest najpilniejsze?", context: AssistantContext(type: .project, key: "WEB"))
      #expect(start.run.status == .queued)
      var draft = AssistantDraft()
      let items = try await events(start.run.id)
      for item in items { draft.apply(item.event) }
      #expect(items.compactMap(\.index) == Array(0..<items.count))
      guard case .finished(let run, let message) = items.last?.event else {
        Issue.record("Strumień powinien skończyć się run.finished")
        return
      }
      #expect(run.status == .succeeded)
      #expect(message?.text.contains("Najpilniejsze") == true)
      #expect(draft.blocks.count == 3)
      let detail = try await api.assistantConversation(start.conversation.id)
      #expect(detail.messages.count == 2)
      #expect(detail.activeRun == nil)
      #expect(detail.conversation.context?.key == "WEB")

      // Wznowienie po zerwaniu: tylko zdarzenia po ostatnim odebranym.
      let resumed = try await events(start.run.id, after: 3)
      #expect(resumed.first?.index == 4)
    }

    @Test func potwierdzenieUsunięcia() async throws {
      let start = try await api.startAssistantConversation(message: "Posprzątaj stare zadania w Gotowe")
      let first = try await events(start.run.id)
      let confirm = first.compactMap { item -> AssistantConfirmation? in
        if case .confirmRequired(let c) = item.event { c } else { nil }
      }.first
      let pending = try #require(confirm)
      #expect(pending.tool == "delete_task")
      guard case .finished(let paused, _) = first.last?.event else {
        Issue.record("Odcinek kończy się run.finished")
        return
      }
      #expect(paused.status == .awaitingConfirmation)

      // Kolejna wiadomość, gdy agent czeka: 409.
      await #expect(throws: APIProblem.self) {
        _ = try await api.sendAssistantMessage(start.conversation.id, message: "A jednak?")
      }

      let decided = try await api.confirmAssistantRun(start.run.id, callId: pending.callId, approve: true)
      #expect(decided.status == .running)
      let rest = try await events(start.run.id)
      #expect(!rest.contains { if case .confirmRequired = $0.event { true } else { false } })
      guard case .finished(let done, let message) = rest.last?.event else {
        Issue.record("Po decyzji strumień kończy przebieg")
        return
      }
      #expect(done.status == .succeeded)
      #expect(done.writes == 3)
      #expect(message?.text.contains("przeniosłem 3 zadania") == true)
      #expect(message?.pendingConfirmation == nil)
    }

    @Test func zmianyRozmowy() async throws {
      let id = try #require(try await api.assistantConversations().items.first?.id)
      let renamed = try await api.updateAssistantConversation(id, title: "Nowy tytuł", archived: nil)
      #expect(renamed.title == "Nowy tytuł")
      _ = try await api.updateAssistantConversation(id, title: nil, archived: true)
      #expect(try await api.assistantConversations().items.count == 2)
      try await api.deleteAssistantConversation(id)
      await #expect(throws: APIProblem.self) { _ = try await api.assistantConversation(id) }
    }

    @Test func panelAdministratora() async throws {
      var settings = try await api.assistantSettings()
      #expect(settings.provider == .anthropic)
      #expect(settings.apiKeySet)
      settings.dailyRequestsPerUser = 50
      let saved = try await api.updateAssistantSettings(settings, apiKey: "sk-test-1234", clearApiKey: false)
      #expect(saved.dailyRequestsPerUser == 50)
      #expect(saved.apiKeyHint == "1234")
      #expect(try await api.testAssistantConnection().ok)
      #expect(try await api.assistantModels().count == 3)
      let usage = try await api.assistantUsage(days: 7)
      #expect(usage.daily.count == 7)
      #expect(usage.totals.runs > 0)
      let runs = try await api.assistantAdminRuns()
      #expect(runs.count == 4)
      #expect(try await api.assistantAdminRuns(AssistantRunFilter(errorsOnly: true)).count == 1)
      let detail = try await api.assistantAdminRun(runs[0].id)
      #expect(detail.toolCalls.count == 2)
      #expect(detail.reply != nil)
    }
  }
}

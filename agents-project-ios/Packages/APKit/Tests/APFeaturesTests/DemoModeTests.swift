import APCore
import APNetworking
import Foundation
import Testing

@testable import APFeatures

/// Dane trybu pokazowego (`-APDemo`) przechodzą przez prawdziwy klient API: wygenerowany kod sprawdza
/// kształt odpowiedzi z kontraktem, a modele aplikacji je dekodują. Błąd tutaj to pusty ekran w demo.
/// Zestawy na wspólnym `DemoMode.server`: każdy podmienia go w `init`, więc biegną po kolei, nie równolegle.
@Suite("Serwer pokazowy", .serialized)
enum DemoServerSuite {}

extension DemoServerSuite {
  @Suite("Tryb pokazowy", .serialized)
  struct DemoModeTests {
    let api: APIClient

    init() {
      DemoMode.server = DemoServer(scale: .small)
      api = DemoMode.client()
    }

    @Test func synchronizacjaIStart() async throws {
      let b = try await api.bootstrap()
      #expect(b.me.role == .admin)
      #expect(b.pendingProposals == 4)
      let tasks = try await api.tasks(assignee: nil, project: nil)
      #expect(tasks.count == DemoScale.small.tasks + 2)
      #expect(try await api.projects().count == 4)
      #expect(try await api.task(DemoSeed.featuredTask)?.key == DemoSeed.featuredTask)
      #expect(try await api.events(after: 0, limit: 200).items.count > 10)
      #expect(try await api.notifications(unreadOnly: true, limit: 1).unread == 3)
      #expect(try await api.pendingProposals() == 4)
      #expect(try await api.me().name == "Anna Kowalska")
      #expect(!(try await api.search("strony", limit: 30)).isEmpty)
      #expect(!(try await api.searchPrincipals("an", limit: 20)).isEmpty)
    }

    @Test func strumieńZgłaszaGotowość() async throws {
      for try await message in api.stream(after: 0, silence: .seconds(5)) {
        #expect(message == .ready(cursor: 38))
        break
      }
    }

    @Test func ekranyPracy() async throws {
      let dashboard = try await api.dashboard()
      #expect(!dashboard.tasks.isEmpty)
      _ = try await api.heatmap(weeks: 12)
      let detail = try await api.taskDetail(DemoSeed.featuredTask)
      #expect(detail.subtaskList.count == 2)
      #expect(try await api.comments(task: DemoSeed.featuredTask).count == 3)
      #expect(!(try await api.revisions(.task, key: DemoSeed.featuredTask)).isEmpty)
      #expect(!(try await api.labels()).isEmpty)
      #expect(!(try await api.savedFilters()).isEmpty)
      #expect(!(try await api.projectAttachments("WEB")).isEmpty)
      #expect(try await api.proposals(.pending).count == 4)
      #expect(try await api.proposals(.all).count == 6)
      _ = try await api.proposalPreview(DemoSeed.uuid(903), dark: false)
      #expect(!(try await api.activity()).isEmpty)
      #expect(!(try await api.trash()).isEmpty)
    }

    @Test func treści() async throws {
      #expect(try await api.noteList().count == 6)
      #expect(try await api.note("N-1").title == "Plan wdrożenia strony")
      #expect(try await api.diagramList().count == 1)
      #expect(try await api.diagram("D-1").doc.nodes.count == 10)
      #expect(try await api.artifactList().count == 2)
      _ = try await api.artifact("A-1")
      #expect(!(try await api.artifactHTML("A-1")).html.isEmpty)
    }

    @Test func kontoIAdministracja() async throws {
      _ = try await api.accountSettings()
      #expect(try await api.myDevices().count == 2)
      #expect(try await api.currentDevice() != nil)
      #expect(try await api.users().count == 6)
      #expect(try await api.invitations().count == 2)
      let agents = try await api.agents()
      #expect(agents.count == 3)
      let id = agents[0].id
      _ = try await api.agent(id)
      _ = try await api.agentUsage(id, range: AgentUsageRange.allCases[0])
      _ = try await api.agentAudit(id)
      _ = try await api.agentPermissions(id, check: (.tasks, .update))
      #expect(!(try await api.agentEvents(id)).isEmpty)
      let hooks = try await api.agentWebhooks(id)
      #expect(hooks.count == 2)
      #expect(!(try await api.agentWebhookDeliveries(hooks[0].id)).isEmpty)
      #expect(try await api.appKeys().count == 3)
      _ = try await api.mobileAdminSettings()
      #expect(!(try await api.mobileAdminDevices()).isEmpty)
      _ = try await api.mailAdminOverview()
      _ = try await api.mailAdminSettings()
      _ = try await api.mailAdminDns()
      #expect(!(try await api.mailAdminDeliveries()).items.isEmpty)
      #expect(!(try await api.mailAdminSuppressions()).isEmpty)
      #expect(!(try await api.mailAdminTemplates()).templates.isEmpty)
      _ = try await api.mailAdminPolicy()
    }

    @Test func zapisyZmieniająDane() async throws {
      try await api.perform(.setTaskStatus(task: "WEB-2", status: .done), idempotencyKey: "a")
      #expect(try await api.task("WEB-2")?.status == .done)
      let me = DemoSeed.me.id
      try await api.perform(.assignTask(task: "WEB-2", assigneeId: me), idempotencyKey: "b")
      #expect(try await api.task("WEB-2")?.assignee?.id == me)
      try await api.perform(.addComment(task: "WEB-2", body: "Gotowe"), idempotencyKey: "c")
      #expect(try await api.comments(task: "WEB-2").count == 1)
      _ = try await api.acceptProposal(DemoSeed.uuid(901))
      #expect(try await api.pendingProposals() == 3)
      #expect(try await api.markNotificationsRead(all: true) == 0)
      if case .saved(let created) = try await api.createTask(NewTask(title: "Nowe", projectKey: "MOB")) {
        #expect(created.task.key.hasPrefix("MOB-"))
      } else {
        Issue.record("oczekiwano zapisanego zadania")
      }
    }

    @Test func dużyZestaw() async throws {
      DemoMode.server = DemoServer(scale: .large)
      let tasks = try await api.tasks(assignee: nil, project: nil)
      #expect(tasks.count == 1002)
      #expect(tasks.filter { $0.project?.key == "WEB" && $0.parent == nil }.count == 300)
      #expect(try await api.diagram("D-2").doc.nodes.count == 160)
      #expect(DemoScale.parse("large") == .large)
      #expect(DemoScale.parse("200").tasks == 200)
      #expect(DemoScale.parse(nil) == .small)
    }
  }
}

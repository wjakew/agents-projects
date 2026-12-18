import APCore
import Foundation
import Testing

@testable import APWidgetData

@Suite("Konfiguracje i treść widgetów")
struct WidgetContentTests {
  let me = Principal(id: "u1", name: "Anna Nowak", avatarColor: "#0c66e4")
  let agent = Principal(id: "a1", name: "Hermes", avatarColor: "#6e5dc6", kind: .agent)
  let today = "2026-12-15"

  func task(
    _ key: String, _ status: TaskStatus = .todo, due: String? = nil, assignee: Principal? = nil,
    priority: TaskPriority = .medium
  ) -> TaskItem {
    TaskItem(id: key, key: key, title: "Zadanie \(key)", status: status, priority: priority, assignee: assignee, dueDate: due)
  }

  @Test func projektLiczyStatusyIZalegleAListaZUstawien() {
    let tasks = [
      task("W-1", .done), task("W-2", .done, due: "2026-12-01"),
      task("W-3", .inProgress, due: "2026-12-14", assignee: me), task("W-4", .inProgress, assignee: agent),
      task("W-5", .inReview, due: "2026-12-20"), task("W-6", .todo, due: "2026-12-10"),
    ]
    var preset = WidgetPreset(kind: .project, project: "W")
    let content = ProjectContent(key: "W", name: "Strona", tasks: tasks, preset: preset, me: "u1", today: today)
    #expect(content.stats.total == 6)
    #expect(content.stats.done == 2)
    #expect(content.stats.inProgress == 2)
    #expect(content.stats.inReview == 1)
    // Zaległe: tylko niezakończone po terminie (W-3, W-6), nie gotowe W-2.
    #expect(content.stats.overdue == 2)
    #expect(content.stats.percent == 33)
    // W toku: najpierw z terminem.
    #expect(content.list.map(\.key) == ["W-3", "W-4"])
    #expect(content.list[1].assigneeIsAgent)

    preset.onlyMine = true
    #expect(ProjectContent(key: "W", name: "S", tasks: tasks, preset: preset, me: "u1", today: today).list.map(\.key) == ["W-3"])
    preset.projectList = .inReview
    preset.onlyMine = false
    let review = ProjectContent(key: "W", name: "S", tasks: tasks, preset: preset, me: "u1", today: today)
    #expect(review.listTitle == "Do przeglądu")
    #expect(review.list.map(\.key) == ["W-5"])
  }

  @Test func projektyNajpierwZZaleglymiIWybrane() {
    let dashboard = Dashboard(
      today: today,
      projects: [
        .init(key: "A", name: "A", total: 10, done: 9),
        .init(key: "B", name: "B", total: 10, done: 2, overdue: 3),
        .init(key: "C", name: "C", total: 4, done: 1, overdue: 1),
      ])
    let all = ProjectsContent(dashboard: dashboard, keys: [])
    #expect(all.projects.map(\.key) == ["B", "C", "A"])
    #expect(all.withOverdue == 2)
    #expect(ProjectsContent(dashboard: dashboard, keys: ["A", "C"]).projects.map(\.key) == ["C", "A"])
  }

  @Test func zadaniaZGotowychFiltrow() {
    let list = [
      task("T-1", .todo, due: "2026-12-11", assignee: agent), task("T-2", .done, assignee: agent),
      task("T-3", .inProgress, due: "2026-12-12", assignee: me),
    ]
    let agents = TasksContent(title: "Agenci", source: .assignedToAgents, tasks: list, today: today)
    #expect(agents.tasks.map(\.key) == ["T-1"])
    #expect(agents.allOverdue)
    let mine = TasksContent(title: "Moje", source: .assignedToMe, tasks: list, today: today)
    #expect(mine.count == 2)
    #expect(mine.oldestDue == "2026-12-11")
    #expect(WidgetPreset.TaskSource.myOverdue.filter(project: "WEB").query == ["assignee": "me", "due": "overdue", "project": "WEB"])
    let saved = WidgetPreset.TaskSource.saved(id: "f1", name: "Do przeglądu w MOB")
    #expect(saved.filter(project: "WEB", saved: ["project": "MOB", "status": "in_review"]).query == ["project": "MOB", "status": "in_review"])
  }

  @Test func aktywnoscZLinkamiDoObiektow() {
    let event = ChangeEvent(
      seq: 7, type: "task.updated", actor: agent, objectType: .task, objectId: "x", objectKey: "WEB-3",
      data: ["title": .string("Formularz")])
    let change = WidgetChange(event, onBehalf: "na prośbę Anny")
    #expect(change.isAgent)
    #expect(change.path == "/tasks?task=WEB-3")
    #expect(change.onBehalf == "na prośbę Anny")
    let heat = Heatmap(from: "2026-12-14", to: today, days: [.init(date: today, count: 24, agents: 9)], total: 24, max: 24)
    let content = ActivityContent(heatmap: heat, changes: Array(repeating: change, count: 8))
    #expect(content.changes.count == ActivityContent.maxChanges)
    #expect(content.count(on: today) == (24, 9))
    #expect(content.count(on: "2026-12-01") == (0, 0))
  }

  @Test func nazwyDomyslneIZapisKonfiguracji() throws {
    #expect(WidgetPreset(kind: .project, project: "WEB").title == "WEB: postęp")
    #expect(WidgetPreset(kind: .activity, actors: .agents).title == "Co robią agenci")
    #expect(WidgetPreset(kind: .tasks, name: "  Moje  ").title == "Moje")
    #expect(WidgetPreset.standard(.tasks).isStandard)

    let dir = FileManager.default.temporaryDirectory.appending(path: "widgets-\(UUID().uuidString)")
    defer { try? FileManager.default.removeItem(at: dir) }
    let store = WidgetStore(directory: dir)
    let a = WidgetPreset(kind: .project, project: "WEB")
    let b = WidgetPreset(kind: .tasks, taskSource: .saved(id: "f1", name: "Mój filtr"))
    store.savePresets([a, b])
    #expect(store.presets() == [a, b])
    #expect(store.preset(id: b.id, kind: .tasks) == b)
    // Konfiguracja innego rodzaju albo usunięta: domyślna.
    #expect(store.preset(id: b.id, kind: .project).isStandard)
    #expect(store.preset(id: nil, kind: .project) == .standard(.project))

    let content = PresetSnapshot(
      presetID: a.id, generatedAt: Date(timeIntervalSince1970: 0), content: .unavailable("Projekt niedostępny"))
    store.saveContent(content)
    store.saveContent(PresetSnapshot(presetID: "default.tasks", generatedAt: .now, content: .unavailable("x")))
    #expect(store.content(a.id) == content)
    // Usunięcie konfiguracji usuwa jej treść; domyślne zostają.
    store.savePresets([b])
    #expect(store.content(a.id) == nil)
    #expect(store.content("default.tasks") != nil)
    // Wylogowanie: treść znika, konfiguracje zostają.
    store.clear()
    #expect(store.content("default.tasks") == nil)
    #expect(store.presets() == [b])
  }
}

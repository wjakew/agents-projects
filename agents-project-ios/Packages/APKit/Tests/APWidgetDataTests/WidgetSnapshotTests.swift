import APCore
import Foundation
import Testing

@testable import APWidgetData

@Suite("Migawka widgetów")
struct WidgetSnapshotTests {
  let me = Principal(id: "u1", name: "Anna Nowak", avatarColor: "#0c66e4")
  let other = Principal(id: "u2", name: "Kamil Wójcik", avatarColor: "#c9372c")
  let now = Date(timeIntervalSince1970: 1_797_580_000)

  func task(_ key: String, due: String?, assignee: Principal?, status: TaskStatus = .todo) -> TaskItem {
    TaskItem(id: key, key: key, title: "Zadanie \(key)", status: status, assignee: assignee, dueDate: due)
  }

  @Test func zPulpituTylkoMojeNiezakonczoneZTerminem() {
    let today = DateText.today(now)
    let dashboard = Dashboard(
      today: today, since: now,
      tasks: [
        task("B-2", due: today, assignee: me),
        task("A-1", due: DateText.adding(days: -1, to: today), assignee: me),
        task("C-3", due: today, assignee: other),
        task("D-4", due: nil, assignee: me),
        task("E-5", due: today, assignee: me, status: .done),
      ],
      days: [.init(date: today, due: 1)], proposals: [], mentions: [], changes: [], projects: [])
    let snapshot = WidgetSnapshot(dashboard: dashboard, me: "u1", unread: 3, pendingProposals: 0, hideContent: true, now: now)
    #expect(snapshot.tasks.map(\.key) == ["A-1", "B-2"])
    #expect(snapshot.unread == 3)
    #expect(snapshot.hideContent)
    #expect(snapshot.days == [.init(date: today, due: 1)])
    let agenda = snapshot.agenda(at: now)
    #expect(agenda.overdue.map(\.key) == ["A-1"])
    #expect(agenda.dueToday.map(\.key) == ["B-2"])
  }

  @Test func oPolnocyDzisStajeSieZaleglym() {
    let snapshot = WidgetSnapshot.sample(now: now)
    let tomorrow = Calendar.current.date(byAdding: .day, value: 1, to: now)!
    #expect(snapshot.agenda(at: now).dueToday.count == 2)
    #expect(snapshot.agenda(at: tomorrow).overdue.count == 3)
    #expect(snapshot.agenda(at: tomorrow).dueToday.isEmpty)
  }

  @Test func skrzynkaOdNajnowszychZPropozycjamiIWzmiankami() {
    let agent = Principal(id: "a1", name: "Scout", avatarColor: "#6e5dc6", kind: .agent)
    let dashboard = Dashboard(
      today: DateText.today(now), since: now, tasks: [], days: [],
      proposals: [
        ChangeRequest(id: "1", agent: agent, objectKey: "MOB-2", summary: "Zmiana MOB-2", createdAt: now.addingTimeInterval(-60)),
        ChangeRequest(id: "2", agent: agent, summary: "Stara", createdAt: now, status: .accepted),
      ],
      mentions: [
        NotificationItem(
          id: "9", type: .mention, actor: other, objectType: "task", objectKey: "WEB-3", title: "Formularz",
          excerpt: "@Anna zobacz", createdAt: now),
        NotificationItem(
          id: "8", type: .mention, actor: other, objectType: "task", objectKey: "WEB-1", title: "Przeczytane",
          createdAt: now, readAt: now),
      ],
      changes: [], projects: [])
    let snapshot = WidgetSnapshot(dashboard: dashboard, me: "u1", unread: 1, pendingProposals: 0, hideContent: false, now: now)
    #expect(snapshot.inbox.map(\.id) == ["n-9", "p-1"])
    #expect(snapshot.inbox[0].path == "/tasks?task=WEB-3")
    #expect(snapshot.inbox[0].text == "„@Anna zobacz”")
    #expect(snapshot.inbox[1].path == "/proposals")
    #expect(snapshot.pendingProposals == 1, "licznik nie mniejszy niż widoczne propozycje")
    #expect(snapshot.mentionCount == 1)
  }

  @Test func stareDanePoDwochGodzinach() {
    let snapshot = WidgetSnapshot(generatedAt: now)
    #expect(!snapshot.isStale(at: now.addingTimeInterval(3600)))
    #expect(snapshot.isStale(at: now.addingTimeInterval(3 * 3600)))
  }

  @Test func linkDoAplikacji() {
    let url = WidgetLink.url(path: "/tasks?task=WEB-3")
    #expect(url.absoluteString == "agentsproject://open?path=/tasks?task%3DWEB-3")
    #expect(Route(path: URLComponents(url: url, resolvingAgainstBaseURL: false)!.queryItems![0].value!) == .task("WEB-3"))
  }

  @Test func zapisOdczytICzyszczenie() throws {
    let dir = FileManager.default.temporaryDirectory.appending(path: "widgets-\(UUID().uuidString)")
    defer { try? FileManager.default.removeItem(at: dir) }
    let store = WidgetStore(directory: dir)
    #expect(store.load() == nil)
    let snapshot = WidgetSnapshot.sample(now: Date(timeIntervalSince1970: 1_797_580_000))
    store.save(snapshot)
    #expect(store.load() == snapshot)
    store.clear()
    #expect(store.load() == nil)
  }

  @Test func nieznanaWersjaJestPomijana() throws {
    let dir = FileManager.default.temporaryDirectory.appending(path: "widgets-\(UUID().uuidString)")
    defer { try? FileManager.default.removeItem(at: dir) }
    let store = WidgetStore(directory: dir)
    var snapshot = WidgetSnapshot(generatedAt: now)
    snapshot.version = 99
    store.save(snapshot)
    #expect(store.load() == nil)
  }
}

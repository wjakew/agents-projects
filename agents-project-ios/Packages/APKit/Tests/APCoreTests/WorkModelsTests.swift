import Foundation
import Testing

@testable import APCore

private let me = Principal(id: "me", name: "Anna Nowak", avatarColor: "#123456")
private let bob = Principal(id: "bob", name: "Bob", avatarColor: "#654321")

private func task(
  _ key: String, status: TaskStatus = .todo, priority: TaskPriority = .medium, assignee: Principal? = nil,
  project: String? = "WEB", due: String? = nil, labels: [String] = [], title: String = "Zadanie"
) -> TaskItem {
  TaskItem(
    id: key, key: key, title: title, status: status, priority: priority, assignee: assignee,
    project: project.map { ProjectRef(key: $0, name: $0) }, dueDate: due,
    labels: labels.map { TaskLabel(id: $0, name: $0, color: .blue) })
}

@Suite("Kolejność na tablicy")
struct PositionTests {
  /// Przypadki z packages/shared/src/index.test.ts.
  @Test func przypadkiZWebu() {
    #expect(positionBetween(nil, nil) == 1024)
    #expect(positionBetween(1024, nil) == 2048)
    #expect(positionBetween(nil, 1024) == 0)
    #expect(positionBetween(1024, 2048) == 1536)
  }

  @Test func wieleWstawieńMiędzyTymiSamymiSąsiadamiZachowujeKolejność() {
    var low = 1024.0
    let high = 2048.0
    for _ in 0..<40 {
      let p = positionBetween(low, high)
      #expect(p > low && p < high)
      low = p
    }
  }
}

@Suite("Filtr zadań")
struct TaskFilterTests {
  @Test func zapytanieTylkoZNiepustychPól() {
    let f = TaskFilter(project: "WEB", assignee: "me", status: .inReview, label: " ", due: .overdue, q: "logo")
    #expect(f.query == ["project": "WEB", "assignee": "me", "status": "in_review", "due": "overdue", "q": "logo"])
    #expect(f.queryItems.map(\.name) == ["assignee", "due", "project", "q", "status"])
    #expect(TaskFilter().query.isEmpty)
    #expect(TaskFilter().isEmpty)
    #expect(!TaskFilter(priority: .high).isEmpty)
  }

  @Test func zapisanyFiltrWracaDoTegoSamego() {
    let f = TaskFilter(project: "none", assignee: "bob", status: .done, label: "web", due: .week, q: "x")
    #expect(TaskFilter(query: f.query) == f)
    #expect(TaskFilter(query: ["status": "nieznany", "due": "jutro"]) == TaskFilter())
  }

  @Test func dopasowanieJakNaSerwerze() {
    let today = "2026-12-16"
    let mine = task("WEB-1", assignee: me, due: "2026-12-10", labels: ["web"], title: "Logo strony")
    let theirs = task("WEB-2", priority: .high, assignee: bob, due: "2026-12-20")
    let free = task("T-3", project: nil)
    let done = task("WEB-4", status: .done, assignee: me, due: "2026-12-01")
    let all = [mine, theirs, free, done]
    func keys(_ f: TaskFilter) -> [String] { all.filter { f.matches($0, me: "me", today: today) }.map(\.key) }

    #expect(keys(TaskFilter(assignee: "me")) == ["WEB-1", "WEB-4"])
    #expect(keys(TaskFilter(assignee: "none")) == ["T-3"])
    #expect(keys(TaskFilter(assignee: "bob")) == ["WEB-2"])
    #expect(keys(TaskFilter(project: "none")) == ["T-3"])
    #expect(keys(TaskFilter(project: "WEB", status: .done)) == ["WEB-4"])
    #expect(keys(TaskFilter(due: .overdue)) == ["WEB-1"], "zrobione nie są po terminie")
    #expect(keys(TaskFilter(due: .week)) == ["WEB-2"])
    #expect(keys(TaskFilter(due: TaskFilter.Due.none)) == ["T-3"])
    #expect(keys(TaskFilter(label: "web")) == ["WEB-1"])
    #expect(keys(TaskFilter(q: "logo")) == ["WEB-1"])
    #expect(keys(TaskFilter(q: "web-2")) == ["WEB-2"])
    #expect(keys(TaskFilter(priority: .high)) == ["WEB-2"])
  }
}

@Suite("Pulpit")
struct DashboardTests {
  @Test func podsumowanieBezNiczego() {
    #expect(Dashboard(today: "2026-12-16").summary(me: "me") == "Nic pilnego: brak terminów na dziś i decyzji do podjęcia.")
  }

  @Test func podsumowanieJakWWebie() {
    let agent = Principal(id: "a", name: "Bot", avatarColor: "#000", kind: .agent)
    let d = Dashboard(
      today: "2026-12-16",
      tasks: [
        task("WEB-1", assignee: me, due: "2026-12-16"),
        task("WEB-2", assignee: me, due: "2026-12-16"),
        task("WEB-3", assignee: me, due: "2026-12-01"),
        task("WEB-4", assignee: bob, due: "2026-12-16"),
      ],
      proposals: [ChangeRequest(id: "p", agent: agent, summary: "Zmiana")])
    #expect(d.summary(me: "me") == "Masz 2 zadania z terminem na dziś, 1 zaległe zadanie i 1 propozycję agentów do decyzji.")
    let one = Dashboard(today: "2026-12-16", tasks: [task("WEB-3", assignee: me, due: "2026-12-01")])
    #expect(one.summary(me: "me") == "Masz 1 zaległe zadanie.")
  }

  @Test func terminy() {
    let today = "2026-12-16"
    #expect(DateText.dueLabel("2026-12-16", today: today) == "dziś")
    #expect(DateText.dueLabel("2026-12-17", today: today) == "jutro")
    #expect(DateText.dueLabel("2026-12-15", today: today) == "wczoraj")
    #expect(DateText.dueLabel("2026-12-11", today: today) == "5 dni temu")
    #expect(DateText.dueLabel("2026-12-18", today: today).contains("18"))
    #expect(DateText.adding(days: 7, to: "2026-12-28") == "2027-01-04")
    #expect(DateText.days(from: "2026-03-28", to: "2026-03-30") == 2, "zmiana czasu nie psuje liczenia dni")
    #expect(DateText.dueLabel("2027-02-28", today: today) == "niedz., 28 lut")
  }

  @Test func numerDniaZgodnyZKalendarzem() {
    #expect(DateText.dayNumber("1970-01-01") == 0)
    #expect(DateText.dayNumber("2024-02-29") == 19_782)
    #expect(DateText.dayNumber("2026-13-01") == nil)
    #expect(DateText.dayNumber("2026-1-01") == nil)
    for text in ["1999-12-31", "2000-02-29", "2026-12-16", "2100-03-01"] {
      let date = DateText.date(text)!
      #expect(DateText.dayNumber(text) == Int(date.timeIntervalSince1970 / 86_400), "\(text)")
    }
  }

  @Test func opisZmianJakWWebie() {
    func e(_ type: String, _ data: [String: JSONValue] = [:], kind: ObjectKind = .task) -> String {
      ChangeEvent(seq: 1, type: type, objectType: kind, objectId: "x", objectKey: "WEB-1", data: data).summary
    }
    #expect(e("task.created", ["title": .string("Logo")]) == "Nowe zadanie „Logo”")
    #expect(e("task.status_changed", ["statusLabel": .string("Gotowe")]) == "Status: Gotowe")
    #expect(e("task.updated", ["assigneeId": .null, "title": .string("x")]) == "Edycja: tytuł, osoba")
    #expect(e("task.updated") == "Edycja zadania")
    #expect(e("artifact.updated", ["version": .number(3)], kind: .artifact) == "Nowa wersja artefaktu (v3)")
    #expect(e("note.deleted", ["title": .string("Plan")], kind: .note) == "Notatka w koszu „Plan”")
    #expect(e("task.restored") == "Zadanie przywrócone z kosza")
    #expect(e("task.unknown") == "Zmiana WEB-1")
  }

  @Test func pulpitZSerwera() throws {
    let json = #"""
      {"today":"2026-12-16","since":"2026-12-15T10:00:00.000Z","tasks":[{"id":"1","key":"WEB-1","title":"A","status":"todo","priority":"high","position":1024,"createdAt":"2026-12-01T10:00:00Z","updatedAt":"2026-12-01T10:00:00Z","labels":[],"subtasks":{"total":0,"done":0},"comments":0,"attachmentCount":0,"parent":null,"dueDate":null}],
      "days":[{"date":"2026-12-16","due":0}],"proposals":[],"mentions":[],
      "changes":[{"actor":{"id":"a","name":"Bot","avatarColor":"#000","kind":"agent"},"project":{"key":"WEB","name":"Web"},"at":"2026-12-16T09:00:00Z","events":[{"seq":5,"type":"task.created","at":"2026-12-16T09:00:00Z","objectType":"task","objectId":"1","objectKey":"WEB-1","data":{"title":"A"}}]}],
      "projects":[{"key":"WEB","name":"Web","total":3,"done":1,"inReview":1,"overdue":0}],"agents":null}
      """#
    let decoder = JSONDecoder()
    decoder.dateDecodingStrategy = .custom { d in
      let s = try d.singleValueContainer().decode(String.self)
      return try (try? Date(s, strategy: .iso8601.year().month().day().time(includingFractionalSeconds: true)))
        ?? Date(s, strategy: .iso8601)
    }
    let d = try decoder.decode(Dashboard.self, from: Data(json.utf8))
    #expect(d.tasks.first?.priority == .high)
    #expect(d.changes.first?.events.first?.summary == "Nowe zadanie „A”")
    #expect(d.projects.first?.inReview == 1)
  }
}

@Suite("Pełne zadanie")
struct TaskDetailTests {
  @Test func odczytIZapisAllOf() throws {
    let json = #"""
      {"id":"1","key":"WEB-1","title":"A","status":"in_review","priority":"low","createdAt":"2026-12-01T10:00:00Z","updatedAt":"2026-12-01T10:00:00Z",
       "labels":[{"id":"l","name":"web","color":"purple"}],"subtasks":{"total":1,"done":0},"comments":2,"attachmentCount":1,"parent":null,"dueDate":"2026-12-20",
       "description":"**Opis**","projectLeadId":null,"attachments":[{"id":"f","fileName":"a.png","mime":"image/png","size":10,"isImage":true,"url":"/api/v1/attachments/f","createdAt":"2026-12-01T10:00:00Z"}],
       "subtaskList":[{"id":"2","key":"WEB-2","title":"B","status":"todo","priority":"medium","createdAt":"2026-12-01T10:00:00Z","updatedAt":"2026-12-01T10:00:00Z"}],"pendingProposals":0}
      """#
    let decoder = JSONDecoder()
    decoder.dateDecodingStrategy = .iso8601
    let detail = try decoder.decode(TaskDetail.self, from: Data(json.utf8))
    #expect(detail.task.key == "WEB-1")
    #expect(detail.task.status == .inReview)
    #expect(detail.task.labels?.first?.color == .purple)
    #expect(detail.description == "**Opis**")
    #expect(detail.attachments.first?.isImage == true)
    #expect(detail.subtaskList.map(\.key) == ["WEB-2"])
    let encoder = JSONEncoder()
    encoder.dateEncodingStrategy = .iso8601
    #expect(try decoder.decode(TaskDetail.self, from: encoder.encode(detail)) == detail)
  }

  /// Zadanie zapisane przez starszą wersję aplikacji (bez nowych pól) nadal się odczytuje.
  @Test func staryWpisPamięciPodręcznej() throws {
    let json = #"{"id":"1","key":"WEB-1","title":"A","status":"todo","priority":"medium","updatedAt":0}"#
    let t = try JSONDecoder().decode(TaskItem.self, from: Data(json.utf8))
    #expect(t.labels == nil && t.subtasks == nil)
  }
}

@Suite("Klucz projektu")
struct ProjectKeyTests {
  @Test(arguments: [
    ("Strona WWW", "SW"), ("Sklep", "SKLEP"), ("Łódź i okolice", "LIO"), ("Zażółć gęślą jaźń", "ZGJ"),
    ("2026 Plan roczny", "PR"), ("Bardzo długa nazwa projektu", "BDNP"), ("Przeprowadzka", "PRZEPROWAD"),
  ])
  func podpowiedź(name: String, key: String) {
    #expect(ProjectKey.suggest(name) == key)
  }

  @Test func walidacja() {
    #expect(ProjectKey.isValid("WEB"))
    #expect(ProjectKey.isValid("A1"))
    #expect(!ProjectKey.isValid("W"))
    #expect(!ProjectKey.isValid("1AB"))
    #expect(!ProjectKey.isValid("web"))
    #expect(!ProjectKey.isValid("ABCDEFGHIJK"))
  }
}

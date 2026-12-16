import Foundation
import Testing

@testable import APCore

private let decoder: JSONDecoder = {
  let d = JSONDecoder()
  d.dateDecodingStrategy = .custom { decoder in
    let s = try decoder.singleValueContainer().decode(String.self)
    if let date = try? Date(s, strategy: .iso8601.year().month().day().time(includingFractionalSeconds: true)) {
      return date
    }
    return try Date(s, strategy: .iso8601)
  }
  return d
}()

private func proposal(_ body: String) throws -> ChangeRequest {
  let agent = ##"{"id":"a1","name":"Hermes","avatarColor":"#6e5dc6","kind":"agent"}"##
  let json = """
    {"id":"cr-1","agent":\(agent),"createdAt":"2026-12-16T09:00:00.000Z",\(body)}
    """
  return try decoder.decode(ChangeRequest.self, from: Data(json.utf8))
}

@Suite("Propozycje agentów")
struct ProposalDecodingTests {
  @Test func zmianaZadaniaZRóżnicami() throws {
    let cr = try proposal(
      #"""
      "action":"update","objectType":"task","objectKey":"WEB-12","project":{"key":"WEB","name":"Strona"},
      "summary":"Zmiana statusu","status":"pending","stale":true,"decidedBy":null,"decidedAt":null,"reason":null,"resultKey":null,
      "changes":[{"field":"status","label":"Status","before":"Do zrobienia","after":"W toku"},
                 {"field":"assigneeId","label":"Osoba","before":null,"after":"Anna Nowak"}]
      """#)
    #expect(cr.actionLabel == "Zmiana")
    #expect(cr.changes.map(\.label) == ["Status", "Osoba"])
    #expect(cr.changes[1].before == nil)
    #expect(cr.stale)
    #expect(cr.status.tone == .amber)
    #expect(cr.targetKey == "WEB-12")
    #expect(Route(objectType: cr.objectType, key: cr.targetKey) == .task("WEB-12"))
  }

  @Test func zmianaNotatki() throws {
    let cr = try proposal(
      #"""
      "action":"update","objectType":"note","objectKey":"N-3","project":null,"summary":"Nowa treść",
      "status":"accepted","stale":false,"decidedBy":{"id":"u1","name":"Jan","avatarColor":"#123456","kind":"user"},
      "decidedAt":"2026-12-16T10:00:00Z","reason":null,"resultKey":null,
      "changes":[{"field":"content","label":"Treść","before":"stara","after":"nowa"}]
      """#)
    #expect(cr.status == .accepted)
    #expect(cr.decidedBy?.name == "Jan")
    #expect(Route(objectType: cr.objectType, key: cr.targetKey) == .note("N-3"))
  }

  @Test func zmianaDiagramu() throws {
    let cr = try proposal(
      #"""
      "action":"update","objectType":"diagram","objectKey":"D-1","project":{"key":"WEB","name":"Strona"},
      "summary":"Dodaj węzeł","status":"pending","stale":false,"decidedBy":null,"decidedAt":null,"reason":null,
      "resultKey":null,"changes":[]
      """#)
    #expect(cr.isDiagram)
    #expect(cr.changes.isEmpty)
  }

  @Test func nowyObiektPoAkceptacjiMaKlucz() throws {
    let cr = try proposal(
      #"""
      "action":"create","objectType":"task","objectKey":null,"project":{"key":"WEB","name":"Strona"},
      "summary":"Nowe zadanie „Logo”","status":"accepted","stale":false,"decidedBy":null,"decidedAt":null,
      "reason":null,"resultKey":"WEB-40","changes":[{"field":"title","label":"Tytuł","before":null,"after":"Logo"}]
      """#)
    #expect(cr.actionLabel == "Utworzenie")
    #expect(cr.targetKey == "WEB-40")
  }

  @Test func odrzuconeUsunięcieZPowodem() throws {
    let cr = try proposal(
      #"""
      "action":"delete","objectType":"project","objectKey":"OLD","project":null,"summary":"Usuń projekt",
      "status":"rejected","stale":false,"decidedBy":null,"decidedAt":null,"reason":"Jeszcze potrzebny",
      "resultKey":null,"changes":[]
      """#)
    #expect(cr.actionLabel == "Przeniesienie do kosza")
    #expect(cr.status.tone == .grey)
    #expect(cr.reason == "Jeszcze potrzebny")
  }

  /// Propozycje na pulpicie mają tylko część pól.
  @Test func skróconaZPulpitu() throws {
    let cr = try proposal(#""action":"update","objectType":"task","objectKey":"WEB-1","project":null,"summary":"x""#)
    #expect(cr.status == .pending && cr.changes.isEmpty && !cr.stale)
  }

  @Test func wersjePodglądu() {
    #expect(DiagramPreview(svg: "", summary: "", baseVersion: 3, currentVersion: 3).versionNote == "bazuje na v3 (aktualna)")
    #expect(DiagramPreview(svg: "", summary: "", baseVersion: 3, currentVersion: 5).versionNote == "bazuje na v3, aktualna v5")
    #expect(DiagramPreview(svg: "", summary: "").versionNote == nil)
  }
}

private let agent = Principal(id: "a1", name: "Hermes", avatarColor: "#000", kind: .agent)
private let anna = Principal(id: "u1", name: "Anna", avatarColor: "#000")
private let web = ProjectRef(key: "WEB", name: "Strona")

private func event(
  _ seq: Int, _ type: String = "task.updated", by actor: Principal? = anna, project: ProjectRef? = web,
  at: Date = Date(timeIntervalSince1970: 1_797_400_000), data: [String: JSONValue]? = nil
) -> ChangeEvent {
  ChangeEvent(
    seq: seq, type: type, at: at, actor: actor, objectType: .task, objectId: "t\(seq)", objectKey: "WEB-\(seq)",
    project: project, data: data)
}

@Suite("Aktywność")
struct ActivityTests {
  @Test func cofnąćMożnaTylkoZmianyAgentówJakWWebie() {
    #expect(event(1, "task.updated", by: agent).isRevertible)
    #expect(event(1, "note.created", by: agent).isRevertible)
    #expect(event(1, "project.status_changed", by: agent).isRevertible)
    #expect(event(1, "comment.created", by: agent).isRevertible)
    #expect(!event(1, "task.deleted", by: agent).isRevertible)
    #expect(!event(1, "diagram.updated", by: agent).isRevertible)
    #expect(!event(1, "task.updated", by: anna).isRevertible)
    #expect(!event(1, "task.updated", by: agent, data: ["revertOf": .number(7)]).isRevertible, "cofnięcie cofnięcia")
    #expect(event(2, data: ["revertOf": .number(7)]).revertOf == 7)
  }

  @Test func serieZmianJednejOsobyWProjekcie() {
    var utc = Calendar(identifier: .gregorian)
    utc.timeZone = TimeZone(identifier: "UTC")!
    let morning = Date(timeIntervalSince1970: 1_797_400_000)  // 16 grudnia 2026
    let yesterday = morning.addingTimeInterval(-86_400)
    let events = [
      event(10, by: agent, at: morning), event(9, by: agent, at: morning), event(8, by: agent, at: morning),
      event(7, by: anna, at: morning), event(6, by: agent, at: morning),
      event(5, by: anna, at: yesterday), event(4, by: anna, at: yesterday),
    ]
    let days = ActivityFeed.group(events.shuffled(), calendar: utc)
    #expect(days.count == 2)
    #expect(days[0].label.contains("16 grudnia"))
    #expect(days[0].runs.map { $0.events.map(\.seq) } == [[10, 9, 8], [7], [6]])
    #expect(days[0].runs[0].rest.map(\.seq) == [9, 8])
    #expect(days[1].runs.map { $0.events.map(\.seq) } == [[5], [4]], "dwie zmiany to jeszcze nie seria")
  }

  @Test func innyProjektPrzerywaSerię() {
    let other = ProjectRef(key: "APP", name: "Aplikacja")
    let events = [event(3, by: agent), event(2, by: agent, project: other), event(1, by: agent)]
    #expect(ActivityFeed.group(events, minRun: 2).flatMap(\.runs).count == 3)
  }
}

@Suite("Kosz")
struct TrashTests {
  @Test func grupyWedługTypuINajnowszeNaGórze() throws {
    let json = #"""
      [{"type":"task","id":"1","key":"WEB-1","title":"A","deletedAt":"2026-12-10T10:00:00Z","deletedBy":null,"purgeAt":"2027-01-09T10:00:00Z"},
       {"type":"attachment","id":"2","key":null,"title":"skan.pdf","deletedAt":"2026-12-12T10:00:00Z","deletedBy":null,"purgeAt":"2027-01-11T10:00:00Z"},
       {"type":"task","id":"3","key":"WEB-2","title":"B","deletedAt":"2026-12-14T10:00:00Z","deletedBy":{"id":"u","name":"Jan","avatarColor":"#000","kind":"user"},"purgeAt":"2027-01-13T10:00:00Z"},
       {"type":"project","id":"4","key":"OLD","title":"Stary","deletedAt":"2026-12-01T10:00:00Z","deletedBy":null,"purgeAt":"2026-12-31T10:00:00Z"}]
      """#
    let items = try decoder.decode([TrashItem].self, from: Data(json.utf8))
    let groups = TrashItem.grouped(items)
    #expect(groups.map(\.kind) == [.project, .task, .attachment])
    #expect(groups[1].items.map(\.key) == ["WEB-2", "WEB-1"])
    #expect(items[0].route == .task("WEB-1"))
    #expect(items[1].route == nil, "plik nie ma własnego ekranu")
    #expect(items[3].route == .project("OLD"))
  }
}

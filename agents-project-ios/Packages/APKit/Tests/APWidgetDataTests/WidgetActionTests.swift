import APCore
import Foundation
import Testing

@testable import APWidgetData

@Suite("Działania z widgetu")
struct WidgetActionTests {
  let now = Date(timeIntervalSince1970: 1_781_000_000)

  func store() -> WidgetStore {
    WidgetStore(directory: FileManager.default.temporaryDirectory.appending(path: "widgets-\(UUID().uuidString)"))
  }

  @Test func odhaczenieZostawiaWierszAleNieLiczyGo() {
    let sample = WidgetSnapshot.sample(now: now)
    let today = DateText.today(now)
    let done = sample.applying([WidgetAction(.completeTask(key: "MOB-4")), WidgetAction(.completeTask(key: "T-1"))])
    let agenda = done.agenda(at: now)
    #expect(agenda.dueToday.map(\.key) == ["WEB-3", "MOB-4"], "wiersz zostaje, przekreślony")
    #expect(agenda.dueToday.last?.isDone == true)
    #expect(agenda.openToday == 1)
    #expect(agenda.openOverdue == 0)
    #expect(done.days.first { $0.date == today }?.due == 1, "pas tygodnia bez odhaczonego")
    // Drugie naniesienie tych samych działań nic nie zmienia.
    #expect(done.applying([WidgetAction(.completeTask(key: "MOB-4"))]) == done)
  }

  @Test func przeczytaneIDecyzjaZdejmująPozycjeIZmniejszająLiczniki() {
    let sample = WidgetSnapshot.sample(now: now)
    let out = sample.applying([
      WidgetAction(.markRead(notificationID: "1")), WidgetAction(.acceptProposal(id: "2")),
      WidgetAction(.rejectProposal(id: "99")),
    ])
    #expect(out.inbox.map(\.id) == ["p-1", "n-2"])
    #expect(out.unread == sample.unread - 1)
    #expect(out.pendingProposals == sample.pendingProposals - 1, "propozycji spoza migawki nie odejmujemy")
    #expect(out.applying([WidgetAction(.markRead(notificationID: "1"))]).unread == out.unread)
    #expect(WidgetInboxItem(id: "p-17", kind: .proposal, who: "A", context: nil, text: "", at: now, path: "/").serverID == "17")
  }

  @Test func trescZadanOdhaczona() throws {
    let content = try #require(PresetSnapshot.sample(.tasks, now: now))
    guard case .tasks(let before) = content.content, let first = before.tasks.first else {
      Issue.record("przykład bez zadań")
      return
    }
    let after = content.applying([WidgetAction(.completeTask(key: first.key))])
    guard case .tasks(let t) = after.content else { return }
    #expect(t.tasks.first?.status == .done)
    #expect(t.count == before.count - 1)
  }

  @Test func plikDziałańPrzełączaIUsuwa() {
    let store = store()
    #expect(store.actions().isEmpty)
    store.toggle(.completeTask(key: "WEB-3"))
    store.toggle(.markRead(notificationID: "1"))
    store.toggle(.markRead(notificationID: "1"))
    store.toggle(.acceptProposal(id: "2"))
    store.toggle(.rejectProposal(id: "2"))
    #expect(store.actions().map(\.kind) == [.completeTask(key: "WEB-3"), .markRead(notificationID: "1"), .acceptProposal(id: "2")])
    // Drugie dotknięcie pola wyboru przed wysłaniem cofa odhaczenie.
    store.toggle(.completeTask(key: "WEB-3"))
    #expect(store.actions().count == 2)
    store.removeActions(ids: Set(store.actions().prefix(1).map(\.id)))
    #expect(store.actions().map(\.kind) == [.acceptProposal(id: "2")])
    // Wylogowanie kasuje niewysłane działania, ustawienia zostają.
    store.saveSettings(WidgetSettings(hideTitles: true))
    store.clear()
    #expect(store.actions().isEmpty)
    #expect(store.settings().hideTitles)
  }

  @Test func identyfikatoryTreści() {
    let store = store()
    #expect(store.contentIDs().isEmpty)
    store.saveContent(PresetSnapshot(presetID: "default.tasks", generatedAt: now, content: .unavailable("x")))
    #expect(store.contentIDs() == ["default.tasks"])
  }
}

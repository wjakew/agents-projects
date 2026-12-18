import APCore
import Foundation
import Testing

@testable import APFeatures

/// Otwieranie tras z zewnątrz (link, powiadomienie, wyszukiwarka) na iPhonie i iPadzie.
@MainActor
@Suite("Router")
struct RouterTests {
  @Test("Projekt na iPhonie otwiera się w karcie Więcej nad listą projektów")
  func projectOnPhoneOpensInMore() {
    let router = Router()
    router.tab = .myDay
    router.open(.project("WEB"), compact: true)
    #expect(router.tab == .more)
    #expect(router.paths[.more] == [.projects, .project("WEB")])
    #expect(router.paths[.myDay, default: []].isEmpty)
  }

  @Test("Lista projektów: Więcej na iPhonie, pozycja paska bocznego na iPadzie")
  func projectsListPerDevice() {
    let phone = Router()
    phone.open(.projects, compact: true)
    #expect(phone.tab == .more)
    #expect(phone.paths[.more] == [.projects])
    #expect(!phone.onBar(.projects))
    let pad = Router()
    pad.open(.projects, compact: false)
    #expect(pad.tab == .projects)
    #expect(Router.sidebarTab(showing: .projects) == .projects)
  }

  @Test("Czat ma własną kartę; kanał na iPhonie na stosie, na iPadzie obok listy")
  func chatRoutes() {
    let phone = Router()
    phone.tab = .myDay
    phone.open(.chat, compact: true)
    #expect(phone.tab == .chat)
    phone.tab = .tasks
    phone.open(.chatChannel("ogolny", message: "m-1"), compact: true)
    #expect(phone.tab == .chat)
    #expect(phone.paths[.chat] == [.chatChannel("ogolny", message: "m-1")])
    #expect(phone.paths[.tasks, default: []].isEmpty)
    let pad = Router()
    pad.open(.chatChannel("release"), compact: false)
    #expect(pad.tab == .chat)
    #expect(pad.details[.chat] == .chatChannel("release"))
    #expect(Router.splits(.chat))
    #expect(Router.listTab(for: .chatChannel("x")) == .chat)
  }

  @Test("Link agentsproject://chat/… otwiera kanał")
  func chatSchemeLink() throws {
    let router = Router()
    let url = try #require(URL(string: "agentsproject://chat/release?m=abc"))
    #expect(router.open(url: url, server: nil, compact: true))
    #expect(router.paths[.chat] == [.chatChannel("release", message: "abc")])
  }

  @Test("Powiadomienie o wzmiance w czacie prowadzi do kanału")
  func chatNotificationRoute() {
    let n = NotificationItem(
      id: "1", type: .mention, objectType: "chat_message", objectKey: "ogolny", title: "#ogólny")
    #expect(n.route == .chatChannel("ogolny"))
    #expect(PushPayload(userInfo: ["path": "/chat/ogolny"]).route == .chatChannel("ogolny"))
  }

  @Test func projektNaIPadzieOtwieraPozycjePaskaBocznego() {
    let router = Router()
    router.open(.project("WEB"), compact: false)
    #expect(router.tab == .project("WEB"))
    #expect(router.paths[.project("WEB"), default: []].isEmpty)
  }

  @Test func notatkaNaIPadzieOtwieraSieObokListy() {
    let router = Router()
    router.open(.note("N-1"), compact: false)
    #expect(router.tab == .notes)
    #expect(router.details[.notes] == .note("N-1"))
  }

  @Test func notatkaNaIPhonieIdzieNaStosBiezacejKarty() {
    let router = Router()
    router.tab = .myDay
    router.open(.note("N-1"), compact: true)
    #expect(router.tab == .myDay)
    #expect(router.paths[.myDay] == [.note("N-1")])
  }

  @Test("Panel administracji z linku na iPhonie otwiera się w karcie Więcej")
  func adminOnPhoneOpensInMore() {
    let router = Router()
    router.tab = .myDay
    router.open(.admin(.agents), compact: true)
    #expect(router.tab == .more)
    #expect(router.paths[.more] == [.admin(.agents)])
    #expect(router.paths[.myDay, default: []].isEmpty)
  }
}

@MainActor
@Suite("Router: Agent AI")
struct AgentRouterTests {
  @Test("Rozmowa z agentem na iPhonie: stos karty Agent")
  func conversationOnPhone() {
    let router = Router()
    router.barTabs = [.myDay, .tasks, .agent, .chat]
    router.open(.agentConversation("c1"), compact: true)
    #expect(router.tab == .agent)
    #expect(router.paths[.agent] == [.agentConversation("c1")])
  }

  @Test("Rozmowa z agentem na iPadzie: kolumna obok listy")
  func conversationOnPad() {
    let router = Router()
    router.open(.agentNew(AssistantContext(type: .task, key: "WEB-1")), compact: false)
    #expect(router.tab == .agent)
    #expect(router.details[.agent] == .agentNew(AssistantContext(type: .task, key: "WEB-1")))
    #expect(router.paths[.agent, default: []].isEmpty)
  }

  @Test("Bez karty Propozycje na pasku iPhone'a lista jest w Więcej")
  func proposalsInMore() {
    let router = Router()
    router.barTabs = [.myDay, .tasks, .agent, .chat]
    router.open(.proposals, compact: true)
    #expect(router.tab == .more)
    #expect(router.paths[.more] == [.proposals])
    let pad = Router()
    pad.barTabs = [.myDay, .tasks, .agent, .chat]
    pad.open(.proposals, compact: false)
    #expect(pad.tab == .proposals)
  }

  @Test("Propozycje otwarte przy starcie, potem Agent zajmuje ich miejsce: ekran przechodzi do Więcej")
  func proposalsLeaveBarAfterLaunch() {
    let router = Router()
    router.barTabs = [.myDay, .tasks, .chat, .proposals]
    router.open(.proposals, compact: true)
    router.paths[.proposals] = [.task("WEB-3")]
    router.barTabs = [.myDay, .tasks, .agent, .chat]
    router.leftBar()
    #expect(router.tab == .more)
    #expect(router.paths[.more] == [.proposals, .task("WEB-3")])
    #expect(router.paths[.proposals, default: []].isEmpty)
  }

  @Test("Mój dzień spoza paska i karta na pasku: bez przenoszenia do Więcej")
  func leftBarKeepsFirstTab() {
    let router = Router()
    router.barTabs = [.tasks, .chat]
    router.leftBar()
    #expect(router.tab == .tasks)
    router.leftBar()
    #expect(router.tab == .tasks)
  }

  @Test("Rozmowa z agentem bez karty Agent: w Więcej nad listą rozmów")
  func conversationWithoutAgentTab() {
    let router = Router()
    router.barTabs = [.myDay, .tasks, .chat, .proposals]
    router.open(.agentConversation("c1"), compact: true)
    #expect(router.tab == .more)
    #expect(router.paths[.more] == [.agent, .agentConversation("c1")])
  }
}

/// Pasek kart na iPhonie ustawiany w Więcej → Pasek kart.
@MainActor
@Suite("Pasek kart")
struct TabBarTests {
  @Test("Domyślny układ jak dotąd: z Agentem AI Agent zamiast Propozycji")
  func defaults() {
    #expect(TabBarLayout().items(agent: false, role: .member) == [.myDay, .tasks, .chat, .proposals])
    #expect(TabBarLayout().items(agent: true, role: .member) == [.myDay, .tasks, .agent, .chat])
    #expect(TabBarLayout().items(agent: false, role: .viewer) == [.myDay, .tasks, .chat])
  }

  @Test("Własny układ: bez powtórzeń, niedostępnych i ponad cztery karty")
  func customIsCleaned() {
    let layout = TabBarLayout(custom: [.notes, .agent, .notes, .proposals, .trash, .chat, .tasks, .myDay])
    #expect(layout.items(agent: false, role: .viewer) == [.notes, .trash, .chat, .tasks])
    #expect(layout.items(agent: true, role: .member) == [.notes, .agent, .proposals, .trash])
    // Same niedostępne karty: układ domyślny zamiast pustego paska.
    #expect(TabBarLayout(custom: [.agent]).items(agent: false, role: .member) == [.myDay, .tasks, .chat, .proposals])
  }

  @Test("Zapis na urządzeniu, nieznane karty pominięte, przywracanie domyślnego")
  func store() throws {
    let defaults = try #require(UserDefaults(suiteName: "TabBarTests"))
    defaults.removePersistentDomain(forName: "TabBarTests")
    let store = TabBarStore(defaults: defaults)
    #expect(!store.isCustom)
    store.set([.notes, .myDay])
    #expect(TabBarStore(defaults: defaults).items(agent: false, role: .member) == [.notes, .myDay])
    defaults.set(["diagrams", "przyszla-karta"], forKey: TabBarStore.key)
    #expect(TabBarStore(defaults: defaults).items(agent: false, role: .member) == [.diagrams])
    store.reset()
    #expect(!TabBarStore(defaults: defaults).isCustom)
  }

  @Test("Sekcja na pasku otwiera swoją kartę, spoza paska: Więcej")
  func routesFollowBar() {
    let router = Router()
    router.barTabs = [.notes, .projects, .myDay]
    router.open(.notes, compact: true)
    #expect(router.tab == .notes)
    router.open(.project("WEB"), compact: true)
    #expect(router.tab == .projects)
    #expect(router.paths[.projects] == [.project("WEB")])
    router.open(.tasks, compact: true)
    #expect(router.tab == .more)
    #expect(router.paths[.more] == [.tasks])
    router.open(.chatChannel("ogolny"), compact: true)
    #expect(router.tab == .more)
    #expect(router.paths[.more] == [.chat, .chatChannel("ogolny")])
    #expect(!router.onBar(.tasks))
    #expect(router.onBar(.more))
    #expect(router.firstBarTab == .notes)
  }
}

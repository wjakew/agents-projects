import APCore
import Testing

@testable import APFeatures

/// Otwieranie tras z zewnątrz (link, powiadomienie, wyszukiwarka) na iPhonie i iPadzie.
@MainActor
@Suite("Router")
struct RouterTests {
  @Test func projektNaIPhonieOtwieraSieWKarcieProjekty() {
    let router = Router()
    router.tab = .myDay
    router.open(.project("WEB"), compact: true)
    #expect(router.tab == .projects)
    #expect(router.paths[.projects] == [.project("WEB")])
    #expect(router.paths[.myDay, default: []].isEmpty)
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

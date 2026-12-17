import APCore
import APNetworking
import Foundation
import Testing

@testable import APFeatures

/// Lista kontrolna po sprawdzeniu adresu serwera, błędy sprawdzenia i porównanie kodu QR z serwerem.
@Suite("Połączenie: weryfikacja serwera")
struct ServerVerificationTests {
  let https = URL(string: "https://projekty.firma.pl")!
  let info = ServerInfo(instanceId: "i1", name: "Projekty Firma", minAppVersion: "1.2.0")
  let app = AppVersion(marketing: "1.2.3", build: "40")

  @Test func serwerHttpsBezOstrzeżeń() throws {
    let list = try ServerChecklist.make(server: https, info: info, app: app, clockOffset: 3.4)
    #expect(list.rows.map(\.id) == ["server", "tls", "mobile", "version", "clock"])
    #expect(!list.hasWarnings)
    #expect(list.rows[1].detail == "HTTPS")
    #expect(list.rows[3].detail == "min. 1.2.0")
    #expect(list.rows[4].title == "Zegar zgodny z serwerem")
    #expect(list.rows[4].detail == "±3 s")
  }

  @Test func httpToOstrzeżenieANieBłąd() throws {
    let list = try ServerChecklist.make(
      server: URL(string: "http://localhost:3000")!, info: info, app: app, clockOffset: 0)
    let tls = try #require(list.rows.first { $0.id == "tls" })
    #expect(tls.tone == .warning)
    #expect(tls.title == "Połączenie nieszyfrowane")
    #expect(tls.detail == "HTTP")
  }

  @Test(arguments: [(30.0, false), (-30.0, false), (31.0, true), (-74.6, true)])
  func progRóżnicyZegara(offset: Double, warning: Bool) throws {
    let list = try ServerChecklist.make(server: https, info: info, app: app, clockOffset: offset)
    let clock = try #require(list.rows.first { $0.id == "clock" })
    #expect((clock.tone == .warning) == warning)
    if warning {
      #expect(clock.title == "Zegar różni się o \(Int(abs(offset).rounded())) s")
      #expect(clock.note != nil)
    }
  }

  @Test func zaStaraWersjaToBłąd() {
    #expect(throws: ServerFailure.outdated(minimum: "1.3.0")) {
      try ServerChecklist.make(
        server: https, info: ServerInfo(instanceId: "i1", name: "P", minAppVersion: "1.3.0"), app: app, clockOffset: 0)
    }
  }

  @Test func błędySprawdzenia() {
    #expect(ServerFailure.from(ServerCheckError.notAgentsProject) == .notAgentsProject)
    #expect(ServerFailure.from(ServerCheckError.mobileDisabled) == .mobileDisabled)
    #expect(ServerFailure.from(URLError(.cannotFindHost)) == .unreachable)
    let outdated = APIProblem(type: "/problems/app-outdated", title: "Stara", status: 426, detail: "Zaktualizuj")
    #expect(ServerFailure.from(outdated) == .outdated(minimum: nil))
    #expect(ServerFailure.unreachable.actionTitle == "Spróbuj ponownie")
    #expect(ServerFailure.mobileDisabled.message.contains("Administracja → Aplikacja mobilna"))
    #expect(ServerFailure.outdated(minimum: "2.0").message == "Serwer wymaga wersji 2.0 lub nowszej.")
    // Bez identyfikatora App Store w Info.plist przycisk jest ukryty.
    #expect(ServerFailure.outdated(minimum: "2.0").action == nil)
    #expect(ServerFailure.notAgentsProject.action == nil)
  }

  @Test func kodQRTegoSamegoSerwera() throws {
    let link = try #require(Connection.parse("agentsproject://connect?server=https%3A%2F%2Fprojekty.firma.pl&key=ap_app_Ab12SECRET"))
    #expect(ScannedCode(link, verified: URL(string: "https://projekty.firma.pl/")!) == .sameServer(link))
    #expect(ScannedCode(link, verified: nil) == .standalone(link))
    #expect(ScannedCode.keyLabel(link.appKey) == "ap_app_Ab12…")
    #expect(ScannedCode(link, verified: https).mismatchMessage == nil)
  }

  @Test func kodQRInnegoSerwera() throws {
    let link = try #require(Connection.parse("agentsproject://connect?server=https%3A%2F%2Finny.firma.pl%3A8443&key=ap_app_x"))
    let code = ScannedCode(link, verified: https)
    #expect(code == .otherServer(link, verified: https))
    #expect(code.mismatchMessage == "Kod jest dla inny.firma.pl:8443, a sprawdzony serwer to projekty.firma.pl.")
    #expect(code.connection == link)
  }
}

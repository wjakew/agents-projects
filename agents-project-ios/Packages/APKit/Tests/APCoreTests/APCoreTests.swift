import Foundation
import Testing

@testable import APCore

// Przypadki jak w packages/shared/src/mobile.test.ts, żeby aplikacja i serwer czytały adresy tak samo.
@Suite("Adres serwera i kod QR")
struct ConnectionTests {
  @Test func dopisujeHttpsIUsuwaŚcieżkę() {
    #expect(Connection.normalizeServer(" projekty.firma.pl/login ")?.absoluteString == "https://projekty.firma.pl")
    #expect(
      Connection.normalizeServer("https://projekty.firma.pl:8443/")?.absoluteString == "https://projekty.firma.pl:8443")
  }

  @Test func odrzucaHttpPozaLocalhostIDaneLogowania() {
    #expect(Connection.normalizeServer("http://projekty.firma.pl") == nil)
    #expect(Connection.normalizeServer("http://localhost:3000")?.absoluteString == "http://localhost:3000")
    #expect(Connection.normalizeServer("https://a:b@projekty.firma.pl") == nil)
    #expect(Connection.normalizeServer("ftp://projekty.firma.pl") == nil)
    #expect(Connection.normalizeServer("") == nil)
  }

  @Test func kodQrPrzenosiAdresIKluczWObieStrony() throws {
    let link = Connection(server: try #require(URL(string: "https://projekty.firma.pl")), appKey: "ap_app_abc")
    #expect(Connection.parse(link.uri.absoluteString) == link)
    #expect(link.apiURL.absoluteString == "https://projekty.firma.pl/api/v1")
  }

  @Test func czytaLinkZSerweraZKodowaniemProcentowym() {
    let parsed = Connection.parse("agentsproject://connect?server=https%3A%2F%2Fprojekty.firma.pl&key=ap_app_abc")
    #expect(parsed?.server.absoluteString == "https://projekty.firma.pl")
    #expect(parsed?.appKey == "ap_app_abc")
  }

  @Test func kodZTegoSamegoSerweraCoWpisanyAdres() throws {
    let link = try #require(Connection.parse("agentsproject://connect?server=https%3A%2F%2Fprojekty.firma.pl&key=ap_app_abc"))
    #expect(link.isSameServer(as: try #require(Connection.normalizeServer("Projekty.Firma.pl"))))
    #expect(link.isSameServer(as: try #require(URL(string: "https://projekty.firma.pl/"))))
    #expect(!link.isSameServer(as: try #require(URL(string: "https://projekty.firma.pl:8443"))))
    #expect(!link.isSameServer(as: try #require(URL(string: "https://inny.firma.pl"))))
  }

  @Test func odrzucaObceKodyQr() {
    #expect(Connection.parse("https://projekty.firma.pl") == nil)
    #expect(Connection.parse("agentsproject://connect?server=http%3A%2F%2Fevil.pl&key=ap_app_x") == nil)
    #expect(Connection.parse("agentsproject://connect?server=https%3A%2F%2Fa.pl&key=ap_live_x") == nil)
    #expect(Connection.parse("nie adres") == nil)
  }
}

@Suite("Tekst")
struct TextTests {
  @Test(arguments: [
    (1, "1 zadanie"), (2, "2 zadania"), (4, "4 zadania"), (5, "5 zadań"), (12, "12 zadań"),
    (22, "22 zadania"), (25, "25 zadań"), (0, "0 zadań"),
  ])
  func odmianaLiczebnika(n: Int, expected: String) {
    #expect(Text.plural(n, ("zadanie", "zadania", "zadań")) == expected)
  }

  @Test func inicjały() {
    #expect(Text.initials("Anna Maria Nowak") == "AN")
    #expect(Text.initials("hermes") == "H")
    #expect(Text.initials("  ") == "?")
  }
}

@Suite("Błędy problem+json")
struct APIProblemTests {
  @Test func rozpoznajeTypyZSerwera() throws {
    let json = Data(
      #"{"type":"/problems/step-up-required","title":"Potwierdź","status":401,"detail":"Podaj kod","maxAgeSec":600}"#
        .utf8)
    let problem = try JSONDecoder().decode(APIProblem.self, from: json)
    #expect(problem.kind == .stepUpRequired)
    #expect(problem.message == "Podaj kod")
  }

  @Test func walidacjaPodajeKomunikatPola() throws {
    let json = Data(
      #"{"type":"about:blank","title":"Błąd","status":400,"errors":[{"path":"title","message":"Podaj tytuł"}]}"#.utf8)
    let problem = try JSONDecoder().decode(APIProblem.self, from: json)
    #expect(problem.kind == .validation)
    #expect(problem.message(forField: "title") == "Podaj tytuł")
    #expect(problem.message == "Podaj tytuł")
  }

  @Test func rodzajZKoduGdyTypNieznany() {
    #expect(APIProblem(type: "about:blank", title: "x", status: 429).kind == .rateLimited)
    #expect(APIProblem(type: "about:blank", title: "x", status: 503).kind == .server)
    #expect(APIProblem.unexpected(status: 502).kind == .server)
  }

  @Test func nieznanaWartośćSłownikaNiePsujeDekodowania() throws {
    #expect(TaskStatus(rawValue: "in_progress") == .inProgress)
    #expect(TaskStatus(rawValue: "blocked") == nil)
  }
}

@Suite("Wersja aplikacji")
struct AppVersionTests {
  @Test(arguments: [
    ("1.2.0", "1.2.0", true), ("1.2.1", "1.2.0", true), ("1.10.0", "1.9.2", true), ("1.2", "1.2.0", true),
    ("1.1.9", "1.2.0", false), ("1.2.0", "1.2.1", false), ("2.0.0", "10.0", false), ("1.0.0", "nieznana", true),
    ("1.2.0", "1.2.0-beta", true),
  ])
  func porównanieZMinimalną(own: String, minimum: String, ok: Bool) {
    #expect(AppVersion(marketing: own, build: "1").satisfies(minimum: minimum) == ok)
  }
}

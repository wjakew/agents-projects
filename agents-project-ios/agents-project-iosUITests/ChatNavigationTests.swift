import XCTest

/// Czat: kanał otwarty z listy kanałów i wątek z odpowiedzią agenta. Regresja: przejście do kanału
/// psuło stos nawigacji karty Czat, więc arkusz wątku cofał do listy, a kanały przestawały się otwierać.
@MainActor
final class ChatNavigationTests: XCTestCase {
  func testWatekAgentaNieZamykaKanalu() {
    let app = DemoApp.launch(route: "/chat")
    let general = app.buttons["Kanał ogólny"].firstMatch
    XCTAssertTrue(general.waitForExistence(timeout: 15), "Brak kanału na liście:\n\(app.debugDescription)")
    general.tap()
    XCTAssertTrue(DemoApp.wait(for: "Napisz do #ogólny", in: app), "Kanał się nie otworzył")

    // Wątek z odpowiedzią agenta (Asystent kodu w demie).
    let thread = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "3 odpowiedzi")).firstMatch
    XCTAssertTrue(thread.waitForExistence(timeout: 10), "Brak podsumowania wątku:\n\(app.debugDescription)")
    thread.tap()
    XCTAssertTrue(DemoApp.wait(for: "nav:Wątek", in: app), "Wątek się nie otworzył")
    XCTAssertTrue(DemoApp.wait(for: "Sprawdziłem kontrast przycisków", in: app), "Brak odpowiedzi agenta")

    app.buttons["Zamknij"].firstMatch.tap()
    XCTAssertTrue(app.navigationBars["Wątek"].waitForNonExistence(timeout: 5), "Wątek się nie zamknął")
    // Po zamknięciu wątku dalej jesteśmy w kanale, nie na liście kanałów.
    XCTAssertTrue(DemoApp.wait(for: "Napisz do #ogólny", in: app, timeout: 3), "Wątek cofnął do listy kanałów")
    XCTAssertFalse(app.buttons["Kanał release"].firstMatch.isHittable, "Wątek cofnął do listy kanałów")

    // Powrót i inny kanał: stos nawigacji dalej działa.
    app.navigationBars.buttons["Czat"].firstMatch.tap()
    let release = app.buttons["Kanał release"].firstMatch
    XCTAssertTrue(release.waitForExistence(timeout: 10))
    release.tap()
    XCTAssertTrue(DemoApp.wait(for: "Napisz do #release", in: app), "Kanał release się nie otworzył")
  }

  /// Odpowiedź agenta w wątku #ogólny (dane pokazowe).
  private static let agentReply = "00000000-0000-4000-8000-000000004e8e"

  /// Link `?m=` (powiadomienie o odpowiedzi agenta) przy otwartym już tym samym kanale otwiera wątek.
  func testLinkDoWiadomosciWOtwartymKanale() {
    let app = DemoApp.launch(route: "/chat/ogolny")
    XCTAssertTrue(DemoApp.wait(for: "Napisz do #ogólny", in: app), "Kanał się nie otworzył")
    app.open(URL(string: "agentsproject://chat/ogolny?m=\(Self.agentReply)")!)
    XCTAssertTrue(DemoApp.wait(for: "nav:Wątek", in: app), "Link nie otworzył wątku:\n\(app.debugDescription)")
    XCTAssertTrue(DemoApp.wait(for: "Sprawdziłem kontrast przycisków", in: app), "Brak odpowiedzi agenta")
  }

  /// Link `?m=` do innego kanału niż otwarty: rozmowa tego kanału i wątek, nie poprzedni kanał.
  func testLinkDoWiadomosciZInnegoKanalu() {
    let app = DemoApp.launch(route: "/chat/release")
    XCTAssertTrue(DemoApp.wait(for: "Napisz do #release", in: app), "Kanał się nie otworzył")
    app.open(URL(string: "agentsproject://chat/ogolny?m=\(Self.agentReply)")!)
    XCTAssertTrue(DemoApp.wait(for: "nav:Wątek", in: app), "Link nie otworzył wątku:\n\(app.debugDescription)")
    app.buttons["Zamknij"].firstMatch.tap()
    XCTAssertTrue(DemoApp.wait(for: "Napisz do #ogólny", in: app), "Pod wątkiem nie ma kanału #ogólny")
  }
}

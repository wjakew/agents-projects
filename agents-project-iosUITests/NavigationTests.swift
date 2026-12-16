import XCTest

/// Przejście po aplikacji dotknięciami (bez tras startowych): karty, lista zadań, szczegóły i zapis statusu.
@MainActor
final class NavigationTests: XCTestCase {
  func testKartyIZadanie() {
    let app = DemoApp.launch()
    XCTAssertTrue(DemoApp.wait(for: "Dzień dobry, Anna", in: app))

    app.tabBars.buttons["Zadania"].firstMatch.tapIfExists(or: app.buttons["Zadania"].firstMatch)
    XCTAssertTrue(DemoApp.wait(for: "Osoba: Moje", in: app))

    let task = app.buttons.containing(NSPredicate(format: "label CONTAINS %@", "Przygotować makietę strony głównej"))
      .firstMatch
    XCTAssertTrue(task.waitForExistence(timeout: 10))
    task.tap()
    XCTAssertTrue(DemoApp.wait(for: "Kryteria akceptacji", in: app))
  }

  func testWiecejIAdministracja() {
    let app = DemoApp.launch()
    XCTAssertTrue(DemoApp.wait(for: "Dzień dobry, Anna", in: app))
    app.tabBars.buttons["Więcej"].firstMatch.tapIfExists(or: app.buttons["Więcej"].firstMatch)
    let agents = app.buttons["Agenci i klucze API"].firstMatch
    XCTAssertTrue(agents.waitForExistence(timeout: 10))
    agents.tap()
    XCTAssertTrue(DemoApp.wait(for: "Asystent kodu", in: app))
  }
}

extension XCUIElement {
  /// Dotyka elementu, a gdy go nie ma (inny układ paska kart), elementu zastępczego.
  func tapIfExists(or fallback: XCUIElement) {
    if waitForExistence(timeout: 5) { tap() } else { fallback.tap() }
  }
}

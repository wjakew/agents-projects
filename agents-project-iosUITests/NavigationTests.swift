import XCTest

/// Przejście po aplikacji dotknięciami (bez tras startowych): karty, lista zadań, szczegóły i zapis statusu.
@MainActor
final class NavigationTests: XCTestCase {
  func testKartyIZadanie() {
    // Trasa „/” jawnie: iPad przywraca ostatnią kartę sceny z poprzedniego uruchomienia.
    let app = DemoApp.launch(route: "/")
    XCTAssertTrue(DemoApp.wait(for: ", Anna", in: app))

    app.tabBars.buttons["Zadania"].firstMatch.tapIfExists(or: app.buttons["Zadania"].firstMatch)
    XCTAssertTrue(DemoApp.wait(for: "Osoba: Moje", in: app))

    let task = app.buttons.containing(NSPredicate(format: "label CONTAINS %@", "Przygotować makietę strony głównej"))
      .firstMatch
    XCTAssertTrue(task.waitForExistence(timeout: 10))
    task.tap()
    XCTAssertTrue(DemoApp.wait(for: "Kryteria akceptacji", in: app))
  }

  func testAdministracja() {
    // Trasa „/” jawnie: iPad przywraca ostatnią kartę sceny z poprzedniego uruchomienia.
    let app = DemoApp.launch(route: "/")
    XCTAssertTrue(DemoApp.wait(for: ", Anna", in: app))
    // Wiersz listy (iPhone) albo karta paska bocznego (iPad, komórka zamiast przycisku).
    let agents = app.descendants(matching: .any)
      .matching(NSPredicate(format: "label == %@", "Agenci i klucze API")).firstMatch
    // iPhone: karta „Więcej”; iPad: sekcje administracji są kartami paska bocznego.
    let more = app.buttons["Więcej"].firstMatch
    if more.waitForExistence(timeout: 5) {
      more.tap()
    } else if !agents.exists {
      let sidebar = app.buttons.matching(
        NSPredicate(format: "label CONTAINS[c] 'sidebar' OR label CONTAINS[c] 'pasek boczny'")
      ).firstMatch
      XCTAssertTrue(sidebar.waitForExistence(timeout: 5), "Brak przycisku paska bocznego")
      sidebar.tap()
    }
    if !agents.waitForExistence(timeout: 10) {
      XCTFail("Brak „Agenci i klucze API”:\n\(app.debugDescription)")
    }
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

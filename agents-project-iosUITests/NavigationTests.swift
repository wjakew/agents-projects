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

  /// Wytyczna App Store 5.1.1(v): konto da się usunąć z aplikacji (ADR-027 w monorepo).
  func testUsuniecieKonta() {
    let app = DemoApp.launch(route: "/account")
    XCTAssertTrue(DemoApp.wait(for: "nav:Konto", in: app))
    let delete = app.buttons["Usuń konto"].firstMatch
    for _ in 0..<8 where !delete.isHittable { app.swipeUp() }
    XCTAssertTrue(delete.isHittable, "Brak „Usuń konto”:\n\(app.debugDescription)")
    delete.tap()

    XCTAssertTrue(DemoApp.wait(for: "nav:Usuń konto", in: app))
    let confirm = app.buttons["Usuń konto na stałe"].firstMatch
    XCTAssertFalse(confirm.isEnabled, "Przycisk aktywny bez hasła")
    let password = app.secureTextFields["Hasło"].firstMatch
    password.tap()
    password.typeText("demo-haslo-1234")
    let code = app.descendants(matching: .any)["Kod z aplikacji uwierzytelniającej"].firstMatch
    if code.waitForExistence(timeout: 2) {
      code.tap()
      code.typeText("123456")
    }
    XCTAssertTrue(confirm.isEnabled, "Przycisk nieaktywny po wpisaniu danych:\n\(app.debugDescription)")
    confirm.tap()
    let alert = app.alerts["Usunąć konto na stałe?"]
    XCTAssertTrue(alert.waitForExistence(timeout: 5), "Brak potwierdzenia:\n\(app.debugDescription)")
    alert.buttons["Usuń konto"].tap()

    XCTAssertTrue(DemoApp.wait(for: "Konto zostało usunięte.", in: app, timeout: 20), "Brak komunikatu po usunięciu:\n\(app.debugDescription)")
  }
}

extension XCUIElement {
  /// Dotyka elementu, a gdy go nie ma (inny układ paska kart), elementu zastępczego.
  func tapIfExists(or fallback: XCUIElement) {
    if waitForExistence(timeout: 5) { tap() } else { fallback.tap() }
  }
}

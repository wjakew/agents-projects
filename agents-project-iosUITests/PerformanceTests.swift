import XCTest

/// Pomiary wydajności na dużym zestawie danych pokazowych (`-APDemoScale large`: 1000 zadań,
/// tablica WEB z 300 kartami, diagram ze 160 węzłami). Wyniki porównywać na tym samym symulatorze.
@MainActor
final class PerformanceTests: XCTestCase {
  /// Zimny start aż do pierwszej klatki zalogowanej powłoki.
  func testZimnyStart() {
    let options = XCTMeasureOptions()
    options.iterationCount = 5
    measure(metrics: [XCTApplicationLaunchMetric(waitUntilResponsive: true)], options: options) {
      let app = XCUIApplication()
      app.launchArguments = ["-APDemo"]
      app.launch()
    }
  }

  /// Przewijanie listy Zadania z 1000 zadań (filtr „Wszyscy”).
  func testPrzewijanieListyZadan() {
    let app = DemoApp.launch(route: "/tasks", scale: "large")
    XCTAssertTrue(DemoApp.wait(for: "Osoba: Moje", in: app))
    app.buttons["Osoba: Moje"].firstMatch.tap()
    app.buttons["Wszyscy"].firstMatch.tap()
    XCTAssertTrue(DemoApp.wait(for: "Osoba, dowolny", in: app))
    let list = app.collectionViews.firstMatch
    XCTAssertTrue(list.waitForExistence(timeout: 10))

    let options = XCTMeasureOptions()
    options.invocationOptions = [.manuallyStop]
    measure(metrics: [XCTOSSignpostMetric.scrollingAndDecelerationMetric], options: options) {
      list.swipeUp(velocity: .fast)
      list.swipeUp(velocity: .fast)
      stopMeasuring()
      list.swipeDown(velocity: .fast)
      list.swipeDown(velocity: .fast)
    }
  }

  /// Otwarcie tablicy projektu z 300 kartami z listy projektów (do pierwszej widocznej karty).
  func testOtwarcieTablicy300Kart() {
    let app = DemoApp.launch(route: "/projects", scale: "large")
    let project = app.buttons.containing(NSPredicate(format: "label CONTAINS %@", "Strona internetowa")).firstMatch
    XCTAssertTrue(project.waitForExistence(timeout: 15))
    let card = app.descendants(matching: .any)
      .matching(NSPredicate(format: "label CONTAINS %@", "Naprawić błąd sortowania listy")).firstMatch

    let options = XCTMeasureOptions()
    options.invocationOptions = [.manuallyStop]
    measure(metrics: [XCTClockMetric(), XCTCPUMetric(application: app), XCTMemoryMetric(application: app)], options: options) {
      project.tap()
      XCTAssertTrue(card.waitForExistence(timeout: 15))
      stopMeasuring()
      app.navigationBars.buttons.element(boundBy: 0).tap()
      XCTAssertTrue(project.waitForExistence(timeout: 10))
    }
  }

  /// Otwarcie diagramu ze 160 węzłami i 159 krawędziami z listy diagramów.
  func testOtwarcieDuzegoDiagramu() {
    let app = DemoApp.launch(route: "/diagrams", scale: "large")
    let title = "Mapa usług (duży diagram)"
    let row = app.buttons.containing(NSPredicate(format: "label CONTAINS %@", title)).firstMatch
    XCTAssertTrue(row.waitForExistence(timeout: 15))
    let opened = app.navigationBars[title]

    let options = XCTMeasureOptions()
    options.invocationOptions = [.manuallyStop]
    measure(metrics: [XCTClockMetric(), XCTCPUMetric(application: app)], options: options) {
      row.tap()
      XCTAssertTrue(opened.waitForExistence(timeout: 15))
      stopMeasuring()
      app.navigationBars.buttons.element(boundBy: 0).tap()
      XCTAssertTrue(row.waitForExistence(timeout: 10))
    }
  }
}

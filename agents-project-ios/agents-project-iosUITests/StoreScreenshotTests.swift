import XCTest

/// Zrzuty do App Store: kilka najmocniejszych ekranów w trybie pokazowym, jasny motyw, i na końcu ekran
/// startowy z widgetami. iPhone w pionie,
/// iPad w poziomie (lista i szczegóły obok siebie). Pliki PNG trafiają do `AP_SCREENSHOT_DIR`
/// (przy `xcodebuild`: `TEST_RUNNER_AP_SCREENSHOT_DIR`); całość uruchamia `scripts/store-screenshots.sh`,
/// który wcześniej ustawia czysty pasek stanu (9:41, pełna bateria).
@MainActor
final class StoreScreenshotTests: XCTestCase {
  /// Kolejność jak w App Store: pierwszy zrzut widać w wynikach wyszukiwania.
  static var screens: [DemoScreen] {
    [
      DemoScreen(name: "01-moj-dzien", route: "/", marker: ", Anna"),
      DemoScreen(name: "02-tablica", route: "/projects/WEB", marker: "Tablica"),
      DemoScreen(name: "03-zadanie", route: "/tasks?task=WEB-1", marker: "Kryteria akceptacji"),
      DemoScreen(name: "04-propozycje", route: "/proposals", marker: "Podniesienie priorytetu i nowy termin"),
      // iPad: pełne płótno diagramu; iPhone pokazuje diagram drobno, więc tam notatka w markdown.
      DemoApp.deviceName == "ipad"
        ? DemoScreen(name: "05-diagram", route: "/diagrams/D-1", marker: "Architektura systemu")
        : DemoScreen(name: "05-notatka", route: "/notes/N-1", marker: "Ruch testowy"),
      // iPad: lista agentów i szczegóły „Asystenta kodu” obok siebie.
      DemoApp.deviceName == "ipad"
        ? DemoScreen(name: "06-agenci", route: "/admin/agents/00000000-0000-4000-8000-000000000065", marker: "Asystent kodu")
        : DemoScreen(name: "06-agenci", route: "/admin/agents", marker: "Asystent kodu"),
    ]
  }

  func testZrzutyDoAppStore() {
    continueAfterFailure = true
    XCUIDevice.shared.orientation = DemoApp.deviceName == "ipad" ? .landscapeLeft : .portrait
    defer { XCUIDevice.shared.orientation = .portrait }
    for screen in Self.screens {
      let app = DemoApp.launch(route: screen.route, look: .light)
      XCTAssertTrue(DemoApp.wait(for: screen.marker, in: app), "Ekran \(screen.name) nie pokazał „\(screen.marker)”")
      // Przejścia, wczytanie danych i awatarów z serwera pokazowego.
      Thread.sleep(forTimeInterval: 2)
      capture("\(DemoApp.deviceName)-\(screen.name)")
      app.terminate()
    }
    captureWidgets()
  }

  /// Ostatni zrzut: ekran startowy z widgetami. Układ widgetów przygotowuje się raz ręcznie na symulatorze
  /// (zob. `docs/app-store/README.md`); test tylko odświeża ich dane i znajduje stronę z widgetami.
  private func captureWidgets() {
    // Aplikacja w trybie pokazowym publikuje migawkę dla widgetów i każe WidgetKit je przeładować.
    let app = DemoApp.launch(route: "/", look: .light)
    XCTAssertTrue(DemoApp.wait(for: ", Anna", in: app), "Aplikacja nie wystartowała przed zrzutem widgetów")
    Thread.sleep(forTimeInterval: 2)
    XCUIDevice.shared.press(.home)
    Thread.sleep(forTimeInterval: 1.5)
    // Drugie naciśnięcie na ekranie startowym przenosi na pierwszą stronę; dalej szukamy w prawo.
    XCUIDevice.shared.press(.home)
    Thread.sleep(forTimeInterval: 1.5)
    let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    // Ikony i widgety springboarda XCUITest widzi jako `.icon`, nie przyciski, więc dowolny typ.
    let widgets = springboard.descendants(matching: .any).matching(
      NSPredicate(format: "label == 'Agents Project' AND value CONTAINS[c] 'wid'")
    )
    var found = false
    for _ in 0..<4 {
      // `isHittable` bywa fałszywe dla widgetów (zdalne widoki), więc liczy się ramka w obrębie ekranu.
      let screen = springboard.frame
      if widgets.allElementsBoundByIndex.contains(where: { $0.exists && screen.contains($0.frame) }) {
        found = true
        break
      }
      springboard.swipeLeft()
      Thread.sleep(forTimeInterval: 1)
    }
    guard found else {
      let tree = XCTAttachment(string: springboard.debugDescription)
      tree.name = "springboard"
      tree.lifetime = .keepAlways
      add(tree)
      XCTFail("Brak widgetów Agents Project na ekranie startowym: dodaj je raz ręcznie (README zrzutów)")
      return
    }
    // Przeładowanie osi czasu widgetów i wczytanie danych.
    Thread.sleep(forTimeInterval: 3)
    capture("\(DemoApp.deviceName)-07-widgety")
  }

  /// Jak `DemoApp.capture`, ale z obrazem obróconym w pikselach: zrzut iPada w poziomie ma piksele matrycy
  /// w pionie i tylko znacznik orientacji EXIF, którego App Store Connect i część przeglądarek nie uwzględnia.
  private func capture(_ name: String) {
    let image = XCUIScreen.main.screenshot().image
    let format = UIGraphicsImageRendererFormat()
    format.scale = image.scale
    let upright = UIGraphicsImageRenderer(size: image.size, format: format).image { _ in
      image.draw(in: CGRect(origin: .zero, size: image.size))
    }
    let attachment = XCTAttachment(image: upright)
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
    if let dir = ProcessInfo.processInfo.environment["AP_SCREENSHOT_DIR"], !dir.isEmpty, let png = upright.pngData() {
      let folder = URL(fileURLWithPath: dir, isDirectory: true)
      try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      try? png.write(to: folder.appending(path: "\(name).png"))
    }
  }
}

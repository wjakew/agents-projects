import XCTest

/// Zrzuty kluczowych ekranów w trybie pokazowym: jasny, ciemny i największy tekst dostępności. Urządzenie
/// wybiera cel testów (iPhone albo iPad). Zrzuty są załącznikami w wynikach testów, a z `AP_SCREENSHOT_DIR`
/// (przy `xcodebuild`: `TEST_RUNNER_AP_SCREENSHOT_DIR`) także plikami PNG.
@MainActor
final class ScreenTourTests: XCTestCase {
  func testTourJasny() { tour(.light) }
  func testTourCiemny() { tour(.dark) }
  func testTourNajwiekszyTekst() { tour(.largestText) }

  private func tour(_ look: DemoLook) {
    continueAfterFailure = true
    defer { XCUIDevice.shared.appearance = .light }
    for screen in DemoScreen.tour {
      let app = DemoApp.launch(route: screen.route, look: look)
      let marker = screen.marker(for: look)
      XCTAssertTrue(DemoApp.wait(for: marker, in: app), "Ekran \(screen.name) nie pokazał „\(marker)”")
      // Animacje przejścia i wczytanie danych z serwera pokazowego.
      Thread.sleep(forTimeInterval: 1.2)
      DemoApp.capture("\(DemoApp.deviceName)-\(look.rawValue)-\(screen.name)", in: self)
      app.terminate()
    }
  }
}

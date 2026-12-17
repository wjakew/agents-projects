import XCTest

/// Ekran aplikacji w trybie pokazowym: trasa startowa (`-APDemoRoute`) i tekst, który na nim widać.
struct DemoScreen: Sendable {
  let name: String
  let route: String
  /// Tekst albo tytuł, po którym poznajemy, że ekran się wczytał.
  let marker: String
  /// Znacznik przy największym tekście, gdy `marker` jest wtedy poza leniwie wczytaną częścią ekranu.
  var largeTextMarker: String?

  func marker(for look: DemoLook) -> String {
    look == .largestText ? largeTextMarker ?? marker : marker
  }

  static let tour: [DemoScreen] = [
    DemoScreen(name: "01-moj-dzien", route: "/", marker: ", Anna"),  // powitanie zależy od pory dnia
    DemoScreen(name: "02-zadania", route: "/tasks", marker: "Osoba: Moje"),
    DemoScreen(name: "03-tablica", route: "/projects/WEB", marker: "Tablica"),
    DemoScreen(name: "04-zadanie", route: "/tasks?task=WEB-1", marker: "Kryteria akceptacji", largeTextMarker: "nav:WEB-1"),
    DemoScreen(name: "05-propozycje", route: "/proposals", marker: "Podniesienie priorytetu i nowy termin"),
    DemoScreen(name: "06-notatki", route: "/notes", marker: "Plan wdrożenia strony"),
    DemoScreen(name: "07-diagram", route: "/diagrams/D-1", marker: "Architektura systemu"),
    DemoScreen(name: "08-konto", route: "/account", marker: "Konto"),
    DemoScreen(name: "09-agenci", route: "/admin/agents", marker: "Asystent kodu"),
    DemoScreen(name: "10-agent-ai", route: "/agent", marker: "Podsumowanie sprintu 48", largeTextMarker: "zapytań dziś"),
    DemoScreen(name: "11-admin-agent-ai", route: "/admin/assistant", marker: "Agent włączony"),
  ]
}

/// Wariant wyglądu do zrzutów: jasny, ciemny, największy rozmiar tekstu dostępności.
enum DemoLook: String, CaseIterable, Sendable {
  case light = "jasny"
  case dark = "ciemny"
  case largestText = "tekst-AX5"
}

@MainActor
enum DemoApp {
  /// Aplikacja w trybie pokazowym, opcjonalnie od razu na ekranie `route`.
  static func launch(
    route: String? = nil, scale: String? = nil, look: DemoLook = .light, extra: [String] = []
  ) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments = ["-APDemo"] + extra
    if let route { app.launchArguments += ["-APDemoRoute", route] }
    if let scale { app.launchArguments += ["-APDemoScale", scale] }
    XCUIDevice.shared.appearance = look == .dark ? .dark : .light
    app.launchArguments += ["-APDemoAppearance", look == .dark ? "dark" : "light"]
    if look == .largestText {
      app.launchArguments += ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
    }
    app.launch()
    return app
  }

  /// Czeka, aż na ekranie pojawi się element z tekstem `marker` (etykieta albo wartość) albo pasek `nav:…`.
  @discardableResult
  static func wait(for marker: String, in app: XCUIApplication, timeout: TimeInterval = 15) -> Bool {
    // „nav:Tytuł”: pasek nawigacji arkusza, gdy tekst treści jest też w wierszu listy pod spodem.
    if marker.hasPrefix("nav:") {
      return app.navigationBars[String(marker.dropFirst(4))].waitForExistence(timeout: timeout)
    }
    let predicate = NSPredicate(format: "label CONTAINS %@ OR identifier == %@ OR value == %@", marker, marker, marker)
    let element = app.descendants(matching: .any).matching(predicate).firstMatch
    return element.waitForExistence(timeout: timeout)
  }

  static var deviceName: String {
    UIDevice.current.userInterfaceIdiom == .pad ? "ipad" : "iphone"
  }

  /// Zrzut ekranu jako załącznik testu i (gdy ustawiono `AP_SCREENSHOT_DIR`) plik PNG na dysku.
  static func capture(_ name: String, in test: XCTestCase) {
    let screenshot = XCUIScreen.main.screenshot()
    let attachment = XCTAttachment(screenshot: screenshot)
    attachment.name = name
    attachment.lifetime = .keepAlways
    test.add(attachment)
    if let dir = ProcessInfo.processInfo.environment["AP_SCREENSHOT_DIR"], !dir.isEmpty {
      let folder = URL(fileURLWithPath: dir, isDirectory: true)
      try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      try? screenshot.pngRepresentation.write(to: folder.appending(path: "\(name).png"))
    }
  }
}

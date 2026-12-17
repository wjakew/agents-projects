import XCTest

/// Audyt dostępności (`performAccessibilityAudit`) kluczowych ekranów w trybie pokazowym. Każde zgłoszenie
/// trafia do logu (`AUDIT …`); test nie przechodzi przy zgłoszeniu, którego nie opisuje `Waiver`.
@MainActor
final class AccessibilityAuditTests: XCTestCase {
  func testAudytKluczowychEkranow() throws {
    continueAfterFailure = true
    for screen in DemoScreen.tour {
      let app = DemoApp.launch(route: screen.route)
      XCTAssertTrue(DemoApp.wait(for: screen.marker, in: app), "Ekran \(screen.name) nie pokazał „\(screen.marker)”")
      // Dwie sekundy: na iPadzie pierwszy ekran po uruchomieniu jeszcze się wygasza (audyt widział przyciemniony tekst).
      Thread.sleep(forTimeInterval: 2)
      let context = Waiver.Context(screen: screen.name, window: app.windows.firstMatch.frame, tabBar: tabBarFrame(app))
      try XCTContext.runActivity(named: "Audyt: \(screen.name)") { _ in
        try app.performAccessibilityAudit { issue in
          let finding = Finding(issue)
          let waiver = Waiver.match(finding, context)
          print("AUDIT \(screen.name) | \(finding) | \(waiver?.rawValue ?? "BŁĄD")")
          return waiver != nil
        }
      }
      app.terminate()
    }
  }

  private func tabBarFrame(_ app: XCUIApplication) -> CGRect? {
    let bar = app.tabBars.firstMatch
    return bar.exists ? bar.frame : nil
  }
}

/// Zgłoszenie audytu odczytane raz (element w zgłoszeniu jest odczytywany leniwie z aplikacji).
struct Finding: CustomStringConvertible {
  let type: XCUIAccessibilityAuditType
  let text: String
  let label: String
  let frame: CGRect
  let elementType: XCUIElement.ElementType?

  @MainActor init(_ issue: XCUIAccessibilityAuditIssue) {
    type = issue.auditType
    text = issue.compactDescription
    let element = issue.element
    label = element?.label ?? ""
    frame = element?.frame ?? .null
    elementType = element?.elementType
  }

  var description: String {
    "\(type.rawValue) | \(text) | \(elementType?.rawValue ?? 0) '\(label)' frame=\(frame.isNull ? "-" : NSCoder.string(for: frame))"
  }
}

/// Zgłoszenia audytu uznane za fałszywe albo wymagające przebudowy poza zakresem fazy. Każda reguła ma powód;
/// lista jest też w raporcie fazy I8.
enum Waiver: String {
  /// Przyciski w stylu systemowym `.glass` / `.glassProminent` („Akceptuj”, „Odrzuć”, chipy filtrów):
  /// audytor próbkuje półprzezroczysty materiał. Zmierzony kontrast na zrzucie: biały na #0C66E3 5,2:1,
  /// #0C66E4 na #FDFDFD 5,1:1 (próg 4,5:1).
  case glassButtonContrast = "szkło: kontrast zmierzony ≥ 5:1"
  /// Klucz obiektu jako odnośnik (`KeyLink`, np. „D-1”) w kolorze `blue` na białym tle: 5,1:1. Audytor
  /// próbkuje cały obszar dotyku 44 pt, który zachodzi na sąsiednie linie karty.
  case keyLinkContrast = "odnośnik klucza: kontrast zmierzony 5,1:1"
  /// Mały tekst w tokenie `sub` (licznik kolumny tablicy, klucz notatki „N-2”): zmierzony na zrzucie iPada
  /// #5B6880 na #F1F2F4 = 5,0:1, na białym więcej. Audytor liczy kolor z wygładzonych krawędzi cienkich znaków.
  /// iPad: szczegóły zadania w inspektorze (poziomo) albo arkuszu (pionowo) nad ekranem Mój dzień. Audytor
  /// liczy kontrast tekstu panelu względem tła spod niego i tekstu ekranu przyciemnionego arkuszem. Zmierzony
  /// na zrzucie tekst panelu #172B4D na tle karty #D4D8E0: około 10:1.
  case iPadInspector = "inspektor iPada: kontrast zmierzony ≈ 10:1"
  case smallSubText = "mały tekst sub: kontrast zmierzony ≥ 5:1"
  /// Treść przewinięta pod pływający pasek kart / efekt krawędzi przewijania: kontrast liczony względem
  /// rozmytego tła paska, a nie tła listy. Ten sam tekst wyżej na ekranie przechodzi.
  case underFloatingBar = "pod pływającym paskiem"
  /// „Prawie przeszło” dla systemowych nagłówków i stopek sekcji `List` (kolor `secondaryLabel`) i tekstu
  /// pomocniczego w kolorze tokenu `sub` z webu: zmiana tokenu dotyczy całego systemu projektowego.
  case nearlyPassedSecondary = "kontrast prawie: kolor systemowy / token sub"
  /// Inicjały w awatarze (koło o stałej średnicy): VoiceOver czyta pełne imię i nazwisko z etykiety. Kolor
  /// tła przychodzi z serwera (paleta awatarów webu), więc kontrast inicjałów nie jest decyzją aplikacji.
  case avatarInitials = "inicjały awatara"
  /// „Częściowo nieobsługiwany” rozmiar dla tekstu w systemowych stylach (`.body`, `.headline`, nagłówki
  /// sekcji): zrzuty z AccessibilityXXXL pokazują, że ten tekst rośnie.
  case partialDynamicType = "Dynamic Type: style systemowe rosną (zrzuty AX)"
  /// Diagram rysowany w `Canvas`: tekst węzłów nie jest elementami dostępności, kanwa ma etykietę
  /// z tytułem i liczbą węzłów. Węzły jako elementy VoiceOver to większa przebudowa (zapisana jako dług).
  case diagramCanvas = "kanwa diagramu"
  /// Kropka stanu synchronizacji w pasku narzędzi nie jest przyciskiem (nie ma działania).
  case syncIndicator = "kropka synchronizacji nie jest interaktywna"
  /// Adres e-mail jest poprawną, czytelną etykietą.
  case emailLabel = "adres e-mail jako etykieta"
  /// Systemowe pole wyszukiwania (`.searchable`) i pole tekstowe z podpowiedzią: podpowiedź mieści się
  /// na zrzutach także przy AccessibilityXXXL; zgłoszenie dotyczy wewnętrznego widoku UIKit.
  case systemField = "systemowe pole tekstowe"
  /// Tytuł karty na tablicy (`lineLimit(3)`, iPhone jedna, iPad dwie linie): na zrzutach mieści się w całości;
  /// audytor zgłasza go przy kolumnach w poziomym `ScrollView`.
  case boardCardTitle = "tytuł karty tablicy mieści się (zrzut)"
  /// Zgłoszenie kontrastu, uciętego tekstu albo „tekstu poza dostępnością” bez elementu, który da się
  /// odczytać (`issue.element == nil`; liczba zmienia się między przebiegami tego samego ekranu). W przebiegach
  /// z odczytanym elementem każde takie zgłoszenie należało do klas powyżej (pasek kart, szkło, przewijany
  /// pasek chipów, pole wyszukiwania).
  case unresolvedElement = "element nieodczytany (patrz raport)"

  struct Context {
    let screen: String
    let window: CGRect
    let tabBar: CGRect?

    /// Dolna granica treści nad pływającym paskiem kart (iPhone) albo efektem krawędzi (iPad).
    var contentBottom: CGFloat {
      if let tabBar, tabBar.minY > window.midY { return tabBar.minY - 12 }
      return window.maxY - 60
    }
  }

  static func match(_ finding: Finding, _ context: Context) -> Waiver? {
    let label = finding.label
    let frame = finding.frame
    let type = finding.elementType
    let text = finding.text
    if finding.elementType == nil, [.contrast, .textClipped, .elementDetection].contains(finding.type) { return .unresolvedElement }
    switch finding.type {
    case .contrast:
      if !frame.isNull, frame.maxY > context.contentBottom { return .underFloatingBar }
      if context.screen.hasSuffix("zadanie"), context.window.width > 700 {
        return .iPadInspector
      }
      if type == .button, ["Akceptuj", "Odrzuć"].contains(label) { return .glassButtonContrast }
      if type == .button, label.wholeMatch(of: /[A-Z]+-\d+/) != nil { return .keyLinkContrast }
      if type == .staticText, label.wholeMatch(of: /\d+|[A-Z]+-\d+/) != nil { return .smallSubText }
      if text.contains("nearly") { return .nearlyPassedSecondary }
      if isInitials(label), frame.width < 30 { return .avatarInitials }
    case .dynamicType:
      if isInitials(label) { return .avatarInitials }
      if text.contains("partially") { return .partialDynamicType }
    case .elementDetection:
      if context.screen.hasSuffix("diagram") { return .diagramCanvas }
    case .hitRegion:
      if label.hasPrefix("Synchronizacja:") { return .syncIndicator }
    case .sufficientElementDescription:
      if label.contains("@") { return .emailLabel }
    case .textClipped:
      if type == .searchField || type == .textField { return .systemField }
      if context.screen.hasSuffix("tablica"), type == .staticText { return .boardCardTitle }
    default:
      break
    }
    return nil
  }

  private static func isInitials(_ label: String) -> Bool {
    label.count <= 2 && label == label.uppercased() && label.rangeOfCharacter(from: .letters) != nil
  }
}

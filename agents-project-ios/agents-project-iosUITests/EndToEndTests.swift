import CryptoKit
import XCTest

/// Przebieg na prawdziwym serwerze z monorepo (scripts/e2e.sh): link połączenia w argumencie startu,
/// logowanie z kodem TOTP, nowe zadanie, decyzja o propozycji agenta, nowa notatka i wylogowanie.
/// Bez zmiennych AP_E2E_* (zwykłe testy UI w trybie pokazowym) test jest pomijany.
@MainActor
final class EndToEndTests: XCTestCase {
  private var server: E2EServer!
  private var app: XCUIApplication!

  override func setUp() async throws {
    guard let server = E2EServer.fromEnvironment() else {
      throw XCTSkip("Brak serwera testowego: uruchom scripts/e2e.sh")
    }
    self.server = server
    continueAfterFailure = false
  }

  /// iPad: poziomo, żeby pasek boczny był stale widoczny (notatki i ustawienia są tylko w nim).
  private var isPad: Bool { UIDevice.current.userInterfaceIdiom == .pad }

  func testPelnyPrzebieg() throws {
    if isPad { XCUIDevice.shared.orientation = .landscapeLeft }
    app = XCUIApplication()
    app.launchArguments = ["-APConnectLink", server.link]
    app.launch()

    try signIn()
    try createTask()
    try acceptProposal()
    try createNote()
    try signOut()
  }

  // MARK: Kroki

  private func signIn() throws {
    // Link z argumentu startu: aplikacja łączy się z serwerem i od razu pokazuje logowanie.
    let email = app.textFields["anna@firma.pl"]
    XCTAssertTrue(email.waitForExistence(timeout: 30), "Brak ekranu logowania:\n\(app.debugDescription)")
    email.tap()
    email.typeText(server.email)
    let password = app.secureTextFields.firstMatch
    password.tap()
    password.typeText(server.password)
    app.buttons["Zaloguj się"].firstMatch.tap()

    // Drugi krok: kod z kroku czasu, którego serwer jeszcze nie widział (każdy krok działa raz).
    let code = app.textFields["Kod z aplikacji uwierzytelniającej"]
    XCTAssertTrue(code.waitForExistence(timeout: 20), "Brak ekranu kodu:\n\(app.debugDescription)")
    for attempt in 0..<2 {
      code.typeText(server.totp.nextCode())
      if DemoApp.wait(for: ", Anna", in: app, timeout: 20) {
        dismissSavePasswordAlert()
        return
      }
      XCTAssertEqual(attempt, 0, "Logowanie kodem TOTP nie powiodło się:\n\(app.debugDescription)")
      code.tap()
    }
  }

  private func createTask() throws {
    tab("Zadania")
    XCTAssertTrue(DemoApp.wait(for: "Osoba: Moje", in: app), "Brak listy zadań:\n\(app.debugDescription)")
    let create = app.navigationBars["Zadania"].buttons["Utwórz"]
    XCTAssertTrue(create.waitForExistence(timeout: 10), "Brak przycisku Utwórz:\n\(app.debugDescription)")
    create.tap()
    let sheet = app.navigationBars["Nowe zadanie"]
    if !sheet.waitForExistence(timeout: 10) {
      // Menu zamiast akcji głównej.
      let item = app.buttons["Nowe zadanie"].firstMatch
      XCTAssertTrue(item.waitForExistence(timeout: 5), "Brak arkusza nowego zadania:\n\(app.debugDescription)")
      item.tap()
      XCTAssertTrue(sheet.waitForExistence(timeout: 10), "Brak arkusza nowego zadania:\n\(app.debugDescription)")
    }
    // Pole wielowierszowe (axis: .vertical) bywa polem tekstowym albo widokiem tekstu.
    let title = app.descendants(matching: .any)
      .matching(NSPredicate(format: "(elementType == %lu OR elementType == %lu) AND placeholderValue == %@",
        XCUIElement.ElementType.textField.rawValue, XCUIElement.ElementType.textView.rawValue, "Co trzeba zrobić?"))
      .firstMatch
    XCTAssertTrue(title.waitForExistence(timeout: 10), "Brak pola tytułu:\n\(app.debugDescription)")
    title.typeText(server.taskTitle)
    app.navigationBars["Nowe zadanie"].buttons["Utwórz"].tap()
    // Po zapisie aplikacja otwiera nowe zadanie.
    XCTAssertTrue(
      DemoApp.wait(for: server.taskTitle, in: app, timeout: 15),
      "Nie widać nowego zadania:\n\(app.debugDescription)")
    closeSheetIfAny()
  }

  private func acceptProposal() throws {
    tab("Propozycje")
    let card = app.descendants(matching: .any)
      .matching(NSPredicate(format: "label CONTAINS %@", server.agent)).firstMatch
    XCTAssertTrue(card.waitForExistence(timeout: 15), "Brak propozycji agenta:\n\(app.debugDescription)")
    card.tap()
    let sheet = app.navigationBars.matching(NSPredicate(format: "identifier BEGINSWITH 'Zmiana'")).firstMatch
    _ = sheet.waitForExistence(timeout: 5)
    // Arkusz szczegółów ma własny przycisk; karta na liście pod spodem też może mieć „Akceptuj”.
    let accepts = app.buttons.matching(NSPredicate(format: "label == 'Akceptuj'"))
    XCTAssertTrue(accepts.firstMatch.waitForExistence(timeout: 10), "Brak przycisku Akceptuj:\n\(app.debugDescription)")
    let accept = accepts.allElementsBoundByIndex.last { $0.isHittable } ?? accepts.firstMatch
    accept.tap()
    XCTAssertTrue(
      DemoApp.wait(for: "Propozycja zaakceptowana", in: app, timeout: 15)
        || DemoApp.wait(for: "Zaakceptowana", in: app, timeout: 1),
      "Brak potwierdzenia akceptacji:\n\(app.debugDescription)")
    closeSheetIfAny()
  }

  private func createNote() throws {
    if isPad {
      tab("Notatki")
    } else {
      tab("Więcej")
      let notes = app.buttons["Notatki"].firstMatch
      XCTAssertTrue(notes.waitForExistence(timeout: 10))
      notes.tap()
    }
    let create = app.buttons["Nowa notatka"].firstMatch
    XCTAssertTrue(create.waitForExistence(timeout: 10), "Brak przycisku Nowa notatka:\n\(app.debugDescription)")
    create.tap()
    let title = app.textFields["Tytuł notatki"].firstMatch
    XCTAssertTrue(title.waitForExistence(timeout: 10))
    title.typeText(server.noteTitle)
    app.navigationBars["Nowa notatka"].buttons["Utwórz"].tap()
    XCTAssertTrue(
      DemoApp.wait(for: server.noteTitle, in: app, timeout: 15),
      "Nie widać nowej notatki:\n\(app.debugDescription)")
  }

  private func signOut() throws {
    tab(isPad ? "Ustawienia" : "Więcej")
    // Karta Więcej mogła zostać na notatce: wracamy do korzenia.
    let logout = app.buttons["Wyloguj się"].firstMatch
    for _ in 0..<4 where !logout.exists {
      let back = app.navigationBars.buttons.element(boundBy: 0)
      guard back.exists else { break }
      back.tap()
      _ = logout.waitForExistence(timeout: 2)
    }
    if !logout.isHittable { app.swipeUp() }
    XCTAssertTrue(logout.waitForExistence(timeout: 10), "Brak przycisku Wyloguj się:\n\(app.debugDescription)")
    let row = logout.frame
    logout.tap()
    // Potwierdzenie: drugi przycisk „Wyloguj się” (w okienku przy wierszu albo w arkuszu akcji).
    let buttons = app.buttons.matching(NSPredicate(format: "label == 'Wyloguj się'"))
    let shown = NSPredicate { _, _ in buttons.count > 1 }
    _ = XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: shown, object: nil)], timeout: 5)
    let confirm = buttons.allElementsBoundByIndex.first { $0.frame != row && $0.isHittable }
    XCTAssertNotNil(confirm, "Brak potwierdzenia wylogowania:\n\(app.debugDescription)")
    confirm?.tap()
    XCTAssertTrue(
      app.textFields["anna@firma.pl"].waitForExistence(timeout: 15),
      "Po wylogowaniu brak ekranu logowania:\n\(app.debugDescription)")
  }

  // MARK: Pomocnicze

  /// Karta paska kart (iPhone) albo paska bocznego (iPad).
  private func tab(_ name: String) {
    // iPhone: przycisk paska kart; iPad: wiersz paska bocznego (komórka albo sam tekst).
    let labelled = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", name))
    func pick() -> XCUIElement? {
      let tabBar = app.tabBars.buttons[name].firstMatch
      if tabBar.exists && tabBar.isHittable { return tabBar }
      let all = labelled.allElementsBoundByIndex
      // Zakryty (np. systemowym alertem o zapisaniu hasła) też się nadaje: dotknięcie zamknie alert,
      // a pętla niżej ponowi je do zaznaczenia karty.
      return all.first { $0.isHittable } ?? all.first { $0.elementType == .cell } ?? all.first
    }
    let found = NSPredicate { _, _ in pick() != nil }
    _ = XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: found, object: nil)], timeout: 15)
    guard let button = pick() else {
      XCTFail("Brak karty \(name):\n\(app.debugDescription)")
      return
    }
    // Dotknięcie tuż po zmianie ekranu (np. zaraz po zalogowaniu) bywa gubione: ponawiamy do zaznaczenia.
    for _ in 0..<3 {
      button.tap()
      let selected = NSPredicate(format: "selected == true")
      if XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: selected, object: button)], timeout: 3)
        == .completed
      { return }
    }
  }

  /// System proponuje zapisanie hasła po logowaniu (na iPadzie zwykle); alert przechwyciłby następne dotknięcie.
  private func dismissSavePasswordAlert() {
    let alert = app.alerts.firstMatch
    guard alert.waitForExistence(timeout: 5) else { return }
    let notNow = alert.buttons["Nie teraz"]
    if notNow.exists { notNow.tap() } else { alert.buttons.element(boundBy: alert.buttons.count - 1).tap() }
  }

  /// Zamyka arkusz (zadanie albo propozycja), jeśli jest otwarty.
  private func closeSheetIfAny() {
    let close = app.navigationBars.buttons.matching(NSPredicate(format: "label == 'Zamknij'")).firstMatch
    if close.waitForExistence(timeout: 2) { close.tap() }
  }
}

/// Serwer testowy z scripts/e2e.sh: zmienne AP_E2E_* (w xcodebuild z prefiksem TEST_RUNNER_).
struct E2EServer {
  let link: String
  let email: String
  let password: String
  let totp: TOTP
  let agent: String
  let run: String

  var taskTitle: String { "Zadanie E2E \(run)" }
  var noteTitle: String { "Notatka E2E \(run)" }

  static func fromEnvironment() -> E2EServer? {
    let env = ProcessInfo.processInfo.environment
    guard let link = env["AP_E2E_LINK"], let email = env["AP_E2E_EMAIL"], let password = env["AP_E2E_PASSWORD"],
      let secret = env["AP_E2E_TOTP_SECRET"], let key = TOTP.decodeBase32(secret)
    else { return nil }
    return E2EServer(
      link: link, email: email, password: password,
      totp: TOTP(key: key, lastStep: Int(env["AP_E2E_TOTP_LAST_STEP"] ?? "") ?? 0),
      agent: env["AP_E2E_AGENT"] ?? "Agent testów E2E", run: env["AP_E2E_RUN"] ?? "lokalny")
  }
}

/// Kody TOTP (RFC 6238: HMAC-SHA1, 30 s, 6 cyfr) dla konta testowego.
final class TOTP: @unchecked Sendable {
  private let key: SymmetricKey
  private var lastStep: Int

  init(key: Data, lastStep: Int) {
    self.key = SymmetricKey(data: key)
    self.lastStep = lastStep
  }

  /// Kod z pierwszego kroku, którego serwer jeszcze nie przyjął; czeka, gdy ten krok jest dalej niż
  /// następne okno 30 s (serwer akceptuje kod z sąsiedniego okna).
  func nextCode() -> String {
    let step = max(Self.stepNow(), lastStep + 1)
    while Self.stepNow() < step - 1 { Thread.sleep(forTimeInterval: 0.5) }
    lastStep = step
    return code(step: step)
  }

  func code(step: Int) -> String {
    var counter = UInt64(step).bigEndian
    let message = Data(bytes: &counter, count: 8)
    let mac = Array(HMAC<Insecure.SHA1>.authenticationCode(for: message, using: key))
    let offset = Int(mac[mac.count - 1] & 0x0f)
    let value =
      (UInt32(mac[offset]) & 0x7f) << 24 | UInt32(mac[offset + 1]) << 16 | UInt32(mac[offset + 2]) << 8
      | UInt32(mac[offset + 3])
    return String(format: "%06u", value % 1_000_000)
  }

  private static func stepNow() -> Int { Int(Date().timeIntervalSince1970 / 30) }

  static func decodeBase32(_ text: String) -> Data? {
    let alphabet = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZ234567")
    var bits = 0
    var value = 0
    var out = Data()
    for char in text.uppercased() where char != "=" && char != " " {
      guard let index = alphabet.firstIndex(of: char) else { return nil }
      value = ((value << 5) | index) & 0xffff
      bits += 5
      if bits >= 8 {
        out.append(UInt8((value >> (bits - 8)) & 0xff))
        bits -= 8
      }
    }
    return out.isEmpty ? nil : out
  }
}

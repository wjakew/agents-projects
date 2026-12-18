import APCore
import APNetworking
import APPush
import APSecurity
import APSession
import Foundation
import Observation
import OSLog
import UIKit

private let log = Logger(subsystem: "pl.pakumi.agents-project", category: "session")

/// Stan aplikacji od uruchomienia do zalogowanego użytkownika: połączenie z serwerem, logowanie,
/// konfiguracja konta, ekrany blokujące (docs/aplikacja-ios.md, sekcje 1, 5 i 10).
@MainActor @Observable
final class AppModel {
  enum Phase: Equatable {
    /// Brak serwera albo trzeba zeskanować nowy kod (odwołany klucz aplikacji).
    case connect
    case login
    /// Zalogowano, ale serwer wymaga konfiguracji konta (hasło, TOTP).
    case setup(AccountSetup)
    case ready
  }

  /// Ekran blokujący: aplikacja nie może rozmawiać z serwerem, dopóki użytkownik czegoś nie zrobi.
  enum Issue: Equatable {
    case appOutdated(String)
    case appKeyInvalid(String)
    case mobileDisabled(String)
    /// Pod tym samym adresem odpowiada inna instancja: tokeny nie są wysyłane.
    case instanceChanged
  }

  private(set) var phase: Phase = .connect {
    didSet { if phase != oldValue { syncData() } }
  }
  /// Dane i synchronizacja zalogowanej osoby (tylko w fazie `.ready`).
  private(set) var data: AppData?
  private(set) var issue: Issue?
  private(set) var environment: ServerEnvironment?
  private(set) var profile: ServerProfile?
  private(set) var me: Me?
  /// Różnica zegarów telefonu i serwera powyżej 60 s (psuje TOTP): liczba sekund do ostrzeżenia.
  private(set) var clockSkew: Int?
  /// Komunikat po zakończeniu sesji, pokazywany na ekranie logowania.
  var notice: String?
  #if DEBUG
    /// Bilet TOTP w scenariuszu pokazowym: ekran logowania od razu pokazuje drugi krok.
    var demoTicket: String?
  #endif
  /// E-mail z poprzedniego logowania (podpowiedź w formularzu).
  var lastEmail = UserDefaults.standard.string(forKey: "lastEmail") ?? ""

  let store: ConnectionStore
  let stepUp = StepUpCoordinator()
  let lock = AppLock()

  /// Czy przy starcie sprawdzać serwer (wyłączone w scenariuszach pokazowych bez sieci).
  let checksServer: Bool

  init(keychain: any SecureStorage = Keychain(), checksServer: Bool = true) {
    self.checksServer = checksServer
    store = ConnectionStore(keychain: keychain)
    if let connection = store.load() { open(connection, profile: store.loadProfile()) }
  }

  var connection: Connection? { environment?.connection }

  // MARK: Połączenie

  /// Serwer po zeskanowaniu kodu QR i powitaniu (`POST /mobile/handshake`).
  func connected(_ connection: Connection, hello: ServerHandshake) {
    let profile = ServerProfile(hello)
    let sameServer = self.connection.map { connection.isSameServer(as: $0.server) } ?? false
    if !sameServer || self.profile?.instanceId != profile.instanceId { store.clear() }
    try? store.save(connection)
    try? store.save(profile)
    issue = nil
    open(connection, profile: profile)
    updateClock(serverTime: hello.serverTime)
  }

  /// Zapomina serwer i wraca do pierwszego ekranu (wylogowuje urządzenie na serwerze, jeśli się da).
  func disconnect() async {
    await signOut()
    forget()
  }

  /// Zapomina serwer bez rozmowy z nim (inna instancja pod tym adresem: tokeny nie mogą tam trafić).
  func forget() {
    dropData()
    store.clear()
    environment = nil
    stepUp.environment = nil
    profile = nil
    me = nil
    issue = nil
    phase = .connect
  }

  /// Nowy kod QR dla tego samego serwera po odwołaniu klucza aplikacji; sesja zostaje.
  func rescan() {
    issue = nil
    phase = .connect
  }

  private func open(_ connection: Connection, profile: ServerProfile?) {
    self.profile = profile
    let environment = ServerEnvironment(
      connection: connection, store: store,
      stepUp: { [stepUp] in await stepUp.request() },
      events: { [weak self] event in await self?.handle(event) })
    self.environment = environment
    stepUp.environment = environment
    lock.required = profile?.policy.requireBiometric ?? false
    phase = environment.identity.key != nil && store.loadTokens() != nil ? .ready : .login
    if phase == .ready { lock.lockIfNeeded() }
  }

  /// Przy starcie: ta sama instancja pod adresem, zegar, aktualne zasady i ważność klucza aplikacji.
  func checkServer() async {
    guard checksServer, let environment, let profile else { return }
    do {
      let info = try await APIClient(server: environment.connection.server).serverInfo()
      updateClock(serverTime: info.serverTime)
      guard info.instanceId == profile.instanceId else {
        issue = .instanceChanged
        return
      }
      let hello = try await environment.auth.handshake()
      var updated = ServerProfile(hello)
      updated.name = hello.name
      try? store.save(updated)
      self.profile = updated
      lock.required = updated.policy.requireBiometric
      if phase == .ready, data != nil { PushCenter.shared.attach(environment, available: updated.pushAvailable) }
    } catch let error where APIProblem.from(error) != nil {
      block(APIProblem.from(error)!)
    } catch {
      // Bez sieci: działamy na zapamiętanych danych.
      log.info("Sprawdzenie serwera: \(String(describing: error), privacy: .public)")
    }
    if phase == .ready || isSetup { await loadMe() }
  }

  private var isSetup: Bool {
    if case .setup = phase { return true }
    return false
  }

  private func updateClock(serverTime: Date) {
    let offset = serverTime.timeIntervalSinceNow
    environment?.identity.clockOffset = offset
    SharedState.clockOffset = offset
    clockSkew = abs(offset) > 60 ? Int(offset.rounded()) : nil
  }

  // MARK: Sesja

  func authenticator() -> Authenticator? {
    guard let environment else { return nil }
    return Authenticator(
      environment: environment, device: .current, attestAvailable: profile?.attestAvailable ?? false)
  }

  /// Wynik logowania z ekranu logowania albo kodu TOTP.
  func signedIn(_ result: LoginResult, email: String) async {
    lastEmail = email
    UserDefaults.standard.set(email, forKey: "lastEmail")
    notice = nil
    switch result {
    case .signedIn: phase = .ready
    case .setupRequired(let step, _): phase = .setup(step)
    case .totpRequired: return
    }
    lock.unlocked()
    await loadMe()
  }

  /// Dane osoby; przy niedokończonej konfiguracji konta przechodzi do kolejnego kroku.
  func loadMe() async {
    guard let environment else { return }
    do {
      let me = try await environment.api.me()
      self.me = me
      if let step = me.setup { phase = .setup(step) } else if phase != .login { phase = .ready }
    } catch {
      log.info("GET /auth/me: \(String(describing: error), privacy: .public)")
    }
  }

  /// Wylogowanie: serwer kończy sesję urządzenia, aplikacja usuwa tokeny i klucz, zostaje serwer.
  func signOut() async {
    guard let environment else { return }
    if await environment.session.isSignedIn { try? await environment.api.logout() }
    await environment.session.end()
  }

  /// Synchronizacja działa tylko po zalogowaniu; powstaje przy wejściu w fazę `.ready`.
  private func syncData() {
    guard phase == .ready, data == nil, checksServer, let environment, let profile else { return }
    let data = AppData.make(environment: environment, instanceId: profile.instanceId)
    data.onBootstrap = { [weak self] b in
      guard let self else { return }
      me = b.me
      lock.required = b.policy.requireBiometric
      if let step = b.me.setup { phase = .setup(step) }
    }
    self.data = data
    data.start()
    PushCenter.shared.attach(environment, available: profile.pushAvailable)
  }

  /// Koniec sesji albo zmiana serwera: pamięć podręczna i kolejka zapisów znikają z telefonu.
  private func dropData() {
    PushCenter.shared.detach()
    guard let data else {
      // Migawka z poprzedniego uruchomienia (np. sesja wygasła przed startem synchronizacji).
      WidgetPublisher.clear()
      return
    }
    self.data = nil
    data.dropWidgets()
    Task { await data.reset() }
  }

  /// Pierwszy plan: strumień zmian połączony; tło: rozłączony (zdarzenia dociągnie powrót).
  /// Aktywne okna (sceny). Synchronizacja działa, dopóki aktywne jest choć jedno.
  @ObservationIgnored private var activeScenes: Set<UUID> = []

  func scene(active: Bool) {
    if active { data?.start() } else { data?.stop() }
  }

  /// Zmiana stanu jednego okna; przy kilku oknach (iPad) zatrzymuje synchronizację dopiero z ostatnim.
  func scene(_ id: UUID, active: Bool) {
    if active {
      activeScenes.insert(id)
      scene(active: true)
    } else {
      activeScenes.remove(id)
      if activeScenes.isEmpty { scene(active: false) }
    }
  }

  /// Jeden model na proces: wszystkie okna dzielą sesję, synchronizację i kolejkę zapisów.
  /// Osobne modele odświeżałyby ten sam token nawzajem (rotacja refresh tokenu).
  static var shared: AppModel?

  /// Model procesu z zapisanego połączenia: pierwsze okno albo uruchomienie w tle (odświeżanie widgetów).
  /// Nil tylko w scenariuszu pokazowym uruchomionym w tle (bez okna nie ma scenariusza).
  static func makeShared(keychain: any SecureStorage = Keychain()) -> AppModel? {
    if let shared { return shared }
    #if DEBUG
      if DemoScenario.current != nil { return nil }
    #endif
    let model = AppModel(keychain: keychain)
    shared = model
    return model
  }

  private func handle(_ event: SessionEvent) {
    switch event {
    case .ended(let message):
      dropData()
      me = nil
      notice = message
      if phase != .connect { phase = .login }
    case .blocked(let problem):
      block(problem)
    }
  }

  /// Błąd dotyczący całej aplikacji → ekran blokujący; true, gdy tak się stało.
  @discardableResult
  func block(_ problem: APIProblem) -> Bool {
    switch problem.kind {
    case .appOutdated: issue = .appOutdated(problem.message)
    case .appKeyInvalid: issue = .appKeyInvalid(problem.message)
    case .mobileDisabled: issue = .mobileDisabled(problem.message)
    default: return false
    }
    return true
  }

  /// Ponowna próba po ekranie blokującym (np. administrator włączył aplikację).
  func retry() async {
    issue = nil
    await checkServer()
  }
}

#if DEBUG
  extension AppModel {
    func demoPhase(_ phase: Phase) { self.phase = phase }
    func demoIssue(_ issue: Issue) { self.issue = issue }
    func demoData(_ data: AppData) {
      self.data = data
      phase = .ready
      data.start()
    }
  }
#endif

extension DeviceInfo {
  /// To urządzenie: nazwa z ustawień, identyfikator modelu (`iPhone17,1`), wersje systemu i aplikacji.
  @MainActor static var current: DeviceInfo {
    var info = utsname()
    uname(&info)
    let machine = withUnsafeBytes(of: &info.machine) { String(decoding: $0.prefix { $0 != 0 }, as: UTF8.self) }
    let model = ProcessInfo.processInfo.environment["SIMULATOR_MODEL_IDENTIFIER"] ?? machine
    let os = UIDevice.current.systemVersion.split(separator: ".").prefix(3).joined(separator: ".")
    return DeviceInfo(
      name: String(UIDevice.current.name.prefix(80)), model: String(model.prefix(80)), osVersion: os,
      appVersion: AppVersion.current().marketing)
  }
}

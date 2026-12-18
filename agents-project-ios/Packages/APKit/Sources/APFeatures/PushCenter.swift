import APCore
import APNetworking
import APPush
import APWidgetData
import APSecurity
import APSession
import Foundation
import Observation
import OSLog
public import UIKit
public import UserNotifications

private let log = Logger(subsystem: "pl.pakumi.agents-project", category: "push")

/// Powiadomienia push po stronie aplikacji (faza I6): zgoda, token APNs na serwerze, preferencje
/// urządzenia, akcje z ekranu blokady i otwieranie obiektu po dotknięciu.
@MainActor @Observable
final class PushCenter {
  static let shared = PushCenter()

  /// Zgoda systemowa na powiadomienia.
  private(set) var status: UNAuthorizationStatus = .notDetermined
  /// Stan urządzenia na serwerze (typy, godziny ciszy, czy serwer ma token).
  private(set) var device: MobileDevice?
  /// Ekran do otwarcia po dotknięciu powiadomienia (przejmuje go szkielet aplikacji).
  var pendingRoute: Route?
  /// Serwer ma dane APNs (`handshake.push.available`).
  private(set) var available = false
  /// Rośnie po akcji z powiadomienia: liczniki w aplikacji trzeba odświeżyć.
  private(set) var actionRevision = 0

  /// Osoba wyłączyła push w ustawieniach aplikacji (zgoda systemowa może zostać).
  private(set) var optedOut: Bool {
    didSet { defaults.set(optedOut, forKey: Keys.optedOut) }
  }
  /// Ekran z wyjaśnieniem przed systemowym pytaniem był już pokazany.
  private(set) var consentShown: Bool {
    didSet { defaults.set(consentShown, forKey: Keys.consentShown) }
  }

  @ObservationIgnored private var environment: ServerEnvironment?
  @ObservationIgnored private var token: String?
  @ObservationIgnored private let defaults: UserDefaults
  @ObservationIgnored private let center: UNUserNotificationCenter?

  /// Podgląd w symulatorze (`-APPushPreview`, tylko Debug): push „dostępny” bez danych APNs na serwerze,
  /// token nie trafia na serwer. Do sprawdzania zgody, kategorii i rozszerzenia przez `simctl push`.
  static var preview: Bool {
    #if DEBUG
      ProcessInfo.processInfo.arguments.contains("-APPushPreview")
    #else
      false
    #endif
  }

  private enum Keys {
    static let optedOut = "push.optedOut"
    static let consentShown = "push.consentShown"
  }

  init(defaults: UserDefaults = .standard, center: UNUserNotificationCenter? = .current()) {
    self.defaults = defaults
    self.center = center
    optedOut = defaults.bool(forKey: Keys.optedOut)
    consentShown = defaults.bool(forKey: Keys.consentShown)
  }

  /// Push jest włączony: zgoda systemu, osoba go nie wyłączyła, serwer może wysyłać.
  var isOn: Bool { available && !optedOut && (status == .authorized || status == .provisional) }

  /// Po pierwszym logowaniu: ekran z wyjaśnieniem, dopóki system o zgodę jeszcze nie pytał.
  var offersConsent: Bool { available && environment != nil && status == .notDetermined && !consentShown }

  // MARK: Sesja

  /// Zalogowano (faza `.ready`): token trafia na serwer przy każdym starcie, bo APNs może go zmienić.
  func attach(_ environment: ServerEnvironment, available: Bool) {
    self.environment = environment
    self.available = available || Self.preview
    Task {
      await refreshStatus()
      if isOn { UIApplication.shared.registerForRemoteNotifications() }
      await loadDevice()
    }
  }

  /// Koniec sesji albo zmiana serwera.
  func detach() {
    environment = nil
    device = nil
    available = false
  }

  func refreshStatus() async {
    guard let center else { return }
    status = await center.notificationSettings().authorizationStatus
  }

  func loadDevice() async {
    guard let api = environment?.api else { return }
    do {
      device = try await api.currentDevice()
    } catch {
      log.info("GET /mobile/devices: \(String(describing: error), privacy: .public)")
    }
  }

  // MARK: Zgoda i włączanie

  /// „Włącz powiadomienia” na ekranie zgody albo w ustawieniach: systemowe pytanie, potem rejestracja.
  @discardableResult
  func enable() async -> Bool {
    consentShown = true
    optedOut = false
    if status == .notDetermined, let center {
      let granted = (try? await center.requestAuthorization(options: [.alert, .badge, .sound])) ?? false
      await refreshStatus()
      if !granted { return false }
    }
    guard isOn else { return false }
    UIApplication.shared.registerForRemoteNotifications()
    return true
  }

  /// „Nie teraz” na ekranie zgody: system nie pyta, przełącznik zostaje w ustawieniach.
  func declineConsent() {
    consentShown = true
  }

  /// Wyłączenie w ustawieniach aplikacji: serwer zapomina token tego telefonu.
  func disable() async throws {
    optedOut = true
    UIApplication.shared.unregisterForRemoteNotifications()
    guard let api = environment?.api else { return }
    try await api.unregisterPush()
    device?.push.enabled = false
  }

  /// Token z APNs (`didRegisterForRemoteNotificationsWithDeviceToken`).
  func received(token data: Data) {
    token = data.hexToken
    Task { await upload() }
  }

  private func upload() async {
    guard isOn, !Self.preview, let token, let api = environment?.api else { return }
    do {
      device = try await api.registerPush(token: token, environment: APNsEnvironment.current)
    } catch {
      log.error("PUT /mobile/devices/current/push: \(String(describing: error), privacy: .public)")
    }
  }

  // MARK: Preferencje

  func setTypes(_ types: [NotificationKind]) async throws {
    guard let api = environment?.api else { return }
    let ordered = NotificationKind.allCases.filter(types.contains)
    device = try await api.updateDevicePreferences(pushTypes: ordered)
  }

  func setQuietHours(_ hours: QuietHours?) async throws {
    guard let api = environment?.api else { return }
    device = try await api.updateDevicePreferences(quietHours: .some(hours))
  }

  func sendTest() async throws -> Int {
    guard let api = environment?.api else { return 0 }
    return try await api.sendTestPush()
  }

  // MARK: Powiadomienia

  /// Dotknięcie albo akcja. Akcja działa także po uruchomieniu aplikacji w tle, zanim powstanie
  /// interfejs: wtedy klient powstaje z sesji zapisanej w Keychain.
  func handle(action identifier: String, text: String?, payload: PushPayload) async {
    if identifier == UNNotificationDefaultActionIdentifier {
      pendingRoute = payload.route
      if let id = payload.notificationId { await perform(.read, id: id) }
      return
    }
    guard let action = PushCategories.action(identifier: identifier, text: text),
      let id = payload.notificationId
    else { return }
    await perform(action, id: id)
  }

  private func perform(_ action: NotificationAction, id: String) async {
    guard let api = (environment ?? Self.storedEnvironment())?.api else { return }
    do {
      try await api.perform(action, notification: id)
      actionRevision += 1
    } catch {
      log.error("Akcja powiadomienia: \(String(describing: error), privacy: .public)")
      if case .reply = action { await Self.notifyFailure() }
    }
  }

  /// Sesja z Keychain, gdy system uruchomił aplikację w tle tylko do obsługi akcji.
  private static func storedEnvironment() -> ServerEnvironment? {
    let store = ConnectionStore(keychain: Keychain())
    guard let connection = store.load(), store.loadTokens() != nil else { return nil }
    return ServerEnvironment(connection: connection, store: store)
  }

  /// Odpowiedź z ekranu blokady nie doszła: lokalne powiadomienie, żeby nie zginęła bez śladu.
  private static func notifyFailure() async {
    let content = UNMutableNotificationContent()
    content.title = "Nie wysłano odpowiedzi"
    content.body = "Otwórz aplikację i spróbuj ponownie."
    let request = UNNotificationRequest(identifier: UUID().uuidString, content: content, trigger: nil)
    try? await UNUserNotificationCenter.current().add(request)
  }
}

/// Delegat aplikacji: kategorie powiadomień, token APNs i odpowiedzi na powiadomienia.
public final class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    let center = UNUserNotificationCenter.current()
    center.setNotificationCategories(PushCategories.all)
    center.delegate = self
    DiagnosticsCollector.shared.start()
    // Sygnał od widgetu (odhaczenie, przeczytane) dla działającej aplikacji.
    WidgetSignal.observe()
    log.info("Delegat powiadomień gotowy")
    return true
  }

  public func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken token: Data) {
    PushCenter.shared.received(token: token)
  }

  public func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: any Error) {
    log.error("Rejestracja APNs: \(String(describing: error), privacy: .public)")
  }

  public nonisolated func userNotificationCenter(
    _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse
  ) async {
    let identifier = response.actionIdentifier
    let text = (response as? UNTextInputNotificationResponse)?.userText
    let payload = PushPayload(userInfo: response.notification.request.content.userInfo)
    log.info("Odpowiedź na powiadomienie: \(identifier, privacy: .public)")
    await PushCenter.shared.handle(action: identifier, text: text, payload: payload)
  }

  /// Na pierwszym planie: baner i lista (licznik i lista w aplikacji odświeża strumień zmian).
  public nonisolated func userNotificationCenter(
    _ center: UNUserNotificationCenter, willPresent notification: UNNotification
  ) async -> UNNotificationPresentationOptions {
    log.info("Powiadomienie na pierwszym planie")
    return [.banner, .list, .badge]
  }
}

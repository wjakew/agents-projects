#if DEBUG
  import APCore
  import APNetworking
  import APSecurity
  import APSession
  import Foundation

  /// Stany ekranów do obejrzenia w symulatorze bez serwera (tylko Debug). Uruchomienie:
  /// `SIMCTL_CHILD_AP_DEMO=login xcrun simctl launch booted pl.pakumi.agents-project-ios`.
  /// Dane są w pamięci: nic nie trafia do Keychain ani na serwer.
  enum DemoScenario: String {
    case login, totp, setupPassword = "setup-password", keyRevoked = "key-revoked"
    case instanceChanged = "instance-changed", stepUp = "step-up", locked
    /// Ekran połączenia bez zapamiętanego serwera: pusty, po sprawdzeniu adresu, z ostrzeżeniami, z błędem,
    /// za stara wersja, po zeskanowaniu kodu i z kodem innego serwera.
    case connect, connectVerified = "connect-verified", connectWarnings = "connect-warnings"
    case connectError = "connect-error", connectOutdated = "connect-outdated"
    case connectScanned = "connect-scanned", connectMismatch = "connect-mismatch"
    /// Zalogowana powłoka z danymi pokazowymi (`-APDemo`, zob. `DemoMode`).
    case app

    static var current: DemoScenario? {
      if DemoMode.isEnabled { return .app }
      return ProcessInfo.processInfo.environment["AP_DEMO"].flatMap(DemoScenario.init(rawValue:))
    }

    @MainActor func model() -> AppModel {
      if self == .app { return DemoMode.model() }
      let storage = MemoryStorage()
      if rawValue.hasPrefix("connect") { return AppModel(keychain: storage, checksServer: false) }
      let store = ConnectionStore(keychain: storage)
      try? store.save(Connection(server: URL(string: "https://projekty.firma.pl")!, appKey: "ap_app_demo"))
      try? store.save(ServerProfile(ServerHandshake(instanceId: "demo", name: "Projekty Firma")))
      if [.stepUp, .locked].contains(self) {
        let identity = DeviceIdentity(keychain: storage)
        _ = try? identity.newKey()
        try? store.save(
          SessionTokens(
            accessToken: "ap_mat_demo", accessExpiresAt: .distantFuture, refreshToken: "ap_mrt_demo",
            refreshExpiresAt: Date().addingTimeInterval(30 * 86_400), deviceId: "demo", deviceName: "iPhone"))
      }
      let model = AppModel(keychain: storage, checksServer: false)
      model.lastEmail = "anna@firma.pl"
      switch self {
      case .login: model.notice = "Sesja wygasła. Zaloguj się ponownie."
      case .totp: model.demoTicket = "ap_mfa_demo"
      case .setupPassword: model.demoPhase(.setup(.password))
      case .keyRevoked:
        model.block(
          APIProblem(
            type: "/problems/app-key-invalid", title: "Klucz", status: 401,
            detail: "Nieprawidłowy, wygasły lub odwołany klucz aplikacji"))
      case .instanceChanged: model.demoIssue(.instanceChanged)
      case .stepUp: model.stepUp.isPresented = true
      case .locked:
        model.lock.required = true
        model.lock.lockIfNeeded()
      case .app, .connect, .connectVerified, .connectWarnings, .connectError, .connectOutdated, .connectScanned,
        .connectMismatch:
        break
      }
      return model
    }
  }
#endif

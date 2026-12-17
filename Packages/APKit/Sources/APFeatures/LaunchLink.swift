#if DEBUG
  import APSecurity
  import APSession
  import Foundation

  /// Link połączenia z argumentu startu (tylko Debug), do testów end-to-end na lokalnym serwerze:
  /// `-APConnectLink "agentsproject://connect?server=http%3A%2F%2Flocalhost%3A54100&key=ap_app_…"`.
  /// Aplikacja zapomina wtedy zapamiętany serwer i sesję, a ekran połączenia od razu używa linku,
  /// tak jak po otwarciu go aparatem systemowym (zob. scripts/e2e.sh).
  enum LaunchLink {
    /// Link czekający na ekran połączenia; zużywany raz na proces.
    nonisolated(unsafe) private static var pending = UserDefaults.standard.string(forKey: "APConnectLink")

    static var isPresent: Bool { pending != nil }

    /// Czysty start: bez połączenia, tokenów i klucza urządzenia z poprzednich uruchomień.
    static func resetIfNeeded(keychain: any SecureStorage) {
      guard isPresent else { return }
      ConnectionStore(keychain: keychain).clear()
      UserDefaults.standard.removeObject(forKey: "lastEmail")
    }

    @MainActor static func take() -> String? {
      defer { pending = nil }
      return pending
    }
  }
#endif

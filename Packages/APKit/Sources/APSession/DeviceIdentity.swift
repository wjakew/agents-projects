public import APSecurity
public import Foundation
import Synchronization

/// Klucz urządzenia (DPoP) zapisany w Keychain i poprawka na różnicę zegarów z serwerem. Wspólny dla
/// klienta logowania i aktora sesji; nie trzyma żadnego z nich, więc nie tworzy cykli odwołań.
public final class DeviceIdentity: Sendable {
  static let account = "device-key"
  private struct State {
    var key: DeviceKey?
    var clockOffset: TimeInterval = 0
  }

  private let keychain: any SecureStorage
  private let state: Mutex<State>
  private let now: @Sendable () -> Date

  public init(keychain: any SecureStorage, now: @escaping @Sendable () -> Date = { Date() }) {
    self.keychain = keychain
    self.now = now
    let key = (try? keychain.data(for: Self.account)).flatMap { try? DeviceKey(stored: $0) }
    state = Mutex(State(key: key))
  }

  /// Bieżący klucz; nil przed pierwszym logowaniem i po wylogowaniu.
  public var key: DeviceKey? { state.withLock { $0.key } }

  /// Różnica zegarów (serwer − telefon) w sekundach, doliczana do `iat` w dowodach.
  public var clockOffset: TimeInterval {
    get { state.withLock { $0.clockOffset } }
    set { state.withLock { $0.clockOffset = newValue } }
  }

  /// Nowy klucz przy logowaniu: zapisany w Keychain przed użyciem, poprzedni usunięty.
  @discardableResult
  public func newKey() throws -> DeviceKey {
    let key = try DeviceKey.generate()
    try keychain.set(key.stored, for: Self.account)
    state.withLock { $0.key = key }
    return key
  }

  public func removeKey() {
    try? keychain.remove(Self.account)
    state.withLock { $0.key = nil }
  }

  /// Dowód DPoP dla żądania; nil, gdy urządzenie nie ma klucza.
  public func proof(method: String, url: URL, accessToken: String? = nil) throws -> String? {
    let (key, offset) = state.withLock { ($0.key, $0.clockOffset) }
    guard let key else { return nil }
    return try DPoP.proof(
      key: key, method: method, url: url, accessToken: accessToken, now: now().addingTimeInterval(offset))
  }
}

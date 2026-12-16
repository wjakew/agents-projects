public import APCore
public import APNetworking
public import APSession
import APSecurity
public import Foundation
import Synchronization

/// Treść powiadomienia w trybie prywatnym dla Notification Service Extension (docs/aplikacja-ios.md,
/// sekcja 8): `GET /mobile/push/{pushId}` z kluczem aplikacji, tokenem i dowodem DPoP z Keychain
/// współdzielonego z aplikacją. Rozszerzenie nigdy nie odświeża tokenów (zrobiłoby to razem z aplikacją
/// i zużyło ten sam refresh token): przy 401, 404, braku sesji, sieci albo czasu zostaje tekst ogólny.
public struct PushContentLoader: Sendable {
  public enum Outcome: Sendable, Equatable {
    case content(PushContent)
    /// Zostaje tekst ogólny z payloadu.
    case generic(Reason)
  }

  public enum Reason: Sendable, Equatable {
    /// Tryb `title` albo `full`: treść już jest w payloadzie.
    case notNeeded
    /// Brak `pushId` w payloadzie.
    case noPushId
    /// Telefon nie ma połączenia z serwerem albo sesji (wylogowany).
    case signedOut
    /// Access token wygasł: odświeży go dopiero aplikacja.
    case tokenExpired
    /// 401: sesja zakończona albo token odrzucony.
    case unauthorized
    /// 404: powiadomienie starsze niż 24 h albo obiekt już niedostępny.
    case gone
    case timedOut
    case failed
  }

  let store: ConnectionStore
  let session: URLSession
  let timeout: Duration
  let now: @Sendable () -> Date

  /// - Parameters:
  ///   - store: Keychain ze wspólnej grupy dostępu (połączenie, tokeny, klucz urządzenia).
  ///   - timeout: rozszerzenie ma ok. 30 s; zostawiamy zapas na podmianę treści.
  public init(
    store: ConnectionStore, session: URLSession? = nil, timeout: Duration = .seconds(10),
    now: @escaping @Sendable () -> Date = { Date() }
  ) {
    self.store = store
    self.session = session ?? Self.defaultSession(pins: store.loadProfile()?.policy.pinnedSpki ?? [])
    self.timeout = timeout
    self.now = now
  }

  static func defaultSession(pins: [String]) -> URLSession {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.waitsForConnectivity = false
    return pins.isEmpty
      ? URLSession(configuration: configuration)
      : URLSession(configuration: configuration, delegate: PinningDelegate(pins: pins), delegateQueue: nil)
  }

  /// Treść dla powiadomienia z `userInfo`; nigdy nie rzuca.
  public func load(_ payload: PushPayload, contentMode: String? = nil) async -> Outcome {
    let mode = contentMode ?? store.loadProfile()?.policy.pushContentMode ?? "private"
    guard mode == "private" else { return .generic(.notNeeded) }
    guard let pushId = payload.pushId, !pushId.isEmpty else { return .generic(.noPushId) }
    guard let connection = store.load(), let tokens = store.loadTokens() else { return .generic(.signedOut) }
    guard tokens.accessExpiresAt > now() else { return .generic(.tokenExpired) }
    let identity = DeviceIdentity(keychain: store.keychain, now: now)
    identity.clockOffset = SharedState.clockOffset
    let api = APIClient(
      connection: connection, session: session,
      authorizer: StoredTokenAuthorizer(token: tokens.accessToken, identity: identity))
    // Wyścig bez grupy zadań: grupa czekałaby na żądanie, które nie reaguje na anulowanie,
    // a system i tak przerwie rozszerzenie po ok. 30 s.
    let timeout = timeout
    return await withCheckedContinuation { continuation in
      let first = FirstResult(continuation)
      let request = Task {
        do {
          first.resume(.content(try await api.pushContent(pushId)))
        } catch {
          first.resume(.generic(Self.reason(for: error)))
        }
      }
      Task {
        try? await Task.sleep(for: timeout)
        first.resume(.generic(.timedOut))
        request.cancel()
      }
    }
  }

  static func reason(for error: any Error) -> Reason {
    // `send` nie opakowuje błędów w ClientError (tylko wygenerowane operacje to robią).
    if error is StoredTokenAuthorizer.Rejected { return .unauthorized }
    guard let problem = APIProblem.from(error) else { return .failed }
    switch problem.status {
    case 401: return .unauthorized
    case 404: return .gone
    default: return .failed
    }
  }
}

/// Token zapisany przez aplikację, bez odświeżania (rozszerzenie tylko czyta sesję).
struct StoredTokenAuthorizer: RequestAuthorizer {
  struct Rejected: Error {}

  let token: String
  let identity: DeviceIdentity

  /// Bez odświeżania i ponowienia: jedno żądanie, przy 401 od razu tekst ogólny.
  func tokenRejected(_ accessToken: String) async throws { throw Rejected() }

  func credentials(method: String, url: URL) async throws -> RequestCredentials {
    RequestCredentials(accessToken: token, dpop: try identity.proof(method: method, url: url, accessToken: token))
  }
}

extension PushContentLoader {
  /// Loader rozszerzenia: Keychain ze wspólnej grupy dostępu (domyślnej dla aplikacji i rozszerzeń).
  public static func standard() -> PushContentLoader {
    PushContentLoader(store: ConnectionStore(keychain: Keychain()))
  }
}

/// Wynik, który wygrał wyścig (odpowiedź albo limit czasu); kolejne są ignorowane.
private final class FirstResult: Sendable {
  private let continuation: Mutex<CheckedContinuation<PushContentLoader.Outcome, Never>?>

  init(_ continuation: CheckedContinuation<PushContentLoader.Outcome, Never>) {
    self.continuation = Mutex(continuation)
  }

  func resume(_ outcome: PushContentLoader.Outcome) {
    continuation.withLock { c in
      c?.resume(returning: outcome)
      c = nil
    }
  }
}

public import APCore
public import APNetworking
public import Foundation

/// Zmiana stanu sesji, na którą reaguje interfejs.
public enum SessionEvent: Sendable, Equatable {
  /// Sesja się skończyła (wylogowanie, wygaśnięcie, odwołanie urządzenia); `message` do pokazania.
  case ended(message: String?)
  /// Błąd dotyczący całej aplikacji: odwołany klucz aplikacji, wyłączona aplikacja, stara wersja.
  case blocked(APIProblem)
}

/// Sesja urządzenia (docs/aplikacja-ios.md, sekcja 5): para tokenów w Keychain, jedno odświeżanie naraz,
/// nowa para zapisana przed użyciem, ponowienie po `session-expired` tylko raz. Dla klienta API jest
/// źródłem nagłówków (`RequestAuthorizer`).
public actor Session: RequestAuthorizer {
  public typealias Refresher = @Sendable (_ refreshToken: String) async throws -> SessionTokens

  /// Odświeżamy z wyprzedzeniem, gdy access token wygasa w ciągu tylu sekund.
  static let refreshLeeway: TimeInterval = 30

  private let store: ConnectionStore
  private let identity: DeviceIdentity
  private let refresher: Refresher
  private let stepUp: @Sendable () async -> Bool
  private let events: @Sendable (SessionEvent) async -> Void
  private let now: @Sendable () -> Date
  private var tokens: SessionTokens?
  private var refreshing: Task<SessionTokens, any Error>?

  public init(
    store: ConnectionStore,
    identity: DeviceIdentity,
    refresher: @escaping Refresher,
    stepUp: @escaping @Sendable () async -> Bool = { false },
    events: @escaping @Sendable (SessionEvent) async -> Void = { _ in },
    now: @escaping @Sendable () -> Date = { Date() }
  ) {
    self.store = store
    self.identity = identity
    self.refresher = refresher
    self.stepUp = stepUp
    self.events = events
    self.now = now
    tokens = identity.key == nil ? nil : store.loadTokens()
  }

  /// Czy urządzenie ma sesję (tokeny i klucz). Nie sprawdza serwera.
  public var isSignedIn: Bool { tokens != nil }

  public var current: SessionTokens? { tokens }

  /// Początek sesji po logowaniu: para trafia do Keychain przed pierwszym użyciem.
  public func begin(_ new: SessionTokens) throws {
    try store.save(new)
    tokens = new
  }

  /// Koniec sesji bez wywołania serwera: usuwa tokeny i klucz urządzenia, zostawia adres i klucz aplikacji.
  public func end(message: String? = nil) async {
    refreshing?.cancel()
    refreshing = nil
    tokens = nil
    store.removeTokens()
    identity.removeKey()
    await events(.ended(message: message))
  }

  // MARK: RequestAuthorizer

  public func credentials(method: String, url: URL) async throws -> RequestCredentials {
    guard tokens != nil else {
      return RequestCredentials(dpop: try identity.proof(method: method, url: url))
    }
    let valid = try await validTokens()
    return RequestCredentials(
      accessToken: valid.accessToken,
      dpop: try identity.proof(method: method, url: url, accessToken: valid.accessToken))
  }

  public func tokenRejected(_ accessToken: String) async throws {
    if let refreshing {
      _ = try await refreshing.value
      return
    }
    guard let current = tokens else { throw APIProblem.sessionEnded }
    // Ktoś odświeżył już po wysłaniu tego żądania: wystarczy ponowić z nowym tokenem.
    guard current.accessToken == accessToken else { return }
    _ = try await refresh(from: current)
  }

  public func confirmStepUp() async -> Bool {
    await stepUp()
  }

  public func observe(_ problem: APIProblem) async {
    await events(.blocked(problem))
  }

  // MARK: Odświeżanie

  /// Ważna para tokenów: bieżąca albo świeżo odświeżona (jedno odświeżanie dla wszystkich żądań).
  func validTokens() async throws -> SessionTokens {
    if let refreshing { return try await refreshing.value }
    guard let current = tokens else { throw APIProblem.sessionEnded }
    if current.accessExpiresAt.timeIntervalSince(now()) > Self.refreshLeeway { return current }
    return try await refresh(from: current)
  }

  private func refresh(from old: SessionTokens) async throws -> SessionTokens {
    if let refreshing { return try await refreshing.value }
    let task = Task { try await self.performRefresh(old) }
    refreshing = task
    defer { refreshing = nil }
    return try await task.value
  }

  private func performRefresh(_ old: SessionTokens) async throws -> SessionTokens {
    do {
      let new = try await refresher(old.refreshToken)
      try store.save(new)  // przed użyciem: po zerwaniu połączenia nowa para musi przetrwać
      if tokens != nil { tokens = new }
      return new
    } catch let error where [.sessionExpired, .dpopInvalid].contains(APIProblem.from(error)?.kind) {
      let problem = APIProblem.from(error)!
      // Ponowienie tym samym refresh tokenem w ciągu 30 s: nowa para mogła się już zapisać.
      if let saved = store.loadTokens(), saved.refreshToken != old.refreshToken {
        tokens = saved
        return saved
      }
      await end(message: problem.message)
      throw problem
    }
  }
}

extension APIProblem {
  /// Żądanie wymagające sesji, gdy jej nie ma (wylogowano w międzyczasie).
  public static let sessionEnded = APIProblem(
    type: "/problems/session-expired", title: "Sesja wygasła", status: 401,
    detail: "Sesja wygasła. Zaloguj się ponownie.")
}

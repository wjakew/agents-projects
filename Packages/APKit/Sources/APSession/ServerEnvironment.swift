public import APCore
public import APNetworking
public import APSecurity
import Foundation

/// Wszystko, czego potrzeba do rozmowy z jednym serwerem: klient logowania (tylko DPoP), klient API
/// (token i DPoP z sesji), aktor sesji i klucz urządzenia. Jedna sesja URL z przypinaniem certyfikatów
/// według zapamiętanych zasad (zmiana zasad działa od kolejnego uruchomienia).
public struct ServerEnvironment: Sendable {
  public let connection: Connection
  public let store: ConnectionStore
  public let identity: DeviceIdentity
  public let session: Session
  /// Zwykłe REST z tokenem sesji.
  public let api: APIClient
  /// Logowanie, odświeżanie, App Attest: klucz aplikacji i dowód DPoP, bez tokenu.
  public let auth: APIClient

  public init(
    connection: Connection,
    store: ConnectionStore,
    version: AppVersion = .current(),
    stepUp: @escaping @Sendable () async -> Bool = { false },
    events: @escaping @Sendable (SessionEvent) async -> Void = { _ in }
  ) {
    let pins = store.loadProfile()?.policy.pinnedSpki ?? []
    let urlSession =
      pins.isEmpty
      ? URLSession(configuration: .ephemeral)
      : URLSession(configuration: .ephemeral, delegate: PinningDelegate(pins: pins), delegateQueue: nil)
    let identity = DeviceIdentity(keychain: store.keychain)
    let auth = APIClient(
      connection: connection, version: version, session: urlSession,
      authorizer: ProofAuthorizer(identity: identity))
    self.connection = connection
    self.store = store
    self.identity = identity
    self.auth = auth
    session = Session(
      store: store, identity: identity, refresher: { try await auth.refresh($0) }, stepUp: stepUp, events: events)
    api = APIClient(connection: connection, version: version, session: urlSession, authorizer: session)
  }
}

/// Dowód DPoP bez tokenu (logowanie, odświeżanie, wyzwanie App Attest).
struct ProofAuthorizer: RequestAuthorizer {
  let identity: DeviceIdentity

  func credentials(method: String, url: URL) async throws -> RequestCredentials {
    RequestCredentials(dpop: try identity.proof(method: method, url: url))
  }
}

/// Logowanie urządzenia (docs/aplikacja-ios.md, sekcje 2–4): nowy klucz DPoP, App Attest, gdy serwer go
/// sprawdza, e-mail i hasło, drugi krok TOTP, a po sukcesie para tokenów w sesji.
public struct Authenticator: Sendable {
  public typealias Attester = @Sendable (_ challenge: String, _ jkt: String) async throws -> AppAttest.Attestation

  let environment: ServerEnvironment
  let device: DeviceInfo
  let attestAvailable: Bool
  let attester: Attester?

  /// - Parameters:
  ///   - attestAvailable: serwer sprawdza App Attest (`handshake.attest.available`).
  ///   - attester: poświadczenie klucza; nil, gdy urządzenie nie ma App Attest (symulator).
  public init(
    environment: ServerEnvironment, device: DeviceInfo, attestAvailable: Bool,
    attester: Attester? = AppAttest.isSupported ? AppAttest.attest : nil
  ) {
    self.environment = environment
    self.device = device
    self.attestAvailable = attestAvailable
    self.attester = attester
  }

  /// Pierwszy krok. Przy `attestation-invalid` pobiera nowe wyzwanie i próbuje jeszcze raz.
  public func login(email: String, password: String) async throws -> LoginResult {
    let key = try environment.identity.newKey()
    var retried = false
    while true {
      let attestation = try await attestation(jkt: key.thumbprint)
      do {
        let result = try await environment.auth.login(
          email: email, password: password, device: device, jwk: key.jwk, attestation: attestation)
        return try await finish(result)
      } catch let error where APIProblem.from(error)?.kind == .attestationInvalid && attestation != nil && !retried {
        retried = true
      }
    }
  }

  /// Drugi krok: kod z aplikacji uwierzytelniającej albo kod zapasowy (ten sam klucz DPoP).
  public func verify(ticket: String, code: String? = nil, recoveryCode: String? = nil) async throws
    -> LoginResult
  {
    try await finish(environment.auth.loginTotp(ticket: ticket, code: code, recoveryCode: recoveryCode))
  }

  private func attestation(jkt: String) async throws -> AppAttest.Attestation? {
    guard attestAvailable, let attester else { return nil }
    let challenge = try await environment.auth.attestChallenge()
    return try await attester(challenge, jkt)
  }

  private func finish(_ result: LoginResult) async throws -> LoginResult {
    switch result {
    case .signedIn(let tokens), .setupRequired(_, let tokens):
      try await environment.session.begin(tokens)
    case .totpRequired:
      break
    }
    return result
  }
}

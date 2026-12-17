public import APCore
public import Foundation
public import OpenAPIRuntime
internal import OpenAPIURLSession

/// Klient REST serwera Agents Project. Operacje generuje swift-openapi-generator z kontraktu aplikacji
/// (openapi.json, ADR-025); tu jest tylko konfiguracja: adres, sesja URL, daty i pośredniki.
public struct APIClient: Sendable {
  let client: Client
  /// Do żądań poza wygenerowanym klientem (`send`): te same pośredniki i transport.
  let apiURL: URL
  let transport: any ClientTransport
  let middlewares: [any ClientMiddleware]

  /// - Parameters:
  ///   - connection: adres serwera i klucz aplikacji z kodu QR.
  ///   - version: wersja aplikacji do nagłówka `X-App-Version`.
  ///   - session: sesja URL (w testach własna, z podstawionym protokołem).
  ///   - authorizer: token i dowody DPoP (aktor sesji z APSession); nil przed zalogowaniem.
  ///   - extraMiddlewares: kolejne pośredniki (testy); działają po nagłówkach aplikacji.
  public init(
    connection: Connection,
    version: AppVersion = .current(),
    session: URLSession = .shared,
    authorizer: (any RequestAuthorizer)? = nil,
    extraMiddlewares: [any ClientMiddleware] = []
  ) {
    self.init(
      apiURL: connection.apiURL, appKey: connection.appKey, version: version, session: session,
      extraMiddlewares: (authorizer.map { [SessionMiddleware(authorizer: $0)] } ?? []) + extraMiddlewares)
  }

  /// Klient bez klucza aplikacji: tylko do publicznego `GET /mobile/server` przed zeskanowaniem kodu QR.
  public init(server: URL, version: AppVersion = .current(), session: URLSession = .shared) {
    self.init(apiURL: server.appending(path: "api/v1"), appKey: nil, version: version, session: session)
  }

  init(
    apiURL: URL, appKey key: String?, version: AppVersion, session: URLSession,
    extraMiddlewares: [any ClientMiddleware] = []
  ) {
    let transport = URLSessionTransport(configuration: .init(session: session))
    let middlewares: [any ClientMiddleware] =
      [
        AppHeadersMiddleware(appKey: { key }, version: version),
        IdempotencyMiddleware(),
      ] + extraMiddlewares + [
        ProblemMiddleware(),
        RetryMiddleware(),
      ]
    self.apiURL = apiURL
    self.transport = transport
    self.middlewares = middlewares
    client = Client(
      serverURL: apiURL,
      configuration: Configuration(dateTranscoder: .iso8601WithFractionalSeconds),
      transport: transport,
      middlewares: middlewares
    )
  }

  /// Publiczne informacje o serwerze (`GET /mobile/server`, bez klucza). Rzuca `ServerCheckError`, gdy pod
  /// adresem nie ma serwera Agents Project albo aplikacja mobilna jest na nim wyłączona.
  public func serverInfo() async throws -> ServerInfo {
    let info: Components.Schemas.MobileServerInfo
    do {
      info = try await client.getServerInfo().ok.body.json
    } catch let error where APIProblem.from(error) != nil {
      throw error
    } catch let error as ClientError where error.underlyingError is DecodingError || error.response != nil {
      throw ServerCheckError.notAgentsProject
    }
    guard info.mobile.enabled else { throw ServerCheckError.mobileDisabled }
    return ServerInfo(
      instanceId: info.instanceId, name: info.name, minAppVersion: info.mobile.minAppVersion,
      serverTime: info.time)
  }

  /// Pierwsze połączenie z serwerem (`POST /mobile/handshake`): sprawdza klucz aplikacji i zwraca nazwę
  /// instancji. Rzuca `APIProblem` (np. `.appKeyInvalid`, `.mobileDisabled`, `.appOutdated`).
  public func handshake() async throws -> ServerHandshake {
    let output = try await client.handshake()
    let body = try output.ok.body.json
    return ServerHandshake(
      instanceId: body.instanceId, name: body.name, policy: Policy(body.policy),
      pushAvailable: body.push.available, attestAvailable: body.attest.available, serverTime: body.time)
  }
}

/// Wynik powitania z serwerem w typach aplikacji.
public struct ServerHandshake: Sendable, Equatable {
  public let instanceId: String
  public let name: String
  public var policy: Policy
  public var pushAvailable: Bool
  public var attestAvailable: Bool
  /// Czas serwera w chwili odpowiedzi (do wykrycia różnicy zegarów).
  public var serverTime: Date

  public init(
    instanceId: String, name: String, policy: Policy = Policy(), pushAvailable: Bool = false,
    attestAvailable: Bool = false, serverTime: Date = Date()
  ) {
    self.instanceId = instanceId
    self.name = name
    self.policy = policy
    self.pushAvailable = pushAvailable
    self.attestAvailable = attestAvailable
    self.serverTime = serverTime
  }
}

/// Publiczne informacje o serwerze przed podaniem klucza aplikacji.
public struct ServerInfo: Sendable, Equatable {
  public let instanceId: String
  public let name: String
  public let minAppVersion: String
  /// Czas serwera w chwili odpowiedzi.
  public var serverTime: Date = Date()

  public init(instanceId: String, name: String, minAppVersion: String, serverTime: Date = Date()) {
    self.instanceId = instanceId
    self.name = name
    self.minAppVersion = minAppVersion
    self.serverTime = serverTime
  }

  /// Różnica zegarów (serwer − telefon) w sekundach, zmierzona w chwili `receivedAt`.
  public func clockOffset(receivedAt: Date = Date()) -> TimeInterval {
    serverTime.timeIntervalSince(receivedAt)
  }
}

/// Adres działa, ale nie nadaje się do połączenia.
public enum ServerCheckError: Error, Equatable {
  /// Odpowiedź nie jest odpowiedzią serwera Agents Project (inna strona pod tym adresem).
  case notAgentsProject
  /// Administrator wyłączył aplikację mobilną na serwerze.
  case mobileDisabled

  public var message: String {
    switch self {
    case .notAgentsProject: "Pod tym adresem nie działa serwer Agents Project. Sprawdź adres."
    case .mobileDisabled: "Aplikacja mobilna jest wyłączona na tym serwerze. Poproś administratora o jej włączenie."
    }
  }
}

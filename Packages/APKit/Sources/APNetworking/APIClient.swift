public import APCore
public import Foundation
public import OpenAPIRuntime
internal import OpenAPIURLSession

/// Klient REST serwera Agents Project. Operacje generuje swift-openapi-generator z kontraktu aplikacji
/// (openapi.json, ADR-025); tu jest tylko konfiguracja: adres, sesja URL, daty i pośredniki.
public struct APIClient: Sendable {
  let client: Client

  /// - Parameters:
  ///   - connection: adres serwera i klucz aplikacji z kodu QR.
  ///   - version: wersja aplikacji do nagłówka `X-App-Version`.
  ///   - session: sesja URL (w testach własna, z podstawionym protokołem).
  ///   - extraMiddlewares: kolejne pośredniki, np. sesja i DPoP z APSession; działają po nagłówkach aplikacji.
  public init(
    connection: Connection,
    version: AppVersion = .current(),
    session: URLSession = .shared,
    extraMiddlewares: [any ClientMiddleware] = []
  ) {
    self.init(
      apiURL: connection.apiURL, appKey: connection.appKey, version: version, session: session,
      extraMiddlewares: extraMiddlewares)
  }

  /// Klient bez klucza aplikacji: tylko do publicznego `GET /mobile/server` przed zeskanowaniem kodu QR.
  public init(server: URL, version: AppVersion = .current(), session: URLSession = .shared) {
    self.init(apiURL: server.appending(path: "api/v1"), appKey: nil, version: version, session: session)
  }

  init(
    apiURL: URL, appKey key: String?, version: AppVersion, session: URLSession,
    extraMiddlewares: [any ClientMiddleware] = []
  ) {
    client = Client(
      serverURL: apiURL,
      configuration: Configuration(dateTranscoder: .iso8601WithFractionalSeconds),
      transport: URLSessionTransport(configuration: .init(session: session)),
      middlewares: [
        AppHeadersMiddleware(appKey: { key }, version: version),
        IdempotencyMiddleware(),
      ] + extraMiddlewares + [
        ProblemMiddleware(),
        RetryMiddleware(),
      ]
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
    return ServerInfo(instanceId: info.instanceId, name: info.name, minAppVersion: info.mobile.minAppVersion)
  }

  /// Pierwsze połączenie z serwerem (`POST /mobile/handshake`): sprawdza klucz aplikacji i zwraca nazwę
  /// instancji. Rzuca `APIProblem` (np. `.appKeyInvalid`, `.mobileDisabled`, `.appOutdated`).
  public func handshake() async throws -> ServerHandshake {
    let output = try await client.handshake()
    let body = try output.ok.body.json
    return ServerHandshake(instanceId: body.instanceId, name: body.name)
  }
}

/// Wynik powitania z serwerem w typach aplikacji.
public struct ServerHandshake: Sendable, Equatable {
  public let instanceId: String
  public let name: String
}

/// Publiczne informacje o serwerze przed podaniem klucza aplikacji.
public struct ServerInfo: Sendable, Equatable {
  public let instanceId: String
  public let name: String
  public let minAppVersion: String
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

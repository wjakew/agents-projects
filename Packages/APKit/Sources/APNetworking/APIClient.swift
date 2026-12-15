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
    let key = connection.appKey
    client = Client(
      serverURL: connection.apiURL,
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

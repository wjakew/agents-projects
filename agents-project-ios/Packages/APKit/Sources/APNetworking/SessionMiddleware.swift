public import APCore
public import Foundation
import HTTPTypes
public import OpenAPIRuntime

extension HTTPField.Name {
  static let dpop = Self("DPoP")!
}

/// Nagłówki uwierzytelnienia jednego żądania.
public struct RequestCredentials: Sendable, Equatable {
  /// Access token sesji (`Authorization: Bearer …`); nil przed zalogowaniem.
  public var accessToken: String?
  /// Dowód DPoP podpisany kluczem urządzenia; nil, gdy urządzenie nie ma jeszcze klucza.
  public var dpop: String?

  public init(accessToken: String? = nil, dpop: String? = nil) {
    self.accessToken = accessToken
    self.dpop = dpop
  }
}

/// Źródło tokenu i dowodów DPoP dla `SessionMiddleware` (aktor sesji w APSession).
public protocol RequestAuthorizer: Sendable {
  /// Nagłówki dla żądania pod adres `url` (pełny, z zapytaniem: dowód i tak pomija zapytanie).
  func credentials(method: String, url: URL) async throws -> RequestCredentials
  /// Serwer odrzucił token (`session-expired`): odśwież sesję albo rzuć, gdy się nie da.
  func tokenRejected(_ accessToken: String) async throws
  /// Serwer wymaga kodu TOTP (`step-up-required`): true, gdy użytkownik potwierdził kod.
  func confirmStepUp() async -> Bool
  /// Błąd, który dotyczy całej aplikacji (odwołany klucz, wyłączona aplikacja, stara wersja).
  func observe(_ problem: APIProblem) async
}

extension RequestAuthorizer {
  public func tokenRejected(_ accessToken: String) async throws {}
  public func confirmStepUp() async -> Bool { false }
  public func observe(_ problem: APIProblem) async {}
}

/// Token i dowód DPoP w każdym żądaniu. Po `session-expired` odświeża sesję i ponawia żądanie raz,
/// po `step-up-required` prosi o kod TOTP i ponawia raz. Każda próba ma nowy dowód (nowe `jti`).
/// Działa po `ProblemMiddleware` w łańcuchu odpowiedzi, więc dostaje gotowe `APIProblem`.
struct SessionMiddleware: ClientMiddleware {
  let authorizer: any RequestAuthorizer

  /// Błędy, po których aplikacja pokazuje ekran blokujący zamiast komunikatu przy akcji.
  static let global: Set<APIProblem.Kind> = [.appKeyInvalid, .mobileDisabled, .appOutdated]

  func intercept(
    _ request: HTTPRequest, body: HTTPBody?, baseURL: URL, operationID: String,
    next: @Sendable (HTTPRequest, HTTPBody?, URL) async throws -> (HTTPResponse, HTTPBody?)
  ) async throws -> (HTTPResponse, HTTPBody?) {
    let replayable = body == nil || body?.iterationBehavior == .multiple
    let url = Self.url(baseURL: baseURL, path: request.path ?? "/")
    let method = request.method.rawValue
    var refreshed = false
    var steppedUp = false
    while true {
      let credentials = try await authorizer.credentials(method: method, url: url)
      var signed = request
      signed.headerFields[.authorization] = credentials.accessToken.map { "Bearer \($0)" }
      signed.headerFields[.dpop] = credentials.dpop
      do {
        return try await next(signed, body, baseURL)
      } catch let problem as APIProblem {
        switch problem.kind {
        case .sessionExpired where replayable && !refreshed:
          guard let token = credentials.accessToken else { throw problem }
          refreshed = true
          try await authorizer.tokenRejected(token)
        case .stepUpRequired where replayable && !steppedUp:
          steppedUp = true
          guard await authorizer.confirmStepUp() else { throw problem }
        default:
          if Self.global.contains(problem.kind) { await authorizer.observe(problem) }
          throw problem
        }
      }
    }
  }

  /// Pełny adres żądania: adres API (`…/api/v1`) i ścieżka operacji z zapytaniem.
  static func url(baseURL: URL, path: String) -> URL {
    let base = baseURL.absoluteString.hasSuffix("/") ? String(baseURL.absoluteString.dropLast()) : baseURL.absoluteString
    return URL(string: base + path) ?? baseURL
  }
}

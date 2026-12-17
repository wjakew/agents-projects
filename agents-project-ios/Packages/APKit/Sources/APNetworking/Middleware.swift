public import APCore
public import Foundation
import HTTPTypes
public import OpenAPIRuntime

// Pośredniki klienta wygenerowanego z kontraktu. Kolejność w `APIClient` (pierwszy jest najbardziej zewnętrzny):
// nagłówki aplikacji → klucz idempotencji → mapowanie problem+json → ponowienie po 429/503.
// Ponowienie jest najgłębiej, więc kolejna próba ma ten sam `Idempotency-Key`.

extension HTTPField.Name {
  static let appKey = Self("X-App-Key")!
  static let appVersion = Self("X-App-Version")!
  static let idempotencyKey = Self("Idempotency-Key")!
}

/// `X-App-Key` i `X-App-Version` w każdym żądaniu oraz polski język komunikatów.
struct AppHeadersMiddleware: ClientMiddleware {
  let appKey: @Sendable () -> String?
  let version: AppVersion

  func intercept(
    _ request: HTTPRequest, body: HTTPBody?, baseURL: URL, operationID: String,
    next: @Sendable (HTTPRequest, HTTPBody?, URL) async throws -> (HTTPResponse, HTTPBody?)
  ) async throws -> (HTTPResponse, HTTPBody?) {
    var request = request
    if let key = appKey() { request.headerFields[.appKey] = key }
    request.headerFields[.appVersion] = version.header
    request.headerFields[.acceptLanguage] = "pl"
    return try await next(request, body, baseURL)
  }
}

/// Stały klucz idempotencji dla zapisów z kolejki: ta sama operacja wysłana ponownie (po zerwaniu sieci,
/// po restarcie aplikacji) ma ten sam klucz, więc serwer nie utworzy duplikatu.
public enum IdempotencyKey {
  @TaskLocal public static var current: String?
}

/// `Idempotency-Key` (UUID na operację) w zapisach, żeby ponowienie po zerwanym połączeniu było bezpieczne.
struct IdempotencyMiddleware: ClientMiddleware {
  let makeKey: @Sendable () -> String

  init(makeKey: @escaping @Sendable () -> String = { UUID().uuidString.lowercased() }) {
    self.makeKey = makeKey
  }

  func intercept(
    _ request: HTTPRequest, body: HTTPBody?, baseURL: URL, operationID: String,
    next: @Sendable (HTTPRequest, HTTPBody?, URL) async throws -> (HTTPResponse, HTTPBody?)
  ) async throws -> (HTTPResponse, HTTPBody?) {
    var request = request
    let writes: Set<HTTPRequest.Method> = [.post, .patch, .put, .delete]
    if writes.contains(request.method), request.headerFields[.idempotencyKey] == nil {
      request.headerFields[.idempotencyKey] = IdempotencyKey.current ?? makeKey()
    }
    return try await next(request, body, baseURL)
  }
}

/// Odpowiedź błędu z treścią `application/problem+json` → wyjątek `APIProblem` (z `Retry-After` przy 429).
/// Odpowiedzi udokumentowane w kontrakcie też tu trafiają: aplikacja obsługuje błędy w jednym miejscu.
struct ProblemMiddleware: ClientMiddleware {
  static let maxBodyBytes = 64 * 1024

  func intercept(
    _ request: HTTPRequest, body: HTTPBody?, baseURL: URL, operationID: String,
    next: @Sendable (HTTPRequest, HTTPBody?, URL) async throws -> (HTTPResponse, HTTPBody?)
  ) async throws -> (HTTPResponse, HTTPBody?) {
    let (response, responseBody) = try await next(request, body, baseURL)
    guard response.status.code >= 400 else { return (response, responseBody) }
    throw await Self.problem(from: response, body: responseBody)
  }

  static func problem(from response: HTTPResponse, body: HTTPBody?) async -> APIProblem {
    let status = response.status.code
    var problem: APIProblem
    if let body, let data = try? await Data(collecting: body, upTo: maxBodyBytes),
      let decoded = try? JSONDecoder().decode(APIProblem.self, from: data)
    {
      problem = decoded
    } else {
      problem = .unexpected(status: status)
    }
    if let retry = response.headerFields[.retryAfter], let seconds = TimeInterval(retry) {
      problem.retryAfter = seconds
    }
    return problem
  }
}

/// Ponowienie po 429 (limit żądań) i 503 zgodnie z `Retry-After`, najwyżej `maxAttempts` razy
/// i tylko gdy czekanie jest krótkie: dłuższą przerwę pokazuje interfejs.
struct RetryMiddleware: ClientMiddleware {
  var maxAttempts = 3
  var maxWait: TimeInterval = 10
  var sleep: @Sendable (TimeInterval) async throws -> Void = { try await Task.sleep(for: .seconds($0)) }

  func intercept(
    _ request: HTTPRequest, body: HTTPBody?, baseURL: URL, operationID: String,
    next: @Sendable (HTTPRequest, HTTPBody?, URL) async throws -> (HTTPResponse, HTTPBody?)
  ) async throws -> (HTTPResponse, HTTPBody?) {
    // Treść żądania da się wysłać ponownie tylko, gdy można ją czytać wiele razy (JSON z generatora tak ma).
    let replayable = body == nil || body?.iterationBehavior == .multiple
    var attempt = 1
    while true {
      let (response, responseBody) = try await next(request, body, baseURL)
      let code = response.status.code
      guard (code == 429 || code == 503), replayable, attempt < maxAttempts else {
        return (response, responseBody)
      }
      let wait = response.headerFields[.retryAfter].flatMap(TimeInterval.init) ?? Double(attempt)
      guard wait <= maxWait else { return (response, responseBody) }
      try await sleep(wait)
      attempt += 1
    }
  }
}

extension APIProblem {
  /// Wyciąga `APIProblem` z błędu klienta (generator opakowuje błędy pośredników w `ClientError`).
  public static func from(_ error: any Error) -> APIProblem? {
    if let problem = error as? APIProblem { return problem }
    if let client = error as? ClientError { return from(client.underlyingError) }
    return nil
  }

  /// Obiekt nie istnieje (usunięty, w koszu) albo nie mamy już do niego dostępu.
  public var isGone: Bool { kind == .notFound || kind == .forbidden }
}

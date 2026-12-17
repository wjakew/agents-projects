import Foundation

/// Błąd z serwera w formacie `application/problem+json` (RFC 9457). `detail` jest po polsku i gotowy
/// do pokazania; działanie aplikacji wybiera się po `kind` (tabela w docs/aplikacja-ios.md, sekcja 10).
public struct APIProblem: Error, Sendable, Equatable, Decodable {
  public struct FieldError: Sendable, Equatable, Decodable {
    /// Pole formularza, np. `title` albo `scope.leadId`.
    public let path: String
    public let message: String
  }

  public let type: String
  public let title: String
  public let status: Int
  public let detail: String?
  public let errors: [FieldError]?
  /// `Retry-After` w sekundach przy 429 (z nagłówka odpowiedzi).
  public var retryAfter: TimeInterval?

  public init(
    type: String, title: String, status: Int, detail: String? = nil, errors: [FieldError]? = nil,
    retryAfter: TimeInterval? = nil
  ) {
    self.type = type
    self.title = title
    self.status = status
    self.detail = detail
    self.errors = errors
    self.retryAfter = retryAfter
  }

  enum CodingKeys: String, CodingKey { case type, title, status, detail, errors }

  /// Rodzaj błędu, po którym aplikacja wybiera reakcję.
  public enum Kind: Sendable, Equatable {
    case appKeyInvalid
    case sessionExpired
    case dpopInvalid
    case stepUpRequired
    case mobileDisabled
    case attestationRequired
    case attestationInvalid
    case attestationUnavailable
    case mobileOnly
    case appOutdated
    case validation
    case unauthorized
    case forbidden
    case notFound
    case conflict
    case tooLarge
    case rateLimited
    case server
    case other
  }

  public var kind: Kind {
    switch type {
    case "/problems/app-key-invalid": return .appKeyInvalid
    case "/problems/session-expired": return .sessionExpired
    case "/problems/dpop-invalid": return .dpopInvalid
    case "/problems/step-up-required": return .stepUpRequired
    case "/problems/mobile-disabled": return .mobileDisabled
    case "/problems/attestation-required": return .attestationRequired
    case "/problems/attestation-invalid": return .attestationInvalid
    case "/problems/attestation-unavailable": return .attestationUnavailable
    case "/problems/mobile-only": return .mobileOnly
    case "/problems/app-outdated": return .appOutdated
    default: break
    }
    switch status {
    case 400, 422: return .validation
    case 401: return .unauthorized
    case 403: return .forbidden
    case 404: return .notFound
    case 409: return .conflict
    case 413: return .tooLarge
    case 426: return .appOutdated
    case 429: return .rateLimited
    case 500...: return .server
    default: return .other
    }
  }

  /// Komunikat do pokazania: `detail`, a gdy go nie ma, `title`.
  /// Komunikat dla użytkownika: opis, a przy błędach walidacji komunikat pierwszego pola zamiast ogólnego tytułu.
  public var message: String { detail ?? errors?.first?.message ?? title }

  /// Komunikat dla pola formularza (`errors[].path`).
  public func message(forField path: String) -> String? {
    errors?.first { $0.path == path }?.message
  }

  /// Błąd bez treści problem+json (np. odpowiedź serwera pośredniczącego).
  public static func unexpected(status: Int) -> APIProblem {
    APIProblem(
      type: "about:blank", title: "Nieoczekiwana odpowiedź serwera", status: status,
      detail: "Serwer odpowiedział kodem \(status). Spróbuj ponownie za chwilę.")
  }
}

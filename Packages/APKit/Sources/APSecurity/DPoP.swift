public import Foundation
import CryptoKit

/// Dowód DPoP (RFC 9449): krótki JWT podpisany kluczem urządzenia, dołączany do żądania w nagłówku `DPoP`.
/// Serwer sprawdza metodę, adres bez zapytania, czas (±60 s), jednorazowe `jti` i przy tokenie skrót `ath`
/// (apps/api/src/mobile/dpop.ts).
public enum DPoP {
  /// - Parameters:
  ///   - method: metoda HTTP (wielkimi literami w dowodzie).
  ///   - url: pełny adres żądania; zapytanie i fragment są pomijane.
  ///   - accessToken: token sesji wysyłany w tym samym żądaniu (wtedy dowód ma `ath`).
  ///   - now: czas serwera według telefonu (z poprawką na różnicę zegarów).
  public static func proof(
    key: DeviceKey, method: String, url: URL, accessToken: String? = nil, now: Date = Date(),
    jti: String = UUID().uuidString.lowercased()
  ) throws -> String {
    let jwk = key.jwk
    let header: [String: Any] = [
      "typ": "dpop+jwt", "alg": "ES256",
      "jwk": ["kty": jwk.kty, "crv": jwk.crv, "x": jwk.x, "y": jwk.y],
    ]
    var claims: [String: Any] = [
      "jti": jti,
      "iat": Int(now.timeIntervalSince1970),
      "htm": method.uppercased(),
      "htu": htu(url),
    ]
    if let accessToken { claims["ath"] = ath(accessToken) }
    let input = try part(header) + "." + part(claims)
    return input + "." + Base64URL.encode(try key.sign(Data(input.utf8)))
  }

  /// Adres do `htu`: schemat, host, port i ścieżka, bez zapytania i fragmentu.
  public static func htu(_ url: URL) -> String {
    var parts = URLComponents(url: url, resolvingAgainstBaseURL: true) ?? URLComponents()
    parts.query = nil
    parts.fragment = nil
    return parts.url?.absoluteString ?? url.absoluteString
  }

  /// `ath` = base64url(SHA-256(access token)).
  public static func ath(_ accessToken: String) -> String {
    Base64URL.encode(Data(SHA256.hash(data: Data(accessToken.utf8))))
  }

  private static func part(_ object: [String: Any]) throws -> String {
    Base64URL.encode(try JSONSerialization.data(withJSONObject: object, options: [.sortedKeys, .withoutEscapingSlashes]))
  }
}

import Foundation

/// Adres serwera i klucz aplikacji: z kodu QR albo wpisane ręcznie. Reguły jak `normalizeServerUrl`
/// i `parseConnectUri` w packages/shared/src/mobile.ts (te same przypadki testowe).
public struct Connection: Sendable, Equatable, Codable {
  /// Prefiks klucza aplikacji (`MOBILE_PREFIXES.appKey`).
  public static let appKeyPrefix = "ap_app_"
  /// Schemat linku połączenia z kodu QR.
  public static let scheme = "agentsproject"

  /// Bazowy adres serwera, np. `https://projekty.firma.pl` (bez ścieżki i końcowego ukośnika).
  public let server: URL
  public let appKey: String

  public init(server: URL, appKey: String) {
    self.server = server
    self.appKey = appKey
  }

  /// Adres REST API: `<server>/api/v1`.
  public var apiURL: URL { server.appending(path: "api/v1") }

  /// Adres wpisany przez użytkownika → bazowy URL serwera: dopisuje https://, usuwa ścieżkę.
  /// http:// tylko dla localhost (praca nad serwerem); nil, gdy adres jest nieczytelny albo niebezpieczny.
  public static func normalizeServer(_ input: String) -> URL? {
    let raw = input.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !raw.isEmpty else { return nil }
    let hasScheme = raw.range(of: #"^[a-zA-Z][a-zA-Z\d+.-]*://"#, options: .regularExpression) != nil
    guard let parts = URLComponents(string: hasScheme ? raw : "https://\(raw)"),
      let host = parts.host?.lowercased(), !host.isEmpty,
      parts.user == nil, parts.password == nil,
      let scheme = parts.scheme?.lowercased()
    else { return nil }
    let local = host == "localhost" || host.hasSuffix(".localhost") || host == "127.0.0.1"
    guard scheme == "https" || (scheme == "http" && local) else { return nil }
    var clean = URLComponents()
    clean.scheme = scheme
    clean.host = host
    clean.port = parts.port
    return clean.url
  }

  /// Odczyt linku `agentsproject://connect?server=…&key=ap_app_…` (kod QR albo link z zaproszenia).
  /// nil, gdy to nie link połączenia, serwer nie jest https (poza localhost) albo klucz ma zły prefiks.
  public static func parse(_ uri: String) -> Connection? {
    guard let parts = URLComponents(string: uri.trimmingCharacters(in: .whitespacesAndNewlines)),
      parts.scheme == scheme, parts.host == "connect"
    else { return nil }
    let query = parts.queryItems ?? []
    let value = { (name: String) in query.first { $0.name == name }?.value ?? "" }
    let key = value("key")
    guard let server = normalizeServer(value("server")), key.hasPrefix(appKeyPrefix) else { return nil }
    return Connection(server: server, appKey: key)
  }

  /// Czy kod QR wskazuje ten sam serwer co adres wpisany wcześniej (schemat, host i port po normalizacji).
  public func isSameServer(as server: URL) -> Bool {
    Self.normalizeServer(server.absoluteString) == Self.normalizeServer(self.server.absoluteString)
  }

  /// Link połączenia (jak `buildConnectUri`), np. do udostępnienia innej osobie.
  public var uri: URL {
    var parts = URLComponents()
    parts.scheme = Self.scheme
    parts.host = "connect"
    parts.queryItems = [
      URLQueryItem(name: "server", value: server.absoluteString),
      URLQueryItem(name: "key", value: appKey),
    ]
    return parts.url!
  }
}

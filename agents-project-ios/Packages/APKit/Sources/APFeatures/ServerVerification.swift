import APCore
import APNetworking
import Foundation

/// Wynik sprawdzenia adresu serwera (krok 1 połączenia) jako lista kontrolna na ekranie „Serwer zweryfikowany”.
struct ServerChecklist: Equatable {
  enum Tone: Equatable { case ok, warning }

  struct Row: Equatable, Identifiable {
    let id: String
    let systemImage: String
    let title: String
    var detail: String?
    var tone: Tone = .ok
    /// Wyjaśnienie pod wierszem ostrzeżenia.
    var note: String?
  }

  let rows: [Row]

  /// Różnica zegarów (w sekundach), od której wiersz zegara jest ostrzeżeniem: kody TOTP mają okno 30 s.
  static let clockTolerance: TimeInterval = 30

  var hasWarnings: Bool { rows.contains { $0.tone == .warning } }

  /// Lista kontrolna dla serwera, który odpowiedział na `GET /mobile/server`. Rzuca `ServerFailure.outdated`,
  /// gdy ta wersja aplikacji jest starsza niż wymagana przez serwer.
  static func make(server: URL, info: ServerInfo, app: AppVersion, clockOffset: TimeInterval) throws(ServerFailure)
    -> ServerChecklist
  {
    guard app.satisfies(minimum: info.minAppVersion) else { throw .outdated(minimum: info.minAppVersion) }
    var rows = [
      Row(id: "server", systemImage: "server.rack", title: "Serwer Agents Project", detail: "API v1")
    ]
    if server.scheme?.lowercased() == "https" {
      rows.append(Row(id: "tls", systemImage: "lock.fill", title: "Połączenie szyfrowane", detail: "HTTPS"))
    } else {
      rows.append(
        Row(
          id: "tls", systemImage: "lock.open.fill", title: "Połączenie nieszyfrowane", detail: "HTTP", tone: .warning,
          note: "Dozwolone tylko dla serwera na tym komputerze (localhost)."))
    }
    rows.append(Row(id: "mobile", systemImage: "iphone", title: "Aplikacja mobilna włączona"))
    rows.append(
      Row(id: "version", systemImage: "app.badge.checkmark", title: "Ta wersja aplikacji obsługiwana",
        detail: "min. \(info.minAppVersion)"))
    let seconds = Int(abs(clockOffset).rounded())
    if abs(clockOffset) > clockTolerance {
      rows.append(
        Row(
          id: "clock", systemImage: "clock.badge.exclamationmark", title: "Zegar różni się o \(seconds) s",
          detail: nil, tone: .warning,
          note: "Kody z aplikacji uwierzytelniającej mogą nie działać. Włącz w Ustawieniach automatyczny czas."))
    } else {
      rows.append(Row(id: "clock", systemImage: "clock", title: "Zegar zgodny z serwerem", detail: "±\(seconds) s"))
    }
    return ServerChecklist(rows: rows)
  }
}

/// Dlaczego nie da się połączyć z adresem: tytuł, wyjaśnienie i jedno działanie w karcie pod polem adresu.
enum ServerFailure: Error, Equatable {
  case invalidAddress
  case unreachable
  case notAgentsProject
  case mobileDisabled
  case outdated(minimum: String?)
  /// Inny błąd z treścią z serwera (np. nieprawidłowy klucz z kodu QR).
  case other(String)

  enum Action: Equatable { case retry, appStore }

  var title: String {
    switch self {
    case .invalidAddress: "Nieprawidłowy adres"
    case .unreachable: "Serwer nie odpowiada"
    case .notAgentsProject: "To nie jest serwer Agents Project"
    case .mobileDisabled: "Aplikacja mobilna wyłączona"
    case .outdated: "Potrzebna nowsza wersja aplikacji"
    case .other: "Nie udało się połączyć"
    }
  }

  var message: String {
    switch self {
    case .invalidAddress: "Podaj adres https:// serwera, np. projekty.firma.pl."
    case .unreachable: "Sprawdź adres i połączenie z internetem."
    case .notAgentsProject: "Pod tym adresem działa inna strona. Sprawdź adres, którego używasz w przeglądarce."
    case .mobileDisabled: "Administrator włącza ją w Administracja → Aplikacja mobilna."
    case .outdated(let minimum):
      minimum.map { "Serwer wymaga wersji \($0) lub nowszej." } ?? "Serwer wymaga nowszej wersji aplikacji."
    case .other(let message): message
    }
  }

  var action: Action? {
    switch self {
    case .unreachable, .mobileDisabled: .retry
    case .outdated: AppStoreLink.url == nil ? nil : .appStore
    case .invalidAddress, .notAgentsProject, .other: nil
    }
  }

  var actionTitle: String? {
    switch action {
    case .retry: "Spróbuj ponownie"
    case .appStore: "Otwórz App Store"
    case nil: nil
    }
  }

  /// Błąd sprawdzenia serwera albo powitania (`ServerCheckError`, `APIProblem`, błąd sieci).
  static func from(_ error: any Error) -> ServerFailure {
    if let failure = error as? ServerFailure { return failure }
    if let check = error as? ServerCheckError {
      switch check {
      case .notAgentsProject: return .notAgentsProject
      case .mobileDisabled: return .mobileDisabled
      }
    }
    if let problem = APIProblem.from(error) {
      switch problem.kind {
      case .mobileDisabled: return .mobileDisabled
      case .appOutdated: return .outdated(minimum: nil)
      case .notFound: return .notAgentsProject
      default: return .other(problem.message)
      }
    }
    return .unreachable
  }
}

/// Strona aplikacji w App Store (`APAppStoreID` w Info.plist); bez identyfikatora przycisk jest ukryty.
enum AppStoreLink {
  static var url: URL? {
    guard let id = Bundle.main.object(forInfoDictionaryKey: "APAppStoreID") as? String, !id.isEmpty else { return nil }
    return URL(string: "itms-apps://apps.apple.com/app/id\(id)")
  }
}

/// Kod QR połączenia w porównaniu ze sprawdzonym wcześniej serwerem.
enum ScannedCode: Equatable {
  /// Nie było sprawdzonego serwera (skan na pierwszym ekranie): kod łączy od razu.
  case standalone(Connection)
  case sameServer(Connection)
  case otherServer(Connection, verified: URL)

  init(_ link: Connection, verified: URL?) {
    if let verified {
      self = link.isSameServer(as: verified) ? .sameServer(link) : .otherServer(link, verified: verified)
    } else {
      self = .standalone(link)
    }
  }

  var connection: Connection {
    switch self {
    case .standalone(let link), .sameServer(let link), .otherServer(let link, _): link
    }
  }

  /// Adres do pokazania: host z portem, jeśli niestandardowy.
  static func display(_ url: URL) -> String {
    guard let host = url.host() else { return url.absoluteString }
    return url.port.map { "\(host):\($0)" } ?? host
  }

  /// Klucz aplikacji bez sekretu: prefiks i cztery pierwsze znaki.
  static func keyLabel(_ key: String) -> String {
    let body = key.dropFirst(Connection.appKeyPrefix.count)
    return Connection.appKeyPrefix + body.prefix(4) + "…"
  }

  var mismatchMessage: String? {
    guard case .otherServer(let link, let verified) = self else { return nil }
    return "Kod jest dla \(Self.display(link.server)), a sprawdzony serwer to \(Self.display(verified))."
  }
}

public import Foundation
import OSLog

private let log = Logger(subsystem: "pl.pakumi.agents-project", category: "widgets")

/// Plik migawki widgetów w kontenerze grupy aplikacji. Aplikacja zapisuje i czyści, rozszerzenie czyta.
public struct WidgetStore: Sendable {
  public static let appGroup = "group.pl.pakumi.agents-project"

  /// Katalog `widgets` w kontenerze grupy; nil bez uprawnienia grupy (np. testy pakietu).
  public let directory: URL?

  public init(directory: URL? = FileManager.default
    .containerURL(forSecurityApplicationGroupIdentifier: WidgetStore.appGroup)?.appending(path: "widgets"))
  {
    self.directory = directory
  }

  private var file: URL? { directory?.appending(path: "snapshot.json") }

  private static let encoder: JSONEncoder = {
    let e = JSONEncoder()
    e.dateEncodingStrategy = .iso8601
    return e
  }()

  private static let decoder: JSONDecoder = {
    let d = JSONDecoder()
    d.dateDecodingStrategy = .iso8601
    return d
  }()

  /// Ostatnia migawka; nil po wylogowaniu, przed pierwszą synchronizacją albo w nieznanej wersji.
  public func load() -> WidgetSnapshot? {
    guard let file, let data = try? Data(contentsOf: file),
      let snapshot = try? Self.decoder.decode(WidgetSnapshot.self, from: data),
      snapshot.version == WidgetSnapshot.currentVersion
    else { return nil }
    return snapshot
  }

  /// Zapis atomowy. Plik czytelny po pierwszym odblokowaniu telefonu (widgety odświeżają się w tle).
  public func save(_ snapshot: WidgetSnapshot) {
    guard let directory, let file else { return }
    do {
      try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
      try Self.encoder.encode(snapshot)
        .write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    } catch {
      log.error("Zapis migawki widgetów: \(String(describing: error), privacy: .public)")
    }
  }

  /// Wylogowanie, zmiana serwera: treść znika z widgetów.
  public func clear() {
    guard let file else { return }
    try? FileManager.default.removeItem(at: file)
  }
}

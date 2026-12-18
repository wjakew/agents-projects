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

  private var presetsFile: URL? { directory?.appending(path: "presets.json") }
  private var contentDirectory: URL? { directory?.appending(path: "presets", directoryHint: .isDirectory) }

  private func contentFile(_ id: String) -> URL? {
    // Identyfikator z UUID albo `default.<rodzaj>`; bez ukośników w nazwie pliku.
    contentDirectory?.appending(path: id.replacingOccurrences(of: "/", with: "_") + ".json")
  }

  /// Ostatnia migawka; nil po wylogowaniu, przed pierwszą synchronizacją albo w nieznanej wersji.
  public func load() -> WidgetSnapshot? {
    guard let snapshot = read(WidgetSnapshot.self, file), snapshot.version == WidgetSnapshot.currentVersion
    else { return nil }
    return snapshot
  }

  /// Zapis atomowy. Plik czytelny po pierwszym odblokowaniu telefonu (widgety odświeżają się w tle).
  public func save(_ snapshot: WidgetSnapshot) {
    write(snapshot, to: file, what: "migawki")
  }

  // MARK: Konfiguracje (Ustawienia → Widgety)

  /// Konfiguracje użytkownika w kolejności z listy w Ustawieniach.
  public func presets() -> [WidgetPreset] {
    read(PresetFile.self, presetsFile)?.presets ?? []
  }

  public func savePresets(_ presets: [WidgetPreset]) {
    write(PresetFile(presets: presets), to: presetsFile, what: "konfiguracji")
    // Treść usuniętych konfiguracji nie jest już potrzebna.
    guard let dir = contentDirectory,
      let files = try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)
    else { return }
    let keep = Set(presets.map(\.id))
    for file in files where !file.lastPathComponent.hasPrefix("default.") {
      if !keep.contains(file.deletingPathExtension().lastPathComponent) { try? FileManager.default.removeItem(at: file) }
    }
  }

  /// Konfiguracja o tym identyfikatorze albo domyślna dla rodzaju.
  public func preset(id: String?, kind: WidgetPreset.Kind) -> WidgetPreset {
    id.flatMap { id in presets().first { $0.id == id && $0.kind == kind } } ?? .standard(kind)
  }

  struct PresetFile: Codable {
    var version = 1
    var presets: [WidgetPreset]
  }

  // MARK: Treść konfiguracji

  public func content(_ id: String) -> PresetSnapshot? {
    guard let snapshot = read(PresetSnapshot.self, contentFile(id)), snapshot.version == PresetSnapshot.currentVersion
    else { return nil }
    return snapshot
  }

  public func saveContent(_ snapshot: PresetSnapshot) {
    write(snapshot, to: contentFile(snapshot.presetID), what: "treści widgetu")
  }

  /// Wylogowanie, zmiana serwera: treść znika z widgetów. Konfiguracje zostają (jak układ paska kart),
  /// bez danych z serwera pokażą „Zaloguj się”.
  public func clear() {
    if let file { try? FileManager.default.removeItem(at: file) }
    if let contentDirectory { try? FileManager.default.removeItem(at: contentDirectory) }
  }

  // MARK: Pliki

  private func read<T: Decodable>(_ type: T.Type, _ url: URL?) -> T? {
    guard let url, let data = try? Data(contentsOf: url) else { return nil }
    return try? Self.decoder.decode(type, from: data)
  }

  private func write(_ value: some Encodable, to url: URL?, what: String) {
    guard let url else { return }
    do {
      try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
      try Self.encoder.encode(value)
        .write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    } catch {
      log.error("Zapis \(what, privacy: .public) widgetów: \(String(describing: error), privacy: .public)")
    }
  }
}

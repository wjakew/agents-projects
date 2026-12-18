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

  /// Identyfikatory zapisanych treści (aplikacja nanosi na nie wysłane działania).
  public func contentIDs() -> [String] {
    guard let dir = contentDirectory,
      let files = try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)
    else { return [] }
    return files.filter { $0.pathExtension == "json" }.map { $0.deletingPathExtension().lastPathComponent }
  }

  // MARK: Działania z widgetu (W3)

  private var actionsFile: URL? { directory?.appending(path: "actions.json") }

  struct ActionFile: Codable {
    var version = 1
    var actions: [WidgetAction]
  }

  /// Działania czekające, aż aplikacja przeniesie je do kolejki zapisów, w kolejności dodania.
  public func actions() -> [WidgetAction] {
    guard let url = actionsFile else { return [] }
    var result: [WidgetAction] = []
    coordinate(url, writing: false) { result = read(ActionFile.self, url)?.actions ?? [] }
    return result
  }

  /// Odczyt, zmiana i zapis pod koordynacją plików: widget i aplikacja nie nadpiszą sobie działań.
  @discardableResult
  public func updateActions(_ change: (inout [WidgetAction]) -> Void) -> [WidgetAction] {
    guard let url = actionsFile else { return [] }
    var result: [WidgetAction] = []
    coordinate(url, writing: true) {
      var actions = read(ActionFile.self, url)?.actions ?? []
      change(&actions)
      if actions.isEmpty {
        try? FileManager.default.removeItem(at: url)
      } else {
        write(ActionFile(actions: actions), to: url, what: "działań")
      }
      result = actions
    }
    return result
  }

  /// Dotknięcie pola wyboru: drugie dotknięcie przed wysłaniem cofa odhaczenie. Pozostałe działania
  /// (przeczytane, decyzja o propozycji) dodaje raz.
  @discardableResult
  public func toggle(_ kind: WidgetAction.Kind, now: Date = Date()) -> [WidgetAction] {
    updateActions { actions in
      if case .completeTask = kind, let i = actions.firstIndex(where: { $0.kind == kind }) {
        actions.remove(at: i)
        return
      }
      let item = WidgetAction(kind).inboxItemID
      guard !actions.contains(where: { $0.kind == kind || (item != nil && $0.inboxItemID == item) }) else { return }
      actions.append(WidgetAction(kind, createdAt: now))
    }
  }

  public func removeActions(ids: Set<String>) {
    updateActions { $0.removeAll { ids.contains($0.id) } }
  }

  private func coordinate(_ url: URL, writing: Bool, _ body: () -> Void) {
    try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    var error: NSError?
    let coordinator = NSFileCoordinator(filePresenter: nil)
    if writing {
      coordinator.coordinate(writingItemAt: url, options: .forMerging, error: &error) { _ in body() }
    } else {
      coordinator.coordinate(readingItemAt: url, options: [], error: &error) { _ in body() }
    }
    if let error { log.error("Koordynacja pliku działań: \(String(describing: error), privacy: .public)") }
  }

  // MARK: Ustawienia

  private var settingsFile: URL? { directory?.appending(path: "settings.json") }

  public func settings() -> WidgetSettings { read(WidgetSettings.self, settingsFile) ?? WidgetSettings() }

  public func saveSettings(_ settings: WidgetSettings) {
    write(settings, to: settingsFile, what: "ustawień")
  }

  /// Wylogowanie, zmiana serwera: treść i niewysłane działania znikają z widgetów. Konfiguracje
  /// i ustawienia zostają (jak układ paska kart), bez danych z serwera widgety pokażą „Zaloguj się”.
  public func clear() {
    if let file { try? FileManager.default.removeItem(at: file) }
    if let contentDirectory { try? FileManager.default.removeItem(at: contentDirectory) }
    if let actionsFile { try? FileManager.default.removeItem(at: actionsFile) }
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

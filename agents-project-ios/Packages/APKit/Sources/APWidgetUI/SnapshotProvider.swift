public import APWidgetData
public import Foundation
public import WidgetKit

/// Wpis osi czasu: migawka (nil po wylogowaniu) oglądana w chwili `date`, z wybraną konfiguracją i jej treścią.
public struct SnapshotEntry: TimelineEntry, Sendable {
  public let date: Date
  public let snapshot: WidgetSnapshot?
  public let preset: WidgetPreset?
  /// Treść konfiguracji Projekt, Projekty, Zadania, Aktywność (nil przed pierwszym pobraniem).
  public let content: PresetSnapshot?
  /// Zadania odhaczone w widgecie, których aplikacja jeszcze nie wysłała (zegar przy wierszu).
  public let pendingTasks: Set<String>

  public init(
    date: Date, snapshot: WidgetSnapshot?, preset: WidgetPreset? = nil, content: PresetSnapshot? = nil,
    pendingTasks: Set<String> = []
  ) {
    self.date = date
    self.snapshot = snapshot
    self.preset = preset
    self.content = content
    self.pendingTasks = pendingTasks
  }
}

/// Oś czasu z migawki w grupie aplikacji. Rozszerzenie nie łączy się z serwerem: nowe dane zapisuje
/// aplikacja i przeładowuje widgety (`WidgetCenter`). Oś ma wpisy na teraz, na chwilę, w której dane
/// staną się stare, i na północ (zadania „dziś” przechodzą do zaległych bez nowej migawki).
public struct SnapshotProvider<Intent: PresetWidgetIntent>: AppIntentTimelineProvider {
  let store: WidgetStore

  public init(store: WidgetStore = WidgetStore()) {
    self.store = store
  }

  public func placeholder(in context: Context) -> SnapshotEntry {
    sample(Date())
  }

  public func snapshot(for configuration: Intent, in context: Context) async -> SnapshotEntry {
    let now = Date()
    let entry = entry(configuration, now: now)
    // Galeria widgetów pokazuje przykład, dopóki nie ma danych użytkownika (albo treści tego rodzaju).
    guard context.isPreview else { return entry }
    if entry.snapshot == nil { return sample(now) }
    if Intent.kind.hasOwnContent, entry.content == nil {
      return SnapshotEntry(
        date: now, snapshot: entry.snapshot, preset: entry.preset, content: .sample(Intent.kind, now: now),
        pendingTasks: entry.pendingTasks)
    }
    return entry
  }

  public func timeline(for configuration: Intent, in context: Context) async -> Timeline<SnapshotEntry> {
    let now = Date()
    let first = entry(configuration, now: now)
    let generated = first.content?.generatedAt ?? first.snapshot?.generatedAt
    let entries = Self.dates(now: now, generatedAt: generated).map {
      SnapshotEntry(
        date: $0, snapshot: first.snapshot, preset: first.preset, content: first.content, pendingTasks: first.pendingTasks)
    }
    return Timeline(entries: entries, policy: .atEnd)
  }

  private func entry(_ configuration: Intent, now: Date) -> SnapshotEntry {
    let preset = store.preset(id: configuration.presetID, kind: Intent.kind)
    // Działania z widgetu, których aplikacja jeszcze nie wysłała, są widoczne od razu.
    let actions = store.actions()
    return SnapshotEntry(
      date: now, snapshot: store.load()?.applying(actions), preset: preset,
      content: Intent.kind.hasOwnContent ? store.content(preset.id)?.applying(actions) : nil,
      pendingTasks: Set(actions.compactMap(\.taskKey)))
  }

  private func sample(_ now: Date) -> SnapshotEntry {
    SnapshotEntry(
      date: now, snapshot: .sample(now: now), preset: .standard(Intent.kind),
      content: .sample(Intent.kind, now: now))
  }

  /// Chwile wpisów: teraz, moment, w którym dane staną się stare, i dwie kolejne północe.
  static func dates(now: Date, generatedAt: Date?, calendar: Calendar = .current) -> [Date] {
    let midnight = calendar.date(byAdding: .day, value: 1, to: calendar.startOfDay(for: now))!
    let next = calendar.date(byAdding: .day, value: 1, to: midnight)!
    var dates = [now, midnight, next]
    if let generatedAt {
      let stale = generatedAt.addingTimeInterval(WidgetSnapshot.staleAfter + 1)
      if stale > now { dates.append(stale) }
    }
    return dates.sorted()
  }
}

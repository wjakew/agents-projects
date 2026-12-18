public import APWidgetData
public import Foundation
public import WidgetKit

/// Wpis osi czasu: migawka (nil po wylogowaniu) oglądana w chwili `date`.
public struct SnapshotEntry: TimelineEntry, Sendable {
  public let date: Date
  public let snapshot: WidgetSnapshot?

  public init(date: Date, snapshot: WidgetSnapshot?) {
    self.date = date
    self.snapshot = snapshot
  }
}

/// Oś czasu z migawki w grupie aplikacji. Rozszerzenie nie łączy się z serwerem: nowe dane zapisuje
/// aplikacja i przeładowuje widgety (`WidgetCenter`). Oś ma wpisy na teraz, na chwilę, w której dane
/// staną się stare, i na północ (zadania „dziś” przechodzą do zaległych bez nowej migawki).
public struct SnapshotProvider: TimelineProvider {
  let store: WidgetStore

  public init(store: WidgetStore = WidgetStore()) {
    self.store = store
  }

  public func placeholder(in context: Context) -> SnapshotEntry {
    SnapshotEntry(date: Date(), snapshot: .sample())
  }

  public func getSnapshot(in context: Context, completion: @escaping @Sendable (SnapshotEntry) -> Void) {
    let now = Date()
    // Galeria widgetów pokazuje przykład, dopóki nie ma danych użytkownika.
    completion(SnapshotEntry(date: now, snapshot: store.load() ?? (context.isPreview ? .sample(now: now) : nil)))
  }

  public func getTimeline(in context: Context, completion: @escaping @Sendable (Timeline<SnapshotEntry>) -> Void) {
    let now = Date()
    let snapshot = store.load()
    let entries = Self.dates(now: now, snapshot: snapshot).map { SnapshotEntry(date: $0, snapshot: snapshot) }
    completion(Timeline(entries: entries, policy: .atEnd))
  }

  /// Chwile wpisów: teraz, moment, w którym dane staną się stare, i dwie kolejne północe.
  static func dates(now: Date, snapshot: WidgetSnapshot?, calendar: Calendar = .current) -> [Date] {
    let midnight = calendar.date(byAdding: .day, value: 1, to: calendar.startOfDay(for: now))!
    let next = calendar.date(byAdding: .day, value: 1, to: midnight)!
    var dates = [now, midnight, next]
    if let snapshot {
      let stale = snapshot.generatedAt.addingTimeInterval(WidgetSnapshot.staleAfter + 1)
      if stale > now { dates.append(stale) }
    }
    return dates.sorted()
  }
}

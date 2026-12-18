import APCore
import APDesign
import APWidgetData
import Foundation
import SnapshotTesting
import SwiftUI
import Testing
import WidgetKit

@testable import APWidgetUI

/// Zrzuty widgetów w każdym rozmiarze i motywie oraz stany z docs/widgety-ios.html.
/// Nowe wzorce: `SNAPSHOT_RECORD=1 scripts/test.sh`.
@MainActor
@Suite("Zrzuty widgetów", .snapshots(record: ProcessInfo.processInfo.environment["SNAPSHOT_RECORD"] == "1" ? .all : .missing))
struct WidgetSnapshotViewTests {
  /// Stała chwila w strefie Warszawy: wtorek 15 grudnia 2026, 9:41.
  static let now: Date = {
    var c = DateComponents(year: 2026, month: 12, day: 15, hour: 9, minute: 41)
    c.timeZone = TimeZone(identifier: "Europe/Warsaw")
    return Calendar(identifier: .gregorian).date(from: c)!
  }()

  /// Rozmiary iPhone'a 17 Pro w punktach.
  static let sizes: [(WidgetFamily, CGSize, String)] = [
    (.systemSmall, CGSize(width: 170, height: 170), "maly"),
    (.systemMedium, CGSize(width: 364, height: 170), "sredni"),
    (.systemLarge, CGSize(width: 364, height: 382), "duzy"),
  ]

  func frame(_ view: some View, _ size: CGSize, _ scheme: ColorScheme) -> some View {
    view
      .padding(16)
      .frame(width: size.width, height: size.height)
      .background(APColor.bg)
      .clipShape(.rect(cornerRadius: 22))
      .padding(8)
      .background(scheme == .dark ? Color(red: 0.05, green: 0.12, blue: 0.24) : Color(red: 0.8, green: 0.88, blue: 1))
      .environment(\.colorScheme, scheme)
      .environment(\.timeZone, TimeZone(identifier: "Europe/Warsaw")!)
  }

  func check(
    _ view: some View, _ size: CGSize, _ scheme: ColorScheme, named name: String, test: String = #function
  ) {
    assertSnapshot(
      of: frame(view, size, scheme),
      as: .image(
        layout: .fixed(width: size.width + 16, height: size.height + 16),
        traits: .init(userInterfaceStyle: scheme == .dark ? .dark : .light)),
      named: name, testName: String(test.prefix { $0 != "(" }))
  }

  var entry: SnapshotEntry { SnapshotEntry(date: Self.now, snapshot: .sample(now: Self.now)) }

  @Test(arguments: [ColorScheme.light, .dark])
  func mojDzien(scheme: ColorScheme) {
    for (family, size, name) in Self.sizes {
      check(MyDayWidgetView(entry: entry, family: family), size, scheme, named: "\(name)-\(scheme == .dark ? "ciemny" : "jasny")")
    }
  }

  @Test(arguments: [ColorScheme.light, .dark])
  func czekaNaCiebie(scheme: ColorScheme) {
    for (family, size, name) in Self.sizes {
      check(InboxWidgetView(entry: entry, family: family), size, scheme, named: "\(name)-\(scheme == .dark ? "ciemny" : "jasny")")
    }
  }

  @Test func stany() {
    let medium = Self.sizes[1].1
    let small = Self.sizes[0].1
    check(MyDayWidgetView(entry: SnapshotEntry(date: Self.now, snapshot: nil), family: .systemSmall), small, .light, named: "wylogowany")
    let empty = WidgetSnapshot(generatedAt: Self.now, tasks: [
      WidgetTask(key: "WEB-4", title: "Teksty", dueDate: DateText.adding(days: 2, to: DateText.today(Self.now)))
    ])
    check(MyDayWidgetView(entry: SnapshotEntry(date: Self.now, snapshot: empty), family: .systemMedium), medium, .light, named: "pusto")
    let old = WidgetSnapshot.sample(now: Self.now.addingTimeInterval(-3 * 3600))
    check(MyDayWidgetView(entry: SnapshotEntry(date: Self.now, snapshot: old), family: .systemMedium), medium, .light, named: "stare-dane")
    check(
      InboxWidgetView(entry: SnapshotEntry(date: Self.now, snapshot: WidgetSnapshot(generatedAt: Self.now)), family: .systemMedium),
      medium, .light, named: "skrzynka-pusta")
  }

  @Test func osCzasuMaPolnocIChwileStarychDanych() {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = TimeZone(identifier: "Europe/Warsaw")!
    let snapshot = WidgetSnapshot(generatedAt: Self.now)
    let dates = SnapshotProvider.dates(now: Self.now, snapshot: snapshot, calendar: calendar)
    #expect(dates.count == 4)
    #expect(dates.first == Self.now)
    #expect(dates.contains(calendar.date(byAdding: .day, value: 1, to: calendar.startOfDay(for: Self.now))!))
    #expect(dates.contains(Self.now.addingTimeInterval(WidgetSnapshot.staleAfter + 1)))
    #expect(SnapshotProvider.dates(now: Self.now, snapshot: nil, calendar: calendar).count == 3)
  }
}

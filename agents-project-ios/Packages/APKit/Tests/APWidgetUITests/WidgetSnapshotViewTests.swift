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
/// Nowe wzorce: `SNAPSHOT_RECORD=1 scripts/test.sh` (w xcodebuild: `TEST_RUNNER_SNAPSHOT_RECORD=1`).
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

  /// Projekt, Projekty, Zadania, Aktywność z przykładowej treści.
  @Test(arguments: [WidgetPreset.Kind.project, .projects, .tasks, .activity], [ColorScheme.light, .dark])
  func tresc(kind: WidgetPreset.Kind, scheme: ColorScheme) {
    let entry = SnapshotEntry(
      date: Self.now, snapshot: .sample(now: Self.now), preset: .standard(kind), content: .sample(kind, now: Self.now))
    for (family, size, name) in Self.sizes {
      check(
        ContentWidgetView(entry: entry, kind: kind, family: family), size, scheme,
        named: "\(kind.rawValue)-\(name)-\(scheme == .dark ? "ciemny" : "jasny")")
    }
  }

  /// Opcje konfiguracji: Mój dzień tylko na dziś, skrzynka tylko z propozycjami, projekt niedostępny.
  @Test func konfiguracje() {
    let medium = Self.sizes[1].1
    let small = Self.sizes[0].1
    let today = WidgetPreset(kind: .myDay, name: "Na dziś", range: .today)
    check(
      MyDayWidgetView(entry: SnapshotEntry(date: Self.now, snapshot: .sample(now: Self.now), preset: today), family: .systemLarge),
      Self.sizes[2].1, .light, named: "dzien-tylko-dzis")
    let proposals = WidgetPreset(kind: .inbox, inboxKinds: [.proposal])
    check(
      InboxWidgetView(entry: SnapshotEntry(date: Self.now, snapshot: .sample(now: Self.now), preset: proposals), family: .systemSmall),
      small, .light, named: "skrzynka-propozycje")
    let gone = PresetSnapshot(presetID: "x", generatedAt: Self.now, content: .unavailable("Projekt niedostępny"))
    check(
      ContentWidgetView(
        entry: SnapshotEntry(date: Self.now, snapshot: .sample(now: Self.now), preset: WidgetPreset(kind: .project, name: "WEB"), content: gone),
        kind: .project, family: .systemMedium),
      medium, .light, named: "projekt-niedostepny")
    check(
      ContentWidgetView(
        entry: SnapshotEntry(date: Self.now, snapshot: .sample(now: Self.now), preset: .standard(.tasks)), kind: .tasks,
        family: .systemSmall),
      small, .light, named: "wczytywanie")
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

  /// W3: odhaczone zadanie czeka na wysłanie (zegar), skrzynka z przyciskami, Zadania z odhaczonym.
  @Test func dzialania() {
    let actions = [WidgetAction(.completeTask(key: "MOB-4")), WidgetAction(.markRead(notificationID: "1"))]
    let snapshot = WidgetSnapshot.sample(now: Self.now).applying(actions)
    let pending: Set<String> = ["MOB-4"]
    check(
      MyDayWidgetView(entry: SnapshotEntry(date: Self.now, snapshot: snapshot, pendingTasks: pending), family: .systemMedium),
      Self.sizes[1].1, .light, named: "dzien-odhaczone")
    check(
      MyDayWidgetView(entry: SnapshotEntry(date: Self.now, snapshot: snapshot, pendingTasks: pending), family: .systemLarge),
      Self.sizes[2].1, .dark, named: "dzien-odhaczone-duzy")
    check(
      InboxWidgetView(entry: SnapshotEntry(date: Self.now, snapshot: snapshot), family: .systemLarge),
      Self.sizes[2].1, .light, named: "skrzynka-akcje")
    let tasks = PresetSnapshot.sample(.tasks, now: Self.now)
    let first: String? = if case .tasks(let t) = tasks?.content { t.tasks.first?.key } else { nil }
    let done = tasks?.applying(first.map { [WidgetAction(.completeTask(key: $0))] } ?? [])
    check(
      ContentWidgetView(
        entry: SnapshotEntry(
          date: Self.now, snapshot: snapshot, preset: .standard(.tasks), content: done, pendingTasks: Set([first].compactMap { $0 })),
        kind: .tasks, family: .systemLarge),
      Self.sizes[2].1, .light, named: "zadania-odhaczone")
  }

  /// Akcesoria ekranu blokady na tapecie; wersja z ukrytą treścią jak na zablokowanym telefonie.
  @Test(arguments: [false, true])
  func ekranBlokady(redacted: Bool) {
    // „Ukryj tytuły” włączone: treść prywatna, system ją zakrywa, gdy telefon jest zablokowany.
    var snapshot = WidgetSnapshot.sample(now: Self.now)
    snapshot.hideContent = redacted
    let entry = SnapshotEntry(date: Self.now, snapshot: snapshot)
    let project = SnapshotEntry(
      date: Self.now, snapshot: snapshot, preset: .standard(.project), content: .sample(.project, now: Self.now))
    let suffix = redacted ? "-ukryte" : ""
    let accessories: [(AnyView, CGSize, String)] = [
      (AnyView(MyDayWidgetView(entry: entry, family: .accessoryRectangular)), CGSize(width: 172, height: 76), "dzien-prostokat"),
      (AnyView(MyDayWidgetView(entry: entry, family: .accessoryCircular)), CGSize(width: 76, height: 76), "dzien-kolo"),
      (AnyView(MyDayWidgetView(entry: entry, family: .accessoryInline)), CGSize(width: 260, height: 26), "dzien-linia"),
      (AnyView(InboxWidgetView(entry: entry, family: .accessoryRectangular)), CGSize(width: 172, height: 76), "skrzynka-prostokat"),
      (AnyView(InboxWidgetView(entry: entry, family: .accessoryCircular)), CGSize(width: 76, height: 76), "skrzynka-kolo"),
      (AnyView(InboxWidgetView(entry: entry, family: .accessoryInline)), CGSize(width: 260, height: 26), "skrzynka-linia"),
      (AnyView(ContentWidgetView(entry: project, kind: .project, family: .accessoryCircular)), CGSize(width: 76, height: 76), "projekt-kolo"),
    ]
    for (view, size, name) in accessories {
      let hidden = view.redacted(reason: redacted ? .privacy : [])
      assertSnapshot(
        of: hidden
          .frame(width: size.width, height: size.height)
          .foregroundStyle(.white)
          .padding(8)
          .background(Color(red: 0.12, green: 0.16, blue: 0.28))
          .environment(\.colorScheme, .dark),
        as: .image(layout: .fixed(width: size.width + 16, height: size.height + 16), traits: .init(userInterfaceStyle: .dark)),
        named: name + suffix, testName: "ekranBlokady")
    }
  }

  /// W4: rozmiar bardzo duży na iPadzie Pro 13".
  @Test(arguments: [ColorScheme.light, .dark])
  func ipad(scheme: ColorScheme) {
    let size = CGSize(width: 724, height: 343)
    let suffix = scheme == .dark ? "ciemny" : "jasny"
    check(MyDayWidgetView(entry: entry, family: .systemExtraLarge), size, scheme, named: "dzien-\(suffix)")
    check(InboxWidgetView(entry: entry, family: .systemExtraLarge), size, scheme, named: "skrzynka-\(suffix)")
  }

  /// W4: największy zwykły rozmiar tekstu i pierwszy z rozmiarów dostępności: mniej wierszy, bez ucinania.
  @Test(arguments: [DynamicTypeSize.xxxLarge, .accessibility2])
  func duzyTekst(size typeSize: DynamicTypeSize) {
    let name = typeSize == .xxxLarge ? "xxxl" : "ax2"
    let tasks = SnapshotEntry(
      date: Self.now, snapshot: .sample(now: Self.now), preset: .standard(.tasks), content: .sample(.tasks, now: Self.now))
    let views: [(AnyView, CGSize, String)] = [
      (AnyView(MyDayWidgetView(entry: entry, family: .systemSmall)), Self.sizes[0].1, "dzien-maly"),
      (AnyView(MyDayWidgetView(entry: entry, family: .systemMedium)), Self.sizes[1].1, "dzien-sredni"),
      (AnyView(MyDayWidgetView(entry: entry, family: .systemLarge)), Self.sizes[2].1, "dzien-duzy"),
      (AnyView(InboxWidgetView(entry: entry, family: .systemLarge)), Self.sizes[2].1, "skrzynka-duzy"),
      (AnyView(ContentWidgetView(entry: tasks, kind: .tasks, family: .systemMedium)), Self.sizes[1].1, "zadania-sredni"),
    ]
    for (view, size, label) in views {
      check(view.environment(\.dynamicTypeSize, typeSize), size, .light, named: "\(label)-\(name)")
    }
  }

  /// W4: tryb przyciemniony i przezroczysty. System zostawia tylko kształt treści (kanał alfa) w jednym kolorze,
  /// więc zrzut pokazuje maskę widoku: wypełnione znaczniki i przyciski nie mogą zlać się w plamę.
  @Test func przyciemniony() {
    let project = SnapshotEntry(
      date: Self.now, snapshot: .sample(now: Self.now), preset: .standard(.project), content: .sample(.project, now: Self.now))
    let views: [(AnyView, CGSize, String)] = [
      (AnyView(MyDayWidgetView(entry: entry, family: .systemMedium)), Self.sizes[1].1, "dzien-sredni"),
      (AnyView(MyDayWidgetView(entry: entry, family: .systemLarge)), Self.sizes[2].1, "dzien-duzy"),
      (AnyView(InboxWidgetView(entry: entry, family: .systemLarge)), Self.sizes[2].1, "skrzynka-duzy"),
      (AnyView(ContentWidgetView(entry: project, kind: .project, family: .systemLarge)), Self.sizes[2].1, "projekt-duzy"),
    ]
    for (view, size, name) in views {
      let shape = Color(red: 0.75, green: 0.85, blue: 1)
        .mask {
          view.environment(\.widgetForceTinted, true)
            .padding(16)
            .frame(width: size.width, height: size.height)
        }
      assertSnapshot(
        of: shape
          .frame(width: size.width, height: size.height)
          .background(Color.white.opacity(0.08), in: .rect(cornerRadius: 22))
          .padding(8)
          .background(Color(red: 0.1, green: 0.1, blue: 0.12))
          .environment(\.colorScheme, .dark)
          .environment(\.timeZone, TimeZone(identifier: "Europe/Warsaw")!),
        as: .image(layout: .fixed(width: size.width + 16, height: size.height + 16), traits: .init(userInterfaceStyle: .dark)),
        named: name, testName: "przyciemniony")
    }
  }

  @Test func osCzasuMaPolnocIChwileStarychDanych() {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = TimeZone(identifier: "Europe/Warsaw")!
    let snapshot = WidgetSnapshot(generatedAt: Self.now)
    let dates = SnapshotProvider<MyDayWidgetIntent>.dates(now: Self.now, generatedAt: snapshot.generatedAt, calendar: calendar)
    #expect(dates.count == 4)
    #expect(dates.first == Self.now)
    #expect(dates.contains(calendar.date(byAdding: .day, value: 1, to: calendar.startOfDay(for: Self.now))!))
    #expect(dates.contains(Self.now.addingTimeInterval(WidgetSnapshot.staleAfter + 1)))
    #expect(SnapshotProvider<MyDayWidgetIntent>.dates(now: Self.now, generatedAt: nil, calendar: calendar).count == 3)
  }
}

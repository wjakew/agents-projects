public import SwiftUI
public import WidgetKit
import APCore
import APDesign
import APWidgetData

/// Widget „Mój dzień”: zadania na dziś, zaległe i decyzje agentów (te same dane co ekran Mój dzień).
public struct MyDayWidget: Widget {
  public init() {}

  public var body: some WidgetConfiguration {
    AppIntentConfiguration(kind: WidgetKind.myDay, intent: MyDayWidgetIntent.self, provider: SnapshotProvider<MyDayWidgetIntent>()) { entry in
      MyDayWidgetView(entry: entry)
    }
    .configurationDisplayName("Mój dzień")
    .description("Zadania na dziś, zaległe i propozycje agentów do decyzji.")
    .supportedFamilies([
      .systemSmall, .systemMedium, .systemLarge, .systemExtraLarge, .accessoryCircular, .accessoryRectangular, .accessoryInline,
    ])
  }
}

public struct MyDayWidgetView: View {
  let entry: SnapshotEntry
  /// Rozmiar podany wprost (testy migawek); w widgecie z otoczenia.
  let family: WidgetFamily?
  @Environment(\.widgetFamily) private var environmentFamily
  @Environment(\.dynamicTypeSize) private var typeSize

  public init(entry: SnapshotEntry, family: WidgetFamily? = nil) {
    self.entry = entry
    self.family = family
  }

  public var body: some View {
    Group {
      if let snapshot = entry.snapshot {
        content(snapshot, snapshot.agenda(at: entry.date))
      } else {
        SignedOutView(icon: .home, title: "Mój dzień")
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .widgetURL(WidgetLink.url(path: Route.myDay.webPath))
    .environment(\.widgetPendingTasks, entry.pendingTasks)
    .widgetBackground()
  }

  @ViewBuilder private func content(_ s: WidgetSnapshot, _ a: WidgetSnapshot.Agenda) -> some View {
    switch family ?? environmentFamily {
    case .systemSmall: small(s, a)
    case .systemLarge: large(s, a)
    case .systemExtraLarge: extraLarge(s, a)
    case .accessoryCircular: MyDayCircular(today: a.openToday)
    case .accessoryRectangular: MyDayRectangular(snapshot: s, agenda: a)
    case .accessoryInline: MyDayInline(snapshot: s, agenda: a)
    default: medium(s, a)
    }
  }

  private func stale(_ s: WidgetSnapshot) -> Date? { s.isStale(at: entry.date) ? s.generatedAt : nil }

  /// „Dziś i zaległe”: bez zadań z kolejnych dni na listach.
  private var week: Bool { (entry.preset?.range ?? .week) == .week }
  private var title: String { entry.preset.map { $0.isStandard ? "Mój dzień" : $0.title } ?? "Mój dzień" }

  private var dateText: String {
    entry.date.formatted(.dateTime.weekday(.abbreviated).day().month(.abbreviated).locale(Locale(identifier: "pl_PL")))
  }

  private var longDateText: String {
    entry.date.formatted(.dateTime.weekday(.wide).day().month(.wide).locale(Locale(identifier: "pl_PL")))
  }

  /// Liczby: na dziś, zaległe, do decyzji.
  @ViewBuilder private func counts(_ s: WidgetSnapshot, _ a: WidgetSnapshot.Agenda) -> some View {
    BigCount(value: a.openToday, caption: "na dziś")
    Spacer(minLength: 4)
    if a.openOverdue > 0 { DotLine(text: "\(a.openOverdue) zaległe", color: APColor.red) }
    if s.pendingProposals > 0 { DotLine(text: "\(s.pendingProposals) do decyzji", color: APColor.agent) }
  }

  private func small(_ s: WidgetSnapshot, _ a: WidgetSnapshot.Agenda) -> some View {
    VStack(alignment: .leading, spacing: 2) {
      WidgetHeader(icon: .home, title: title, staleSince: stale(s))
        .padding(.bottom, 4)
      counts(s, a)
    }
  }

  private func medium(_ s: WidgetSnapshot, _ a: WidgetSnapshot.Agenda) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      WidgetHeader(icon: .home, title: title, trailing: dateText, staleSince: stale(s))
      HStack(alignment: .top, spacing: 12) {
        VStack(alignment: .leading, spacing: 2) { counts(s, a) }
          .frame(width: 86, alignment: .leading)
        let rows = Array((week ? a.ordered : a.overdue + a.dueToday).prefix(rowLimit(3, typeSize)))
        if rows.isEmpty {
          empty(a)
        } else {
          VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(rows.enumerated()), id: \.element.key) { i, task in
              if i > 0 { Divider().overlay(APColor.line) }
              CompactTaskRow(task: task, today: a.today, hide: s.hideContent).padding(.vertical, 5)
            }
          }
        }
      }
      .frame(maxHeight: .infinity, alignment: .top)
    }
  }

  /// iPad: agenda jak w dużym widgecie i obok to, co czeka na decyzję, z przyciskami.
  private func extraLarge(_ s: WidgetSnapshot, _ a: WidgetSnapshot.Agenda) -> some View {
    // Szerokości wprost: wiersze z przyciskami nie mogą wypchnąć prawej kolumny poza widget.
    GeometryReader { geo in
    let side = (geo.size.width - 33) * 0.45
    HStack(alignment: .top, spacing: 16) {
      large(s, a, footer: false)
        .frame(width: geo.size.width - 33 - side)
      Rectangle().fill(APColor.line).frame(width: 1).accessibilityHidden(true)
      VStack(alignment: .leading, spacing: 4) {
        WidgetHeader(icon: .bell, title: "Czeka na Ciebie", trailing: s.unread > 0 ? "\(s.unread)" : nil, staleSince: nil)
        if s.inbox.isEmpty {
          WidgetMessage(
            title: "Wszystko przeczytane", detail: "Nowe propozycje agentów i wzmianki pojawią się tutaj.",
            icon: .checkCircle, color: APColor.green)
        } else {
          ForEach(Array(s.inbox.prefix(rowLimit(5, typeSize)).enumerated()), id: \.element.id) { i, item in
            if i > 0 { Divider().overlay(APColor.line) }
            InboxRow(item: item, hide: s.hideContent, showsTime: true, actions: true).padding(.vertical, 5)
          }
        }
        Spacer(minLength: 0)
      }
      .frame(width: side)
    }
    }
  }

  /// `footer`: odnośnik do propozycji pod listą; w bardzo dużym propozycje są w prawej kolumnie.
  private func large(_ s: WidgetSnapshot, _ a: WidgetSnapshot.Agenda, rows: Int = 5, footer: Bool = true) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      WidgetHeader(icon: .home, title: title, trailing: longDateText, staleSince: stale(s))
      WeekStrip(days: s.days, today: a.today, overdue: a.overdue.count)
      VStack(alignment: .leading, spacing: 0) {
        let groups: [(String, [WidgetTask], Bool)] = [
          ("Zaległe", a.overdue, true), ("Dziś", a.dueToday, false), ("Wkrótce", week ? a.upcoming : [], false),
        ]
        // Najwyżej 5 wierszy łącznie (mniej przy dużym tekście), od najpilniejszych.
        // Pasek tygodnia i stopka zajmują stałe miejsce: przy rozmiarach dostępności jeszcze jeden wiersz mniej.
        let limited = limit(groups, to: rowLimit(rows, typeSize) - (typeSize.isAccessibilitySize ? 1 : 0))
        if limited.isEmpty {
          empty(a)
        }
        ForEach(limited, id: \.0) { title, tasks, red in
          Text(title)
            .wfont(10, .bold)
            .foregroundStyle(red ? APColor.red : APColor.sub)
            .padding(.top, 5)
            .padding(.bottom, 1)
          ForEach(tasks, id: \.key) { task in
            TaskRow(task: task, today: a.today, hide: s.hideContent).padding(.vertical, 3)
          }
        }
      }
      Spacer(minLength: 0)
      if footer && s.pendingProposals > 0 {
        Link(destination: WidgetLink.url(path: Route.proposals.webPath)) {
          HStack(spacing: 6) {
            WidgetLozenge("\(s.pendingProposals)", tone: .agent)
            Text(
              "\(s.pendingProposals == 1 ? "propozycja agenta czeka" : "propozycje agentów czekają") na decyzję"
            )
            .wfont(11, .semibold)
            .lineLimit(1)
            Spacer(minLength: 0)
            Image(systemName: "chevron.right").wfont(11, .semibold).accessibilityHidden(true)
          }
          .foregroundStyle(APColor.agent)
          .padding(.top, 6)
          .overlay(alignment: .top) { Rectangle().fill(APColor.line).frame(height: 1) }
        }
        .accessibilityElement(children: .combine)
      }
    }
  }

  private func limit(_ groups: [(String, [WidgetTask], Bool)], to max: Int) -> [(String, [WidgetTask], Bool)] {
    var left = max
    return groups.compactMap { title, tasks, red in
      let taken = Array(tasks.prefix(left))
      left -= taken.count
      return taken.isEmpty ? nil : (title, taken, red)
    }
  }

  private func empty(_ a: WidgetSnapshot.Agenda) -> some View {
    WidgetMessage(
      title: "Nic na dziś",
      detail: a.upcoming.isEmpty
        ? "Brak Twoich zadań z terminem w najbliższych dniach."
        : "\(count(a.upcoming.count, ("zadanie", "zadania", "zadań"))) w najbliższych dniach.",
      icon: .checkCircle, color: APColor.green)
  }
}

/// Pas tygodnia: dzień tygodnia, numer, kropka przy dniach z terminami; dziś na niebiesko.
struct WeekStrip: View {
  let days: [WidgetSnapshot.Day]
  let today: String
  let overdue: Int
  @Environment(\.widgetRenderingMode) private var mode
  @Environment(\.widgetForceTinted) private var force
  private var tinted: Bool { Tint.isTinted(mode, force: force) }

  private static let style = Date.FormatStyle(locale: Locale(identifier: "pl_PL"), timeZone: TimeZone(identifier: "UTC")!)

  var body: some View {
    let week = Array(days.filter { $0.date >= today }.prefix(7))
    HStack(spacing: 3) {
      ForEach(week, id: \.date) { day in
        let date = DateText.date(day.date) ?? .now
        let isToday = day.date == today
        VStack(spacing: 1) {
          Text(date.formatted(Self.style.weekday(.abbreviated)))
            .wfont(9)
          Text(date.formatted(Self.style.day()))
            .wfont(12, .bold)
            .monospacedDigit()
          Circle()
            .fill(day.due > 0 ? (isToday && !tinted ? APColor.onAccent : APColor.blue) : .clear)
            .frame(width: 4, height: 4)
        }
        .foregroundStyle(isToday && !tinted ? APColor.onAccent : APColor.ink)
        .frame(maxWidth: .infinity)
        .padding(.vertical, 3)
        .background(isToday && !tinted ? APColor.blue : .clear, in: .rect(cornerRadius: 5))
        .overlay {
          // W trybie przyciemnionym dziś ma grubszy obrys zamiast wypełnienia (biały tekst zlałby się z tłem).
          if !isToday { RoundedRectangle(cornerRadius: 5).stroke(APColor.line) }
          else if tinted { RoundedRectangle(cornerRadius: 5).stroke(lineWidth: 2).widgetAccentable() }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(
          "\(isToday ? "Dziś" : date.formatted(Self.style.weekday(.wide).day().month(.wide))), "
            + count(day.due, ("zadanie", "zadania", "zadań")))
      }
    }
  }
}

// MARK: Ekran blokady (W3)

/// Linia „3 na dziś · 2 do decyzji” nad zegarem.
struct MyDayInline: View {
  let snapshot: WidgetSnapshot
  let agenda: WidgetSnapshot.Agenda

  var body: some View {
    // Linia nad zegarem mieści ok. 25 znaków: krótkie słowa.
    var parts = ["\(agenda.openToday) dziś"]
    if agenda.openOverdue > 0 { parts.append("\(agenda.openOverdue) zaległe") }
    if snapshot.pendingProposals > 0 { parts.append("\(snapshot.pendingProposals) decyzje") }
    return Label { Text(parts.joined(separator: " · ")) } icon: { Image(systemName: "house") }
  }
}

/// Okrągłe: liczba zadań na dziś.
struct MyDayCircular: View {
  let today: Int

  var body: some View {
    ZStack {
      AccessoryWidgetBackground()
      VStack(spacing: 0) {
        Image(systemName: "house.fill").font(.system(size: 11, weight: .semibold))
        Text(today, format: .number).font(.system(size: 22, weight: .bold)).monospacedDigit().widgetAccentable()
        Text("dziś").font(.system(size: 9, weight: .semibold))
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("Mój dzień: \(count(today, ("zadanie", "zadania", "zadań"))) na dziś")
  }
}

/// Prostokątne: liczby i następne zadanie. Tytuł jest prywatny: gdy tak ustawiono, system ukrywa go
/// na zablokowanym telefonie i zostają same liczby.
struct MyDayRectangular: View {
  let snapshot: WidgetSnapshot
  let agenda: WidgetSnapshot.Agenda

  var body: some View {
    let next = (agenda.overdue + agenda.dueToday + agenda.upcoming).first { !$0.isDone }
    VStack(alignment: .leading, spacing: 1) {
      HStack(spacing: 4) {
        Image(systemName: "house.fill").font(.system(size: 11, weight: .semibold))
        Text("\(agenda.openToday) na dziś").font(.system(size: 13, weight: .bold)).widgetAccentable()
        if agenda.openOverdue > 0 { Text("· \(agenda.openOverdue) zaległe").font(.system(size: 12, weight: .semibold)) }
      }
      if let next {
        Text(next.title).font(.system(size: 13)).lineLimit(1).privacySensitive(snapshot.hideContent)
        Text("\(next.key) · \(DateText.dueLabel(next.dueDate, today: agenda.today))")
          .font(.system(size: 11)).foregroundStyle(.secondary).lineLimit(1)
      } else {
        Text("Nic na dziś").font(.system(size: 13))
        if snapshot.pendingProposals > 0 {
          Text("\(snapshot.pendingProposals) do decyzji").font(.system(size: 11)).foregroundStyle(.secondary)
        }
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .accessibilityElement(children: .combine)
  }
}

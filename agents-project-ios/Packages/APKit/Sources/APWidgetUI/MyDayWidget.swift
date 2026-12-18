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
    .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
  }
}

public struct MyDayWidgetView: View {
  let entry: SnapshotEntry
  /// Rozmiar podany wprost (testy migawek); w widgecie z otoczenia.
  let family: WidgetFamily?
  @Environment(\.widgetFamily) private var environmentFamily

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
    .widgetBackground()
  }

  @ViewBuilder private func content(_ s: WidgetSnapshot, _ a: WidgetSnapshot.Agenda) -> some View {
    switch family ?? environmentFamily {
    case .systemSmall: small(s, a)
    case .systemLarge: large(s, a)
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
    BigCount(value: a.dueToday.count, caption: "na dziś")
    Spacer(minLength: 4)
    if !a.overdue.isEmpty { DotLine(text: "\(a.overdue.count) zaległe", color: APColor.red) }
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
        let rows = Array((week ? a.ordered : a.overdue + a.dueToday).prefix(3))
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

  private func large(_ s: WidgetSnapshot, _ a: WidgetSnapshot.Agenda) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      WidgetHeader(icon: .home, title: title, trailing: longDateText, staleSince: stale(s))
      WeekStrip(days: s.days, today: a.today, overdue: a.overdue.count)
      VStack(alignment: .leading, spacing: 0) {
        let groups: [(String, [WidgetTask], Bool)] = [
          ("Zaległe", a.overdue, true), ("Dziś", a.dueToday, false), ("Wkrótce", week ? a.upcoming : [], false),
        ]
        // Najwyżej 5 wierszy łącznie, od najpilniejszych.
        let limited = limit(groups, to: 5)
        if limited.isEmpty {
          empty(a)
        }
        ForEach(limited, id: \.0) { title, tasks, red in
          Text(title)
            .font(.system(size: 10, weight: .bold))
            .foregroundStyle(red ? APColor.red : APColor.sub)
            .padding(.top, 5)
            .padding(.bottom, 1)
          ForEach(tasks, id: \.key) { task in
            TaskRow(task: task, today: a.today, hide: s.hideContent).padding(.vertical, 3)
          }
        }
      }
      Spacer(minLength: 0)
      if s.pendingProposals > 0 {
        Link(destination: WidgetLink.url(path: Route.proposals.webPath)) {
          HStack(spacing: 6) {
            Lozenge("\(s.pendingProposals)", tone: .agent)
            Text(
              "\(s.pendingProposals == 1 ? "propozycja agenta czeka" : "propozycje agentów czekają") na decyzję"
            )
            .font(.system(size: 11, weight: .semibold))
            .lineLimit(1)
            Spacer(minLength: 0)
            Image(systemName: "chevron.right").font(.system(size: 11, weight: .semibold)).accessibilityHidden(true)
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

  private static let style = Date.FormatStyle(locale: Locale(identifier: "pl_PL"), timeZone: TimeZone(identifier: "UTC")!)

  var body: some View {
    let week = Array(days.filter { $0.date >= today }.prefix(7))
    HStack(spacing: 3) {
      ForEach(week, id: \.date) { day in
        let date = DateText.date(day.date) ?? .now
        let isToday = day.date == today
        VStack(spacing: 1) {
          Text(date.formatted(Self.style.weekday(.abbreviated)))
            .font(.system(size: 9))
          Text(date.formatted(Self.style.day()))
            .font(.system(size: 12, weight: .bold))
            .monospacedDigit()
          Circle()
            .fill(day.due > 0 ? (isToday ? APColor.onAccent : APColor.blue) : .clear)
            .frame(width: 4, height: 4)
        }
        .foregroundStyle(isToday ? APColor.onAccent : APColor.ink)
        .frame(maxWidth: .infinity)
        .padding(.vertical, 3)
        .background(isToday ? APColor.blue : .clear, in: .rect(cornerRadius: 5))
        .overlay { if !isToday { RoundedRectangle(cornerRadius: 5).stroke(APColor.line) } }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(
          "\(isToday ? "Dziś" : date.formatted(Self.style.weekday(.wide).day().month(.wide))), "
            + count(day.due, ("zadanie", "zadania", "zadań")))
      }
    }
  }
}

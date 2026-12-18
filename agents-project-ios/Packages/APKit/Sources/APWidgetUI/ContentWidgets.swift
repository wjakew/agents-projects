public import SwiftUI
public import WidgetKit
import APCore
import APDesign
import APWidgetData

// Widgety z treścią konfiguracji (W2): Projekt, Projekty, Zadania, Aktywność. Treść pobiera aplikacja
// (osobne zapytania dla każdej konfiguracji) i zapisuje w `widgets/presets/<id>.json`.

public struct ProjectWidget: Widget {
  public init() {}
  public var body: some WidgetConfiguration {
    AppIntentConfiguration(kind: WidgetKind.project, intent: ProjectWidgetIntent.self, provider: SnapshotProvider<ProjectWidgetIntent>()) {
      ContentWidgetView(entry: $0, kind: .project)
    }
    .configurationDisplayName("Projekt")
    .description("Postęp projektu: gotowe, w toku, do przeglądu i zaległe. Konfiguracje dodasz w Ustawieniach → Widgety.")
    .supportedFamilies([.systemSmall, .systemMedium, .systemLarge, .accessoryCircular])
  }
}

public struct ProjectsWidget: Widget {
  public init() {}
  public var body: some WidgetConfiguration {
    AppIntentConfiguration(kind: WidgetKind.projects, intent: ProjectsWidgetIntent.self, provider: SnapshotProvider<ProjectsWidgetIntent>()) {
      ContentWidgetView(entry: $0, kind: .projects)
    }
    .configurationDisplayName("Projekty")
    .description("Moje projekty z paskami postępu, najpierw te z zaległymi.")
    .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
  }
}

public struct TasksWidget: Widget {
  public init() {}
  public var body: some WidgetConfiguration {
    AppIntentConfiguration(kind: WidgetKind.tasks, intent: TasksWidgetIntent.self, provider: SnapshotProvider<TasksWidgetIntent>()) {
      ContentWidgetView(entry: $0, kind: .tasks)
    }
    .configurationDisplayName("Zadania")
    .description("Zadania z gotowego albo zapisanego filtra, np. „Moje zaległe”.")
    .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
  }
}

public struct ActivityWidget: Widget {
  public init() {}
  public var body: some WidgetConfiguration {
    AppIntentConfiguration(kind: WidgetKind.activity, intent: ActivityWidgetIntent.self, provider: SnapshotProvider<ActivityWidgetIntent>()) {
      ContentWidgetView(entry: $0, kind: .activity)
    }
    .configurationDisplayName("Aktywność")
    .description("Mapa aktywności i ostatnie zmiany ludzi i agentów.")
    .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
  }
}

/// Widok widgetów z treścią konfiguracji; `family` podany wprost w testach i w podglądzie Ustawień.
public struct ContentWidgetView: View {
  let entry: SnapshotEntry
  let kind: WidgetPreset.Kind
  let family: WidgetFamily?
  @Environment(\.widgetFamily) private var environmentFamily

  public init(entry: SnapshotEntry, kind: WidgetPreset.Kind, family: WidgetFamily? = nil) {
    self.entry = entry
    self.kind = kind
    self.family = family
  }

  private var size: WidgetFamily { family ?? environmentFamily }
  private var icon: APIcon {
    switch kind {
    case .project, .projects: .folder
    case .tasks: .list
    case .activity: .pulse
    case .myDay: .home
    case .inbox: .bell
    }
  }
  private var title: String { entry.preset.map { $0.isStandard ? kind.title : $0.title } ?? kind.title }
  private var hide: Bool { entry.snapshot?.hideContent ?? false }

  public var body: some View {
    Group {
      if size == .accessoryCircular {
        ProjectCircular(content: entry.snapshot == nil ? nil : entry.content?.content)
      } else if entry.snapshot == nil {
        SignedOutView(icon: icon, title: kind.title)
      } else if let content = entry.content {
        switch content.content {
        case .project(let p): ProjectView(p: p, header: header(content, title: size == .systemSmall ? p.stats.key : p.stats.name, trailing: size == .systemSmall ? nil : p.stats.key), size: size, hide: hide, today: today)
        case .projects(let p): ProjectsView(p: p, header: header(content, title: title, trailing: size == .systemLarge ? "\(p.projects.count)" : nil), size: size)
        case .tasks(let t): TasksView(t: t, header: header(content, title: title, trailing: size == .systemSmall ? nil : count(t.count, ("zadanie", "zadania", "zadań"))), size: size, hide: hide, today: today)
        case .activity(let a): ActivityView(a: a, header: header(content, title: size == .systemSmall ? "Aktywność" : title, trailing: size == .systemSmall ? nil : entry.preset?.actors.label.lowercased()), size: size, hide: hide, today: today)
        case .unavailable(let reason):
          VStack(alignment: .leading, spacing: 0) {
            WidgetHeader(icon: icon, title: title)
            WidgetMessage(title: reason, detail: "Dotknij i przytrzymaj widget, aby wybrać inną konfigurację.")
          }
        }
      } else {
        // Konfiguracja świeżo dodana: aplikacja pobierze treść przy następnej synchronizacji.
        VStack(alignment: .leading, spacing: 0) {
          WidgetHeader(icon: icon, title: title)
          WidgetMessage(title: "Wczytywanie", detail: "Otwórz Agents Project, aby pobrać dane widgetu.")
        }
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .widgetURL(WidgetLink.url(path: link))
    .environment(\.widgetPendingTasks, entry.pendingTasks)
    .widgetBackground()
  }

  private var today: String { DateText.today(entry.date) }

  private func header(_ c: PresetSnapshot, title: String, trailing: String?) -> WidgetHeader {
    WidgetHeader(icon: icon, title: title, trailing: trailing, staleSince: c.isStale(at: entry.date) ? c.generatedAt : nil)
  }

  private var link: String {
    switch entry.content?.content {
    case .project(let p): p.stats.path
    case .tasks: Route.tasks.webPath
    case .activity: Route.activity.webPath
    default: kind == .activity ? Route.activity.webPath : kind == .tasks ? Route.tasks.webPath : Route.projects.webPath
    }
  }
}

// MARK: Projekt

/// Pasek postępu: gotowe (zielony), do przeglądu (niebieski), zaległe (czerwony) na tle linii.
struct ProgressBar: View {
  let stats: WidgetProjectStats
  var height: CGFloat = 6
  @Environment(\.widgetRenderingMode) private var mode
  @Environment(\.widgetForceTinted) private var force

  var body: some View {
    let f = stats.fractions
    // W trybie przyciemnionym kolory znikają: odcienie odróżnia przezroczystość (gotowe najmocniej).
    let tinted = Tint.isTinted(mode, force: force)
    GeometryReader { geo in
      HStack(spacing: 0) {
        Rectangle().fill(APColor.green).frame(width: geo.size.width * f.done).widgetAccentable()
        Rectangle().fill(APColor.blue.opacity(tinted ? 0.55 : 1)).frame(width: geo.size.width * f.review)
        Rectangle().fill(APColor.red.opacity(tinted ? 0.35 : 1)).frame(width: geo.size.width * f.overdue)
        Spacer(minLength: 0)
      }
    }
    .frame(height: height)
    .background(APColor.soft.opacity(tinted ? 0.15 : 1))
    .clipShape(.capsule)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("\(stats.done) z \(stats.total) gotowe, \(stats.percent) procent")
  }
}

/// Stała wartość z podpisem (w toku, do przeglądu, zaległe).
struct StatColumn: View {
  let value: Int
  let label: String
  var color: Color = APColor.ink

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      Text(value, format: .number).wfont(15, .bold).monospacedDigit().foregroundStyle(color)
      Text(label).wfont(10).foregroundStyle(APColor.sub).lineLimit(1)
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .accessibilityElement(children: .combine)
  }
}

struct ProjectView: View {
  @Environment(\.dynamicTypeSize) private var typeSize
  let p: ProjectContent
  let header: WidgetHeader
  let size: WidgetFamily
  let hide: Bool
  let today: String

  var body: some View {
    let s = p.stats
    switch size {
    case .systemSmall:
      VStack(alignment: .leading, spacing: 4) {
        header
        Spacer(minLength: 0)
        ZStack {
          Circle().stroke(APColor.soft, lineWidth: 7)
          Circle().trim(from: 0, to: Double(s.percent) / 100).stroke(APColor.green, style: .init(lineWidth: 7, lineCap: .round))
            .rotationEffect(.degrees(-90)).widgetAccentable()
          Text("\(s.percent)%").wfont(15, .bold).monospacedDigit()
        }
        .frame(width: 58, height: 58)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(s.percent) procent gotowe")
        Spacer(minLength: 0)
        Text(s.name).wfont(12, .semibold).lineLimit(1)
        Text(s.inReview > 0 ? "\(s.inReview) do przeglądu" : "\(s.done) z \(s.total) gotowe")
          .wfont(11).foregroundStyle(APColor.sub).lineLimit(1)
      }
    default:
      VStack(alignment: .leading, spacing: 6) {
        header
        HStack(alignment: .firstTextBaseline) {
          Text("\(s.done) z \(s.total)").wfont(20, .bold).monospacedDigit()
          Spacer()
          Text("gotowe · \(s.percent)%").wfont(11).foregroundStyle(APColor.sub)
        }
        ProgressBar(stats: s)
        HStack {
          StatColumn(value: s.inProgress, label: "w toku")
          StatColumn(value: s.inReview, label: "do przeglądu", color: APColor.blue)
          StatColumn(value: s.overdue, label: "zaległe", color: s.overdue > 0 ? APColor.red : APColor.ink)
        }
        .padding(.top, 2)
        if size == .systemLarge {
          Text(p.listTitle).wfont(10, .bold).foregroundStyle(APColor.sub).padding(.top, 6)
          if p.list.isEmpty {
            Text("Brak zadań na tej liście.").wfont(11).foregroundStyle(APColor.sub)
          }
          ForEach(p.list.prefix(rowLimit(ProjectContent.maxList, typeSize))) { task in
            ListTaskRow(task: task, today: today, hide: hide, showsStatus: false).padding(.vertical, 3)
          }
        }
        Spacer(minLength: 0)
      }
    }
  }
}

// MARK: Projekty

struct ProjectsView: View {
  @Environment(\.dynamicTypeSize) private var typeSize
  let p: ProjectsContent
  let header: WidgetHeader
  let size: WidgetFamily

  var body: some View {
    if size == .systemSmall {
      VStack(alignment: .leading, spacing: 2) {
        header.padding(.bottom, 4)
        BigCount(value: p.projects.count, caption: word(p.projects.count, ("aktywny", "aktywne", "aktywnych")))
        Spacer(minLength: 4)
        if p.withOverdue > 0 {
          DotLine(text: "\(p.withOverdue) z zaległymi", color: APColor.red)
        } else {
          DotLine(text: "bez zaległych", color: APColor.green)
        }
      }
    } else if p.projects.isEmpty {
      VStack(alignment: .leading, spacing: 0) {
        header
        WidgetMessage(title: "Brak projektów", detail: "Projekty, w których działasz, pojawią się tutaj.")
      }
    } else {
      VStack(alignment: .leading, spacing: 4) {
        header
        ForEach(p.projects.prefix(rowLimit(size == .systemLarge ? ProjectsContent.maxProjects : 3, typeSize))) { s in
          Link(destination: WidgetLink.url(path: s.path)) {
            VStack(alignment: .leading, spacing: 4) {
              HStack(spacing: 5) {
                if size == .systemLarge {
                  Text(s.key).wfont(10.5, .bold).foregroundStyle(APColor.sub)
                }
                Text(s.name).wfont(12, .medium).foregroundStyle(APColor.ink).lineLimit(1)
                Spacer(minLength: 2)
                Text("\(s.done) z \(s.total)").wfont(10.5).foregroundStyle(APColor.sub).monospacedDigit()
              }
              ProgressBar(stats: s, height: 5)
            }
            .padding(.vertical, size == .systemLarge ? 5 : 2)
          }
          .accessibilityElement(children: .combine)
        }
        Spacer(minLength: 0)
      }
    }
  }
}

// MARK: Zadania

/// Zadanie na liście z opcjonalnym terminem i osobą (Projekt duży, Zadania).
struct ListTaskRow: View {
  let task: WidgetListTask
  let today: String
  let hide: Bool
  var showsStatus = true

  private var done: Bool { task.status == .done }

  var body: some View {
    HStack(alignment: .top, spacing: 6) {
      TaskCheck(key: task.key, done: done)
      Link(destination: WidgetLink.url(path: task.path)) {
        HStack(spacing: 6) {
          VStack(alignment: .leading, spacing: 2) {
            TaskTitle(title: task.title, done: done, hide: hide)
            HStack(spacing: 5) {
              PriorityIcon(task.priority, size: 11)
              Text(task.key).wfont(10.5, .semibold).foregroundStyle(APColor.sub)
              if showsStatus && task.status != .todo && !done { WidgetLozenge(task.status).scaleEffect(0.85, anchor: .leading) }
              TaskTrailing(key: task.key, due: task.dueDate, today: today, done: done).wfont(10.5)
            }
          }
          Spacer(minLength: 2)
          if let name = task.assignee {
            WidgetAvatar(name: name, colorHex: task.assigneeColor ?? "#5b6880", size: 20)
              .overlay(alignment: .bottomTrailing) {
                if task.assigneeIsAgent {
                  Circle().fill(APColor.agent).frame(width: 7, height: 7).overlay(Circle().stroke(APColor.bg, lineWidth: 1))
                }
              }
              .accessibilityLabel(task.assigneeIsAgent ? "\(name), agent" : name)
          }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
      }
      .accessibilityElement(children: .combine)
    }
  }
}

struct TasksView: View {
  @Environment(\.dynamicTypeSize) private var typeSize
  let t: TasksContent
  let header: WidgetHeader
  let size: WidgetFamily
  let hide: Bool
  let today: String

  private static let short = Date.FormatStyle(locale: Locale(identifier: "pl_PL"), timeZone: TimeZone(identifier: "UTC")!)
    .day(.twoDigits).month(.twoDigits)

  var body: some View {
    switch size {
    case .systemSmall:
      VStack(alignment: .leading, spacing: 2) {
        header.padding(.bottom, 4)
        BigCount(
          value: t.count, caption: t.allOverdue ? "po terminie" : word(t.count, ("zadanie", "zadania", "zadań")),
          color: t.allOverdue && t.count > 0 ? APColor.red : APColor.ink)
        Spacer(minLength: 4)
        if let oldest = t.oldestDue, let date = DateText.date(oldest) {
          Text("najstarsze: \(date.formatted(Self.short))").wfont(11, .medium).foregroundStyle(APColor.sub)
        } else if let first = t.tasks.first {
          Text(first.key).wfont(11, .semibold).foregroundStyle(APColor.sub)
        }
      }
    default:
      VStack(alignment: .leading, spacing: 4) {
        header
        if t.tasks.isEmpty {
          WidgetMessage(title: "Nic tutaj", detail: "Żadne zadanie nie pasuje do filtra.", icon: .checkCircle, color: APColor.green)
        } else if size == .systemMedium {
          VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(t.tasks.prefix(rowLimit(3, typeSize)).enumerated()), id: \.element.key) { i, task in
              if i > 0 { Divider().overlay(APColor.line) }
              HStack(spacing: 4) {
                TaskCheck(key: task.key, done: task.status == .done, size: 15)
                Link(destination: WidgetLink.url(path: task.path)) {
                  HStack(spacing: 6) {
                    PriorityIcon(task.priority, size: 11)
                    TaskTitle(title: task.title, done: task.status == .done, hide: hide, size: 12)
                    Spacer(minLength: 2)
                    TaskTrailing(key: task.key, due: task.dueDate, today: today, done: task.status == .done)
                      .wfont(10)
                  }
                }
                .accessibilityElement(children: .combine)
              }
              .padding(.vertical, 5)
            }
          }
          Spacer(minLength: 0)
        } else {
          ForEach(t.tasks.prefix(rowLimit(TasksContent.maxTasks, typeSize))) { task in
            ListTaskRow(task: task, today: today, hide: hide).padding(.vertical, 3)
          }
          Spacer(minLength: 0)
          Link(destination: WidgetLink.url(path: Route.tasks.webPath)) {
            HStack {
              Text("Otwórz w Zadaniach").wfont(11, .semibold)
              Spacer()
              Image(systemName: "chevron.right").wfont(11, .semibold).accessibilityHidden(true)
            }
            .foregroundStyle(APColor.blue)
            .padding(.top, 6)
            .overlay(alignment: .top) { Rectangle().fill(APColor.line).frame(height: 1) }
          }
        }
      }
    }
  }
}

// MARK: Aktywność

/// Mapa aktywności: tygodnie w kolumnach, dni w wierszach (jak w webie), ostatnie `weeks` tygodni.
struct MiniHeatmap: View {
  let days: [Heatmap.Day]
  let max: Int
  let weeks: Int
  var cell: CGFloat = 9

  var body: some View {
    let tail = Array(days.suffix(weeks * 7))
    let columns = stride(from: 0, to: tail.count, by: 7).map { Array(tail[$0..<min($0 + 7, tail.count)]) }
    HStack(alignment: .top, spacing: 2) {
      ForEach(Array(columns.enumerated()), id: \.offset) { _, week in
        VStack(spacing: 2) {
          ForEach(week, id: \.date) { day in
            RoundedRectangle(cornerRadius: 1.5).fill(color(day.count)).frame(width: cell, height: cell)
          }
        }
      }
    }
    .widgetAccentable()
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("Mapa aktywności z \(weeks) tygodni")
  }

  private func color(_ count: Int) -> Color {
    guard count > 0, max > 0 else { return APColor.soft }
    return APColor.viz1.opacity(0.25 + 0.75 * Double(count) / Double(max))
  }
}

struct ChangeRow: View {
  let change: WidgetChange
  let hide: Bool
  var showsTime = true

  var body: some View {
    Link(destination: WidgetLink.url(path: change.path)) {
      HStack(alignment: .top, spacing: 6) {
        WidgetAvatar(name: change.who, colorHex: change.whoColor ?? "#5b6880", size: 20)
        VStack(alignment: .leading, spacing: 1) {
          HStack(spacing: 4) {
            Text(change.who).wfont(11.5, .semibold).foregroundStyle(APColor.ink).lineLimit(1)
            if change.isAgent { WidgetLozenge("Agent", tone: .agent).scaleEffect(0.8, anchor: .leading) }
          }
          Text(change.text).wfont(11.5).foregroundStyle(APColor.ink).lineLimit(1).privacySensitive(hide)
          if let behalf = change.onBehalf {
            Text(behalf).wfont(10).foregroundStyle(APColor.sub).lineLimit(1)
          }
        }
        Spacer(minLength: 2)
        if showsTime {
          Text(change.at, format: .dateTime.hour().minute()).wfont(10).foregroundStyle(APColor.sub)
        }
      }
    }
    .accessibilityElement(children: .combine)
  }
}

struct ActivityView: View {
  @Environment(\.dynamicTypeSize) private var typeSize
  let a: ActivityContent
  let header: WidgetHeader
  let size: WidgetFamily
  let hide: Bool
  let today: String

  var body: some View {
    let todays = a.count(on: today)
    switch size {
    case .systemSmall:
      VStack(alignment: .leading, spacing: 4) {
        header
        MiniHeatmap(days: a.days, max: a.max, weeks: 7, cell: 10).padding(.top, 4)
        Spacer(minLength: 2)
        Text(count(todays.all, ("zmiana", "zmiany", "zmian")) + " dziś").wfont(12, .semibold).lineLimit(1)
        Text("\(todays.agents) przez agentów").wfont(11).foregroundStyle(APColor.agent).lineLimit(1)
      }
    case .systemMedium:
      VStack(alignment: .leading, spacing: 6) {
        header
        HStack(alignment: .top, spacing: 12) {
          VStack(alignment: .leading, spacing: 5) {
            MiniHeatmap(days: a.days, max: a.max, weeks: 5, cell: 9)
            Text(count(todays.all, ("zmiana", "zmiany", "zmian")) + " dziś").wfont(10.5).foregroundStyle(APColor.sub)
          }
          VStack(alignment: .leading, spacing: 6) {
            if a.changes.isEmpty { Text("Brak zmian.").wfont(11).foregroundStyle(APColor.sub) }
            ForEach(a.changes.prefix(2)) { ChangeRow(change: $0, hide: hide) }
          }
        }
      }
    default:
      VStack(alignment: .leading, spacing: 6) {
        header
        HStack(alignment: .bottom) {
          MiniHeatmap(days: a.days, max: a.max, weeks: 14, cell: 10)
          Spacer()
          VStack(alignment: .trailing, spacing: 1) {
            Text(todays.all, format: .number).wfont(24, .bold).monospacedDigit().widgetAccentable()
            Text("zmian dziś · \(todays.agents) agentów").wfont(10.5).foregroundStyle(APColor.sub)
          }
        }
        if a.changes.isEmpty {
          WidgetMessage(title: "Cisza", detail: "Nowe zmiany ludzi i agentów pojawią się tutaj.")
        }
        ForEach(a.changes.prefix(rowLimit(ActivityContent.maxChanges, typeSize))) { ChangeRow(change: $0, hide: hide).padding(.vertical, 2) }
        Spacer(minLength: 0)
      }
    }
  }
}

// MARK: Ekran blokady (W3)

/// Okrągłe: procent gotowych zadań projektu na pierścieniu, klucz w środku.
struct ProjectCircular: View {
  let content: WidgetContent?

  var body: some View {
    if case .project(let p) = content {
      Gauge(value: Double(p.stats.percent), in: 0...100) {
        Text(p.stats.key)
      } currentValueLabel: {
        Text("\(p.stats.percent)%")
      }
      .gaugeStyle(.accessoryCircularCapacity)
      .widgetAccentable()
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .accessibilityLabel("\(p.stats.name): \(p.stats.percent) procent gotowe")
    } else {
      ZStack {
        AccessoryWidgetBackground()
        Image(systemName: "folder").font(.system(size: 18, weight: .semibold))
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .accessibilityLabel("Projekt: otwórz aplikację, aby pobrać dane")
    }
  }
}

public import APCore
public import Foundation

/// Treść jednej konfiguracji (Projekt, Projekty, Zadania, Aktywność) z osobnych zapytań aplikacji.
/// Plik `widgets/presets/<id>.json`; rozszerzenie czyta go jak migawkę.
public struct PresetSnapshot: Sendable, Codable, Equatable {
  public static let currentVersion = 1

  public var version: Int
  public var presetID: String
  public var generatedAt: Date
  public var content: WidgetContent

  public init(presetID: String, generatedAt: Date, content: WidgetContent) {
    version = Self.currentVersion
    self.presetID = presetID
    self.generatedAt = generatedAt
    self.content = content
  }

  public func isStale(at date: Date) -> Bool { date.timeIntervalSince(generatedAt) > WidgetSnapshot.staleAfter }
}

public enum WidgetContent: Sendable, Codable, Equatable {
  case project(ProjectContent)
  case projects(ProjectsContent)
  case tasks(TasksContent)
  case activity(ActivityContent)
  /// Projekt usunięty, w koszu albo bez dostępu; zapisany filtr usunięty.
  case unavailable(String)
}

/// Postęp projektu (liczby jak w pulpicie: gotowe z wszystkich, do przeglądu, zaległe).
public struct WidgetProjectStats: Sendable, Codable, Equatable, Hashable, Identifiable {
  public let key: String
  public let name: String
  public let total: Int
  public let done: Int
  public let inProgress: Int
  public let inReview: Int
  public let overdue: Int

  public var id: String { key }

  public init(key: String, name: String, total: Int, done: Int, inProgress: Int = 0, inReview: Int = 0, overdue: Int = 0) {
    self.key = key
    self.name = name
    self.total = total
    self.done = done
    self.inProgress = inProgress
    self.inReview = inReview
    self.overdue = overdue
  }

  init(_ p: Dashboard.Project) {
    self.init(key: p.key, name: p.name, total: p.total, done: p.done, inReview: p.inReview, overdue: p.overdue)
  }

  /// Procent gotowych (0–100), zaokrąglony w dół jak w webie.
  public var percent: Int { total > 0 ? done * 100 / total : 0 }
  /// Ułamki paska: gotowe, do przeglądu, zaległe.
  public var fractions: (done: Double, review: Double, overdue: Double) {
    guard total > 0 else { return (0, 0, 0) }
    let t = Double(total)
    return (Double(done) / t, Double(inReview) / t, Double(overdue) / t)
  }
  public var path: String { Route.project(key).webPath }
}

/// Zadanie na liście widgetu (Projekt, Zadania): termin opcjonalny, osoba jako inicjały.
public struct WidgetListTask: Sendable, Codable, Equatable, Hashable, Identifiable {
  public let key: String
  public let title: String
  public let status: TaskStatus
  public let priority: TaskPriority
  public let dueDate: String?
  public let assignee: String?
  public let assigneeColor: String?
  public let assigneeIsAgent: Bool

  public var id: String { key }

  public init(
    key: String, title: String, status: TaskStatus = .todo, priority: TaskPriority = .medium, dueDate: String? = nil,
    assignee: String? = nil, assigneeColor: String? = nil, assigneeIsAgent: Bool = false
  ) {
    self.key = key
    self.title = title
    self.status = status
    self.priority = priority
    self.dueDate = dueDate
    self.assignee = assignee
    self.assigneeColor = assigneeColor
    self.assigneeIsAgent = assigneeIsAgent
  }

  public init(_ task: TaskItem) {
    self.init(
      key: task.key, title: task.title, status: task.status, priority: task.priority, dueDate: task.dueDate,
      assignee: task.assignee?.name, assigneeColor: task.assignee?.avatarColor,
      assigneeIsAgent: task.assignee?.kind == .agent)
  }

  public var path: String { Route.task(key).webPath }
}

public struct ProjectContent: Sendable, Codable, Equatable {
  public let stats: WidgetProjectStats
  public let listTitle: String
  public let list: [WidgetListTask]

  public static let maxList = 5

  public init(stats: WidgetProjectStats, listTitle: String, list: [WidgetListTask]) {
    self.stats = stats
    self.listTitle = listTitle
    self.list = list
  }

  /// Liczby z zadań projektu (`GET /tasks?project=`), lista z ustawień konfiguracji.
  public init(key: String, name: String, tasks: [TaskItem], preset: WidgetPreset, me: String, today: String) {
    let overdue = tasks.filter { $0.status != .done && ($0.dueDate.map { $0 < today } ?? false) }.count
    stats = WidgetProjectStats(
      key: key, name: name, total: tasks.count, done: tasks.filter { $0.status == .done }.count,
      inProgress: tasks.filter { $0.status == .inProgress }.count,
      inReview: tasks.filter { $0.status == .inReview }.count, overdue: overdue)
    listTitle = preset.projectList.label
    list = Array(
      tasks
        .filter { $0.status == preset.projectList.status && (!preset.onlyMine || $0.assignee?.id == me) }
        .sorted(by: Self.order)
        .prefix(Self.maxList)
        .map(WidgetListTask.init))
  }

  /// Najpierw z terminem (najbliższy), potem bez; wyżej priorytet.
  static func order(_ a: TaskItem, _ b: TaskItem) -> Bool {
    switch (a.dueDate, b.dueDate) {
    case (let x?, let y?) where x != y: return x < y
    case (.some, nil): return true
    case (nil, .some): return false
    default: return (a.priority.rank, a.key) > (b.priority.rank, b.key)
    }
  }
}

public struct ProjectsContent: Sendable, Codable, Equatable {
  public let projects: [WidgetProjectStats]

  public static let maxProjects = 5

  public init(projects: [WidgetProjectStats]) { self.projects = projects }

  /// Projekty z pulpitu (wybrane albo wszystkie), najpierw z zaległymi.
  public init(dashboard: Dashboard, keys: [String]) {
    let chosen = keys.isEmpty ? dashboard.projects : dashboard.projects.filter { keys.contains($0.key) }
    projects = chosen.map(WidgetProjectStats.init)
      .sorted { ($0.overdue, $1.percent, $1.key) > ($1.overdue, $0.percent, $0.key) }
  }

  public var withOverdue: Int { projects.filter { $0.overdue > 0 }.count }
}

public struct TasksContent: Sendable, Codable, Equatable {
  public let title: String
  public let count: Int
  public let tasks: [WidgetListTask]
  /// Najstarszy termin wśród zaległych (mały widget: „najstarsze: 11.12”).
  public let oldestDue: String?
  /// Wszystkie zadania filtra są po terminie (liczba na czerwono).
  public let allOverdue: Bool

  public static let maxTasks = 5

  public init(title: String, count: Int, tasks: [WidgetListTask], oldestDue: String?, allOverdue: Bool) {
    self.title = title
    self.count = count
    self.tasks = tasks
    self.oldestDue = oldestDue
    self.allOverdue = allOverdue
  }

  /// Zadania z `GET /tasks` po filtrze serwera; tu reszta warunków źródła.
  public init(title: String, source: WidgetPreset.TaskSource, tasks: [TaskItem], today: String) {
    var list = tasks
    switch source {
    case .assignedToMe, .inReview: list = list.filter { $0.status != .done || source == .inReview }
    case .assignedToAgents: list = list.filter { $0.assignee?.kind == .agent && $0.status != .done }
    case .myOverdue, .saved: break
    }
    list.sort(by: ProjectContent.order)
    let overdue = list.compactMap { t in t.dueDate.flatMap { $0 < today && t.status != .done ? $0 : nil } }
    self.init(
      title: title, count: list.count, tasks: Array(list.prefix(Self.maxTasks).map(WidgetListTask.init)),
      oldestDue: overdue.min(), allOverdue: !list.isEmpty && overdue.count == list.count)
  }
}

/// Zmiana w strumieniu Aktywności.
public struct WidgetChange: Sendable, Codable, Equatable, Hashable, Identifiable {
  public let id: Int
  public let who: String
  public let whoColor: String?
  public let isAgent: Bool
  public let text: String
  /// „na prośbę Anny Kowalskiej”, gdy zmianę zrobił Agent AI.
  public let onBehalf: String?
  public let at: Date
  public let path: String

  public init(
    id: Int, who: String, whoColor: String? = nil, isAgent: Bool = false, text: String, onBehalf: String? = nil,
    at: Date, path: String
  ) {
    self.id = id
    self.who = who
    self.whoColor = whoColor
    self.isAgent = isAgent
    self.text = text
    self.onBehalf = onBehalf
    self.at = at
    self.path = path
  }

  public init(_ event: ChangeEvent, onBehalf: String?) {
    let route: Route =
      switch event.objectType {
      case .task: event.objectKey.map(Route.task) ?? .activity
      case .project: event.objectKey.map(Route.project) ?? .activity
      case .note: event.objectKey.map(Route.note) ?? .activity
      case .diagram: event.objectKey.map(Route.diagram) ?? .activity
      case .artifact: event.objectKey.map(Route.artifact) ?? .activity
      }
    self.init(
      id: event.seq, who: event.actor?.name ?? "System", whoColor: event.actor?.avatarColor,
      isAgent: event.actor?.kind == .agent, text: event.summary, onBehalf: onBehalf, at: event.at,
      path: route.webPath)
  }
}

public struct ActivityContent: Sendable, Codable, Equatable {
  /// Dni mapy od najstarszego (pełne tygodnie, poniedziałek na górze kolumny jak w webie).
  public let days: [Heatmap.Day]
  public let max: Int
  public let changes: [WidgetChange]

  public static let maxChanges = 5

  public init(days: [Heatmap.Day], max: Int, changes: [WidgetChange]) {
    self.days = days
    self.max = max
    self.changes = changes
  }

  public init(heatmap: Heatmap, changes: [WidgetChange]) {
    self.init(days: heatmap.days, max: heatmap.max, changes: Array(changes.prefix(Self.maxChanges)))
  }

  /// Zmiany w dniu wpisu osi czasu (`YYYY-MM-DD`) z mapy.
  public func count(on date: String) -> (all: Int, agents: Int) {
    let day = days.first { $0.date == date }
    return (day?.count ?? 0, day?.agents ?? 0)
  }
}

extension TaskPriority {
  /// Wyżej znaczy pilniejsze (sortowanie list w widgetach).
  var rank: Int {
    switch self {
    case .high: 2
    case .medium: 1
    case .low: 0
    }
  }
}

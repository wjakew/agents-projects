public import APCore
public import Foundation

// Widgety (ADR-030): aplikacja zapisuje migawkę w grupie aplikacji, rozszerzenie WidgetKit tylko ją czyta.
// Rozszerzenie nie ma sesji ani tokenów (jak NotificationService), więc wszystko, co pokazuje, jest tutaj.

/// Dane widgetów z ostatniej synchronizacji aplikacji.
public struct WidgetSnapshot: Sendable, Codable, Equatable {
  /// Wersja formatu: rozszerzenie pomija migawkę w nieznanej wersji (pokazuje „otwórz aplikację”).
  public static let currentVersion = 1

  public var version: Int
  public var generatedAt: Date
  /// Tytuły ukryte, gdy telefon jest zablokowany (`policy.requireBiometric`).
  public var hideContent: Bool
  /// Moje niezakończone zadania z terminem, rosnąco według terminu (najwyżej `maxTasks`).
  public var tasks: [WidgetTask]
  /// Liczba moich zadań z terminem w kolejnych dniach (pas tygodnia).
  public var days: [Day]
  public var unread: Int
  public var pendingProposals: Int
  /// Propozycje i powiadomienia od najnowszych (najwyżej `maxInbox`).
  public var inbox: [WidgetInboxItem]

  public static let maxTasks = 20
  public static let maxInbox = 6
  /// Starsza migawka jest oznaczona w nagłówku godziną zapisu.
  public static let staleAfter: TimeInterval = 2 * 3600

  public struct Day: Sendable, Codable, Equatable {
    public let date: String
    public let due: Int
    public init(date: String, due: Int) {
      self.date = date
      self.due = due
    }
  }

  public init(
    generatedAt: Date, hideContent: Bool = false, tasks: [WidgetTask] = [], days: [Day] = [], unread: Int = 0,
    pendingProposals: Int = 0, inbox: [WidgetInboxItem] = []
  ) {
    version = Self.currentVersion
    self.generatedAt = generatedAt
    self.hideContent = hideContent
    self.tasks = tasks
    self.days = days
    self.unread = unread
    self.pendingProposals = pendingProposals
    self.inbox = inbox
  }

  /// Migawka z pulpitu „Mój dzień” (`GET /dashboard`) i liczników z bootstrapu.
  public init(
    dashboard: Dashboard, me: String, unread: Int, pendingProposals: Int, hideContent: Bool, now: Date = Date()
  ) {
    let mine = dashboard.tasks
      .filter { $0.assignee?.id == me && $0.dueDate != nil && $0.status != .done }
      .sorted { ($0.dueDate!, $0.key) < ($1.dueDate!, $1.key) }
      .prefix(Self.maxTasks)
      .map(WidgetTask.init)
    let proposals = dashboard.proposals.filter { $0.status == .pending }.map(WidgetInboxItem.init)
    let mentions = dashboard.mentions.filter { $0.readAt == nil }.map(WidgetInboxItem.init)
    self.init(
      generatedAt: now, hideContent: hideContent, tasks: Array(mine),
      days: dashboard.days.map { Day(date: $0.date, due: $0.due) }, unread: unread,
      pendingProposals: max(pendingProposals, proposals.count),
      inbox: Array((proposals + mentions).sorted { $0.at > $1.at }.prefix(Self.maxInbox)))
  }

  /// Dane starsze niż `staleAfter` (bez sieci, aplikacja dawno nieotwierana).
  public func isStale(at date: Date) -> Bool { date.timeIntervalSince(generatedAt) > Self.staleAfter }

  /// Zadania względem dnia wpisu osi czasu: o północy „dziś” staje się „wczoraj” bez nowej migawki.
  public func agenda(at date: Date) -> Agenda {
    let today = DateText.today(date)
    return Agenda(
      today: today,
      overdue: tasks.filter { $0.dueDate < today },
      dueToday: tasks.filter { $0.dueDate == today },
      upcoming: tasks.filter { $0.dueDate > today })
  }

  /// Podział zadań na dzień wpisu.
  public struct Agenda: Sendable, Equatable {
    public let today: String
    public let overdue: [WidgetTask]
    public let dueToday: [WidgetTask]
    public let upcoming: [WidgetTask]

    /// Zaległe, potem dzisiejsze, potem najbliższe: kolejność wierszy w widgecie.
    public var ordered: [WidgetTask] { overdue + dueToday + upcoming }

    /// Liczby bez zadań odhaczonych w widgecie (wiersze zostają, przekreślone).
    public var openToday: Int { dueToday.filter { !$0.isDone }.count }
    public var openOverdue: Int { overdue.filter { !$0.isDone }.count }
  }

  /// Liczba propozycji i wzmianek w skrzynce (wiersze „2 propozycje”, „2 wzmianki”).
  public var mentionCount: Int { inbox.filter { $0.kind != .proposal }.count }
}

/// Zadanie w widgecie: tylko pola, które widget pokazuje.
public struct WidgetTask: Sendable, Codable, Equatable, Hashable {
  public let key: String
  public let title: String
  /// Zmienia się w widgecie po odhaczeniu (do czasu nowej migawki).
  public var status: TaskStatus
  public let priority: TaskPriority
  /// Termin `YYYY-MM-DD`.
  public let dueDate: String

  public init(key: String, title: String, status: TaskStatus = .todo, priority: TaskPriority = .medium, dueDate: String) {
    self.key = key
    self.title = title
    self.status = status
    self.priority = priority
    self.dueDate = dueDate
  }

  init(_ task: TaskItem) {
    self.init(key: task.key, title: task.title, status: task.status, priority: task.priority, dueDate: task.dueDate ?? "")
  }

  /// Ścieżka webu zadania (link z widgetu).
  public var path: String { Route.task(key).webPath }

  /// Odhaczone w widgecie (migawka ma tylko niezakończone zadania).
  public var isDone: Bool { status == .done }
}

/// Pozycja „Czeka na Ciebie”: propozycja agenta albo powiadomienie.
public struct WidgetInboxItem: Sendable, Codable, Equatable, Hashable, Identifiable {
  public enum Kind: String, Sendable, Codable, Hashable, CaseIterable {
    case proposal, mention, assigned, comment

    /// Etykieta znacznika jak w webie.
    public var label: String {
      switch self {
      case .proposal: "Propozycja"
      case .mention: "Wzmianka"
      case .assigned: "Przypisanie"
      case .comment: "Komentarz"
      }
    }

    public var tone: Tone {
      switch self {
      case .proposal: .agent
      case .mention, .comment: .blue
      case .assigned: .grey
      }
    }
  }

  public let id: String
  public let kind: Kind
  /// Kto: agent propozycji albo autor powiadomienia.
  public let who: String
  /// Klucz obiektu albo projektu (`MOB-2`, `WEB`).
  public let context: String?
  public let text: String
  public let at: Date
  /// Ścieżka webu, którą otwiera dotknięcie.
  public let path: String

  public init(id: String, kind: Kind, who: String, context: String?, text: String, at: Date, path: String) {
    self.id = id
    self.kind = kind
    self.who = who
    self.context = context
    self.text = text
    self.at = at
    self.path = path
  }

  init(_ proposal: ChangeRequest) {
    self.init(
      id: "p-\(proposal.id)", kind: .proposal, who: proposal.agent.name,
      context: proposal.objectKey ?? proposal.project?.key, text: proposal.summary, at: proposal.createdAt,
      path: Route.proposals.webPath)
  }

  init(_ notification: NotificationItem) {
    let kind: Kind =
      switch notification.type {
      case .assigned: .assigned
      case .comment: .comment
      default: .mention
      }
    let excerpt = notification.excerpt.trimmingCharacters(in: .whitespacesAndNewlines)
    self.init(
      id: "n-\(notification.id)", kind: kind, who: notification.actor?.name ?? "Ktoś",
      context: notification.objectKey, text: excerpt.isEmpty ? notification.title : "„\(excerpt)”",
      at: notification.createdAt, path: notification.route?.webPath ?? Route.myDay.webPath)
  }
}

/// Rodzaje widgetów (`kind` w WidgetKit): aplikacja przeładowuje je po zapisie migawki.
public enum WidgetKind {
  public static let myDay = "pl.pakumi.agents-project.widget.myday"
  public static let inbox = "pl.pakumi.agents-project.widget.inbox"
  public static let project = "pl.pakumi.agents-project.widget.project"
  public static let projects = "pl.pakumi.agents-project.widget.projects"
  public static let tasks = "pl.pakumi.agents-project.widget.tasks"
  public static let activity = "pl.pakumi.agents-project.widget.activity"
}

/// Link z widgetu do aplikacji: ta sama ścieżka co w webie (`Router.open(url:)`).
public enum WidgetLink {
  public static func url(path: String) -> URL {
    var parts = URLComponents()
    parts.scheme = "agentsproject"
    parts.host = "open"
    parts.queryItems = [URLQueryItem(name: "path", value: path)]
    return parts.url!
  }
}

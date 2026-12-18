public import APCore
public import Foundation

/// Własna konfiguracja widgetu z Ustawień → Widgety (ADR-030). Zapisana tylko na tym urządzeniu, w grupie
/// aplikacji, żeby edycja widgetu systemu mogła ją pokazać na liście (`AppEntity`).
public struct WidgetPreset: Sendable, Codable, Equatable, Hashable, Identifiable {
  public var id: String
  public var kind: Kind
  public var name: String
  /// Mój dzień: lista średniego widgetu tylko z dzisiejszymi i zaległymi albo z całym tygodniem.
  public var range: DayRange
  /// Czeka na Ciebie: które pozycje pokazać.
  public var inboxKinds: [WidgetInboxItem.Kind]
  /// Projekt: klucz projektu; Zadania i Aktywność: zawężenie do projektu (nil: wszystkie).
  public var project: String?
  /// Projekt: lista w dużym rozmiarze.
  public var projectList: ProjectList
  /// Projekt: na liście tylko moje zadania.
  public var onlyMine: Bool
  /// Projekty: wybrane klucze (puste: wszystkie moje).
  public var projectKeys: [String]
  /// Zadania: gotowy filtr albo zapisany filtr.
  public var taskSource: TaskSource
  /// Aktywność: ludzie, agenci albo wszyscy.
  public var actors: Actors

  public init(
    id: String = UUID().uuidString, kind: Kind, name: String = "", range: DayRange = .week,
    inboxKinds: [WidgetInboxItem.Kind] = WidgetInboxItem.Kind.allCases, project: String? = nil,
    projectList: ProjectList = .inProgress, onlyMine: Bool = false, projectKeys: [String] = [],
    taskSource: TaskSource = .myOverdue, actors: Actors = .all
  ) {
    self.id = id
    self.kind = kind
    self.name = name
    self.range = range
    self.inboxKinds = inboxKinds
    self.project = project
    self.projectList = projectList
    self.onlyMine = onlyMine
    self.projectKeys = projectKeys
    self.taskSource = taskSource
    self.actors = actors
  }

  /// Rodzaj widgetu: na jakie pytanie odpowiada.
  public enum Kind: String, Sendable, Codable, Hashable, CaseIterable, Identifiable {
    case myDay, inbox, project, projects, tasks, activity

    public var id: String { rawValue }

    public var title: String {
      switch self {
      case .myDay: "Mój dzień"
      case .inbox: "Czeka na Ciebie"
      case .project: "Projekt"
      case .projects: "Projekty"
      case .tasks: "Zadania"
      case .activity: "Aktywność"
      }
    }

    /// Krótki opis pod nazwą rodzaju (kreator i galeria widgetów).
    public var subtitle: String {
      switch self {
      case .myDay: "Na dziś, zaległe, tydzień"
      case .inbox: "Propozycje, wzmianki, przypisania"
      case .project: "Postęp jednego projektu"
      case .projects: "Wszystkie moje projekty"
      case .tasks: "Z gotowego albo zapisanego filtra"
      case .activity: "Zmiany ludzi i agentów"
      }
    }

    /// `kind` widgetu w WidgetKit.
    public var widgetKind: String {
      switch self {
      case .myDay: WidgetKind.myDay
      case .inbox: WidgetKind.inbox
      case .project: WidgetKind.project
      case .projects: WidgetKind.projects
      case .tasks: WidgetKind.tasks
      case .activity: WidgetKind.activity
      }
    }

    /// Rodzaje z treścią z osobnych zapytań (plik na konfigurację). Mój dzień i skrzynka biorą dane z migawki.
    public var hasOwnContent: Bool { ![.myDay, .inbox].contains(self) }
  }

  public enum DayRange: String, Sendable, Codable, Hashable, CaseIterable {
    case today, week
    public var label: String { self == .today ? "Dziś i zaległe" : "Ten tydzień" }
  }

  public enum ProjectList: String, Sendable, Codable, Hashable, CaseIterable {
    case inProgress, inReview
    public var label: String { self == .inProgress ? "W toku" : "Do przeglądu" }
    public var status: TaskStatus { self == .inProgress ? .inProgress : .inReview }
  }

  public enum Actors: String, Sendable, Codable, Hashable, CaseIterable {
    case all, people, agents
    public var label: String {
      switch self {
      case .all: "Wszystko"
      case .people: "Ludzie"
      case .agents: "Agenci"
      }
    }
  }

  /// Źródło widgetu Zadania: gotowe ustawienie albo zapisany filtr (`/saved-filters`).
  public enum TaskSource: Sendable, Codable, Hashable {
    case assignedToMe, myOverdue, inReview, assignedToAgents
    case saved(id: String, name: String)

    public static let presets: [TaskSource] = [.assignedToMe, .myOverdue, .inReview, .assignedToAgents]

    public var label: String {
      switch self {
      case .assignedToMe: "Przypisane do mnie"
      case .myOverdue: "Moje zaległe"
      case .inReview: "Do przeglądu"
      case .assignedToAgents: "Przypisane agentom"
      case .saved(_, let name): name
      }
    }

    /// Filtr serwera; reszta (bez gotowych, przypisane agentom) jest odfiltrowana na telefonie.
    public func filter(project: String?, saved: [String: String]? = nil) -> TaskFilter {
      var f: TaskFilter
      switch self {
      case .assignedToMe: f = TaskFilter(assignee: "me")
      case .myOverdue: f = TaskFilter(assignee: "me", due: .overdue)
      case .inReview: f = TaskFilter(status: .inReview)
      case .assignedToAgents: f = TaskFilter()
      case .saved: f = TaskFilter(query: saved ?? [:])
      }
      if let project, f.project == nil { f.project = project }
      return f
    }
  }

  /// Nazwa na liście i w edycji widgetu: własna albo opis z ustawień.
  public var title: String {
    let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
    return trimmed.isEmpty ? defaultName : trimmed
  }

  /// Nazwa podpowiadana w kreatorze.
  public var defaultName: String {
    switch kind {
    case .myDay: range == .today ? "Na dziś" : "Mój tydzień"
    case .inbox: inboxKinds == [.proposal] ? "Propozycje agentów" : "Czeka na Ciebie"
    case .project: project.map { "\($0): postęp" } ?? "Projekt"
    case .projects: projectKeys.isEmpty ? "Moje projekty" : projectKeys.joined(separator: ", ")
    case .tasks: taskSource.label
    case .activity: actors == .agents ? "Co robią agenci" : actors == .people ? "Co robią ludzie" : "Co się zmieniło"
    }
  }

  /// Domyślna konfiguracja rodzaju: widget dodany z galerii bez wybierania konfiguracji.
  public static func standard(_ kind: Kind) -> WidgetPreset {
    WidgetPreset(id: "default.\(kind.rawValue)", kind: kind)
  }

  public var isStandard: Bool { id.hasPrefix("default.") }
}

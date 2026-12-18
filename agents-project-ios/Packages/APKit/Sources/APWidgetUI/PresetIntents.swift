public import AppIntents
import APWidgetData

// Edycja widgetu systemu („Edytuj widget”): lista konfiguracji z Ustawień → Widgety jako AppEntity.
// Każdy rodzaj ma własny typ, żeby na liście były tylko konfiguracje tego widgetu. Pierwsza pozycja
// to wersja domyślna rodzaju (ta sama co widget bez wybranej konfiguracji).

/// Pakiet intentów APWidgetUI: cel rozszerzenia dołącza go w `includedPackages`, żeby system znalazł metadane.
public struct APWidgetUIIntents: AppIntentsPackage {}

/// Konfiguracja widgetu na liście w edycji widgetu.
public protocol PresetEntity: AppEntity where ID == String, DefaultQuery: PresetQuery {
  static var kind: WidgetPreset.Kind { get }
  var id: String { get }
  var title: String { get }
  init(id: String, title: String)
}

extension PresetEntity {
  public var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(title)") }

  init(_ preset: WidgetPreset) {
    self.init(id: preset.id, title: preset.isStandard ? Self.standardTitle : preset.title)
  }

  static var standardTitle: String {
    switch kind {
    case .project: "Domyślny: pierwszy z moich projektów"
    case .projects: "Domyślny: wszystkie moje projekty"
    case .tasks: "Domyślny: moje zaległe"
    case .activity: "Domyślny: wszystkie zmiany"
    case .myDay: "Domyślny: ten tydzień"
    case .inbox: "Domyślny: wszystko"
    }
  }
}

/// Lista konfiguracji danego rodzaju z pliku w grupie aplikacji.
public protocol PresetQuery: EntityQuery where Entity: PresetEntity {}

extension PresetQuery {
  public func entities(for identifiers: [String]) async throws -> [Entity] {
    all().filter { identifiers.contains($0.id) }
  }

  public func suggestedEntities() async throws -> [Entity] { all() }

  public func defaultResult() async -> Entity? { Entity(.standard(Entity.kind)) }

  private func all() -> [Entity] {
    let kind = Entity.kind
    return ([WidgetPreset.standard(kind)] + WidgetStore().presets().filter { $0.kind == kind }).map(Entity.init)
  }
}

/// Intent konfiguracji widgetu: wybrana konfiguracja (nil: domyślna).
public protocol PresetWidgetIntent: WidgetConfigurationIntent {
  static var kind: WidgetPreset.Kind { get }
  var presetID: String? { get }
}

// MARK: Rodzaje

public struct MyDayPresetEntity: PresetEntity {
  public static let kind = WidgetPreset.Kind.myDay
  public static let typeDisplayRepresentation: TypeDisplayRepresentation = "Konfiguracja"
  public static let defaultQuery = MyDayPresetQuery()
  public let id: String
  public let title: String
  public init(id: String, title: String) {
    self.id = id
    self.title = title
  }
}

public struct MyDayPresetQuery: PresetQuery {
  public typealias Entity = MyDayPresetEntity
  public init() {}
}

public struct MyDayWidgetIntent: PresetWidgetIntent {
  public static let kind = WidgetPreset.Kind.myDay
  public static let title: LocalizedStringResource = "Mój dzień"
  public static let description = IntentDescription("Zadania na dziś, zaległe i propozycje agentów do decyzji.")
  @Parameter(title: "Konfiguracja") public var preset: MyDayPresetEntity?
  public var presetID: String? { preset?.id }
  public init() {}
}

public struct InboxPresetEntity: PresetEntity {
  public static let kind = WidgetPreset.Kind.inbox
  public static let typeDisplayRepresentation: TypeDisplayRepresentation = "Konfiguracja"
  public static let defaultQuery = InboxPresetQuery()
  public let id: String
  public let title: String
  public init(id: String, title: String) {
    self.id = id
    self.title = title
  }
}

public struct InboxPresetQuery: PresetQuery {
  public typealias Entity = InboxPresetEntity
  public init() {}
}

public struct InboxWidgetIntent: PresetWidgetIntent {
  public static let kind = WidgetPreset.Kind.inbox
  public static let title: LocalizedStringResource = "Czeka na Ciebie"
  public static let description = IntentDescription("Propozycje agentów, wzmianki i przypisania, które czekają na Ciebie.")
  @Parameter(title: "Konfiguracja") public var preset: InboxPresetEntity?
  public var presetID: String? { preset?.id }
  public init() {}
}

public struct ProjectPresetEntity: PresetEntity {
  public static let kind = WidgetPreset.Kind.project
  public static let typeDisplayRepresentation: TypeDisplayRepresentation = "Konfiguracja"
  public static let defaultQuery = ProjectPresetQuery()
  public let id: String
  public let title: String
  public init(id: String, title: String) {
    self.id = id
    self.title = title
  }
}

public struct ProjectPresetQuery: PresetQuery {
  public typealias Entity = ProjectPresetEntity
  public init() {}
}

public struct ProjectWidgetIntent: PresetWidgetIntent {
  public static let kind = WidgetPreset.Kind.project
  public static let title: LocalizedStringResource = "Projekt"
  public static let description = IntentDescription("Postęp projektu: gotowe, w toku, do przeglądu i zaległe.")
  @Parameter(title: "Konfiguracja") public var preset: ProjectPresetEntity?
  public var presetID: String? { preset?.id }
  public init() {}
}

public struct ProjectsPresetEntity: PresetEntity {
  public static let kind = WidgetPreset.Kind.projects
  public static let typeDisplayRepresentation: TypeDisplayRepresentation = "Konfiguracja"
  public static let defaultQuery = ProjectsPresetQuery()
  public let id: String
  public let title: String
  public init(id: String, title: String) {
    self.id = id
    self.title = title
  }
}

public struct ProjectsPresetQuery: PresetQuery {
  public typealias Entity = ProjectsPresetEntity
  public init() {}
}

public struct ProjectsWidgetIntent: PresetWidgetIntent {
  public static let kind = WidgetPreset.Kind.projects
  public static let title: LocalizedStringResource = "Projekty"
  public static let description = IntentDescription("Moje projekty z paskami postępu, najpierw te z zaległymi.")
  @Parameter(title: "Konfiguracja") public var preset: ProjectsPresetEntity?
  public var presetID: String? { preset?.id }
  public init() {}
}

public struct TasksPresetEntity: PresetEntity {
  public static let kind = WidgetPreset.Kind.tasks
  public static let typeDisplayRepresentation: TypeDisplayRepresentation = "Konfiguracja"
  public static let defaultQuery = TasksPresetQuery()
  public let id: String
  public let title: String
  public init(id: String, title: String) {
    self.id = id
    self.title = title
  }
}

public struct TasksPresetQuery: PresetQuery {
  public typealias Entity = TasksPresetEntity
  public init() {}
}

public struct TasksWidgetIntent: PresetWidgetIntent {
  public static let kind = WidgetPreset.Kind.tasks
  public static let title: LocalizedStringResource = "Zadania"
  public static let description = IntentDescription("Zadania z gotowego albo zapisanego filtra.")
  @Parameter(title: "Konfiguracja") public var preset: TasksPresetEntity?
  public var presetID: String? { preset?.id }
  public init() {}
}

public struct ActivityPresetEntity: PresetEntity {
  public static let kind = WidgetPreset.Kind.activity
  public static let typeDisplayRepresentation: TypeDisplayRepresentation = "Konfiguracja"
  public static let defaultQuery = ActivityPresetQuery()
  public let id: String
  public let title: String
  public init(id: String, title: String) {
    self.id = id
    self.title = title
  }
}

public struct ActivityPresetQuery: PresetQuery {
  public typealias Entity = ActivityPresetEntity
  public init() {}
}

public struct ActivityWidgetIntent: PresetWidgetIntent {
  public static let kind = WidgetPreset.Kind.activity
  public static let title: LocalizedStringResource = "Aktywność"
  public static let description = IntentDescription("Mapa aktywności i ostatnie zmiany ludzi i agentów.")
  @Parameter(title: "Konfiguracja") public var preset: ActivityPresetEntity?
  public var presetID: String? { preset?.id }
  public init() {}
}

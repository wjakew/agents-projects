import APCore
import APNetworking
import APWidgetData
import APWidgetUI
import Foundation
import WidgetKit

/// Treść konfiguracji widgetu z serwera (W2): te same zapytania co ekrany aplikacji. Wołane przy zapisie
/// migawki dla konfiguracji, które stoją na ekranie, i w podglądzie w Ustawieniach → Widgety.
@MainActor
enum WidgetContentLoader {
  static func content(for preset: WidgetPreset, dashboard: Dashboard, data: AppData) async throws -> WidgetContent? {
    guard let client = data.client, let me = data.me?.id else { return nil }
    switch preset.kind {
    case .myDay, .inbox:
      return nil
    case .projects:
      return .projects(ProjectsContent(dashboard: dashboard, keys: preset.projectKeys))
    case .project:
      // Domyślnie pierwszy z moich projektów (kolejność pulpitu).
      guard let key = preset.project ?? dashboard.projects.first?.key else {
        return .unavailable("Brak projektów")
      }
      let name: String
      if let summary = dashboard.projects.first(where: { $0.key == key }) {
        name = summary.name
      } else if let project = try await client.project(key), project.status == .active {
        name = project.name
      } else {
        return .unavailable("Projekt niedostępny")
      }
      let tasks = try await client.tasks(TaskFilter(project: key))
      return .project(ProjectContent(key: key, name: name, tasks: tasks, preset: preset, me: me, today: dashboard.today))
    case .tasks:
      var saved: [String: String]?
      if case .saved(let id, _) = preset.taskSource {
        guard let filter = try await client.savedFilters().first(where: { $0.id == id }) else {
          return .unavailable("Zapisany filtr usunięty")
        }
        saved = filter.query
      }
      let filter = preset.taskSource.filter(project: preset.project, saved: saved)
      let tasks = try await client.tasks(filter)
      return .tasks(
        TasksContent(
          title: preset.isStandard ? preset.taskSource.label : preset.title, source: preset.taskSource, tasks: tasks,
          today: dashboard.today))
    case .activity:
      let actor: APIClient.ActorFilter =
        switch preset.actors {
        case .all: .all
        case .people: .humans
        case .agents: .agents
        }
      async let heat = client.heatmap(weeks: 14, project: preset.project)
      async let events = client.activity(actor: actor, project: preset.project, limit: ActivityContent.maxChanges)
      let (map, list) = try await (heat, events)
      await data.loadPeople()
      return .activity(ActivityContent(heatmap: map, changes: list.map { WidgetChange($0, onBehalf: data.onBehalfText($0)) }))
    }
  }

  /// Konfiguracje na ekranie startowym (z edycji widgetów). Nil, gdy system nie odpowie: wtedy wszystkie.
  static func placed() async -> [WidgetPreset]? {
    guard let infos = try? await WidgetCenter.shared.currentConfigurations() else { return nil }
    let store = WidgetStore()
    var out: [WidgetPreset] = []
    for info in infos {
      guard let kind = WidgetPreset.Kind.allCases.first(where: { $0.widgetKind == info.kind }), kind.hasOwnContent else {
        continue
      }
      let id: String? =
        switch kind {
        case .project: info.widgetConfigurationIntent(of: ProjectWidgetIntent.self)?.presetID
        case .projects: info.widgetConfigurationIntent(of: ProjectsWidgetIntent.self)?.presetID
        case .tasks: info.widgetConfigurationIntent(of: TasksWidgetIntent.self)?.presetID
        case .activity: info.widgetConfigurationIntent(of: ActivityWidgetIntent.self)?.presetID
        case .myDay, .inbox: nil
        }
      let preset = store.preset(id: id, kind: kind)
      if !out.contains(where: { $0.id == preset.id }) { out.append(preset) }
    }
    return out
  }
}

import APWidgetUI
import AppIntents
import SwiftUI
import WidgetKit

/// Widgety Agents Project (ADR-030). Treść i oś czasu są w APKit (`APWidgetUI`), dane w migawce,
/// którą zapisuje aplikacja w grupie aplikacji; rozszerzenie nie łączy się z serwerem.
@main
struct AgentsProjectWidgets: WidgetBundle {
  var body: some Widget {
    MyDayWidget()
    InboxWidget()
    ProjectWidget()
    ProjectsWidget()
    TasksWidget()
    ActivityWidget()
  }
}

/// Intenty konfiguracji są w pakiecie APKit: system znajduje ich metadane przez ten pakiet.
struct AgentsProjectWidgetIntents: AppIntentsPackage {
  static var includedPackages: [any AppIntentsPackage.Type] { [APWidgetUIIntents.self] }
}

import APWidgetUI
import SwiftUI
import WidgetKit

/// Widgety Agents Project (ADR-030). Treść i oś czasu są w APKit (`APWidgetUI`), dane w migawce,
/// którą zapisuje aplikacja w grupie aplikacji; rozszerzenie nie łączy się z serwerem.
@main
struct AgentsProjectWidgets: WidgetBundle {
  var body: some Widget {
    MyDayWidget()
    InboxWidget()
  }
}

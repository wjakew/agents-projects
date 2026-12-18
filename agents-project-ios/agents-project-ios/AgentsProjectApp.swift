import APFeatures
import SwiftUI

@main
struct AgentsProjectApp: App {
  /// Kategorie powiadomień, token APNs i akcje z ekranu blokady (także przy uruchomieniu w tle).
  @UIApplicationDelegateAdaptor(AppDelegate.self) private var delegate

  var body: some Scene {
    WindowGroup {
      RootView()
    }
    .commands { AppCommands() }
    // Odświeżanie w tle: działania z widgetów, kolejka zapisów i nowe migawki widgetów (W3).
    .backgroundTask(.appRefresh(BackgroundRefresh.identifier)) { await BackgroundRefresh.run() }
    // Zadanie, notatka, diagram albo artefakt w osobnym oknie (iPad, Stage Manager).
    ObjectWindows()
  }
}

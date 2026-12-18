import BackgroundTasks
import Foundation
import OSLog
import UIKit

private let log = Logger(subsystem: "pl.pakumi.agents-project", category: "background")

/// Odświeżanie w tle (W3, ADR-030): system budzi aplikację co jakiś czas (zwykle 30–60 min przy częstym
/// używaniu). Aplikacja wysyła działania z widgetów i kolejkę zapisów, pobiera liczniki i pulpit,
/// zapisuje migawki widgetów. Odświeżanie tokenu odbywa się w aplikacji, jak przy każdym żądaniu.
public enum BackgroundRefresh {
  /// Ten sam identyfikator w `BGTaskSchedulerPermittedIdentifiers` w Info.plist aplikacji.
  public static let identifier = "pl.pakumi.agents-project.refresh"
  static let interval: TimeInterval = 30 * 60

  /// Następne odświeżanie najwcześniej za 30 minut (przejście w tło i koniec każdego odświeżania).
  static func schedule() {
    Task.detached {
      let request = BGAppRefreshTaskRequest(identifier: identifier)
      request.earliestBeginDate = Date(timeIntervalSinceNow: interval)
      do {
        try await BGTaskScheduler.shared.submitTaskRequest(request)
      } catch {
        // Symulator i brak zgody na odświeżanie w tle: widgety odświeży następne uruchomienie.
        log.info("Odświeżanie w tle: \(String(describing: error), privacy: .public)")
      }
    }
  }

  /// Zadanie od systemu (`.backgroundTask(.appRefresh(identifier))` w scenie aplikacji).
  @MainActor public static func run() async {
    schedule()
    guard let model = AppModel.shared ?? AppModel.makeShared(), let data = model.data else { return }
    log.info("Odświeżanie w tle")
    await data.backgroundRefresh()
    // Aplikacja uruchomiona w tle: synchronizacja na żywo nie jest potrzebna.
    if UIApplication.shared.applicationState != .active { data.stop() }
  }
}

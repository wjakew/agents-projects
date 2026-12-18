import APCore
import APNetworking
import APWidgetData
import Foundation
import OSLog
import WidgetKit

private let log = Logger(subsystem: "pl.pakumi.agents-project", category: "widgets")

/// Migawka dla widgetów (ADR-030): po bootstrapie i zmianach zadań aplikacja pobiera pulpit, zapisuje go
/// w grupie aplikacji i przeładowuje widgety. Zmiany ze strumienia są zbierane najwyżej co 30 s, żeby seria
/// zdarzeń nie pobierała pulpitu za każdym razem; przejście w tło zapisuje od razu to, co czeka.
@MainActor
final class WidgetPublisher {
  static let batchDelay: Duration = .seconds(30)

  private let store: WidgetStore
  private var pending: Task<Void, Never>?
  /// Rośnie przy czyszczeniu: pobranie rozpoczęte przed wylogowaniem nie zapisze już migawki.
  private var generation = 0

  init(store: WidgetStore = WidgetStore()) {
    self.store = store
  }

  /// Pobranie pulpitu po `delay`. Gdy pobranie już czeka, nie przesuwa go (zbieranie serii zmian).
  func schedule(after delay: Duration, data: AppData) {
    guard pending == nil else { return }
    pending = Task { [weak self, weak data] in
      if delay > .zero { try? await Task.sleep(for: delay) }
      guard !Task.isCancelled, let self, let data else { return }
      self.pending = nil
      await self.publish(data)
    }
  }

  /// Tło: czekające pobranie wykonuje się od razu (system może zaraz wstrzymać aplikację).
  func flush(data: AppData) {
    guard pending != nil else { return }
    pending?.cancel()
    pending = nil
    Task { await publish(data) }
  }

  /// Nowe liczniki: zmiana tylko w zapisanej migawce, bez pobierania pulpitu.
  func counts(unread: Int, proposals: Int) {
    guard var snapshot = store.load(), snapshot.unread != unread || snapshot.pendingProposals != proposals else { return }
    snapshot.unread = unread
    snapshot.pendingProposals = max(proposals, snapshot.inbox.filter { $0.kind == .proposal }.count)
    store.save(snapshot)
    WidgetCenter.shared.reloadTimelines(ofKind: WidgetKind.inbox)
    WidgetCenter.shared.reloadTimelines(ofKind: WidgetKind.myDay)
  }

  private func publish(_ data: AppData) async {
    guard let client = data.client, let bootstrap = data.bootstrap else { return }
    let started = generation
    do {
      let dashboard = try await client.dashboard()
      guard started == generation else { return }
      let snapshot = WidgetSnapshot(
        dashboard: dashboard, me: bootstrap.me.id, unread: data.unreadNotifications,
        pendingProposals: data.pendingProposals, hideContent: bootstrap.policy.requireBiometric)
      store.save(snapshot)
      WidgetCenter.shared.reloadAllTimelines()
    } catch {
      // Bez sieci zostaje poprzednia migawka; widget pokaże godzinę danych, gdy będą stare.
      log.info("Pulpit dla widgetów: \(String(describing: error), privacy: .public)")
    }
  }

  /// Wylogowanie i zmiana serwera: widgety pokazują „Zaloguj się”.
  func clear() {
    pending?.cancel()
    pending = nil
    generation += 1
    Self.clear(store: store)
  }

  static func clear(store: WidgetStore = WidgetStore()) {
    store.clear()
    WidgetCenter.shared.reloadAllTimelines()
  }
}

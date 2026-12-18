import APCore
import APDesign
import Foundation
import Observation
import SwiftUI

/// Karta, którą na iPhonie można postawić na pasku kart. „Więcej” jest zawsze ostatnią kartą i nie ma
/// jej na tej liście; ekrany spoza paska otwiera karta Więcej.
enum BarItem: String, CaseIterable, Codable, Hashable, Identifiable, Sendable {
  case myDay, tasks, agent, chat, proposals, projects, notes, diagrams, artifacts, activity, trash

  var id: String { rawValue }

  var tab: AppTab {
    switch self {
    case .myDay: .myDay
    case .tasks: .tasks
    case .agent: .agent
    case .chat: .chat
    case .proposals: .proposals
    case .projects: .projects
    case .notes: .notes
    case .diagrams: .diagrams
    case .artifacts: .artifacts
    case .activity: .activity
    case .trash: .trash
    }
  }

  var route: Route { tab.root }

  /// Nazwa na pasku kart (krótka, jak `AppTab.title`).
  var title: String { tab.title }

  /// Nazwa na liście w Więcej i w ustawieniach (pełna).
  var longTitle: String {
    switch self {
    case .chat: "Czat i Tablica"
    case .proposals: "Propozycje agentów"
    default: title
    }
  }

  /// Ikona na pasku kart.
  @MainActor @ViewBuilder var tabIcon: some View {
    switch self {
    case .agent: Image(systemName: "sparkles")
    case .chat: Image(systemName: "bubble.left.and.bubble.right")
    default: if let icon { icon.templateImage() }
    }
  }

  /// Ikona w wierszu listy (Więcej, ustawienia paska): symbole systemowe w rozmiarze ikon aplikacji.
  @MainActor @ViewBuilder var rowIcon: some View {
    switch self {
    case .agent: Image(systemName: "sparkles").font(.system(size: 15))
    case .chat: Image(systemName: "bubble.left.and.bubble.right").font(.system(size: 13))
    default: if let icon { Icon(icon, size: 18) }
    }
  }

  private var icon: APIcon? {
    switch self {
    case .myDay: .home
    case .tasks: .list
    case .proposals: .inbox
    case .projects: .folder
    case .notes: .note
    case .diagrams: .diagram
    case .artifacts: .artifact
    case .activity: .pulse
    case .trash: .trash
    case .agent, .chat: nil
    }
  }
}

/// Układ paska kart na iPhonie: domyślny albo wybrany przez użytkownika w ustawieniach.
/// Czysta logika (bez zapisu), żeby dało się ją testować.
struct TabBarLayout: Equatable, Sendable {
  /// Kart przed „Więcej”: razem pięć, tyle mieści pasek na iPhonie bez systemowej listy „Więcej”.
  static let capacity = 4

  /// `nil`: układ domyślny, zależny od roli i Agenta AI.
  var custom: [BarItem]?

  /// Karty, które ta osoba może mieć: Agent tylko, gdy jest dostępny; Propozycje nie dla obserwatora.
  static func available(agent: Bool, role: Role) -> [BarItem] {
    BarItem.allCases.filter { item in
      switch item {
      case .agent: agent
      case .proposals: role != .viewer
      default: true
      }
    }
  }

  /// Dotychczasowy pasek: Mój dzień, Zadania, Czat, Propozycje; z Agentem AI Agent zamiast Propozycji.
  static func defaults(agent: Bool, role: Role) -> [BarItem] {
    let items: [BarItem] = agent ? [.myDay, .tasks, .agent, .chat] : [.myDay, .tasks, .chat, .proposals]
    return clean(items, agent: agent, role: role)
  }

  /// Karty na pasku: wybór użytkownika bez niedostępnych (np. Agent wyłączony na serwerze).
  func items(agent: Bool, role: Role) -> [BarItem] {
    guard let custom else { return Self.defaults(agent: agent, role: role) }
    let items = Self.clean(custom, agent: agent, role: role)
    // Wszystkie wybrane karty niedostępne: pusty pasek byłby gorszy niż domyślny.
    return items.isEmpty ? Self.defaults(agent: agent, role: role) : items
  }

  /// Bez powtórzeń i niedostępnych, najwyżej `capacity` kart.
  static func clean(_ items: [BarItem], agent: Bool, role: Role) -> [BarItem] {
    let allowed = Set(available(agent: agent, role: role))
    var seen = Set<BarItem>()
    return Array(items.filter { allowed.contains($0) && seen.insert($0).inserted }.prefix(capacity))
  }
}

/// Zapis układu paska kart na tym urządzeniu (`UserDefaults`).
@MainActor @Observable
final class TabBarStore {
  static let key = "tabBar.items"

  private(set) var layout: TabBarLayout
  @ObservationIgnored private let defaults: UserDefaults

  init(defaults: UserDefaults = .standard) {
    self.defaults = defaults
    let stored = defaults.stringArray(forKey: Self.key)
    // Nieznane identyfikatory (np. z nowszej wersji aplikacji) pomijamy.
    layout = TabBarLayout(custom: stored.map { $0.compactMap(BarItem.init(rawValue:)) })
  }

  var isCustom: Bool { layout.custom != nil }

  func items(agent: Bool, role: Role) -> [BarItem] { layout.items(agent: agent, role: role) }

  func set(_ items: [BarItem]) {
    layout.custom = items
    defaults.set(items.map(\.rawValue), forKey: Self.key)
  }

  func reset() {
    layout.custom = nil
    defaults.removeObject(forKey: Self.key)
  }
}

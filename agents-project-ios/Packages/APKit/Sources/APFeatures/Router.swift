import APCore
import Foundation
import Observation
import SwiftUI

/// Karta (iPhone) albo pozycja paska bocznego (iPad).
enum AppTab: Hashable {
  case myDay, tasks, chat, projects, proposals, more
  /// Agent AI (ADR-029): karta, gdy agent jest dostępny dla tej osoby.
  case agent
  // Tylko w pasku bocznym na iPadzie; na iPhonie przez kartę Więcej.
  case notes, diagrams, artifacts, activity, trash
  case project(String)
  case admin(Route.AdminSection)
  /// iPad, pasek boczny: konto, ustawienia, serwer i wylogowanie (na iPhonie w karcie Więcej).
  case settings

  /// Ekran główny karty.
  var root: Route {
    switch self {
    case .myDay: .myDay
    case .tasks: .tasks
    case .chat: .chat
    case .projects: .projects
    case .proposals: .proposals
    case .more: .more
    case .agent: .agent
    case .notes: .notes
    case .diagrams: .diagrams
    case .artifacts: .artifacts
    case .activity: .activity
    case .trash: .trash
    case .project(let key): .project(key)
    case .admin(let section): .admin(section)
    case .settings: .more
    }
  }
}

/// Nawigacja: wybrana karta i osobny stos ekranów dla każdej karty. Link, powiadomienie i wynik
/// wyszukiwania przechodzą przez `open(_:)`.
@MainActor @Observable
final class Router {
  var tab: AppTab = .myDay
  var paths: [AppTab: [Route]] = [:]
  var showsSearch = false
  var showsNotifications = false
  /// Otwarte zadanie: arkusz na iPhonie, inspektor na iPadzie.
  var taskSheet: String?
  /// Arkusz tworzenia (zadanie z domyślnymi polami albo projekt).
  var create: CreateRequest?
  /// Szeroki układ: obiekt otwarty w kolumnie szczegółów obok listy (notatki, diagramy, artefakty, agenci).
  var details: [AppTab: Route] = [:]
  /// ⇧⌘F: ekran z polem filtra/wyszukiwania ustawia na nim kursor.
  var filterRequest = 0
  /// ⌘R: ekrany ładujące dane z serwera wczytują je ponownie.
  var refreshRequest = 0
  /// Szeroki układ: lista schowana, szczegóły na całą szerokość (np. duży diagram).
  var listHidden: Set<AppTab> = []
  /// iPhone: karty na pasku przed „Więcej”, w kolejności z ustawień (`TabBarLayout`). Ekrany pozostałych
  /// otwiera karta Więcej.
  var barTabs: [AppTab] = TabBarLayout.defaults(agent: false, role: .member).map(\.tab)

  /// Karta jest na pasku iPhone'a („Więcej” zawsze).
  func onBar(_ tab: AppTab) -> Bool { tab == .more || barTabs.contains(tab) }

  /// Pierwsza karta paska: tu wracamy, gdy wybrana karta znika z paska.
  var firstBarTab: AppTab { barTabs.first ?? .more }

  /// iPhone, po zmianie paska: wybrana karta zniknęła z paska. Ekran otwarty linkiem przy starcie (np.
  /// propozycje, zanim okaże się, że Agent AI zajmuje ich miejsce) przechodzi ze stosem do karty Więcej;
  /// Mój dzień spoza paska i Agent bez serwera agenta wracają do pierwszej karty.
  func leftBar() {
    guard !onBar(tab) else { return }
    switch tab {
    case .myDay, .agent:
      tab = firstBarTab
    default:
      paths[.more] = [tab.root] + (paths[tab] ?? [])
      paths[tab] = []
      tab = .more
    }
  }

  func path(for tab: AppTab) -> Binding<[Route]> {
    Binding(get: { self.paths[tab] ?? [] }, set: { self.paths[tab] = $0 })
  }

  /// Otwiera ekran z zewnątrz (powiadomienie, link, wyszukiwarka): obiekt na stosie bieżącej karty,
  /// ekran główny innej karty przez przełączenie karty.
  func open(_ route: Route, compact: Bool = true) {
    showsSearch = false
    showsNotifications = false
    if case .task(let key) = route {
      taskSheet = key
      return
    }
    taskSheet = nil
    place(route, compact: compact)
  }

  /// Przechodzi do ekranu bez zamykania arkuszy (też przy zmianie szerokości okna).
  func place(_ route: Route, compact: Bool) {
    if compact { placeCompact(route) } else { placeRegular(route) }
  }

  /// iPhone: ekran główny karty z paska przełącza kartę; ekran spoza paska otwiera się w karcie Więcej,
  /// a obiekt z listą (projekt, kanał czatu, rozmowa z agentem) na stosie nad tą listą.
  private func placeCompact(_ route: Route) {
    if route == .more {
      tab = .more
      paths[.more] = []
      return
    }
    if let home = Self.section(showing: route) {
      if onBar(home) {
        tab = home
        paths[home] = []
      } else {
        tab = .more
        paths[.more] = [route]
      }
      return
    }
    if let list = Self.compactList(for: route), let home = Self.section(showing: list) {
      if onBar(home) {
        tab = home
        paths[home] = [route]
      } else {
        tab = .more
        paths[.more] = [list, route]
      }
      return
    }
    // Panele z „Więcej” otwierają się w tej karcie, nie nad bieżącą (np. „Mój dzień”).
    if Self.inMore(route) {
      tab = .more
      paths[.more] = [route]
      return
    }
    paths[tab, default: []].append(route)
  }

  /// iPad: każda sekcja ma pozycję w pasku bocznym; obiekt z listą otwiera się w kolumnie obok niej.
  private func placeRegular(_ route: Route) {
    if case .project(let key) = route {
      tab = .project(key)
      paths[tab] = []
      return
    }
    if let tab = Self.listTab(for: route) {
      self.tab = tab
      paths[tab] = []
      details[tab] = route
      return
    }
    if let tab = Self.sidebarTab(showing: route) {
      self.tab = tab
      paths[tab] = []
      return
    }
    paths[tab, default: []].append(route)
  }

  /// Ścieżka webu albo link `agentsproject://open?path=…` (także `agentsproject://chat/ogolny?m=…`).
  @discardableResult
  func open(url: URL, server: URL?, compact: Bool) -> Bool {
    let path: String?
    if url.scheme == "agentsproject", url.host() == "open" {
      path = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "path" }?.value
    } else if url.scheme == "agentsproject", url.host() == "chat" {
      path = "/chat" + url.path() + (url.query().map { "?\($0)" } ?? "")
    } else if let server, url.host() == server.host() {
      path = url.path() + (url.query().map { "?\($0)" } ?? "")
    } else {
      path = nil
    }
    guard let path, let route = Route(path: path) else { return false }
    open(route, compact: compact)
    return true
  }

  /// Szeroki układ: karta z listą, obok której trasa otwiera się w kolumnie szczegółów.
  static func listTab(for route: Route) -> AppTab? {
    switch route {
    case .note: .notes
    case .diagram: .diagrams
    case .artifact: .artifacts
    case .adminAgent: .admin(.agents)
    case .chatChannel: .chat
    case .agentConversation, .agentNew: .agent
    default: nil
    }
  }

  /// iPhone: obiekt, który otwiera się na stosie nad listą swojej sekcji (nil = na stosie bieżącej karty).
  static func compactList(for route: Route) -> Route? {
    switch route {
    case .project: .projects
    case .chatChannel: .chat
    case .agentConversation, .agentNew: .agent
    default: nil
    }
  }

  /// Ekrany bez własnej karty na iPhonie, do których zawsze prowadzi karta „Więcej”.
  static func inMore(_ route: Route) -> Bool {
    switch route {
    case .admin, .adminAgent, .account: true
    default: false
    }
  }

  /// Karty z kolumną szczegółów w szerokim układzie.
  static func splits(_ tab: AppTab) -> Bool {
    switch tab {
    case .notes, .diagrams, .artifacts, .admin(.agents), .chat, .agent: true
    default: false
    }
  }

  /// Sekcja, której ekranem głównym jest trasa: karta, którą można postawić na pasku iPhone'a.
  static func section(showing route: Route) -> AppTab? {
    BarItem.allCases.first { $0.route == route }?.tab
  }

  /// Pozycja paska bocznego (iPad), której ekranem głównym jest trasa.
  static func sidebarTab(showing route: Route) -> AppTab? {
    switch route {
    case .more: return .settings
    case .admin(let section): return .admin(section)
    default: return section(showing: route)
    }
  }
}

/// Co utworzyć z przycisku „+”.
enum CreateRequest: Identifiable, Hashable {
  case task(NewTaskDefaults)
  case project

  var id: Self { self }
}

/// Domyślne pola nowego zadania (z ekranu projektu, kolumny tablicy, filtra).
struct NewTaskDefaults: Hashable {
  var project: String?
  var status: TaskStatus = .todo
  var assignee: Principal?
  var parent: String?
}

extension Route {
  /// Ekran projektu (na iPhonie w karcie Więcej, nad listą projektów).
  var isProject: Bool {
    if case .project = self { true } else { false }
  }
}

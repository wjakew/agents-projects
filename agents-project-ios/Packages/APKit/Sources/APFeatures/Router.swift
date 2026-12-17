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
  /// iPhone z kartą Agent: Propozycje są w karcie Więcej (pasek mieści pięć kart).
  var proposalsInMore = false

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
    if compact, proposalsInMore, route == .proposals {
      tab = .more
      paths[.more] = [route]
      return
    }
    // Rozmowa z agentem: na iPhonie na stosie karty Agent, na iPadzie w kolumnie obok listy rozmów.
    if Self.listTab(for: route) == .agent {
      tab = .agent
      if compact {
        paths[.agent] = [route]
      } else {
        paths[.agent] = []
        details[.agent] = route
      }
      return
    }
    // Projekt ma własne miejsce: listę Projekty w karcie Więcej na iPhonie, pozycję w pasku bocznym na iPadzie.
    if case .project(let key) = route {
      tab = compact ? .more : .project(key)
      paths[tab] = compact ? [.projects, route] : []
      return
    }
    // Kanał czatu: na iPhonie na stosie karty Czat, na iPadzie w kolumnie obok listy kanałów.
    if case .chatChannel = route {
      tab = .chat
      if compact {
        paths[.chat] = [route]
      } else {
        paths[.chat] = []
        details[.chat] = route
      }
      return
    }
    if !compact, let tab = Self.listTab(for: route) {
      self.tab = tab
      paths[tab] = []
      details[tab] = route
      return
    }
    if let tab = Self.tab(showing: route, compact: compact) {
      self.tab = tab
      paths[tab] = []
      return
    }
    // iPhone: listy i panele z „Więcej” otwierają się w tej karcie, nie nad bieżącą (np. „Mój dzień”).
    if compact, Self.inMore(route) {
      tab = .more
      paths[.more] = [route]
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

  /// Ekrany, do których na iPhonie prowadzi karta „Więcej” (obiekty, np. notatka, idą na bieżący stos).
  static func inMore(_ route: Route) -> Bool {
    switch route {
    case .projects, .project, .notes, .diagrams, .artifacts, .activity, .trash, .admin, .adminAgent, .account: true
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

  /// Karta, której ekranem głównym jest trasa (nil = trasa obiektu, idzie na stos).
  static func tab(showing route: Route, compact: Bool) -> AppTab? {
    switch route {
    case .myDay: .myDay
    case .tasks: .tasks
    case .chat: .chat
    case .agent: .agent
    // iPhone: Projekty są w karcie Więcej; iPad: pozycja w pasku bocznym.
    case .projects where !compact: .projects
    case .proposals: .proposals
    case .more: compact ? .more : .settings
    case .notes where !compact: .notes
    case .diagrams where !compact: .diagrams
    case .artifacts where !compact: .artifacts
    case .activity where !compact: .activity
    case .trash where !compact: .trash
    case .admin(let section) where !compact: .admin(section)
    default: nil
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

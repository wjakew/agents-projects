import Foundation

/// Ekran aplikacji. Każdy obiekt i panel ma własną trasę; te same ścieżki co w webie (powiadomienia,
/// linki, wyniki wyszukiwania) zamienia na trasę `Route(path:)`.
public enum Route: Sendable, Hashable, Codable {
  case myDay
  case tasks
  case task(String)
  case projects
  case project(String)
  case notes
  case note(String)
  case diagrams
  case diagram(String)
  case artifacts
  case artifact(String)
  case proposals
  /// Czat i Tablica: lista kanałów.
  case chat
  /// Kanał czatu albo Tablica (`tablica`); `message` to wiadomość do pokazania (wątek).
  case chatChannel(String, message: String? = nil)
  /// Agent AI (ADR-029): lista rozmów.
  case agent
  /// Rozmowa z agentem (`/agent/{id}`).
  case agentConversation(String)
  /// Nowa rozmowa z agentem, opcjonalnie o obiekcie („Zapytaj agenta” w zadaniu, notatce, projekcie).
  case agentNew(AssistantContext?)
  case activity
  case trash
  case notifications
  case search
  case more
  case admin(AdminSection)
  /// Agent w panelu administracji (`/admin/agents/{id}`).
  case adminAgent(String)
  /// Konto i bezpieczeństwo (w webie okno nad bieżącą stroną).
  case account

  public enum AdminSection: String, Sendable, Hashable, Codable, CaseIterable {
    case users, agents, app, mail
    /// Agent AI (`/admin/assistant`).
    case assistant
  }

  /// Trasa obiektu z powiadomienia, zdarzenia albo wyniku wyszukiwania (jak `objectHref` w webie).
  public init?(objectType: String, key: String?) {
    switch (objectType, key) {
    case ("task", let key?): self = .task(key)
    case ("note", let key?): self = .note(key)
    case ("diagram", let key?): self = .diagram(key)
    case ("artifact", let key?): self = .artifact(key)
    case ("project", let key?): self = .project(key)
    case ("proposal", _): self = .proposals
    case ("chat_message", let key?), ("chat_channel", let key?): self = .chatChannel(key)
    case ("chat_message", nil), ("chat_channel", nil): self = .chat
    default: return nil
    }
  }

  /// Ścieżka webu, np. `/tasks?task=WEB-12`, `/projects/WEB`, albo pełny adres serwera z taką ścieżką.
  /// Parametr `?task=` otwiera zadanie na każdej stronie (w webie to szuflada nad bieżącym widokiem).
  public init?(path: String) {
    guard let parts = URLComponents(string: path) else { return nil }
    let query = Dictionary(
      (parts.queryItems ?? []).compactMap { item in item.value.map { (item.name, $0) } },
      uniquingKeysWith: { first, _ in first })
    if let key = query["task"], !key.isEmpty {
      self = .task(key)
      return
    }
    let segments = parts.path.split(separator: "/").map { $0.removingPercentEncoding ?? String($0) }
    switch segments.first {
    case nil: self = .myDay
    case "tasks": self = segments.count > 1 ? .task(segments[1]) : .tasks
    case "projects": self = segments.count > 1 ? .project(segments[1]) : .projects
    case "notes":
      if let key = query["note"], !key.isEmpty { self = .note(key) }
      else { self = segments.count > 1 ? .note(segments[1]) : .notes }
    case "diagrams": self = segments.count > 1 ? .diagram(segments[1]) : .diagrams
    case "artifacts": self = segments.count > 1 ? .artifact(segments[1]) : .artifacts
    case "proposals": self = .proposals
    case "chat":
      if segments.count > 1 {
        let message = query["m"].flatMap { $0.isEmpty ? nil : $0 }
        self = .chatChannel(segments[1], message: message)
      } else {
        self = .chat
      }
    case "agent": self = segments.count > 1 ? .agentConversation(segments[1]) : .agent
    case "activity": self = .activity
    case "trash": self = .trash
    case "more": self = .more
    case "notifications": self = .notifications
    case "admin":
      guard segments.count > 1, let section = AdminSection(rawValue: segments[1]) else { return nil }
      if section == .agents, segments.count > 2 {
        self = .adminAgent(segments[2])
      } else {
        self = .admin(section)
      }
    default: return nil
    }
  }

  /// Ścieżka webu dla trasy (link „Otwórz w przeglądarce”, udostępnianie).
  public var webPath: String {
    func enc(_ s: String) -> String { s.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? s }
    return switch self {
    case .myDay: "/"
    case .tasks: "/tasks"
    case .task(let key): "/tasks?task=\(enc(key))"
    case .projects: "/projects"
    case .project(let key): "/projects/\(enc(key))"
    case .notes: "/notes"
    case .note(let key): "/notes?note=\(enc(key))"
    case .diagrams: "/diagrams"
    case .diagram(let key): "/diagrams/\(enc(key))"
    case .artifacts: "/artifacts"
    case .artifact(let key): "/artifacts/\(enc(key))"
    case .proposals: "/proposals"
    case .chat: "/chat"
    case .chatChannel(let slug, let message):
      "/chat/\(enc(slug))" + (message.map { "?m=\(enc($0))" } ?? "")
    case .agent: "/agent"
    case .agentConversation(let id): "/agent/\(enc(id))"
    case .agentNew: "/agent"
    case .activity: "/activity"
    case .trash: "/trash"
    case .notifications: "/"
    case .search: "/"
    case .more: "/more"
    case .admin(let section): "/admin/\(section.rawValue)"
    case .adminAgent(let id): "/admin/agents/\(enc(id))"
    case .account: "/"
    }
  }
}

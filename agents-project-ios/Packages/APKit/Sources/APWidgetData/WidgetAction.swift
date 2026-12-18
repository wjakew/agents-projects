public import Foundation

// Działania z widgetu (W3, ADR-030): rozszerzenie nie ma tokenów, więc nie wysyła zapisów samo.
// Zapisuje działanie w `widgets/actions.json` w grupie aplikacji i od razu pokazuje jego skutek.
// Aplikacja (pierwszy plan, sygnał od widgetu, odświeżanie w tle) przenosi działania do swojej kolejki
// zapisów z tym samym kluczem idempotencji i wysyła je na serwer.

/// Działanie z widgetu czekające na wysłanie przez aplikację.
public struct WidgetAction: Sendable, Codable, Equatable, Hashable, Identifiable {
  public enum Kind: Sendable, Codable, Equatable, Hashable {
    /// Odhaczenie zadania (status „Gotowe”).
    case completeTask(key: String)
    /// Powiadomienie przeczytane (identyfikator z serwera, bez przedrostka pozycji skrzynki).
    case markRead(notificationID: String)
    case acceptProposal(id: String)
    case rejectProposal(id: String)
  }

  /// Także klucz idempotencji zapisu: ponowne przeniesienie do kolejki nie wykona go dwa razy.
  public let id: String
  public let kind: Kind
  public let createdAt: Date

  public init(_ kind: Kind, id: String = UUID().uuidString.lowercased(), createdAt: Date = Date()) {
    self.id = id
    self.kind = kind
    self.createdAt = createdAt
  }

  /// Zadanie, którego dotyczy działanie.
  public var taskKey: String? {
    if case .completeTask(let key) = kind { return key }
    return nil
  }

  /// Pozycja skrzynki (`n-…`, `p-…`), którą działanie zdejmuje z widgetu.
  public var inboxItemID: String? {
    switch kind {
    case .completeTask: nil
    case .markRead(let id): "n-\(id)"
    case .acceptProposal(let id), .rejectProposal(let id): "p-\(id)"
    }
  }

  public var isProposalDecision: Bool {
    switch kind {
    case .acceptProposal, .rejectProposal: true
    default: false
    }
  }
}

extension WidgetInboxItem {
  /// Identyfikator na serwerze: powiadomienia (`n-…`) albo propozycji (`p-…`).
  public var serverID: String { String(id.dropFirst(2)) }
}

extension WidgetSnapshot {
  /// Migawka ze skutkami działań: odhaczone zadania mają status „Gotowe” (wiersz zostaje przekreślony),
  /// rozpatrzone pozycje znikają ze skrzynki, liczniki maleją.
  public func applying(_ actions: [WidgetAction]) -> WidgetSnapshot {
    guard !actions.isEmpty else { return self }
    var out = self
    let completed = Set(actions.compactMap(\.taskKey))
    var days = Dictionary(uniqueKeysWithValues: out.days.map { ($0.date, $0.due) })
    out.tasks = tasks.map { task in
      guard completed.contains(task.key), !task.isDone else { return task }
      if let due = days[task.dueDate] { days[task.dueDate] = max(0, due - 1) }
      var done = task
      done.status = .done
      return done
    }
    out.days = out.days.map { Day(date: $0.date, due: days[$0.date] ?? $0.due) }
    let removed = Set(actions.compactMap(\.inboxItemID))
    let present = Set(inbox.map(\.id))
    out.inbox = inbox.filter { !removed.contains($0.id) }
    // Liczniki maleją tylko za pozycje, które migawka jeszcze miała (bez podwójnego odejmowania).
    for action in actions {
      guard let item = action.inboxItemID, present.contains(item) else { continue }
      if action.isProposalDecision {
        out.pendingProposals = max(0, out.pendingProposals - 1)
      } else {
        out.unread = max(0, out.unread - 1)
      }
    }
    return out
  }
}

extension PresetSnapshot {
  /// Treść konfiguracji z odhaczonymi zadaniami (Projekt, Zadania).
  public func applying(_ actions: [WidgetAction]) -> PresetSnapshot {
    let completed = Set(actions.compactMap(\.taskKey))
    guard !completed.isEmpty else { return self }
    func mark(_ list: [WidgetListTask]) -> [WidgetListTask] {
      list.map { task in
        guard completed.contains(task.key) else { return task }
        var done = task
        done.status = .done
        return done
      }
    }
    var out = self
    switch content {
    case .project(let p):
      out.content = .project(ProjectContent(stats: p.stats, listTitle: p.listTitle, list: mark(p.list)))
    case .tasks(let t):
      let newlyDone = t.tasks.filter { completed.contains($0.key) && $0.status != .done }.count
      out.content = .tasks(
        TasksContent(
          title: t.title, count: max(0, t.count - newlyDone), tasks: mark(t.tasks), oldestDue: t.oldestDue,
          allOverdue: t.allOverdue))
    case .projects, .activity, .unavailable:
      return self
    }
    return out
  }
}

/// Ustawienia widgetów na tym urządzeniu (Ustawienia → Widgety → Prywatność).
public struct WidgetSettings: Sendable, Codable, Equatable {
  /// Tytuły zadań i treść skrzynki ukryte, gdy telefon jest zablokowany.
  public var hideTitles: Bool

  public init(hideTitles: Bool = false) {
    self.hideTitles = hideTitles
  }
}

/// Sygnał między procesami: widget zapisał działanie, a działająca aplikacja może je od razu wysłać.
public enum WidgetSignal {
  static let name = "pl.pakumi.agents-project.widget-actions"
  /// Powiadomienie w procesie aplikacji po sygnale od widgetu.
  public static let actionsChanged = Notification.Name("pl.pakumi.agents-project.widget-actions")

  public static func post() {
    CFNotificationCenterPostNotification(
      CFNotificationCenterGetDarwinNotifyCenter(), CFNotificationName(name as CFString), nil, nil, true)
  }

  /// Raz na proces aplikacji: sygnał Darwina zamieniony na `actionsChanged` w `NotificationCenter`.
  public static func observe() {
    CFNotificationCenterAddObserver(
      CFNotificationCenterGetDarwinNotifyCenter(), nil,
      { _, _, _, _, _ in NotificationCenter.default.post(name: WidgetSignal.actionsChanged, object: nil) },
      name as CFString, nil, .deliverImmediately)
  }
}

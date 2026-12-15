import Foundation

// Słowniki domeny przeniesione z `@ap/shared` (packages/shared/src). Wartości `rawValue` są dokładnie
// takie jak w API, etykiety takie jak w aplikacji webowej. Nieznana wartość z nowszego serwera
// nie psuje dekodowania: trafia do `.unknown` (zasada „ignoruj nowe pola i wartości” z docs/api.md).

/// Status zadania (`TASK_STATUSES`).
public enum TaskStatus: String, CaseIterable, Sendable, Codable {
  case todo
  case inProgress = "in_progress"
  case inReview = "in_review"
  case done

  public var label: String {
    switch self {
    case .todo: "Do zrobienia"
    case .inProgress: "W toku"
    case .inReview: "Do przeglądu"
    case .done: "Gotowe"
    }
  }

  /// Ton znacznika statusu (`STATUS_TONE` w apps/web/components/work.tsx).
  public var tone: Tone {
    switch self {
    case .todo: .grey
    case .inProgress: .blue
    case .inReview: .amber
    case .done: .green
    }
  }
}

/// Priorytet zadania (`TASK_PRIORITIES`).
public enum TaskPriority: String, CaseIterable, Sendable, Codable {
  case low, medium, high

  public var label: String {
    switch self {
    case .low: "Niski"
    case .medium: "Średni"
    case .high: "Wysoki"
    }
  }
}

/// Kolor etykiety zadania (`LABEL_COLORS`).
public enum LabelColor: String, CaseIterable, Sendable, Codable {
  case blue, green, red, orange, purple, teal, magenta, gray
}

/// Rola użytkownika (`ROLES`); etykiety jak w webie.
public enum Role: String, CaseIterable, Sendable, Codable {
  case admin, member, viewer

  public var label: String {
    switch self {
    case .admin: "Admin"
    case .member: "Member"
    case .viewer: "Viewer"
    }
  }

  /// Przeglądający nie tworzy ani nie rozpatruje propozycji (karta Propozycje jest ukryta).
  public var canEdit: Bool { self != .viewer }
}

/// Typ powiadomienia (`NOTIFICATION_TYPES`); etykieta to orzeczenie po nazwie osoby.
public enum NotificationKind: String, CaseIterable, Sendable, Codable {
  case mention, assigned, comment, proposal
  case proposalDecided = "proposal_decided"

  public var label: String {
    switch self {
    case .mention: "wspomniał(a) o Tobie"
    case .assigned: "przypisał(a) Ci zadanie"
    case .comment: "skomentował(a)"
    case .proposal: "proponuje zmianę"
    case .proposalDecided: "rozpatrzył(a) propozycję"
    }
  }
}

/// Ton znacznika i komunikatu (`Tone` w apps/web/components/ui.tsx).
public enum Tone: String, CaseIterable, Sendable {
  case grey, blue, green, amber, red, agent
}

/// Limity wspólne z serwerem.
public enum Limits {
  /// `MAX_ATTACHMENT_BYTES`: większy plik serwer odrzuca z 413.
  public static let maxAttachmentBytes = 25 * 1024 * 1024
}

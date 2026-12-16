import APCore
import SwiftUI

// Dostępność wspólna dla komponentów: szkło z wyłączoną przezroczystością, układy dla dużego tekstu,
// animacje z ograniczonym ruchem. Ekrany używają tych modyfikatorów zamiast warunków w każdym widoku.

extension View {
  /// Szkło, które rysujemy sami (baner, pole komentarza, nakładki). Przy „Zmniejsz przezroczystość”
  /// pełne tło `bg` z obramowaniem `line`.
  public func apGlass<S: InsettableShape>(interactive: Bool = false, in shape: S) -> some View {
    modifier(APGlassModifier(shape: shape, interactive: interactive))
  }

  /// Animacja zmiany wartości; przy „Ogranicz ruch” krótkie przenikanie zamiast sprężyny.
  public func motionSafeAnimation<V: Equatable>(_ animation: Animation, value: V) -> some View {
    modifier(MotionSafeAnimation(animation: animation, value: value))
  }

  /// Limit linii tylko przy zwykłych rozmiarach tekstu; przy rozmiarach dostępności tekst się zawija.
  public func adaptiveLineLimit(_ limit: Int) -> some View {
    modifier(AdaptiveLineLimit(limit: limit))
  }

  /// Nagłówek sekcji albo ekranu dla rotora „Nagłówki” w VoiceOver.
  public func accessibilityHeading() -> some View {
    accessibilityAddTraits(.isHeader)
  }
}

struct APGlassModifier<S: InsettableShape>: ViewModifier {
  let shape: S
  let interactive: Bool
  @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
  @Environment(\.colorSchemeContrast) private var contrast

  func body(content: Content) -> some View {
    if reduceTransparency {
      content
        .background(APColor.bg, in: shape)
        .overlay(shape.strokeBorder(APColor.line, lineWidth: contrast == .increased ? 2 : 1))
    } else {
      content.glassEffect(interactive ? .regular.interactive() : .regular, in: shape)
    }
  }
}

struct MotionSafeAnimation<V: Equatable>: ViewModifier {
  let animation: Animation
  let value: V
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  func body(content: Content) -> some View {
    content.animation(reduceMotion ? .easeInOut(duration: 0.2) : animation, value: value)
  }
}

struct AdaptiveLineLimit: ViewModifier {
  let limit: Int
  @Environment(\.dynamicTypeSize) private var size

  func body(content: Content) -> some View {
    content.lineLimit(size.isAccessibilitySize ? nil : limit)
  }
}

/// Wiersz, który przy rozmiarach dostępności układa się w kolumnę (metadane zadań, nagłówki kart).
public struct AdaptiveStack<Content: View>: View {
  let spacing: CGFloat?
  let content: Content
  @Environment(\.dynamicTypeSize) private var size

  public init(spacing: CGFloat? = nil, @ViewBuilder content: () -> Content) {
    self.spacing = spacing
    self.content = content()
  }

  public var body: some View {
    if size.isAccessibilitySize {
      VStack(alignment: .leading, spacing: spacing.map { $0 / 2 }) { content }
    } else {
      HStack(spacing: spacing) { content }
    }
  }
}

/// `withAnimation` z poszanowaniem „Ogranicz ruch”: wtedy zmiana bez animacji (np. przybliżenie
/// diagramu skacze od razu do celu zamiast płynnie skalować).
@MainActor public func withMotionSafeAnimation<Result>(
  _ animation: Animation = .default, _ body: () throws -> Result
) rethrows -> Result {
  if UIAccessibility.isReduceMotionEnabled { return try body() }
  return try withAnimation(animation, body)
}

/// Teksty dla VoiceOver, żeby status, priorytet i stan nie były przekazywane samym kolorem.
public enum A11yText {
  public static func priority(_ priority: TaskPriority) -> String {
    "Priorytet: \(priority.label.lowercased())"
  }

  public static func status(_ status: TaskStatus) -> String {
    "Status: \(status.label.lowercased())"
  }

  /// Klucz obiektu do odczytania: „WEB 12” zamiast „WEB minus 12”.
  public static func key(_ key: String) -> String {
    key.replacingOccurrences(of: "-", with: " ")
  }

  /// Termin z informacją, której w wierszu nie widać poza kolorem: „Termin: wczoraj, po terminie”.
  public static func due(_ due: String, today: String, done: Bool) -> String {
    let text = "Termin: \(DateText.dueLabel(due, today: today))"
    return due < today && !done ? "\(text), po terminie" : text
  }

  /// Etykieta wiersza zadania dla VoiceOver: tytuł, klucz, projekt, termin, podzadania, komentarze,
  /// etykiety i osoba. Status i priorytet idą w wartości (`taskValue`).
  public static func task(_ task: TaskItem, today: String, showsAssignee: Bool = true) -> String {
    var parts = [task.title, key(task.key)]
    if let project = task.project { parts.append("Projekt: \(project.name)") }
    if let dueDate = task.dueDate { parts.append(due(dueDate, today: today, done: task.status == .done)) }
    if let sub = task.subtasks, sub.total > 0 { parts.append("Podzadania: \(sub.done) z \(sub.total)") }
    if let comments = task.comments, comments > 0 {
      parts.append(APCore.Text.plural(comments, ("komentarz", "komentarze", "komentarzy")))
    }
    if let labels = task.labels, !labels.isEmpty {
      parts.append("Etykiety: \(labels.map(\.name).joined(separator: ", "))")
    }
    if showsAssignee, let assignee = task.assignee {
      parts.append("\(assignee.kind == .agent ? "Agent" : "Osoba"): \(assignee.name)")
    }
    return parts.joined(separator: ", ")
  }

  /// Stan zadania: „Status: w toku, priorytet: wysoki”.
  public static func taskValue(_ task: TaskItem) -> String {
    "\(status(task.status)), \(priority(task.priority).lowercased())"
  }
}

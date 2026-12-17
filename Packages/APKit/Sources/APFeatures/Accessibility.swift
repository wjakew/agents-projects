import APCore
import APDesign
import SwiftUI

// Dostępność ekranów (faza I8): akcje VoiceOver zamiast gestów przesunięcia, etykiety wierszy
// złożonych z kilku elementów. Wspólne modyfikatory (szkło, ruch, duży tekst) są w APDesign.

/// Akcje VoiceOver wiersza zadania: te same co gesty przesunięcia w `TaskListRow`.
@MainActor enum TaskRowAccessibility {
  @ViewBuilder static func actions(_ task: TaskItem, data: AppData) -> some View {
    if data.canWrite && task.status != .done {
      Button("Oznacz jako gotowe") { Task { await data.setStatus(.done, of: task) } }
    }
    if data.canWrite, let me = data.me, task.assignee?.id != me.id {
      Button("Przypisz do mnie") {
        var changed = task
        changed.assignee = Principal(id: me.id, name: me.name, avatarColor: me.avatarColor)
        Task { await data.enqueue(.assignTask(task: task.key, assigneeId: me.id), changed: changed) }
      }
    }
  }
}

enum NotificationAccessibility {
  /// „Nieprzeczytane. Anna Nowak wspomniała o Tobie w WEB-12. @Jakub sprawdzisz logo?. 2 minuty temu”.
  static func label(_ item: NotificationItem) -> String {
    var parts: [String] = []
    if item.readAt == nil { parts.append("Nieprzeczytane") }
    parts.append(item.title)
    if !item.excerpt.isEmpty { parts.append(item.excerpt) }
    parts.append(item.createdAt.relativeText)
    return parts.joined(separator: ". ")
  }
}

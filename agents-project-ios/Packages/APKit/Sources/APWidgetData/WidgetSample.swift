public import Foundation
import APCore

extension WidgetSnapshot {
  /// Przykładowe dane do galerii widgetów, podglądów i testów migawek (nie dane użytkownika).
  public static func sample(now: Date = Date()) -> WidgetSnapshot {
    let today = DateText.today(now)
    func day(_ n: Int) -> String { DateText.adding(days: n, to: today) }
    return WidgetSnapshot(
      generatedAt: now,
      tasks: [
        WidgetTask(key: "T-1", title: "Odnowić domenę firmową", priority: .high, dueDate: day(-1)),
        WidgetTask(key: "WEB-3", title: "Formularz kontaktowy z walidacją", status: .inProgress, priority: .high, dueDate: today),
        WidgetTask(key: "MOB-4", title: "Ekran logowania: tryb ciemny", dueDate: today),
        WidgetTask(key: "WEB-4", title: "Teksty na podstronę „O nas”", dueDate: day(2)),
        WidgetTask(key: "O-2", title: "Kopie zapasowe bazy: test odtworzenia", priority: .low, dueDate: day(3)),
      ],
      days: (0..<7).map { Day(date: day($0), due: [2, 0, 1, 1, 0, 0, 0][$0]) },
      unread: 4, pendingProposals: 2,
      inbox: [
        WidgetInboxItem(
          id: "p-1", kind: .proposal, who: "Scout", context: "MOB-2", text: "Zmiana MOB-2: priorytet, osoba",
          at: now.addingTimeInterval(-600), path: "/proposals"),
        WidgetInboxItem(
          id: "n-1", kind: .mention, who: "Hermes", context: "WEB-3", text: "„@Anna sprawdzisz honeypot?”",
          at: now.addingTimeInterval(-1800), path: "/tasks?task=WEB-3"),
        WidgetInboxItem(
          id: "p-2", kind: .proposal, who: "Hermes", context: "WEB", text: "Nowe zadanie: Testy e2e formularza",
          at: now.addingTimeInterval(-3600), path: "/proposals"),
        WidgetInboxItem(
          id: "n-2", kind: .mention, who: "Kamil Wójcik", context: "ogolny", text: "„@Anna wdrożenie o 16?”",
          at: now.addingTimeInterval(-5400), path: "/chat/ogolny"),
      ])
  }
}

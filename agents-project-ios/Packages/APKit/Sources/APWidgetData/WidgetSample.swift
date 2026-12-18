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

extension PresetSnapshot {
  /// Przykład treści rodzaju (galeria widgetów, podgląd w Ustawieniach przed pobraniem, testy migawek).
  public static func sample(_ kind: WidgetPreset.Kind, presetID: String? = nil, now: Date = Date()) -> PresetSnapshot? {
    let today = DateText.today(now)
    func day(_ n: Int) -> String { DateText.adding(days: n, to: today) }
    let content: WidgetContent
    switch kind {
    case .myDay, .inbox: return nil
    case .project:
      content = .project(
        ProjectContent(
          stats: WidgetProjectStats(key: "WEB", name: "Strona www 2.0", total: 13, done: 8, inProgress: 3, inReview: 2, overdue: 1),
          listTitle: "W toku",
          list: [
            WidgetListTask(
              key: "WEB-3", title: "Formularz kontaktowy z walidacją", status: .inProgress, priority: .high,
              dueDate: today, assignee: "Anna Nowak", assigneeColor: "#0c66e4"),
            WidgetListTask(
              key: "WEB-7", title: "Testy dostępności WCAG 2.1", status: .inProgress, dueDate: day(2), assignee: "Hermes",
              assigneeColor: "#6e5dc6", assigneeIsAgent: true),
            WidgetListTask(
              key: "WEB-5", title: "Migracja starych wpisów bloga", status: .inProgress, priority: .low,
              assignee: "Kamil Wójcik", assigneeColor: "#c9372c"),
          ]))
    case .projects:
      content = .projects(
        ProjectsContent(projects: [
          WidgetProjectStats(key: "WEB", name: "Strona www 2.0", total: 13, done: 8, inReview: 2, overdue: 1),
          WidgetProjectStats(key: "O", name: "Infrastruktura", total: 5, done: 4, overdue: 1),
          WidgetProjectStats(key: "MOB", name: "Aplikacja mobilna", total: 20, done: 7, inReview: 2),
          WidgetProjectStats(key: "BR", name: "Rebranding", total: 10, done: 2, inReview: 2),
          WidgetProjectStats(key: "Q1", name: "Kampania Q1", total: 12, done: 1),
        ]))
    case .tasks:
      content = .tasks(
        TasksContent(
          title: "Moje zaległe", count: 5,
          tasks: [
            WidgetListTask(key: "BR-2", title: "Nowe logo: wersje monochromatyczne", status: .inReview, dueDate: day(-4)),
            WidgetListTask(key: "O-4", title: "Rotacja kluczy TLS", priority: .low, dueDate: day(-3)),
            WidgetListTask(key: "MOB-1", title: "Push: kategorie i akcje", status: .inProgress, dueDate: day(-2)),
            WidgetListTask(key: "WEB-7", title: "Testy dostępności WCAG 2.1", priority: .high, dueDate: day(-1)),
            WidgetListTask(key: "T-1", title: "Odnowić domenę firmową", priority: .high, dueDate: day(-1)),
          ], oldestDue: day(-4), allOverdue: true))
    case .activity:
      // 14 tygodni: powtarzalny wzór, weekendy ciszej, dziś 24 zmiany.
      let counts = (0..<98).map { i in i == 97 ? 24 : i % 7 >= 5 ? i % 3 : (i * 7 + 3) % 16 }
      let days = counts.enumerated().map { i, c in Heatmap.Day(date: day(i - counts.count + 1), count: c, agents: c / 3) }
      func change(_ id: Int, _ who: String, _ color: String, _ agent: Bool, _ text: String, _ min: Double, _ path: String, _ behalf: String? = nil) -> WidgetChange {
        WidgetChange(id: id, who: who, whoColor: color, isAgent: agent, text: text, onBehalf: behalf, at: now.addingTimeInterval(-min * 60), path: path)
      }
      content = .activity(
        ActivityContent(
          days: days, max: 24,
          changes: [
            change(5, "Scout", "#6e5dc6", true, "Zadanie MOB-2: status W toku", 10, "/tasks?task=MOB-2"),
            change(4, "Hermes", "#6e5dc6", true, "Zadanie WEB-3: dodane 3 podzadania", 21, "/tasks?task=WEB-3", "na prośbę Anny Nowak"),
            change(3, "Kamil Wójcik", "#c9372c", false, "Zadanie WEB-8: zamknięte", 99, "/tasks?task=WEB-8"),
            change(2, "Scout", "#6e5dc6", true, "Komentarz w O-2", 146, "/tasks?task=O-2"),
            change(1, "Julia Wrona", "#22a06b", false, "Zadanie BR-4: utworzone", 251, "/tasks?task=BR-4"),
          ]))
    }
    return PresetSnapshot(presetID: presetID ?? WidgetPreset.standard(kind).id, generatedAt: now, content: content)
  }
}

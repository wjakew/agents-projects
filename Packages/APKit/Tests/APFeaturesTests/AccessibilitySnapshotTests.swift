import APCore
import APDesign
import SnapshotTesting
import SwiftUI
import Testing
import UIKit

@testable import APFeatures

/// Zrzuty kluczowych komponentów przy największym rozmiarze tekstu (AX5), w obu motywach: tekst ma się
/// zawijać, a nie ucinać. Bez przycisków ze szkłem (poza oknem rysują się puste).
/// Nowe wzorce: `SNAPSHOT_RECORD=1 scripts/test.sh`.
@MainActor
@Suite(
  "Dostępność: duży tekst",
  .snapshots(record: ProcessInfo.processInfo.environment["SNAPSHOT_RECORD"] == "1" ? .all : .missing))
struct AccessibilitySnapshotTests {
  static let now = Date()
  static let agent = Principal(id: "a", name: "Hermes", avatarColor: "#6e5dc6", kind: .agent)
  static let anna = Principal(id: "u", name: "Anna Nowak", avatarColor: "#0c66e4")

  static let task = TaskItem(
    id: "1", key: "WEB-12", title: "Przygotować nowe logo na stronę główną i do aplikacji", status: .inProgress,
    priority: .high, assignee: anna, project: ProjectRef(key: "WEB", name: "Strona internetowa"),
    dueDate: "2026-12-15", comments: 3,
    labels: [TaskLabel(id: "l1", name: "projekt", color: .purple), TaskLabel(id: "l2", name: "pilne", color: .red)],
    subtasks: .init(total: 5, done: 2))

  func sample() -> some View {
    VStack(alignment: .leading, spacing: 16) {
      VStack(alignment: .leading, spacing: 6) {
        ForEach(TaskStatus.allCases, id: \.self) { StatusLozenge($0) }
      }
      TaskRow(task: Self.task, today: "2026-12-16")
      Divider()
      BoardCard(task: Self.task, today: "2026-12-16")
      Divider()
      ProposalCard(
        proposal: ChangeRequest(
          id: "1", agent: Self.agent, objectKey: "WEB-12", project: ProjectRef(key: "WEB", name: "Strona"),
          summary: "Zmiana statusu i osoby", createdAt: Self.now.addingTimeInterval(-300),
          changes: [.init(field: "status", label: "Status", before: "Do zrobienia", after: "W toku")], stale: true),
        canDecide: false)
    }
    .padding(16)
    .frame(width: 390, alignment: .topLeading)
    .fixedSize(horizontal: false, vertical: true)
    .foregroundStyle(APColor.ink)
    .background(APColor.bg)
  }

  @Test(arguments: [ColorScheme.light, .dark])
  func największyTekst(scheme: ColorScheme) {
    let view = sample()
      .environment(\.colorScheme, scheme)
      .environment(\.dynamicTypeSize, .accessibility5)
    assertSnapshot(
      of: view,
      as: .image(
        layout: .sizeThatFits,
        traits: UITraitCollection(traitsFrom: [
          .init(userInterfaceStyle: scheme == .dark ? .dark : .light),
          .init(preferredContentSizeCategory: .accessibilityExtraExtraExtraLarge),
        ])),
      named: scheme == .dark ? "ciemny" : "jasny")
  }

  @Test func etykietaZadania() {
    #expect(
      A11yText.task(Self.task, today: "2026-12-16")
        == "Przygotować nowe logo na stronę główną i do aplikacji, WEB 12, Projekt: Strona internetowa, "
        + "Termin: wczoraj, po terminie, Podzadania: 2 z 5, 3 komentarze, Etykiety: projekt, pilne, Osoba: Anna Nowak")
    #expect(A11yText.taskValue(Self.task) == "Status: w toku, priorytet: wysoki")
    var done = Self.task
    done.status = .done
    done.assignee = Self.agent
    #expect(A11yText.task(done, today: "2026-12-16").contains("Termin: wczoraj, Podzadania"))
    #expect(A11yText.task(done, today: "2026-12-16").hasSuffix("Agent: Hermes"))
    #expect(!A11yText.task(done, today: "2026-12-16", showsAssignee: false).contains("Hermes"))
  }

  @Test func priorytetIStatusSłowem() {
    #expect(A11yText.priority(.high) == "Priorytet: wysoki")
    #expect(A11yText.priority(.low) == "Priorytet: niski")
    #expect(A11yText.status(.inReview) == "Status: do przeglądu")
    #expect(A11yText.key("WEB-12") == "WEB 12")
  }

  @Test func etykietaPowiadomienia() {
    let unread = NotificationItem(
      id: "1", type: .mention, actor: Self.anna, objectType: "task", objectKey: "WEB-12",
      title: "Anna Nowak wspomniała o Tobie w WEB-12", excerpt: "@Jakub sprawdzisz logo?",
      createdAt: Self.now.addingTimeInterval(-120))
    #expect(NotificationAccessibility.label(unread).hasPrefix("Nieprzeczytane. Anna Nowak wspomniała o Tobie w WEB-12. @Jakub"))
    var read = unread
    read.readAt = Self.now
    #expect(!NotificationAccessibility.label(read).contains("Nieprzeczytane"))
  }
}

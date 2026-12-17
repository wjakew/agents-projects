import APCore
import APDesign
import SnapshotTesting
import SwiftUI
import Testing

@testable import APFeatures

/// Zrzuty karty propozycji i listy powiadomień (bez przycisków ze szkłem: poza oknem rysują się puste). Nowe wzorce: `SNAPSHOT_RECORD=1 scripts/test.sh`.
@MainActor
@Suite(
  "Zrzuty współpracy",
  .snapshots(record: ProcessInfo.processInfo.environment["SNAPSHOT_RECORD"] == "1" ? .all : .missing))
struct CollabSnapshotTests {
  /// Stała chwila, żeby „N minut temu” nie zmieniało zrzutów.
  static let now = Date()

  static let agent = Principal(id: "a", name: "Hermes", avatarColor: "#6e5dc6", kind: .agent)
  static let anna = Principal(id: "u", name: "Anna Nowak", avatarColor: "#0c66e4")

  func cards() -> some View {
    VStack(alignment: .leading, spacing: 16) {
      ProposalCard(
        proposal: ChangeRequest(
          id: "1", agent: Self.agent, objectKey: "WEB-12", project: ProjectRef(key: "WEB", name: "Strona"),
          summary: "Zmiana statusu i osoby", createdAt: Self.now.addingTimeInterval(-300),
          changes: [
            .init(field: "status", label: "Status", before: "Do zrobienia", after: "W toku"),
            .init(field: "assigneeId", label: "Osoba", before: nil, after: "Anna Nowak"),
          ], stale: true),
        canDecide: false)
      Divider()
      ProposalCard(
        proposal: ChangeRequest(
          id: "2", agent: Self.agent, action: "create", summary: "Nowe zadanie „Logo”",
          createdAt: Self.now.addingTimeInterval(-7200), status: .rejected, decidedBy: Self.anna,
          decidedAt: Self.now.addingTimeInterval(-3600), reason: "Już jest WEB-3"))
      Divider()
      FieldDiffRow(field: .init(field: "title", label: "Tytuł", before: "Stary tytuł", after: "Nowy tytuł"))
    }
    .padding(16)
    .frame(width: 390, alignment: .topLeading)
    .background(APColor.bg)
  }

  func notifications() -> some View {
    VStack(alignment: .leading, spacing: 8) {
      NotificationRow(
        item: NotificationItem(
          id: "1", type: .mention, actor: Self.anna, objectType: "task", objectKey: "WEB-12",
          title: "Anna Nowak wspomniała o Tobie w WEB-12", excerpt: "@Jakub sprawdzisz logo?",
          createdAt: Self.now.addingTimeInterval(-120)))
      NotificationRow(
        item: NotificationItem(
          id: "2", type: .proposal, actor: Self.agent, objectType: "proposal", objectKey: nil,
          title: "Hermes proponuje zmianę w WEB-7", createdAt: Self.now.addingTimeInterval(-5400),
          readAt: Self.now))
    }
    .padding(16)
    .frame(width: 390, alignment: .topLeading)
    .background(APColor.bg)
  }

  @Test(arguments: [ColorScheme.light, .dark])
  func kartaPropozycji(scheme: ColorScheme) {
    assertSnapshot(
      of: cards().environment(\.colorScheme, scheme),
      as: .image(layout: .sizeThatFits, traits: .init(userInterfaceStyle: scheme == .dark ? .dark : .light)),
      named: scheme == .dark ? "ciemny" : "jasny")
  }

  @Test(arguments: [ColorScheme.light, .dark])
  func listaPowiadomień(scheme: ColorScheme) {
    assertSnapshot(
      of: notifications().environment(\.colorScheme, scheme),
      as: .image(layout: .sizeThatFits, traits: .init(userInterfaceStyle: scheme == .dark ? .dark : .light)),
      named: scheme == .dark ? "ciemny" : "jasny")
  }
}

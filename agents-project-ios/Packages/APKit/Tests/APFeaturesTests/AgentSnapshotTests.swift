import APCore
import APDesign
import APSync
import SnapshotTesting
import SwiftUI
import Testing

@testable import APFeatures

/// Odpowiedź Agenta AI: karta kroków, tekst z odnośnikami i potwierdzenie usunięcia, jasno i ciemno.
@MainActor
@Suite(
  "Zrzuty rozmowy z Agentem AI",
  .snapshots(record: ProcessInfo.processInfo.environment["SNAPSHOT_RECORD"] == "1" ? .all : .missing))
struct AgentSnapshotTests {
  static let blocks: [AssistantBlock] = [
    .tool(AssistantToolStep(callId: "c1", tool: "search_tasks", status: .ok, summary: "4 wyniki")),
    .tool(
      AssistantToolStep(
        callId: "c2", tool: "get_task", status: .ok, summary: "WEB-12",
        object: AssistantObjectRef(type: "task", key: "WEB-12", title: "Formularz kontaktowy"))),
    .text("Najpilniejsze jest **#WEB-12**: termin mija dziś, a zadanie nie ma recenzenta.\n\n- przypisz recenzję do Piotra\n- przesuń #WEB-15"),
    .confirm(
      AssistantConfirmation(
        callId: "c3", tool: "delete_task", title: "Przenieść 2 zadania do kosza?",
        detail: "- #WEB-15 Stary baner\n- #WEB-16 Test formularza")),
  ]

  func reply() throws -> some View {
    let cache = try CacheStore.make(inMemory: true)
    let data = AppData.make(source: DemoMode.client(), cache: cache, cursorKey: "snapshot.agent", server: nil)
    return VStack(alignment: .leading, spacing: 16) {
      AgentReplyView(
        blocks: Self.blocks, working: false, deciding: false, awaiting: true, onDecide: { _ in }, onOpen: { _ in })
    }
    .padding(16)
    .frame(width: 390, height: 620, alignment: .top)
    .background(APColor.bg)
    .environment(data)
    .environment(Router())
  }

  @Test(arguments: [ColorScheme.light, .dark])
  func odpowiedź(scheme: ColorScheme) throws {
    assertSnapshot(
      of: try reply().environment(\.colorScheme, scheme),
      as: .image(layout: .fixed(width: 390, height: 620), traits: .init(userInterfaceStyle: scheme == .dark ? .dark : .light)),
      named: scheme == .dark ? "ciemny" : "jasny")
  }
}

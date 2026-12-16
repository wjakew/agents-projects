import APCore
import SnapshotTesting
import SwiftUI
import Testing

@testable import APFeatures

/// Płótno diagramu: każdy kształt, grupa, zadanie ze statusem, krawędzie z etykietą i stylem.
@MainActor
@Suite(
  "Zrzuty diagramu",
  .snapshots(record: ProcessInfo.processInfo.environment["SNAPSHOT_RECORD"] == "1" ? .all : .missing))
struct DiagramSnapshotTests {
  static let doc = DiagramDoc(
    nodes: [
      DiagramNode(id: "grp", label: "Backend", shape: .group, x: 380, y: 150, w: 420, h: 200),
      DiagramNode(id: "start", label: "Zgłoszenie", shape: .rounded, x: 0, y: 20),
      DiagramNode(id: "check", label: "Czy pilne?", shape: .diamond, x: 170, y: 0),
      DiagramNode(id: "task", shape: .task, x: 400, y: 0, link: .task("WEB-12")),
      DiagramNode(id: "api", label: "API", shape: .rect, parent: "grp", x: 400, y: 200),
      DiagramNode(id: "db", label: "Postgres", parent: "grp", x: 600, y: 190, link: nil).with(shape: .cylinder),
      DiagramNode(id: "note", label: "Sprawdzić limity", shape: .note, color: .yellow, x: 0, y: 200),
      DiagramNode(id: "user", label: "Klient", shape: .ellipse, color: .purple, x: 170, y: 220),
      DiagramNode(id: "txt", label: "Wersja 2", shape: .text, x: 0, y: 330),
    ],
    edges: [
      DiagramEdge(id: "e1", from: "start", to: "check"),
      DiagramEdge(id: "e2", from: "check", to: "task", label: "tak"),
      DiagramEdge(id: "e3", from: "api", to: "db", style: .dashed, arrow: .both),
      DiagramEdge(id: "e4", from: "user", to: "api", arrow: DiagramEdge.Arrow.none),
    ])

  func canvas(selected: DiagramSelection?) -> some View {
    DiagramCanvas(
      doc: Self.doc, refs: ["WEB-12": DiagramRef(type: "task", title: "Formularz kontaktowy", status: .inProgress)],
      selection: .constant(selected))
      .frame(width: 900, height: 520)
  }

  @Test(arguments: [ColorScheme.light, .dark])
  func płótno(scheme: ColorScheme) {
    assertSnapshot(
      of: canvas(selected: .node("check")).environment(\.colorScheme, scheme),
      as: .image(layout: .fixed(width: 900, height: 520), traits: .init(userInterfaceStyle: scheme == .dark ? .dark : .light)),
      named: scheme == .dark ? "ciemny" : "jasny")
  }
}

extension DiagramNode {
  fileprivate func with(shape: Shape) -> DiagramNode {
    var copy = self
    copy.shape = shape
    return copy
  }
}

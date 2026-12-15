import APCore
import SnapshotTesting
import SwiftUI
import Testing

@testable import APDesign

/// Zrzuty komponentów w jasnym i ciemnym motywie. Nowe wzorce: `SNAPSHOT_RECORD=1 scripts/test.sh`.
@MainActor
@Suite("Zrzuty komponentów", .snapshots(record: ProcessInfo.processInfo.environment["SNAPSHOT_RECORD"] == nil ? .missing : .all))
struct DesignSnapshotTests {
  func sample() -> some View {
    VStack(alignment: .leading, spacing: 12) {
      HStack(spacing: 6) { ForEach(TaskStatus.allCases, id: \.self) { StatusLozenge($0) } }
      HStack(spacing: 8) {
        ForEach(TaskPriority.allCases, id: \.self) { PriorityIcon($0) }
        Avatar(name: "Anna Nowak", colorHex: "#0c66e4")
        Avatar(agentNamed: "Hermes")
        TaskKey("WEB-12")
        LogoMark()
      }
      HStack(spacing: 6) { ForEach(LabelColor.allCases, id: \.self) { LabelChip($0.rawValue, color: $0) } }
      HStack(spacing: 10) { ForEach(APIcon.allCases.prefix(12), id: \.self) { Icon($0) } }
    }
    .padding(16)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .foregroundStyle(APColor.ink)
    .background(APColor.bg)
  }

  @Test(arguments: [ColorScheme.light, .dark])
  func komponenty(scheme: ColorScheme) {
    let view = sample().environment(\.colorScheme, scheme)
    assertSnapshot(
      of: view, as: .image(layout: .fixed(width: 560, height: 150), traits: .init(userInterfaceStyle: scheme == .dark ? .dark : .light)),
      named: scheme == .dark ? "ciemny" : "jasny")
  }

  @Test func wszystkieIkonyZWebu() {
    #expect(APIcon.allCases.count == 37)
    for icon in APIcon.allCases {
      #expect(!icon.shapes.isEmpty, "\(icon) bez kształtów")
      for shape in icon.shapes {
        let box = shape.path.boundingRect
        #expect(box.minX >= -0.5 && box.maxX <= 16.5 && box.minY >= -0.5 && box.maxY <= 16.5, "\(icon) poza siatką 16×16")
      }
    }
  }
}

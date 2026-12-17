import APCore
import APDesign
import SnapshotTesting
import SwiftUI
import Testing

@testable import APFeatures

/// Macierz uprawnień agenta: zestaw „Asystent” z usuwaniem notatek, komórki niedostępne jako „—”.
@MainActor
@Suite(
  "Zrzuty macierzy uprawnień agenta",
  .snapshots(record: ProcessInfo.processInfo.environment["SNAPSHOT_RECORD"] == "1" ? .all : .missing))
struct AgentPermissionsSnapshotTests {
  static var permissions: AgentPermissions {
    var p = AgentPermissions.assistant
    p.set(.notes, .delete, true)
    p.set(.diagrams, .read, false)
    return p
  }

  func matrix() -> some View {
    VStack(alignment: .leading, spacing: 12) {
      AgentPermissionPresetsBar(value: .constant(Self.permissions))
      AgentPermissionMatrix(value: .constant(Self.permissions))
    }
    .padding(16)
    .frame(width: 390, height: 420, alignment: .top)
    .background(APColor.bg)
  }

  @Test(arguments: [ColorScheme.light, .dark])
  func macierz(scheme: ColorScheme) {
    assertSnapshot(
      of: matrix().environment(\.colorScheme, scheme),
      as: .image(layout: .fixed(width: 390, height: 420), traits: .init(userInterfaceStyle: scheme == .dark ? .dark : .light)),
      named: scheme == .dark ? "ciemny" : "jasny")
  }
}

import APCore
import APDesign
import APSync
import SnapshotTesting
import SwiftUI
import Testing

@testable import APFeatures

/// Stany ekranu: klucz .p8, przekaźnik wydawcy i przekaźnik wybrany bez zapisanych danych.
enum PushScreenCase: String, CaseIterable, Sendable {
  case direct = "bezposrednio"
  case relay = "przekaznik"
  case relayMissing = "brak-przekaznika"

  var status: MobileAdminPushStatus {
    let day = Date(timeIntervalSince1970: 1_797_000_000)
    switch self {
    case .direct:
      return MobileAdminPushStatus(
        configured: true, keyId: "AB12CD34EF", teamId: "TEAM123456", bundleId: "pl.firma.agents", updatedAt: day,
        mode: .direct, active: true)
    case .relay:
      return MobileAdminPushStatus(
        configured: false, lastError: "RelayUnauthorized", mode: .relay, active: true,
        relay: MobileAdminPushRelayStatus(
          configured: true, url: "https://push.wydawca.pl", client: "Firma sp. z o.o.", updatedAt: day))
    case .relayMissing:
      return MobileAdminPushStatus(configured: true, mode: .relay, active: false)
    }
  }
}

/// Administracja → Powiadomienia push w obu drogach wysyłki (ADR-031): klucz .p8 i przekaźnik wydawcy.
@MainActor
@Suite(
  "Zrzuty ekranu powiadomień push",
  .snapshots(record: ProcessInfo.processInfo.environment["SNAPSHOT_RECORD"] == "1" ? .all : .missing))
struct MobileAdminPushSnapshotTests {
  func screen(_ status: MobileAdminPushStatus) throws -> some View {
    let cache = try CacheStore.make(inMemory: true)
    let data = AppData.make(source: DemoMode.client(), cache: cache, cursorKey: "snapshot.push", server: nil)
    return NavigationStack { MobileAdminPushView(status: status) }
      .environment(data)
      .environment(Router())
  }

  @Test(arguments: PushScreenCase.allCases)
  func droga(_ screenCase: PushScreenCase) throws {
    assertSnapshot(
      of: try screen(screenCase.status),
      as: .image(layout: .fixed(width: 390, height: 900), traits: .init(userInterfaceStyle: .light)),
      named: screenCase.rawValue)
  }
}

import APCore
import SnapshotTesting
import SwiftUI
import Testing
import UIKit

@testable import APFeatures

/// Kod QR klucza aplikacji generowany na telefonie: stały klucz, ten sam link co w webie (`buildConnectUri`),
/// odczyt z powrotem przez `Connection.parse` i czytnik kodów QR.
@MainActor
@Suite(
  "Kod QR klucza aplikacji",
  .snapshots(record: ProcessInfo.processInfo.environment["SNAPSHOT_RECORD"] == "1" ? .all : .missing))
struct AppKeyQRSnapshotTests {
  /// Link jak z `POST /mobile/admin/keys` (URLSearchParams koduje `:` i `/` w adresie serwera).
  static let created = AppKeyCreated(
    key: AppKey(id: "k1", name: "Zespół produktowy", prefix: "ap_app_Ab12"),
    secret: "ap_app_Ab12cD34eF56gH78iJ90kL12mN34oP56qR78sT90",
    connectUri:
      "agentsproject://connect?server=https%3A%2F%2Fprojekty.firma.pl&key=ap_app_Ab12cD34eF56gH78iJ90kL12mN34oP56qR78sT90"
  )

  @Test("Treść kodu to link połączenia, który aplikacja odczytuje")
  func treśćKodu() throws {
    let connection = try #require(Connection.parse(Self.created.connectUri))
    #expect(connection.server.absoluteString == "https://projekty.firma.pl")
    #expect(connection.appKey == Self.created.secret)
    #expect(Self.created.server == "https://projekty.firma.pl")
    // Link zbudowany w aplikacji (`Connection.uri`) też wraca do tych samych danych.
    #expect(Connection.parse(connection.uri.absoluteString) == connection)
  }

  @Test("Wygenerowany obraz QR czyta się z powrotem jako ten sam link")
  func odczytObrazu() async throws {
    let image = try #require(AppKeyQR.image(Self.created.connectUri, scale: 8))
    let png = try #require(image.pngData())
    let read = try await QRImageReader.read(png)
    #expect(read == Self.created.connectUri)
    #expect(Connection.parse(try #require(read))?.appKey == Self.created.secret)
    #expect(AppKeyQR.image("") == nil)
  }

  /// Obraz z aplikacji Pliki: kod odczytany z pliku na dysku, plik bez kodu daje nil.
  @Test func odczytPliku() async throws {
    let dir = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: dir) }

    let code = dir.appending(path: "kod.png")
    try #require(AppKeyQR.image(Self.created.connectUri, scale: 8)?.pngData()).write(to: code)
    #expect(try await QRImageReader.read(fileAt: code) == Self.created.connectUri)

    let blank = dir.appending(path: "pusty.png")
    let empty = UIGraphicsImageRenderer(size: CGSize(width: 64, height: 64)).pngData { ctx in
      UIColor.white.setFill()
      ctx.fill(CGRect(x: 0, y: 0, width: 64, height: 64))
    }
    try empty.write(to: blank)
    #expect(try await QRImageReader.read(fileAt: blank) == nil)
  }

  @Test(arguments: [ColorScheme.light, .dark])
  func karta(scheme: ColorScheme) {
    let view = AppKeyQRCard(payload: Self.created.connectUri, server: Self.created.server)
      .padding(20)
      .frame(width: 360)
      .background(Color(uiColor: .systemBackground))
      .environment(\.colorScheme, scheme)
    assertSnapshot(
      of: view,
      as: .image(
        layout: .fixed(width: 360, height: 420),
        traits: .init(userInterfaceStyle: scheme == .dark ? .dark : .light)),
      named: scheme == .dark ? "ciemny" : "jasny")
  }
}

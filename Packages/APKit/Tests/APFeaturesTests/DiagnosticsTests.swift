import APCore
import Foundation
import Testing

@testable import APFeatures

/// Diagnostyka MetricKit: zapis w telefonie (limit i wiek wpisów) i podsumowanie do skopiowania bez danych osobowych.
@Suite("Diagnostyka")
struct DiagnosticsTests {
  let log = DiagnosticsLog(url: FileManager.default.temporaryDirectory.appending(path: "diag-\(UUID().uuidString).json"))

  @Test func zapisIOdczyt() {
    let now = Date()
    log.append([DiagnosticEvent(kind: .crash, date: now, detail: "sygnał 11")], now: now)
    log.append([DiagnosticEvent(kind: .hang, date: now.addingTimeInterval(60), detail: "zawieszenie 2,0 s", seconds: 2)], now: now)
    let events = log.load()
    #expect(events.map(\.kind) == [.hang, .crash])
    log.clear()
    #expect(log.load().isEmpty)
  }

  @Test func starszeNiz30DniIPonadLimitZnikaja() {
    let now = Date()
    let old = DiagnosticEvent(kind: .crash, date: now.addingTimeInterval(-31 * 24 * 3600), detail: "stara")
    let many = (0..<120).map { DiagnosticEvent(kind: .hang, date: now.addingTimeInterval(-Double($0)), detail: "z\($0)") }
    log.append([old] + many, now: now)
    let events = log.load()
    #expect(events.count == DiagnosticsLog.limit)
    #expect(!events.contains { $0.detail == "stara" })
    #expect(events.first?.detail == "z0")
    log.clear()
  }

  @Test func podsumowanieBezDanychOsobowych() {
    let now = Date(timeIntervalSince1970: 1_800_000_000)
    let report = DiagnosticsReport(
      version: AppVersion(marketing: "1.0", build: "42"), system: "iOS 27.0", model: "iPhone17,2",
      serverName: "Projekty Firma", serverHost: "projekty.firma.pl", instanceId: "inst-1",
      events: [
        DiagnosticEvent(kind: .crash, date: now, detail: "wyjątek 1, sygnał 11"),
        DiagnosticEvent(kind: .launch, date: now, detail: "start", seconds: 1.2),
        DiagnosticEvent(kind: .launch, date: now, detail: "start", seconds: 1.6),
      ])
    let text = report.text
    #expect(text.hasPrefix("Agents Project 1.0 (42)\niOS 27.0 · iPhone17,2\nSerwer: Projekty Firma (projekty.firma.pl)"))
    #expect(text.contains("Awarie (30 dni): 1"))
    #expect(text.contains("Zawieszenia (30 dni): 0"))
    #expect(text.contains("Średni czas startu: 1,4 s"))
    #expect(text.contains("crash: wyjątek 1, sygnał 11"))
    // Starty są tylko w średniej, nie na liście zdarzeń.
    #expect(!text.contains("launch:"))
    #expect(!text.contains("@"))
  }
}

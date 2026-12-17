import APCore
import Foundation
import MetricKit
import OSLog

// Diagnostyka bez zewnętrznej analityki (faza I9): raporty MetricKit (awarie, zawieszenia, czas startu)
// zostają w telefonie. Użytkownik może skopiować podsumowanie z ekranu „Informacje”; nie ma w nim
// danych osobowych (imienia, e-maila, treści), tylko wersje, model, serwer i liczby.

/// Jedno zdarzenie z raportu MetricKit, zapisane w skrócie.
public struct DiagnosticEvent: Codable, Equatable, Sendable, Identifiable {
  public enum Kind: String, Codable, Sendable {
    case crash, hang, launch, exit
  }

  public var id = UUID()
  public var kind: Kind
  public var date: Date
  /// Krótki opis bez danych osobowych, np. „EXC_BAD_ACCESS (SIGSEGV)”, „zawieszenie 2,4 s”.
  public var detail: String
  /// Dla startu: średni czas do pierwszej klatki w sekundach; dla zawieszenia: czas w sekundach.
  public var seconds: Double?

  public init(kind: Kind, date: Date, detail: String, seconds: Double? = nil) {
    self.kind = kind
    self.date = date
    self.detail = detail
    self.seconds = seconds
  }
}

/// Zapis zdarzeń w pliku w katalogu aplikacji (ostatnie 30 dni, najwyżej 100 wpisów).
public struct DiagnosticsLog: Sendable {
  public let url: URL
  static let limit = 100
  static let maxAge: TimeInterval = 30 * 24 * 3600

  public init(url: URL = DiagnosticsLog.defaultURL) {
    self.url = url
  }

  public static var defaultURL: URL {
    let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
    return dir.appending(path: "diagnostics.json")
  }

  public func load() -> [DiagnosticEvent] {
    guard let data = try? Data(contentsOf: url) else { return [] }
    let decoder = JSONDecoder()
    decoder.dateDecodingStrategy = .iso8601
    return (try? decoder.decode([DiagnosticEvent].self, from: data)) ?? []
  }

  public func append(_ events: [DiagnosticEvent], now: Date = .now) {
    guard !events.isEmpty else { return }
    let kept = (load() + events)
      .filter { now.timeIntervalSince($0.date) < Self.maxAge }
      .sorted { $0.date > $1.date }
      .prefix(Self.limit)
    let encoder = JSONEncoder()
    encoder.dateEncodingStrategy = .iso8601
    guard let data = try? encoder.encode(Array(kept)) else { return }
    try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    try? data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
  }

  public func clear() {
    try? FileManager.default.removeItem(at: url)
  }
}

/// Podsumowanie diagnostyki do skopiowania (zgłoszenie błędu do administratora).
public struct DiagnosticsReport: Sendable {
  public var version: AppVersion
  public var system: String
  public var model: String
  public var serverName: String?
  public var serverHost: String?
  public var instanceId: String?
  public var events: [DiagnosticEvent]

  public init(
    version: AppVersion, system: String, model: String, serverName: String?, serverHost: String?,
    instanceId: String?, events: [DiagnosticEvent]
  ) {
    self.version = version
    self.system = system
    self.model = model
    self.serverName = serverName
    self.serverHost = serverHost
    self.instanceId = instanceId
    self.events = events
  }

  public var crashes: [DiagnosticEvent] { events.filter { $0.kind == .crash } }
  public var hangs: [DiagnosticEvent] { events.filter { $0.kind == .hang } }

  /// Średni czas startu z ostatnich raportów (sekundy), nil bez raportów.
  public var launchSeconds: Double? {
    let values = events.filter { $0.kind == .launch }.compactMap(\.seconds)
    return values.isEmpty ? nil : values.reduce(0, +) / Double(values.count)
  }

  public var text: String {
    var lines = [
      "Agents Project \(version.header)",
      "\(system) · \(model)",
    ]
    if let serverName, let serverHost {
      lines.append("Serwer: \(serverName) (\(serverHost))")
    }
    if let instanceId { lines.append("Instancja: \(instanceId)") }
    lines.append("Awarie (30 dni): \(crashes.count)")
    lines.append("Zawieszenia (30 dni): \(hangs.count)")
    if let launchSeconds { lines.append("Średni czas startu: \(Self.seconds(launchSeconds))") }
    let recent = events.filter { $0.kind != .launch }.prefix(10)
    if !recent.isEmpty {
      lines.append("")
      lines.append("Ostatnie zdarzenia:")
      for event in recent {
        lines.append("\(event.date.formatted(.iso8601)) \(event.kind.rawValue): \(event.detail)")
      }
    }
    return lines.joined(separator: "\n")
  }

  static func seconds(_ value: Double) -> String {
    value.formatted(.number.precision(.fractionLength(1)).locale(Locale(identifier: "pl_PL"))) + " s"
  }
}

/// Odbiorca raportów MetricKit. System dostarcza je raz na dobę (albo po awarii przy następnym starcie).
public final class DiagnosticsCollector: NSObject, MXMetricManagerSubscriber, @unchecked Sendable {
  public static let shared = DiagnosticsCollector()
  private let log = DiagnosticsLog()
  private let logger = Logger(subsystem: "pl.pakumi.agents-project", category: "diagnostics")

  public func start() {
    MXMetricManager.shared.add(self)
  }

  public func didReceive(_ payloads: [MXMetricPayload]) {
    let events = payloads.compactMap(Self.launchEvent)
    log.append(events)
    logger.info("MetricKit: \(payloads.count) raportów metryk")
  }

  public func didReceive(_ payloads: [MXDiagnosticPayload]) {
    let events = payloads.flatMap(Self.events)
    log.append(events)
    logger.info("MetricKit: \(events.count) zdarzeń diagnostycznych")
  }

  static func launchEvent(_ payload: MXMetricPayload) -> DiagnosticEvent? {
    guard let histogram = payload.applicationLaunchMetrics?.histogrammedTimeToFirstDraw else { return nil }
    var total = 0.0
    var count = 0
    for case let bucket as MXHistogramBucket<UnitDuration> in histogram.bucketEnumerator {
      let middle = (bucket.bucketStart.converted(to: .seconds).value + bucket.bucketEnd.converted(to: .seconds).value) / 2
      total += middle * Double(bucket.bucketCount)
      count += bucket.bucketCount
    }
    guard count > 0 else { return nil }
    let mean = total / Double(count)
    return DiagnosticEvent(
      kind: .launch, date: payload.timeStampEnd, detail: "start \(DiagnosticsReport.seconds(mean)), \(count) uruchomień",
      seconds: mean)
  }

  static func events(_ payload: MXDiagnosticPayload) -> [DiagnosticEvent] {
    var events: [DiagnosticEvent] = []
    for crash in payload.crashDiagnostics ?? [] {
      let type = crash.exceptionType.map { "wyjątek \($0)" }
      let signal = crash.signal.map { "sygnał \($0)" }
      let detail = [type, signal].compactMap(\.self).joined(separator: ", ")
      events.append(DiagnosticEvent(kind: .crash, date: payload.timeStampEnd, detail: detail.isEmpty ? "awaria" : detail))
    }
    for hang in payload.hangDiagnostics ?? [] {
      let seconds = hang.hangDuration.converted(to: .seconds).value
      events.append(
        DiagnosticEvent(
          kind: .hang, date: payload.timeStampEnd, detail: "zawieszenie \(DiagnosticsReport.seconds(seconds))", seconds: seconds))
    }
    return events
  }
}

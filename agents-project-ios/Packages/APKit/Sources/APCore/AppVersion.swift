import Foundation

/// Wersja aplikacji w formacie nagłówka `X-App-Version: 1.2.0 (57)` (docs/aplikacja-ios.md, sekcja 1).
public struct AppVersion: Sendable, Equatable {
  public let marketing: String
  public let build: String

  public init(marketing: String, build: String) {
    self.marketing = marketing
    self.build = build
  }

  /// Wersja z Info.plist aplikacji (`CFBundleShortVersionString`, `CFBundleVersion`).
  public static func current(bundle: Bundle = .main) -> AppVersion {
    AppVersion(
      marketing: bundle.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0.0.0",
      build: bundle.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "0")
  }

  public var header: String { "\(marketing) (\(build))" }

  /// Czy wersja `marketing` jest co najmniej `minimum` (porównanie liczbowe części: 1.10.0 > 1.9.2,
  /// brakujące części to zera). Nieczytelna wersja minimalna nie blokuje aplikacji.
  public func satisfies(minimum: String) -> Bool {
    func parts(_ text: String) -> [Int]? {
      let core = text.trimmingCharacters(in: .whitespaces).split(separator: "-").first.map(String.init) ?? ""
      let values = core.split(separator: ".", omittingEmptySubsequences: false).map { Int($0) }
      guard !values.isEmpty, values.allSatisfy({ $0 != nil }) else { return nil }
      return values.compactMap { $0 }
    }
    guard let required = parts(minimum) else { return true }
    let own = parts(marketing) ?? [0]
    for index in 0..<max(own.count, required.count) {
      let a = index < own.count ? own[index] : 0
      let b = index < required.count ? required[index] : 0
      if a != b { return a > b }
    }
    return true
  }
}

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
}

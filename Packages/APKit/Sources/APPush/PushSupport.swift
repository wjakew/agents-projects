public import APCore
public import Foundation
public import UserNotifications

/// Drobny stan wspólny aplikacji i rozszerzeń (grupa aplikacji), bez sekretów.
public enum SharedState {
  public static let appGroup = "group.pl.pakumi.agents-project"
  nonisolated(unsafe) static var defaults = UserDefaults(suiteName: appGroup) ?? .standard

  /// Różnica zegarów serwera i telefonu z ostatniego powitania (do `iat` w dowodzie DPoP rozszerzenia).
  public static var clockOffset: TimeInterval {
    get { defaults.double(forKey: "clockOffset") }
    set { defaults.set(newValue, forKey: "clockOffset") }
  }
}

/// Kategorie powiadomień (`aps.category`) i ich akcje na ekranie blokady.
public enum PushCategories {
  public enum Action: String, Sendable, CaseIterable {
    case accept = "AP_ACCEPT"
    case reject = "AP_REJECT"
    case reply = "AP_REPLY_TEXT"
    case read = "AP_MARK_READ"
  }

  /// Zaakceptuj i Odrzuć zmieniają dane: wymagają odblokowania telefonu. Odpowiedź i Przeczytane
  /// działają w tle bez otwierania aplikacji.
  public static var all: Set<UNNotificationCategory> {
    let accept = UNNotificationAction(
      identifier: Action.accept.rawValue, title: "Zaakceptuj", options: [.authenticationRequired],
      icon: UNNotificationActionIcon(systemImageName: "checkmark"))
    let reject = UNNotificationAction(
      identifier: Action.reject.rawValue, title: "Odrzuć", options: [.authenticationRequired, .destructive],
      icon: UNNotificationActionIcon(systemImageName: "xmark"))
    let read = UNNotificationAction(
      identifier: Action.read.rawValue, title: "Przeczytane", options: [],
      icon: UNNotificationActionIcon(systemImageName: "envelope.open"))
    let reply = UNTextInputNotificationAction(
      identifier: Action.reply.rawValue, title: "Odpowiedz", options: [],
      icon: UNNotificationActionIcon(systemImageName: "arrowshape.turn.up.left"),
      textInputButtonTitle: "Wyślij", textInputPlaceholder: "Odpowiedź")
    return [
      UNNotificationCategory(
        identifier: PushPayload.Category.proposal.rawValue, actions: [accept, reject, read], intentIdentifiers: []),
      UNNotificationCategory(
        identifier: PushPayload.Category.reply.rawValue, actions: [reply, read], intentIdentifiers: []),
      UNNotificationCategory(identifier: PushPayload.Category.read.rawValue, actions: [read], intentIdentifiers: []),
    ]
  }

  /// Akcja serwera dla odpowiedzi z powiadomienia; nil dla dotknięcia i odrzucenia powiadomienia.
  public static func action(identifier: String, text: String?) -> NotificationAction? {
    switch Action(rawValue: identifier) {
    case .accept: return .accept
    case .reject: return .reject
    case .read: return .read
    case .reply:
      let body = text?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
      return body.isEmpty ? nil : .reply(body)
    case nil: return nil
    }
  }
}

/// Środowisko APNs z profilu, którym podpisano aplikację: `aps-environment` w embedded.mobileprovision.
/// Bez profilu (App Store) to `production`; w symulatorze `sandbox`.
public enum APNsEnvironment {
  public static var current: PushEnvironment {
    #if targetEnvironment(simulator)
      return .sandbox
    #else
      guard let url = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision"),
        let data = try? Data(contentsOf: url)
      else { return .production }
      return from(profile: data)
    #endif
  }

  /// Wartość z profilu (podpisany kontener CMS z planem XML w środku).
  public static func from(profile data: Data) -> PushEnvironment {
    let text = String(decoding: data, as: UTF8.self)
    guard let key = text.range(of: "<key>aps-environment</key>"),
      let open = text.range(of: "<string>", range: key.upperBound..<text.endIndex),
      let close = text.range(of: "</string>", range: open.upperBound..<text.endIndex)
    else { return .production }
    return text[open.upperBound..<close.lowerBound] == "development" ? .sandbox : .production
  }
}

extension UNMutableNotificationContent {
  /// Prawdziwa treść z serwera zamiast tekstu ogólnego; ścieżka trafia do `userInfo` (dotknięcie otwiera obiekt).
  public func apply(_ content: PushContent) {
    title = content.title
    body = content.body
    var info = userInfo
    info[PushPayload.pathKey] = content.path
    userInfo = info
    if let key = content.objectKey { threadIdentifier = key }
  }
}

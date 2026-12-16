public import Foundation

// Powiadomienia push (faza I6, docs/aplikacja-ios.md, sekcja 8): stan urządzenia, treść dla rozszerzenia,
// akcje z ekranu blokady i payload APNs.

/// Środowisko APNs, w którym telefon dostał token (`sandbox` z Xcode, `production` z TestFlight i App Store).
public enum PushEnvironment: String, Sendable, Codable, Equatable {
  case sandbox, production
}

/// Godziny ciszy urządzenia w strefie telefonu: powiadomienia przychodzą bez dźwięku.
public struct QuietHours: Sendable, Hashable, Codable {
  /// Początek i koniec w formacie `GG:MM`; koniec przed początkiem = cisza przez północ.
  public var start: String
  public var end: String
  /// Strefa IANA, np. `Europe/Warsaw`.
  public var timeZone: String

  public init(start: String, end: String, timeZone: String = TimeZone.current.identifier) {
    self.start = start
    self.end = end
    self.timeZone = timeZone
  }

  /// `GG:MM` z godziny i minuty (np. 7 i 5 → `07:05`).
  public static func hhmm(hour: Int, minute: Int) -> String {
    String(format: "%02d:%02d", hour, minute)
  }

  /// Godzina i minuta z `GG:MM`; nil przy złym formacie.
  public static func parts(_ value: String) -> (hour: Int, minute: Int)? {
    let p = value.split(separator: ":")
    guard p.count == 2, let h = Int(p[0]), let m = Int(p[1]), (0..<24).contains(h), (0..<60).contains(m) else {
      return nil
    }
    return (h, m)
  }

  /// Czy `date` wypada w ciszy (ta sama reguła co `inQuietHours` na serwerze).
  public func contains(_ date: Date) -> Bool {
    guard start != end, let zone = TimeZone(identifier: timeZone) else { return false }
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = zone
    let c = calendar.dateComponents([.hour, .minute], from: date)
    let now = Self.hhmm(hour: c.hour ?? 0, minute: c.minute ?? 0)
    return start < end ? now >= start && now < end : now >= start || now < end
  }
}

/// Powiadomienia tego urządzenia (`MobileDevicePushDto`).
public struct DevicePush: Sendable, Hashable, Codable {
  /// Serwer ma token APNs tego telefonu.
  public var enabled: Bool
  public var environment: PushEnvironment?
  /// Typy wysyłane jako push; pusta lista = żadne.
  public var pushTypes: [NotificationKind]
  public var quietHours: QuietHours?

  public init(
    enabled: Bool = false, environment: PushEnvironment? = nil,
    pushTypes: [NotificationKind] = NotificationKind.allCases, quietHours: QuietHours? = nil
  ) {
    self.enabled = enabled
    self.environment = environment
    self.pushTypes = pushTypes
    self.quietHours = quietHours
  }
}

/// Urządzenie zalogowanej osoby (`MobileDeviceDto`); tu tylko pola potrzebne w ustawieniach.
public struct MobileDevice: Sendable, Hashable, Codable, Identifiable {
  public var id: String
  public var name: String
  public var current: Bool
  public var push: DevicePush
  public var model: String?
  public var osVersion: String?
  public var appVersion: String?
  /// App Attest przy logowaniu: `production`, `development` (build z Xcode) albo brak.
  public var attest: String?
  public var lastSeenAt: Date?
  public var createdAt: Date?

  public init(id: String, name: String, current: Bool = true, push: DevicePush = DevicePush()) {
    self.id = id
    self.name = name
    self.current = current
    self.push = push
  }
}

/// Treść powiadomienia dla Notification Service Extension (`GET /mobile/push/{pushId}`).
public struct PushContent: Sendable, Hashable, Codable {
  public var pushId: String
  public var notificationId: String
  public var type: String
  public var title: String
  public var body: String
  public var objectType: String
  public var objectKey: String?
  /// Ścieżka webu obiektu, np. `/tasks/WEB-142`.
  public var path: String

  public init(
    pushId: String, notificationId: String, type: String, title: String, body: String, objectType: String,
    objectKey: String?, path: String
  ) {
    self.pushId = pushId
    self.notificationId = notificationId
    self.type = type
    self.title = title
    self.body = body
    self.objectType = objectType
    self.objectKey = objectKey
    self.path = path
  }
}

/// Akcja z powiadomienia (`POST /mobile/notifications/{id}/actions`); każda oznacza je jako przeczytane.
public enum NotificationAction: Sendable, Hashable {
  case read
  case reply(String)
  case accept
  case reject

  var name: String {
    switch self {
    case .read: "read"
    case .reply: "reply"
    case .accept: "accept"
    case .reject: "reject"
    }
  }
}

extension NotificationAction: Encodable {
  enum CodingKeys: String, CodingKey { case action, body }

  public func encode(to encoder: any Encoder) throws {
    var c = encoder.container(keyedBy: CodingKeys.self)
    try c.encode(name, forKey: .action)
    if case .reply(let body) = self { try c.encode(body, forKey: .body) }
  }
}

extension NotificationKind {
  /// Nazwa typu w ustawieniach powiadomień (`NOTIFICATION_TYPE_NAMES` w webie).
  public var settingName: String {
    switch self {
    case .mention: "Wzmianka"
    case .assigned: "Przypisanie zadania"
    case .comment: "Komentarz pod moim obiektem"
    case .proposal: "Propozycja agenta do rozpatrzenia"
    case .proposalDecided: "Decyzja o mojej propozycji"
    }
  }
}

/// Dane z payloadu APNs, które aplikacja i rozszerzenie odczytują z `userInfo`.
public struct PushPayload: Sendable, Equatable {
  /// Kategorie `aps.category` (akcje na ekranie blokady).
  public enum Category: String, Sendable, CaseIterable {
    case proposal = "AP_PROPOSAL"
    case reply = "AP_REPLY"
    case read = "AP_READ"
  }

  public var pushId: String?
  public var notificationId: String?
  public var type: String?
  /// Ścieżka obiektu: w trybach `title` i `full` od serwera, w trybie prywatnym dopisana przez rozszerzenie.
  public var path: String?
  public var badge: Int?

  /// Klucz, pod którym rozszerzenie dopisuje ścieżkę w trybie prywatnym (ten sam co w payloadzie serwera).
  public static let pathKey = "path"

  public init(userInfo: [AnyHashable: Any]) {
    pushId = userInfo["pushId"] as? String
    notificationId = userInfo["notificationId"] as? String
    type = userInfo["type"] as? String
    path = (userInfo[Self.pathKey] as? String).flatMap { $0.isEmpty ? nil : $0 }
    badge = (userInfo["aps"] as? [String: Any])?["badge"] as? Int
  }

  /// Ekran do otwarcia po dotknięciu: obiekt ze ścieżki, inaczej lista powiadomień.
  public var route: Route {
    path.flatMap(Route.init(path:)) ?? .notifications
  }
}

extension Data {
  /// Token APNs w zapisie szesnastkowym (małe litery), jak oczekuje `PUT /mobile/devices/current/push`.
  public var hexToken: String { map { String(format: "%02x", $0) }.joined() }
}

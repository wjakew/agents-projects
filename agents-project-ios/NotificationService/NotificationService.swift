import APCore
import APPush
import Foundation
import OSLog
import UserNotifications

private let log = Logger(subsystem: "pl.pakumi.agents-project", category: "push-extension")

/// Notification Service Extension (docs/aplikacja-ios.md, sekcja 8). W trybie prywatnym Apple dostaje
/// tylko tekst ogólny; tu pobieramy prawdziwą treść z serwera kluczem aplikacji, tokenem i dowodem DPoP
/// z Keychain współdzielonego z aplikacją. Przy każdym błędzie zostaje tekst ogólny.
final class NotificationService: UNNotificationServiceExtension {
  private var delivery: Delivery?
  private var task: Task<Void, Never>?

  override func didReceive(
    _ request: UNNotificationRequest, withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void
  ) {
    guard let content = request.content.mutableCopy() as? UNMutableNotificationContent else {
      contentHandler(request.content)
      return
    }
    let delivery = Delivery(content: content, handler: contentHandler)
    self.delivery = delivery
    let payload = PushPayload(userInfo: content.userInfo)
    // Licznik nieprzeczytanych w widgetach od razu, niezależnie od pobrania treści.
    if let badge = content.badge?.intValue { WidgetBadge.apply(unread: badge) }
    task = Task {
      let outcome = await PushContentLoader.standard().load(payload)
      switch outcome {
      case .content(let pushed):
        delivery.update { $0.apply(pushed) }
        log.info("Treść pobrana")
      case .generic(let reason):
        // Tylko powód, nigdy treść ani identyfikatory.
        log.info("Tekst ogólny: \(String(describing: reason), privacy: .public)")
      }
      delivery.finish()
    }
  }

  /// System zaraz przerwie rozszerzenie: oddajemy to, co mamy (tekst ogólny albo już podmieniony).
  override func serviceExtensionTimeWillExpire() {
    task?.cancel()
    delivery?.finish()
  }
}

/// Treść i funkcja oddania powiadomienia; oddaje dokładnie raz, z dowolnego wątku.
private final class Delivery: @unchecked Sendable {
  private let lock = NSLock()
  private let content: UNMutableNotificationContent
  private var handler: ((UNNotificationContent) -> Void)?

  init(content: UNMutableNotificationContent, handler: @escaping (UNNotificationContent) -> Void) {
    self.content = content
    self.handler = handler
  }

  func update(_ change: (UNMutableNotificationContent) -> Void) {
    lock.withLock { if handler != nil { change(content) } }
  }

  func finish() {
    let deliver = lock.withLock { () -> ((UNNotificationContent) -> Void)? in
      defer { handler = nil }
      return handler
    }
    deliver?(content)
  }
}

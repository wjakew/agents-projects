public import Foundation
import Security
import Synchronization

/// Magazyn sekretów: Keychain w aplikacji, pamięć w testach.
public protocol SecureStorage: Sendable {
  func data(for account: String) throws -> Data?
  func set(_ data: Data, for account: String) throws
  func remove(_ account: String) throws
}

/// Sekrety w pamięci procesu (testy, podglądy).
public final class MemoryStorage: SecureStorage {
  private let items = Mutex<[String: Data]>([:])

  public init() {}

  public func data(for account: String) throws -> Data? { items.withLock { $0[account] } }

  public func set(_ data: Data, for account: String) throws { items.withLock { $0[account] = data } }

  public func remove(_ account: String) throws { _ = items.withLock { $0.removeValue(forKey: account) } }
}

/// Sekrety aplikacji w Keychain (klucz aplikacji, tokeny sesji). Dostępne po pierwszym odblokowaniu
/// urządzenia i tylko na nim (`AfterFirstUnlockThisDeviceOnly`), więc nie trafiają do kopii iCloud.
/// Wspólna grupa dostępu pozwala rozszerzeniom (powiadomienia, widżety) czytać tę samą sesję.
public struct Keychain: SecureStorage {
  /// Grupa współdzielona z rozszerzeniami; `nil` w testach (domyślna grupa procesu).
  public let accessGroup: String?
  public let service: String

  public init(service: String = "pl.pakumi.agents-project", accessGroup: String? = nil) {
    self.service = service
    self.accessGroup = accessGroup
  }

  public enum Failure: Error, Equatable {
    case status(OSStatus)
  }

  public func data(for account: String) throws -> Data? {
    var query = base(account)
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    var result: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess else { throw Failure.status(status) }
    return result as? Data
  }

  public func set(_ data: Data, for account: String) throws {
    let attributes: [String: Any] = [
      kSecValueData as String: data,
      kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
    ]
    let status = SecItemUpdate(base(account) as CFDictionary, attributes as CFDictionary)
    if status == errSecItemNotFound {
      let added = SecItemAdd(base(account).merging(attributes) { $1 } as CFDictionary, nil)
      guard added == errSecSuccess else { throw Failure.status(added) }
    } else if status != errSecSuccess {
      throw Failure.status(status)
    }
  }

  public func remove(_ account: String) throws {
    let status = SecItemDelete(base(account) as CFDictionary)
    guard status == errSecSuccess || status == errSecItemNotFound else { throw Failure.status(status) }
  }

  public func string(for account: String) throws -> String? {
    try data(for: account).map { String(decoding: $0, as: UTF8.self) }
  }

  public func set(_ string: String, for account: String) throws {
    try set(Data(string.utf8), for: account)
  }

  private func base(_ account: String) -> [String: Any] {
    var query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: account,
      kSecUseDataProtectionKeychain as String: true,
    ]
    if let accessGroup { query[kSecAttrAccessGroup as String] = accessGroup }
    return query
  }
}

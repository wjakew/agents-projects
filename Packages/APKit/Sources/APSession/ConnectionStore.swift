import APCore
import APSecurity
import Foundation

/// Zapamiętane połączenie z serwerem (adres i klucz aplikacji) w Keychain. Sesja użytkownika
/// (tokeny DPoP, odświeżanie) dochodzi w tym module przy logowaniu.
public struct ConnectionStore: Sendable {
  static let account = "connection"
  let keychain: Keychain

  public init(keychain: Keychain) {
    self.keychain = keychain
  }

  public func load() -> Connection? {
    guard let data = try? keychain.data(for: Self.account) else { return nil }
    return try? JSONDecoder().decode(Connection.self, from: data)
  }

  public func save(_ connection: Connection) throws {
    try keychain.set(JSONEncoder().encode(connection), for: Self.account)
  }

  public func clear() throws {
    try keychain.remove(Self.account)
  }
}

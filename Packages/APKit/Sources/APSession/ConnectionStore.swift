public import APCore
public import APNetworking
public import APSecurity
import Foundation

/// Serwer zapamiętany po powitaniu: identyfikator instancji (wykrycie podmiany serwera pod tym samym
/// adresem), nazwa i zasady (Face ID, przypięte certyfikaty, App Attest).
public struct ServerProfile: Sendable, Equatable, Codable {
  public var instanceId: String
  public var name: String
  public var policy: Policy
  public var pushAvailable: Bool
  public var attestAvailable: Bool

  public init(_ hello: ServerHandshake) {
    instanceId = hello.instanceId
    name = hello.name
    policy = hello.policy
    pushAvailable = hello.pushAvailable
    attestAvailable = hello.attestAvailable
  }
}

/// Zapamiętane połączenie z serwerem w Keychain: adres i klucz aplikacji, profil serwera, para tokenów.
public struct ConnectionStore: Sendable {
  enum Account {
    static let connection = "connection"
    static let profile = "server-profile"
    static let tokens = "session-tokens"
  }

  public let keychain: any SecureStorage

  public init(keychain: any SecureStorage) {
    self.keychain = keychain
  }

  public func load() -> Connection? { read(Connection.self, Account.connection) }

  public func save(_ connection: Connection) throws { try write(connection, Account.connection) }

  public func loadProfile() -> ServerProfile? { read(ServerProfile.self, Account.profile) }

  public func save(_ profile: ServerProfile) throws { try write(profile, Account.profile) }

  public func loadTokens() -> SessionTokens? { read(SessionTokens.self, Account.tokens) }

  public func save(_ tokens: SessionTokens) throws { try write(tokens, Account.tokens) }

  public func removeTokens() { try? keychain.remove(Account.tokens) }

  /// Zapomina serwer: połączenie, profil, tokeny i klucz urządzenia.
  public func clear() {
    for account in [Account.connection, Account.profile, Account.tokens, DeviceIdentity.account] {
      try? keychain.remove(account)
    }
  }

  private func read<T: Decodable>(_ type: T.Type, _ account: String) -> T? {
    guard let data = try? keychain.data(for: account) else { return nil }
    return try? JSONDecoder().decode(type, from: data)
  }

  private func write(_ value: some Encodable, _ account: String) throws {
    try keychain.set(JSONEncoder().encode(value), for: account)
  }
}

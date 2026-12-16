public import APCore
import Foundation

// Administracja użytkownikami (faza I7): konta, role, blokada, reset TOTP, zaproszenia.

public struct AdminUser: Sendable, Hashable, Codable, Identifiable {
  public enum Status: String, Sendable, Codable { case active, disabled }

  public var id: String
  public var email: String
  public var name: String
  public var role: Role
  public var avatarColor: String
  public var totpEnabled: Bool
  public var status: Status
  public var lastLoginAt: Date?
  public var createdAt: Date
  /// Hasło tymczasowe od administratora, jeszcze niezmienione.
  public var mustChangePassword: Bool

  public init(
    id: String, email: String, name: String, role: Role, avatarColor: String = "#6b778c", totpEnabled: Bool = true,
    status: Status = .active, lastLoginAt: Date? = nil, createdAt: Date = .now, mustChangePassword: Bool = false
  ) {
    self.id = id
    self.email = email
    self.name = name
    self.role = role
    self.avatarColor = avatarColor
    self.totpEnabled = totpEnabled
    self.status = status
    self.lastLoginAt = lastLoginAt
    self.createdAt = createdAt
    self.mustChangePassword = mustChangePassword
  }
}

public struct Invitation: Sendable, Hashable, Codable, Identifiable {
  public enum Status: String, Sendable, Codable { case pending, expired }

  public var id: String
  public var email: String
  public var role: Role
  public var status: Status
  public var invitedBy: String?
  public var expiresAt: Date
  public var createdAt: Date
}

/// Konto utworzone bez zaproszenia: hasło tymczasowe pokazane administratorowi raz.
public struct CreatedUser: Sendable, Hashable, Codable {
  public var user: AdminUser
  public var password: String
}

extension APIClient {
  public func users() async throws -> [AdminUser] {
    try json([AdminUser].self, try await send(.get, "/users").data)
  }

  public func invitations() async throws -> [Invitation] {
    try json([Invitation].self, try await send(.get, "/invitations").data)
  }

  /// Rola albo status (blokada); zmiana jednego pola na raz, jak w webie.
  @discardableResult
  public func updateUser(id: String, role: Role? = nil, status: AdminUser.Status? = nil) async throws -> AdminUser {
    struct Body: Encodable {
      let role: Role?
      let status: AdminUser.Status?
    }
    let body = try Self.encode(Body(role: role, status: status))
    return try json(AdminUser.self, try await send(.patch, "/users/\(Self.enc(id))", body: body).data)
  }

  public func createUser(email: String, name: String, role: Role) async throws -> CreatedUser {
    struct Body: Encodable {
      let email: String
      let name: String
      let role: Role
    }
    let body = try Self.encode(Body(email: email, name: name, role: role))
    return try json(CreatedUser.self, try await send(.post, "/users", body: body).data)
  }

  /// Unieważnia sekret TOTP, kody zapasowe i sesje osoby.
  public func resetTotp(userId: String) async throws {
    _ = try await send(.post, "/users/\(Self.enc(userId))/reset-totp")
  }

  @discardableResult
  public func invite(email: String, role: Role) async throws -> Invitation {
    struct Body: Encodable {
      let email: String
      let role: Role
    }
    let body = try Self.encode(Body(email: email, role: role))
    return try json(Invitation.self, try await send(.post, "/invitations", body: body).data)
  }

  public func resendInvitation(id: String) async throws {
    _ = try await send(.post, "/invitations/\(Self.enc(id))/resend")
  }

  public func revokeInvitation(id: String) async throws {
    _ = try await send(.post, "/invitations/\(Self.enc(id))/revoke")
  }
}

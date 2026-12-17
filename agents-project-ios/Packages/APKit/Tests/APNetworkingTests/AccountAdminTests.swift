import APCore
import Foundation
import Testing

@testable import APNetworking

private let userJSON = #"""
  {"id":"u2","email":"anna@firma.pl","name":"Anna Nowak","role":"member","avatarColor":"#0052cc","totpEnabled":true,
  "status":"active","lastLoginAt":null,"createdAt":"2026-12-01T10:00:00.000Z","mustChangePassword":false}
  """#
private let invitationJSON = #"""
  {"id":"i1","email":"jan@firma.pl","role":"viewer","status":"pending","invitedBy":"Kuba",
  "expiresAt":"2026-12-19T10:00:00.000Z","createdAt":"2026-12-16T10:00:00.000Z"}
  """#
private let meJSON = #"""
  {"id":"u1","email":"kuba@firma.pl","name":"Kuba","role":"admin","avatarColor":"#6b778c","notifyEmail":true,
  "emailTypes":[{"type":"mention","enabled":true,"locked":true},{"type":"comment","enabled":false,"locked":false}],
  "setup":null,"totpEnabled":true,"recoveryCodesLeft":7}
  """#
private let stepUpJSON = #"""
  {"type":"/problems/step-up-required","title":"Potwierdź kodem","status":401,"detail":"Ta operacja wymaga kodu z aplikacji."}
  """#

private func accountClient(_ authorizer: any RequestAuthorizer = FixedAuthorizer()) -> APIClient {
  let configuration = URLSessionConfiguration.ephemeral
  configuration.protocolClasses = [StubProtocol.self]
  return APIClient(
    connection: Connection(server: URL(string: "https://projekty.firma.pl")!, appKey: "ap_app_test"),
    session: URLSession(configuration: configuration), authorizer: authorizer)
}

private func accountBody(_ index: Int = 0) throws -> [String: Any] {
  try #require(JSONSerialization.jsonObject(with: StubProtocol.requests[index].body) as? [String: Any])
}

/// Zmiany administracyjne i wrażliwe zmiany konta z testu step-up (odpowiedź udana po potwierdzeniu).
private let sensitive: [(name: String, reply: String, run: @Sendable (APIClient) async throws -> Void)] = [
  ("rola", userJSON, { _ = try await $0.updateUser(id: "u2", role: .viewer) }),
  ("blokada", userJSON, { _ = try await $0.updateUser(id: "u2", status: .disabled) }),
  ("reset TOTP", "", { try await $0.resetTotp(userId: "u2") }),
  ("nowe konto", #"{"user":\#(userJSON),"password":"tymczasowe-1"}"#, {
    _ = try await $0.createUser(email: "anna@firma.pl", name: "Anna", role: .member)
  }),
  ("zaproszenie", invitationJSON, { _ = try await $0.invite(email: "jan@firma.pl", role: .viewer) }),
  ("ponowienie zaproszenia", "", { try await $0.resendInvitation(id: "i1") }),
  ("odwołanie zaproszenia", "", { try await $0.revokeInvitation(id: "i1") }),
  ("hasło", "", { try await $0.changePassword(current: "stare-haslo-12", new: "nowe-dlugie-haslo") }),
  ("kody zapasowe", #"{"codes":["a"]}"#, { _ = try await $0.regenerateRecoveryCodes(code: "123456") }),
  ("wylogowanie urządzenia", "", { try await $0.removeDevice(id: "d2") }),
]

extension WorkTests {
  @Test("Zmiana administracyjna bez kodu dostaje step-up, po kodzie przechodzi")
  func accountStepUpApproved() async throws {
    for op in sensitive {
      let authorizer = StubAuthorizer()
      StubProtocol.reset([.init(status: 401, json: stepUpJSON), .init(status: op.reply.isEmpty ? 204 : 200, json: op.reply)])
      try await op.run(accountClient(authorizer))
      #expect(await authorizer.stepUps == 1, "\(op.name)")
      #expect(StubProtocol.requests.count == 2, "\(op.name)")
      #expect(StubProtocol.requests[0].method == StubProtocol.requests[1].method)
      #expect(StubProtocol.requests[0].url == StubProtocol.requests[1].url)
    }
  }

  @Test("Bez kodu zmiana nie przechodzi")
  func accountStepUpDenied() async throws {
    for op in sensitive {
      let authorizer = StubAuthorizer()
      await authorizer.deny()
      StubProtocol.reset([.init(status: 401, json: stepUpJSON)])
      await #expect(throws: (any Error).self, "\(op.name)") { try await op.run(accountClient(authorizer)) }
      #expect(StubProtocol.requests.count == 1, "\(op.name)")
    }
  }

  @Test("Ustawienia konta i preferencje e-mail")
  func accountPreferences() async throws {
    StubProtocol.reset([.init(json: meJSON), .init(json: meJSON)])
    let api = accountClient()
    let s = try await api.accountSettings()
    #expect(s.notifyEmail && s.recoveryCodesLeft == 7)
    #expect(s.emailTypes == [.init(type: .mention, enabled: true, locked: true), .init(type: .comment, enabled: false)])
    try await api.updateEmailPreferences(emailTypes: [.comment])
    #expect(StubProtocol.requests[1].method == "PATCH")
    #expect(StubProtocol.requests[1].url.path() == "/api/v1/auth/me/preferences")
    #expect(try accountBody(1)["emailTypes"] as? [String] == ["comment"])
    #expect(try accountBody(1).keys.contains("notifyEmail") == false)
  }

  @Test("Hasło, kody zapasowe, wylogowanie wszędzie")
  func accountSecurityCalls() async throws {
    StubProtocol.reset([.init(status: 204, json: ""), .init(json: #"{"codes":["aaaa-bbbb","cccc-dddd"]}"#), .init(status: 204, json: "")])
    let api = accountClient()
    try await api.changePassword(current: "stare-haslo-12", new: "nowe-dlugie-haslo")
    #expect(try accountBody(0)["currentPassword"] as? String == "stare-haslo-12")
    #expect(try accountBody(0)["newPassword"] as? String == "nowe-dlugie-haslo")
    #expect(try await api.regenerateRecoveryCodes(code: "123456") == ["aaaa-bbbb", "cccc-dddd"])
    #expect(StubProtocol.requests[1].url.path() == "/api/v1/auth/totp/recovery-codes")
    try await api.logoutAll()
    #expect(StubProtocol.requests[2].method == "POST")
    #expect(StubProtocol.requests[2].url.path() == "/api/v1/auth/logout-all")
  }

  @Test("Usunięcie konta: hasło z kodem, kod zapasowy, konto pokazowe bez kodu")
  func accountDeletion() async throws {
    StubProtocol.reset([.init(status: 204, json: ""), .init(status: 204, json: ""), .init(status: 204, json: "")])
    let api = accountClient()
    try await api.deleteAccount(password: "haslo-123456", code: "123456")
    #expect(StubProtocol.requests[0].method == "POST")
    #expect(StubProtocol.requests[0].url.path() == "/api/v1/auth/account/delete")
    #expect(try accountBody(0) as NSDictionary == ["password": "haslo-123456", "code": "123456"])
    try await api.deleteAccount(password: "haslo-123456", recoveryCode: "abcde-fgh23")
    #expect(try accountBody(1) as NSDictionary == ["password": "haslo-123456", "recoveryCode": "abcde-fgh23"])
    try await api.deleteAccount(password: "haslo-123456")
    #expect(try accountBody(2) as NSDictionary == ["password": "haslo-123456"])

    let decoder = JSONDecoder()
    let demo = try decoder.decode(
      AccountSettings.self,
      from: Data(#"{"notifyEmail":true,"emailTypes":[],"totpEnabled":true,"recoveryCodesLeft":0,"demo":true}"#.utf8))
    #expect(!demo.deletionNeedsCode)
    let old = try decoder.decode(
      AccountSettings.self, from: Data(#"{"notifyEmail":true,"emailTypes":[],"totpEnabled":true,"recoveryCodesLeft":3}"#.utf8))
    #expect(old.deletionNeedsCode)
  }

  @Test("Użytkownicy: lista, zmiana roli, zaproszenia")
  func accountUsers() async throws {
    StubProtocol.reset([
      .init(json: "[\(userJSON)]"), .init(json: "[\(invitationJSON)]"), .init(json: userJSON),
      .init(status: 204, json: ""),
    ])
    let api = accountClient()
    let users = try await api.users()
    #expect(users.first?.status == .active && users.first?.lastLoginAt == nil)
    let invitations = try await api.invitations()
    #expect(invitations.first?.status == .pending && invitations.first?.invitedBy == "Kuba")
    try await api.updateUser(id: "u2", role: .viewer)
    #expect(StubProtocol.requests[2].method == "PATCH")
    #expect(StubProtocol.requests[2].url.path() == "/api/v1/users/u2")
    #expect(try accountBody(2) as NSDictionary == ["role": "viewer"] as NSDictionary)
    try await api.resendInvitation(id: "i1")
    #expect(StubProtocol.requests[3].url.path() == "/api/v1/invitations/i1/resend")
  }
}

@Suite("Reguły hasła jak w webie")
struct PasswordRulesTests {
  @Test func trywialne() {
    #expect(PasswordRules.isWeak("password1234"))
    #expect(PasswordRules.isWeak("aaaaaaaaaaaa"))
    #expect(PasswordRules.isWeak("abcdefghijklm"))
    #expect(PasswordRules.isWeak("zyxwvutsrqpo"))
    #expect(!PasswordRules.isWeak("koń-jedzie-wolno"))
  }

  @Test func siła() {
    #expect(PasswordRules.strength("krótkie") == 0)
    #expect(PasswordRules.strength("dlugiehaslo1") == 1)
    #expect(PasswordRules.strength("Dlugiehaslo1") == 2)
    #expect(PasswordRules.strength("kon jedzie wolno przez las") == 3)
  }
}

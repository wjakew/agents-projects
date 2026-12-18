import APCore
import Foundation
import Testing

@testable import APNetworking

private let keyJSON = #"""
  {"id":"8f0c2a4e-1111-4222-8333-944455556666","name":"Zespół produktowy","prefix":"ap_app_Ab12","status":"active",
   "expiresAt":null,"graceUntil":null,"revokedAt":null,"lastUsedAt":"2026-12-16T09:30:00.000Z","devices":3,
   "rotatedFromId":null,"createdBy":"Kuba Wawak","createdAt":"2026-12-01T10:00:00.000Z"}
  """#

private let createdJSON = #"""
  {"key":\#(keyJSON),"secret":"ap_app_Ab12SECRETSECRET",
   "connectUri":"agentsproject://connect?server=https%3A%2F%2Fprojekty.firma.pl&key=ap_app_Ab12SECRETSECRET"}
  """#

private let pushStatusJSON = #"""
  {"configured":true,"keyId":"ABCDE12345","teamId":"TEAM123456","bundleId":"pl.firma.agents",
   "updatedAt":"2026-12-10T10:00:00.000Z","lastTestAt":null,"lastTestOk":null,"lastError":"InvalidProviderToken"}
  """#

private let settingsJSON = #"""
  {"instanceId":"inst-1","name":"Agents Project","enabled":true,"minAppVersion":"1.0.0","idleDays":30,"maxDays":180,
   "requireBiometric":false,"requireAttest":false,"appId":"ABCDE12345.pl.firma.agents","pushContentMode":"private",
   "pinnedSpki":[],"push":\#(pushStatusJSON),"updatedAt":null}
  """#

private let deviceJSON = #"""
  [{"id":"d1","name":"iPhone Anny","model":"iPhone17,1","osVersion":"27.0","appVersion":"1.0.0",
    "push":{"enabled":true,"environment":"production","pushTypes":["mention"],"quietHours":null},
    "attest":"production","lastSeenAt":"2026-12-16T10:00:00.000Z","createdAt":"2026-12-01T10:00:00.000Z",
    "user":{"id":"u1","name":"Anna Nowak","email":"anna@firma.pl"},
    "appKey":{"id":"k1","name":"Zespół","prefix":"ap_app_Ab12"},"revokedAt":null,"lastIp":"10.0.0.2"}]
  """#

private func mobileAdminClient() -> APIClient {
  let configuration = URLSessionConfiguration.ephemeral
  configuration.protocolClasses = [StubProtocol.self]
  return APIClient(
    connection: Connection(server: URL(string: "https://projekty.firma.pl")!, appKey: "ap_app_test"),
    session: URLSession(configuration: configuration), authorizer: FixedAuthorizer())
}

private func mobileAdminBody(_ index: Int = 0) throws -> [String: Any] {
  try #require(JSONSerialization.jsonObject(with: StubProtocol.requests[index].body) as? [String: Any])
}

// W szeregowym zestawie WorkTests: atrapa StubProtocol jest wspólna dla wszystkich testów sieciowych.
extension WorkTests {
  @Test("Klucze aplikacji: lista z datami i statusem")
  func mobileAdminKeysList() async throws {
    StubProtocol.reset([.init(json: "[\(keyJSON)]")])
    let keys = try await mobileAdminClient().appKeys()
    #expect(StubProtocol.requests[0].method == "GET")
    #expect(StubProtocol.requests[0].url.path() == "/api/v1/mobile/admin/keys")
    let key = try #require(keys.first)
    #expect(key.status == .active && key.devices == 3 && key.expiresAt == nil)
    #expect(key.lastUsedAt != nil)
    #expect(key.statusNote == "bezterminowo")
  }

  @Test("Nowy klucz: nazwa przycięta, data wygaśnięcia w ISO 8601 albo null")
  func mobileAdminCreateKey() async throws {
    StubProtocol.reset([.init(json: createdJSON), .init(json: createdJSON)])
    let api = mobileAdminClient()
    let expires = Date(timeIntervalSince1970: 1_800_000_000)
    let created = try await api.createAppKey(name: "  Zespół produktowy ", expiresAt: expires)
    #expect(StubProtocol.requests[0].method == "POST")
    #expect(StubProtocol.requests[0].url.path() == "/api/v1/mobile/admin/keys")
    #expect(try mobileAdminBody(0)["name"] as? String == "Zespół produktowy")
    #expect(try mobileAdminBody(0)["expiresAt"] as? String == "2027-01-15T08:00:00.000Z")
    #expect(created.secret == "ap_app_Ab12SECRETSECRET")
    #expect(created.server == "https://projekty.firma.pl")
    #expect(Connection.parse(created.connectUri)?.appKey == created.secret)

    _ = try await api.createAppKey(name: "Bez terminu", expiresAt: nil)
    #expect(try mobileAdminBody(1)["expiresAt"] is NSNull)
  }

  @Test("Rotacja i odwołanie klucza")
  func mobileAdminRotateRevoke() async throws {
    StubProtocol.reset([.init(json: createdJSON), .init(json: keyJSON)])
    let api = mobileAdminClient()
    _ = try await api.rotateAppKey("k1", graceDays: 0)
    #expect(StubProtocol.requests[0].url.path() == "/api/v1/mobile/admin/keys/k1/rotate")
    #expect(try mobileAdminBody(0)["graceDays"] as? Int == 0)
    try await api.revokeAppKey("k1", revokeDevices: true)
    #expect(StubProtocol.requests[1].method == "POST")
    #expect(StubProtocol.requests[1].url.path() == "/api/v1/mobile/admin/keys/k1/revoke")
    #expect(try mobileAdminBody(1)["revokeDevices"] as? Bool == true)
  }

  @Test("Zasady: odczyt i zapis tylko zmienionych pól (appId null usuwa)")
  func mobileAdminSettingsDiff() async throws {
    StubProtocol.reset([.init(json: settingsJSON), .init(json: settingsJSON)])
    let api = mobileAdminClient()
    let settings = try await api.mobileAdminSettings()
    #expect(settings.push.lastError == "InvalidProviderToken")
    #expect(settings.push.errorHint?.contains("Key ID") == true)
    #expect(settings.pushContentMode == .private)

    var form = MobileAdminSettingsForm(settings)
    #expect(form.diff(from: settings).isEmpty)
    form.appId = "  "
    form.idleDays = "14"
    form.pinnedSpki = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=\n"
    #expect(form.validate().isEmpty)
    _ = try await api.updateMobileAdminSettings(form.diff(from: settings))
    #expect(StubProtocol.requests[1].method == "PATCH")
    #expect(StubProtocol.requests[1].url.path() == "/api/v1/mobile/admin/settings")
    let body = try mobileAdminBody(1)
    #expect(Set(body.keys) == ["appId", "idleDays", "pinnedSpki"])
    #expect(body["appId"] is NSNull)
    #expect(body["idleDays"] as? Int == 14)
    #expect(body["pinnedSpki"] as? [String] == ["AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="])
  }

  @Test("Push: serwer sprzed ADR-031 bez mode, active i relay działa jak klucz .p8")
  func mobileAdminPushLegacyStatus() async throws {
    StubProtocol.reset([.init(json: settingsJSON)])
    let push = try await mobileAdminClient().mobileAdminSettings().push
    #expect(push.mode == .direct && !push.viaRelay)
    #expect(push.active == push.configured)
    #expect(push.relay == MobileAdminPushRelayStatus())
  }

  @Test("Push: przekaźnik wydawcy, aktywny mimo braku klucza .p8")
  func mobileAdminPushRelayStatus() async throws {
    let relayJSON = #"""
      {"configured":false,"keyId":null,"teamId":null,"bundleId":null,"updatedAt":null,"lastTestAt":null,
       "lastTestOk":null,"lastError":"RelayUnauthorized","mode":"relay","active":true,
       "relay":{"configured":true,"url":"https://push.wydawca.pl","client":"Firma sp. z o.o.",
                "updatedAt":"2026-12-12T10:00:00.000Z"}}
      """#
    StubProtocol.reset([.init(json: relayJSON), .init(json: #"{"configured":true,"mode":"pager","active":null}"#)])
    let api = mobileAdminClient()
    let push = try await api.removeMobileAdminPushCredentials()
    #expect(push.viaRelay && push.active && !push.configured)
    #expect(push.relay.url == "https://push.wydawca.pl" && push.relay.client == "Firma sp. z o.o.")
    #expect(push.relay.updatedAt != nil)
    #expect(push.errorHint == "Przekaźnik odrzucił klucz: poproś wydawcę o nowy.")

    // Nieznana droga i brak `active` nie psują ekranu.
    let future = try await api.removeMobileAdminPushCredentials()
    #expect(future.mode == .direct && future.active)
  }

  @Test("Zasady: walidacja z polskimi komunikatami jak w schemacie")
  func mobileAdminSettingsValidation() throws {
    var form = MobileAdminSettingsForm(MobileAdminSettings(instanceId: "i", name: "Agents Project"))
    form.minAppVersion = "1.0"
    form.idleDays = "60"
    form.maxDays = "30"
    form.appId = "pl.firma"
    let errors = form.validate()
    #expect(errors["minAppVersion"] == "Wersja ma postać 1.2.3")
    #expect(errors["maxDays"] == "Limit sesji nie może być krótszy niż czas bezczynności")
    #expect(errors["appId"] == "Podaj Team ID i Bundle ID, np. ABCDE12345.pl.firma.agents")
  }

  @Test("Urządzenia: filtr statusu i zdalne wylogowanie")
  func mobileAdminDevices() async throws {
    StubProtocol.reset([.init(json: deviceJSON), .init(status: 204, json: "")])
    let api = mobileAdminClient()
    let devices = try await api.mobileAdminDevices(.revoked)
    #expect(StubProtocol.requests[0].url.path() == "/api/v1/mobile/admin/devices")
    #expect(StubProtocol.requests[0].url.query() == "status=revoked")
    let device = try #require(devices.first)
    #expect(device.user.email == "anna@firma.pl" && device.attest == .production && device.push.enabled)
    try await api.revokeMobileAdminDevice("d1")
    #expect(StubProtocol.requests[1].method == "POST")
    #expect(StubProtocol.requests[1].url.path() == "/api/v1/mobile/admin/devices/d1/revoke")
  }

  @Test("APNs: zapis znormalizowanych danych, usunięcie, Key ID z nazwy pliku")
  func mobileAdminPushCredentials() async throws {
    #expect(MobileAdminPushCredentials.keyId(fromFileName: "AuthKey_ab12CD34ef.p8") == "AB12CD34EF")
    #expect(MobileAdminPushCredentials.keyId(fromFileName: "klucz.p8") == nil)
    let input = MobileAdminPushCredentials(
      keyP8: "\n-----BEGIN PRIVATE KEY-----\nMIGT\n-----END PRIVATE KEY-----\n", keyId: "abcde12345 ",
      teamId: "team123456", bundleId: " pl.firma.agents")
    #expect(input.validate().isEmpty)
    #expect(MobileAdminPushCredentials(keyP8: "x", keyId: "1").validate()["keyId"] == "Key ID ma 10 znaków (litery i cyfry)")

    StubProtocol.reset([.init(json: pushStatusJSON), .init(json: #"{"configured":false}"#)])
    let api = mobileAdminClient()
    let status = try await api.saveMobileAdminPushCredentials(input)
    #expect(status.configured && status.keyId == "ABCDE12345")
    #expect(StubProtocol.requests[0].method == "PUT")
    #expect(StubProtocol.requests[0].url.path() == "/api/v1/mobile/admin/push-credentials")
    let body = try mobileAdminBody(0)
    #expect(body["keyId"] as? String == "ABCDE12345")
    #expect(body["teamId"] as? String == "TEAM123456")
    #expect(body["bundleId"] as? String == "pl.firma.agents")
    #expect((body["keyP8"] as? String)?.hasPrefix("-----BEGIN PRIVATE KEY-----") == true)

    let removed = try await api.removeMobileAdminPushCredentials()
    #expect(removed.configured == false)
    #expect(StubProtocol.requests[1].method == "DELETE")
  }

  @Test("Próbne powiadomienie z panelu: liczba urządzeń, które przyjęły")
  func mobileAdminTestPush() async throws {
    StubProtocol.reset([
      .init(
        json: #"""
          {"status":\#(pushStatusJSON),"devices":[{"id":"d1","name":"A","ok":true,"error":null},
           {"id":"d2","name":"B","ok":false,"error":"BadDeviceToken"}]}
          """#)
    ])
    #expect(try await mobileAdminClient().sendTestPush() == 1)
    #expect(StubProtocol.requests[0].url.path() == "/api/v1/mobile/admin/push-credentials/test")
  }
}

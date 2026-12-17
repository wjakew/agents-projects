import APCore
import Foundation
import Testing

@testable import APNetworking

private let deviceJSON = #"""
  {"id":"d1","name":"iPhone Kuby","model":"iPhone17,1","osVersion":"27.0","appVersion":"1.0.0","current":true,
  "push":{"enabled":true,"environment":"sandbox","pushTypes":["mention","proposal"],
  "quietHours":{"start":"22:00","end":"07:00","timeZone":"Europe/Warsaw"}},
  "attest":null,"lastSeenAt":"2026-12-16T10:00:00.000Z","createdAt":"2026-12-01T10:00:00.000Z"}
  """#

private func pushClient() -> APIClient {
  let configuration = URLSessionConfiguration.ephemeral
  configuration.protocolClasses = [StubProtocol.self]
  return APIClient(
    connection: Connection(server: URL(string: "https://projekty.firma.pl")!, appKey: "ap_app_test"),
    session: URLSession(configuration: configuration), authorizer: FixedAuthorizer())
}

private func pushBody(_ index: Int = 0) throws -> [String: Any] {
  try #require(JSONSerialization.jsonObject(with: StubProtocol.requests[index].body) as? [String: Any])
}

// W szeregowym zestawie WorkTests: atrapa StubProtocol jest wspólna dla wszystkich testów sieciowych.
extension WorkTests {
  @Test("Token APNs w hex ze środowiskiem")
  func pushRegister() async throws {
    StubProtocol.reset([.init(json: deviceJSON)])
    let token = Data([0xAB, 0x01, 0xFF]).hexToken
    #expect(token == "ab01ff")
    let device = try await pushClient().registerPush(token: token, environment: .sandbox)
    #expect(device.push.enabled)
    #expect(device.push.pushTypes == [.mention, .proposal])
    #expect(device.push.quietHours?.timeZone == "Europe/Warsaw")
    let request = StubProtocol.requests[0]
    #expect(request.method == "PUT")
    #expect(request.url.path() == "/api/v1/mobile/devices/current/push")
    #expect(try pushBody()["token"] as? String == "ab01ff")
    #expect(try pushBody()["environment"] as? String == "sandbox")
  }

  @Test("Wyłączenie: DELETE")
  func pushUnregister() async throws {
    StubProtocol.reset([.init(status: 204, json: "")])
    try await pushClient().unregisterPush()
    #expect(StubProtocol.requests[0].method == "DELETE")
    #expect(StubProtocol.requests[0].url.path() == "/api/v1/mobile/devices/current/push")
  }

  @Test("Preferencje: brak klucza nie zmienia, null wyłącza godziny ciszy")
  func pushPreferences() async throws {
    StubProtocol.reset([.init(json: deviceJSON), .init(json: deviceJSON), .init(json: deviceJSON)])
    let api = pushClient()
    try await api.updateDevicePreferences(pushTypes: [.mention])
    #expect(try pushBody(0)["pushTypes"] as? [String] == ["mention"])
    #expect(try pushBody(0).keys.contains("quietHours") == false)

    try await api.updateDevicePreferences(quietHours: .some(nil))
    #expect(try pushBody(1)["quietHours"] is NSNull)
    #expect(try pushBody(1).keys.contains("pushTypes") == false)

    try await api.updateDevicePreferences(quietHours: QuietHours(start: "22:30", end: "06:45", timeZone: "Europe/Warsaw"))
    let quiet = try #require(try pushBody(2)["quietHours"] as? [String: String])
    #expect(quiet == ["start": "22:30", "end": "06:45", "timeZone": "Europe/Warsaw"])
    #expect(StubProtocol.requests[2].method == "PATCH")
  }

  @Test("Akcje z ekranu blokady")
  func pushActions() async throws {
    StubProtocol.reset(Array(repeating: .init(status: 204, json: ""), count: 4))
    let api = pushClient()
    try await api.perform(.read, notification: "n1")
    try await api.perform(.reply("Już patrzę"), notification: "n1")
    try await api.perform(.accept, notification: "n1")
    try await api.perform(.reject, notification: "n1")
    #expect(StubProtocol.requests[0].url.path() == "/api/v1/mobile/notifications/n1/actions")
    #expect(try pushBody(0).count == 1 && pushBody(0)["action"] as? String == "read")
    #expect(try pushBody(1)["action"] as? String == "reply" && pushBody(1)["body"] as? String == "Już patrzę")
    #expect(try pushBody(2)["action"] as? String == "accept")
    #expect(try pushBody(3)["action"] as? String == "reject")
  }

  @Test("Bieżące urządzenie z listy")
  func pushCurrentDevice() async throws {
    let other = deviceJSON.replacingOccurrences(of: #""current":true"#, with: #""current":false"#)
      .replacingOccurrences(of: #""id":"d1""#, with: #""id":"d0""#)
    StubProtocol.reset([.init(json: "[\(other),\(deviceJSON)]")])
    #expect(try await pushClient().currentDevice()?.id == "d1")
  }
}

@Suite("Godziny ciszy")
struct QuietHoursTests {
  @Test("Przez północ i w ciągu dnia, w strefie telefonu")
  func contains() {
    let warsaw = { (h: Int, m: Int) -> Date in
      var c = DateComponents(year: 2026, month: 12, day: 16, hour: h, minute: m)
      c.timeZone = TimeZone(identifier: "Europe/Warsaw")
      return Calendar(identifier: .gregorian).date(from: c)!
    }
    let night = QuietHours(start: "22:00", end: "07:00", timeZone: "Europe/Warsaw")
    #expect(night.contains(warsaw(23, 30)))
    #expect(night.contains(warsaw(6, 59)))
    #expect(!night.contains(warsaw(7, 0)))
    #expect(!night.contains(warsaw(12, 0)))
    let lunch = QuietHours(start: "12:00", end: "13:00", timeZone: "Europe/Warsaw")
    #expect(lunch.contains(warsaw(12, 30)))
    #expect(!lunch.contains(warsaw(13, 0)))
    #expect(QuietHours.hhmm(hour: 7, minute: 5) == "07:05")
    #expect(QuietHours.parts("07:05")! == (7, 5))
    #expect(QuietHours.parts("25:00") == nil)
  }
}

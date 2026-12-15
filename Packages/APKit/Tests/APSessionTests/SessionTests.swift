import APCore
import APNetworking
import APSecurity
import Foundation
import Testing

@testable import APSession

/// Licznik odświeżeń z kontrolowaną odpowiedzią serwera.
actor FakeServer {
  var refreshes: [String] = []
  var failWith: APIProblem?
  var delay: Duration = .milliseconds(50)

  func refresh(_ token: String) async throws -> SessionTokens {
    refreshes.append(token)
    try await Task.sleep(for: delay)
    if let failWith { throw failWith }
    return pair(refreshes.count, accessValid: 900)
  }

  func fail(with problem: APIProblem?) { failWith = problem }
}

/// Para tokenów numer `n`; access token ważny `accessValid` sekund od teraz.
func pair(_ n: Int, accessValid: TimeInterval) -> SessionTokens {
  SessionTokens(
    accessToken: "ap_mat_\(n)", accessExpiresAt: Date().addingTimeInterval(accessValid),
    refreshToken: "ap_mrt_\(n)", refreshExpiresAt: Date().addingTimeInterval(86_400), deviceId: "d", deviceName: "iPhone")
}

let sessionExpired = APIProblem(
  type: "/problems/session-expired", title: "Sesja wygasła", status: 401, detail: "Sesja wygasła. Zaloguj się ponownie.")

/// Sesja z kluczem urządzenia i parą tokenów numer 0 w pamięci.
func makeSession(server: FakeServer, accessValid: TimeInterval, events: EventLog = EventLog()) async throws
  -> (Session, ConnectionStore)
{
  let store = ConnectionStore(keychain: MemoryStorage())
  let identity = DeviceIdentity(keychain: store.keychain)
  try identity.newKey()
  let session = Session(
    store: store, identity: identity, refresher: { try await server.refresh($0) },
    events: { await events.append($0) })
  try await session.begin(pair(0, accessValid: accessValid))
  return (session, store)
}

actor EventLog {
  var events: [SessionEvent] = []
  func append(_ event: SessionEvent) { events.append(event) }
}

@Suite("Sesja urządzenia")
struct SessionTests {
  @Test func pięćdziesiątŻądańJednoOdświeżenie() async throws {
    let server = FakeServer()
    let (session, _) = try await makeSession(server: server, accessValid: 10)  // wygasa w ciągu 30 s
    let url = URL(string: "https://projekty.firma.pl/api/v1/tasks")!
    let tokens = try await withThrowingTaskGroup(of: String?.self) { group in
      for _ in 0..<50 {
        group.addTask { try await session.credentials(method: "GET", url: url).accessToken }
      }
      return try await group.reduce(into: Set<String?>()) { $0.insert($1) }
    }
    #expect(await server.refreshes == ["ap_mrt_0"])
    #expect(tokens == ["ap_mat_1"])
  }

  @Test func odrzuconyTokenOdświeżaRazDlaWszystkich() async throws {
    let server = FakeServer()
    let (session, store) = try await makeSession(server: server, accessValid: 900)
    try await withThrowingTaskGroup(of: Void.self) { group in
      for _ in 0..<50 { group.addTask { try await session.tokenRejected("ap_mat_0") } }
      try await group.waitForAll()
    }
    #expect(await server.refreshes == ["ap_mrt_0"])
    // Nowa para jest w magazynie (zapis przed użyciem).
    #expect(store.loadTokens()?.refreshToken == "ap_mrt_1")
    // Spóźnione odrzucenie starego tokenu nie odświeża drugi raz.
    try await session.tokenRejected("ap_mat_0")
    #expect(await server.refreshes.count == 1)
  }

  @Test func dowódZawieraAthDlaTokenu() async throws {
    let (session, _) = try await makeSession(server: FakeServer(), accessValid: 900)
    let credentials = try await session.credentials(
      method: "GET", url: URL(string: "https://projekty.firma.pl/api/v1/tasks")!)
    #expect(credentials.accessToken == "ap_mat_0")
    let claims = try #require(credentials.dpop?.split(separator: ".").dropFirst().first)
    let json = try #require(Base64URL.decode(String(claims)))
    let object = try #require(try JSONSerialization.jsonObject(with: json) as? [String: Any])
    #expect(object["ath"] as? String == DPoP.ath("ap_mat_0"))
  }

  @Test func wygasłaSesjaKończySięIUsuwaKlucz() async throws {
    let server = FakeServer()
    await server.fail(with: sessionExpired)
    let events = EventLog()
    let (session, store) = try await makeSession(server: server, accessValid: 900, events: events)
    await #expect(throws: APIProblem.self) { try await session.tokenRejected("ap_mat_0") }
    #expect(await session.isSignedIn == false)
    #expect(store.loadTokens() == nil)
    #expect(DeviceIdentity(keychain: store.keychain).key == nil)
    #expect(await events.events == [.ended(message: "Sesja wygasła. Zaloguj się ponownie.")])
  }

  @Test func ponowienieW30sCzytaNowąParęZMagazynu() async throws {
    let server = FakeServer()
    await server.fail(with: sessionExpired)
    let (session, store) = try await makeSession(server: server, accessValid: 900)
    // Inna próba zdążyła zapisać nową parę, zanim ta dostała odmowę.
    try store.save(pair(7, accessValid: 900))
    try await session.tokenRejected("ap_mat_0")
    #expect(await session.current?.accessToken == "ap_mat_7")
    #expect(await session.isSignedIn)
  }

  @Test func błądSieciNieKończySesji() async throws {
    let server = FakeServer()
    await server.fail(with: APIProblem.unexpected(status: 503))
    let (session, _) = try await makeSession(server: server, accessValid: 900)
    await #expect(throws: APIProblem.self) { try await session.tokenRejected("ap_mat_0") }
    #expect(await session.isSignedIn)
  }

  @Test func bezSesjiTylkoDowód() async throws {
    let store = ConnectionStore(keychain: MemoryStorage())
    let identity = DeviceIdentity(keychain: store.keychain)
    try identity.newKey()
    let session = Session(store: store, identity: identity, refresher: { _ in throw sessionExpired })
    let credentials = try await session.credentials(
      method: "POST", url: URL(string: "https://projekty.firma.pl/api/v1/mobile/auth/login")!)
    #expect(credentials.accessToken == nil)
    #expect(credentials.dpop != nil)
  }

  @Test func przesunięcieZegaraWIat() throws {
    let identity = DeviceIdentity(keychain: MemoryStorage(), now: { Date(timeIntervalSince1970: 1_000) })
    try identity.newKey()
    identity.clockOffset = 120
    let proof = try #require(try identity.proof(method: "GET", url: URL(string: "https://a.pl/api/v1/x")!))
    let json = try #require(Base64URL.decode(String(proof.split(separator: ".")[1])))
    let object = try #require(try JSONSerialization.jsonObject(with: json) as? [String: Any])
    #expect(object["iat"] as? Int == 1_120)
  }
}

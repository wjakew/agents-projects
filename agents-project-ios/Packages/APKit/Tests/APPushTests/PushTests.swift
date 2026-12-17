import APCore
import APNetworking
import APSecurity
import APSession
import Foundation
import Synchronization
import Testing
import UserNotifications

@testable import APPush

/// Atrapa serwera dla rozszerzenia: odpowiedź albo cisza (przekroczony czas).
final class PushStub: URLProtocol, @unchecked Sendable {
  struct Reply: Sendable {
    var status = 200
    var json = "{}"
    /// Serwer nie odpowiada: test sprawdza limit czasu.
    var hang = false
  }

  static let state = Mutex<(requests: [URLRequest], reply: Reply)>(([], Reply()))
  static func reset(_ reply: Reply) { state.withLock { $0 = ([], reply) } }
  static var requests: [URLRequest] { state.withLock { $0.requests } }

  override class func canInit(with request: URLRequest) -> Bool { true }
  override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

  override func startLoading() {
    let reply = Self.state.withLock { s in
      s.requests.append(request)
      return s.reply
    }
    if reply.hang { return }
    let response = HTTPURLResponse(
      url: request.url!, statusCode: reply.status, httpVersion: "HTTP/1.1",
      headerFields: ["Content-Type": reply.status >= 400 ? "application/problem+json" : "application/json"])!
    client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
    client?.urlProtocol(self, didLoad: Data(reply.json.utf8))
    client?.urlProtocolDidFinishLoading(self)
  }

  override func stopLoading() {}
}

private let contentJSON = #"""
  {"pushId":"p1","notificationId":"0b7c2f1e-0000-4000-8000-000000000001","type":"mention","title":"Anna wspomniała o Tobie",
  "body":"Zerkniesz na WEB-12?","objectType":"task","objectKey":"WEB-12","path":"/tasks/WEB-12","createdAt":"2026-12-16T10:00:00.000Z"}
  """#

private let now = Date(timeIntervalSince1970: 1_800_000_000)

/// Telefon po zalogowaniu: połączenie, tokeny i klucz urządzenia w (atrapie) Keychain.
private func signedInStore(mode: String = "private", accessValidFor: TimeInterval = 600) throws -> ConnectionStore {
  let store = ConnectionStore(keychain: MemoryStorage())
  try store.save(Connection(server: URL(string: "https://projekty.firma.pl")!, appKey: "ap_app_test"))
  try store.save(
    ServerProfile(ServerHandshake(instanceId: "i1", name: "Firma", policy: Policy(pushContentMode: mode))))
  try store.save(
    SessionTokens(
      accessToken: "ap_mat_x", accessExpiresAt: now.addingTimeInterval(accessValidFor), refreshToken: "ap_mrt_x",
      refreshExpiresAt: now.addingTimeInterval(86_400), deviceId: "d1", deviceName: "iPhone"))
  try DeviceIdentity(keychain: store.keychain).newKey()
  return store
}

private func loader(_ store: ConnectionStore, timeout: Duration = .seconds(5)) -> PushContentLoader {
  let configuration = URLSessionConfiguration.ephemeral
  configuration.protocolClasses = [PushStub.self]
  return PushContentLoader(
    store: store, session: URLSession(configuration: configuration), timeout: timeout, now: { now })
}

private let privatePayload = PushPayload(userInfo: [
  "aps": ["alert": ["title": "Firma", "body": "Nowe powiadomienie"], "badge": 3, "category": "AP_REPLY"],
  "pushId": "p1", "notificationId": "0b7c2f1e-0000-4000-8000-000000000001", "type": "mention",
])

@Suite("Rozszerzenie powiadomień", .serialized)
struct PushContentLoaderTests {
  @Test("200: treść z serwera z kluczem aplikacji, tokenem i dowodem DPoP")
  func content() async throws {
    PushStub.reset(.init(json: contentJSON))
    let outcome = await loader(try signedInStore()).load(privatePayload)
    guard case .content(let content) = outcome else { Issue.record("\(outcome)"); return }
    #expect(content.title == "Anna wspomniała o Tobie")
    #expect(content.path == "/tasks/WEB-12")
    let request = try #require(PushStub.requests.first)
    #expect(PushStub.requests.count == 1)
    #expect(request.url?.path() == "/api/v1/mobile/push/p1")
    #expect(request.value(forHTTPHeaderField: "X-App-Key") == "ap_app_test")
    #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer ap_mat_x")
    #expect(request.value(forHTTPHeaderField: "DPoP")?.split(separator: ".").count == 3)
  }

  @Test("401: tekst ogólny, bez odświeżania i bez ponowienia")
  func unauthorized() async throws {
    PushStub.reset(.init(status: 401, json: #"{"type":"/problems/session-expired","title":"Sesja wygasła","status":401}"#))
    let store = try signedInStore()
    #expect(await loader(store).load(privatePayload) == .generic(.unauthorized))
    #expect(PushStub.requests.count == 1)
    // Refresh token nietknięty: odświeży go aplikacja.
    #expect(store.loadTokens()?.refreshToken == "ap_mrt_x")
  }

  @Test("404: powiadomienie starsze niż 24 h albo obiekt niedostępny")
  func gone() async throws {
    PushStub.reset(.init(status: 404, json: #"{"type":"about:blank","title":"Nie znaleziono","status":404}"#))
    #expect(await loader(try signedInStore()).load(privatePayload) == .generic(.gone))
  }

  @Test("Przekroczony czas: tekst ogólny")
  func timeout() async throws {
    PushStub.reset(.init(hang: true))
    let outcome = await loader(try signedInStore(), timeout: .milliseconds(200)).load(privatePayload)
    #expect(outcome == .generic(.timedOut))
  }

  @Test("Bez zapytań: tryb z treścią w payloadzie, brak pushId, wylogowany telefon, wygasły token")
  func skipped() async throws {
    PushStub.reset(.init(json: contentJSON))
    #expect(await loader(try signedInStore(mode: "full")).load(privatePayload) == .generic(.notNeeded))
    #expect(await loader(try signedInStore()).load(PushPayload(userInfo: [:])) == .generic(.noPushId))
    #expect(await loader(ConnectionStore(keychain: MemoryStorage())).load(privatePayload) == .generic(.signedOut))
    #expect(await loader(try signedInStore(accessValidFor: -1)).load(privatePayload) == .generic(.tokenExpired))
    #expect(PushStub.requests.isEmpty)
  }
}

@Suite("Payload powiadomień")
struct PushPayloadTests {
  @Test("Tryb prywatny: bez ścieżki dotknięcie otwiera listę powiadomień")
  func privateMode() {
    #expect(privatePayload.pushId == "p1")
    #expect(privatePayload.badge == 3)
    #expect(privatePayload.path == nil)
    #expect(privatePayload.route == .notifications)
  }

  @Test("Tryby title i full: ścieżka z payloadu otwiera obiekt")
  func titleMode() {
    let task = PushPayload(userInfo: [
      "aps": ["alert": ["title": "Firma", "body": "Wzmianka · WEB-12"], "badge": 1],
      "pushId": "p2", "notificationId": "n2", "type": "mention", "path": "/tasks/WEB-12",
    ])
    #expect(task.route == .task("WEB-12"))
    let proposal = PushPayload(userInfo: ["pushId": "p3", "notificationId": "n3", "path": "/proposals"])
    #expect(proposal.route == .proposals)
  }

  @Test("Rozszerzenie podmienia treść, dopisuje ścieżkę i wątek")
  func apply() {
    let content = UNMutableNotificationContent()
    content.title = "Firma"
    content.body = "Nowe powiadomienie"
    content.userInfo = ["pushId": "p1", "notificationId": "n1"]
    content.apply(
      PushContent(
        pushId: "p1", notificationId: "n1", type: "mention", title: "Anna wspomniała o Tobie", body: "Zerkniesz?",
        objectType: "task", objectKey: "WEB-12", path: "/tasks/WEB-12"))
    #expect(content.title == "Anna wspomniała o Tobie")
    #expect(content.body == "Zerkniesz?")
    #expect(content.threadIdentifier == "WEB-12")
    #expect(PushPayload(userInfo: content.userInfo).route == .task("WEB-12"))
    #expect(PushPayload(userInfo: content.userInfo).notificationId == "n1")
  }
}

@Suite("Kategorie i akcje")
struct PushCategoryTests {
  @Test("Trzy kategorie serwera; akceptacja i odrzucenie wymagają odblokowania")
  func categories() throws {
    let all = PushCategories.all
    #expect(Set(all.map(\.identifier)) == ["AP_PROPOSAL", "AP_REPLY", "AP_READ"])
    let proposal = try #require(all.first { $0.identifier == "AP_PROPOSAL" })
    #expect(proposal.actions.map(\.title) == ["Zaakceptuj", "Odrzuć", "Przeczytane"])
    #expect(proposal.actions.prefix(2).allSatisfy { $0.options.contains(.authenticationRequired) })
    #expect(!proposal.actions[2].options.contains(.authenticationRequired))
    let reply = try #require(all.first { $0.identifier == "AP_REPLY" })
    #expect(reply.actions.first is UNTextInputNotificationAction)
  }

  @Test("Akcje z powiadomienia na akcje serwera")
  func actions() {
    #expect(PushCategories.action(identifier: "AP_ACCEPT", text: nil) == .accept)
    #expect(PushCategories.action(identifier: "AP_REJECT", text: nil) == .reject)
    #expect(PushCategories.action(identifier: "AP_MARK_READ", text: nil) == .read)
    #expect(PushCategories.action(identifier: "AP_REPLY_TEXT", text: "  Już patrzę \n") == .reply("Już patrzę"))
    #expect(PushCategories.action(identifier: "AP_REPLY_TEXT", text: "   ") == nil)
    #expect(PushCategories.action(identifier: UNNotificationDefaultActionIdentifier, text: nil) == nil)
  }

  @Test("Środowisko APNs z profilu aplikacji")
  func environment() {
    let profile = { (value: String) in
      Data("garbage<plist><dict><key>aps-environment</key>\n\t<string>\(value)</string></dict>".utf8)
    }
    #expect(APNsEnvironment.from(profile: profile("development")) == .sandbox)
    #expect(APNsEnvironment.from(profile: profile("production")) == .production)
    #expect(APNsEnvironment.from(profile: Data("bez uprawnienia".utf8)) == .production)
  }
}

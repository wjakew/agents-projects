import APCore
import Foundation
import Synchronization
import Testing

@testable import APNetworking

/// Atrapa serwera w URLSession: zapisuje żądania i odpowiada kolejnymi gotowymi odpowiedziami.
final class StubProtocol: URLProtocol, @unchecked Sendable {
  struct Recorded: Sendable {
    let method: String
    let url: URL
    let headers: [String: String]
    let body: Data
  }

  struct Reply: Sendable {
    var status = 200
    var json = "{}"
    var headers: [String: String] = [:]
  }

  static let state = Mutex<(requests: [Recorded], replies: [Reply])>(([], []))

  static func reset(_ replies: [Reply]) { state.withLock { $0 = ([], replies) } }
  static var requests: [Recorded] { state.withLock { $0.requests } }

  override class func canInit(with request: URLRequest) -> Bool { true }
  override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

  override func startLoading() {
    var body = request.httpBody ?? Data()
    if let stream = request.httpBodyStream {
      stream.open()
      var buffer = [UInt8](repeating: 0, count: 65_536)
      // `read` czeka na dane; 0 to koniec strumienia (hasBytesAvailable bywa chwilowo false).
      while true {
        let n = stream.read(&buffer, maxLength: buffer.count)
        if n <= 0 { break }
        body.append(buffer, count: n)
      }
      stream.close()
    }
    let recorded = Recorded(
      method: request.httpMethod ?? "", url: request.url!,
      headers: (request.allHTTPHeaderFields ?? [:]), body: body)
    let reply = Self.state.withLock { s in
      s.requests.append(recorded)
      return s.replies.isEmpty ? Reply() : s.replies.removeFirst()
    }
    let response = HTTPURLResponse(
      url: request.url!, statusCode: reply.status, httpVersion: "HTTP/1.1",
      headerFields: ["Content-Type": reply.status >= 400 ? "application/problem+json" : "application/json"]
        .merging(reply.headers) { $1 })!
    client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
    client?.urlProtocol(self, didLoad: Data(reply.json.utf8))
    client?.urlProtocolDidFinishLoading(self)
  }

  override func stopLoading() {}
}

struct FixedAuthorizer: RequestAuthorizer {
  func credentials(method: String, url: URL) async throws -> RequestCredentials {
    RequestCredentials(accessToken: "ap_mat_x", dpop: "proof-\(method)-\(url.path())")
  }
}

private func client() -> APIClient {
  let configuration = URLSessionConfiguration.ephemeral
  configuration.protocolClasses = [StubProtocol.self]
  return APIClient(
    connection: Connection(server: URL(string: "https://projekty.firma.pl")!, appKey: "ap_app_test"),
    session: URLSession(configuration: configuration), authorizer: FixedAuthorizer())
}

private let detailJSON = #"""
  {"id":"1","key":"WEB-1","title":"A","status":"todo","priority":"medium","createdAt":"2026-12-01T10:00:00.000Z","updatedAt":"2026-12-01T10:00:00.000Z","description":"","projectLeadId":null,"attachments":[],"subtaskList":[],"pendingProposals":0}
  """#

private func json(_ data: Data) -> [String: Any] {
  (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
}

/// Żądania przechodzą przez atrapę wspólnego stanu: testy w tym zestawie po kolei.
@Suite("Zapisy zadań i projektów", .serialized)
struct WorkTests {
  @Test func zmianaPólWysyłaNullINagłówkiSesji() async throws {
    StubProtocol.reset([StubProtocol.Reply(json: detailJSON)])
    let result = try await client().updateTask("WEB-1", [.assignee(nil), .dueDate(nil), .status(.done), .position(1536)])
    #expect(result.value?.task.key == "WEB-1")
    let request = try #require(StubProtocol.requests.first)
    #expect(request.method == "PATCH")
    #expect(request.url.absoluteString == "https://projekty.firma.pl/api/v1/tasks/WEB-1")
    #expect(request.headers["Authorization"] == "Bearer ap_mat_x")
    #expect(request.headers["DPoP"] == "proof-PATCH-/api/v1/tasks/WEB-1")
    #expect(request.headers["X-App-Key"] == "ap_app_test")
    #expect(request.headers["Idempotency-Key"] != nil)
    let body = json(request.body)
    #expect(body["assigneeId"] is NSNull)
    #expect(body["dueDate"] is NSNull)
    #expect(body["status"] as? String == "done")
    #expect(body["position"] as? Double == 1536)
  }

  @Test func propozycjaZamiastZapisu() async throws {
    StubProtocol.reset([
      StubProtocol.Reply(
        status: 202, json: #"{"proposed":true,"changeRequest":{},"message":"Zmiana czeka na akceptację"}"#)
    ])
    let result = try await client().updateTask("WEB-1", [.title("Nowy")])
    guard case .proposed(let message) = result else {
      Issue.record("oczekiwano propozycji")
      return
    }
    #expect(message == "Zmiana czeka na akceptację")
  }

  @Test func błądSerweraJakoProblem() async throws {
    StubProtocol.reset([
      StubProtocol.Reply(
        status: 403, json: #"{"type":"about:blank","title":"Brak uprawnień","status":403,"detail":"Tylko lider projektu"}"#)
    ])
    await #expect {
      try await client().deleteTask("WEB-1")
    } throws: { error in
      (error as? APIProblem)?.message == "Tylko lider projektu"
    }
  }

  @Test func filtrWZapytaniu() async throws {
    StubProtocol.reset([StubProtocol.Reply(json: "[]")])
    _ = try await client().tasks(TaskFilter(project: "WEB", assignee: "me", q: "logo strony"))
    let url = try #require(StubProtocol.requests.first?.url)
    #expect(url.path() == "/api/v1/tasks")
    let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
    #expect(items.map(\.name) == ["assignee", "project", "q"])
    #expect(items.first { $0.name == "q" }?.value == "logo strony")
  }

  @Test func wysłaniePlikuMultipart() async throws {
    StubProtocol.reset([
      StubProtocol.Reply(
        status: 201,
        json: #"{"id":"f","fileName":"skan.pdf","mime":"application/pdf","size":3,"isImage":false,"url":"/api/v1/attachments/f","createdAt":"2026-12-01T10:00:00Z"}"#
      )
    ])
    let progress = Mutex<[Double]>([])
    let file = Upload(fileName: "skan \"1\".pdf", mime: "application/pdf", data: Data(repeating: 7, count: 200_000))
    let saved = try await client().upload(file, ownerType: "task", ownerKey: "WEB-1") { value in
      progress.withLock { $0.append(value) }
    }
    #expect(saved.fileName == "skan.pdf")
    let request = try #require(StubProtocol.requests.first)
    let type = try #require(request.headers["Content-Type"])
    #expect(type.hasPrefix("multipart/form-data; boundary=ap-"))
    let text = String(decoding: request.body.prefix(400), as: UTF8.self)
    #expect(text.contains("name=\"ownerType\"\r\n\r\ntask"))
    #expect(text.contains("name=\"ownerKey\"\r\n\r\nWEB-1"))
    #expect(text.contains("filename=\"skan '1'.pdf\""))
    #expect(request.body.count > 200_000)
    #expect(progress.withLock { $0.last } == 1)
  }

  @Test func plikPonadLimitNieJestWysyłany() async throws {
    StubProtocol.reset([])
    let big = Upload(fileName: "duży.bin", mime: "application/octet-stream", data: Data(count: Upload.maxBytes + 1))
    await #expect(throws: APIProblem.self) {
      try await client().upload(big, ownerType: "task", ownerKey: "WEB-1")
    }
    #expect(StubProtocol.requests.isEmpty)
  }

  @Test func kluczZadaniaWŚcieżceJestKodowany() async throws {
    StubProtocol.reset([StubProtocol.Reply(json: "[]")])
    _ = try await client().comments(task: "WEB-1/../x")
    #expect(StubProtocol.requests.first?.url.path(percentEncoded: true) == "/api/v1/tasks/WEB-1%2F..%2Fx/comments")
  }
}

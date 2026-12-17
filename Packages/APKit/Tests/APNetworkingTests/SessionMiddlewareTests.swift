import APCore
import Foundation
import HTTPTypes
import OpenAPIRuntime
import Testing

@testable import APNetworking

/// Autoryzacja z licznikami: token numer `generation`, zgoda na step-up według `approveStepUp`.
actor StubAuthorizer: RequestAuthorizer {
  var generation = 0
  var rejected: [String] = []
  var stepUps = 0
  var observed: [APIProblem.Kind] = []
  var approveStepUp = true

  func credentials(method: String, url: URL) async throws -> RequestCredentials {
    RequestCredentials(accessToken: "ap_mat_\(generation)", dpop: "proof-\(method)-\(url.absoluteString)")
  }

  func tokenRejected(_ accessToken: String) async throws {
    rejected.append(accessToken)
    generation += 1
  }

  func confirmStepUp() async -> Bool {
    stepUps += 1
    return approveStepUp
  }

  func observe(_ problem: APIProblem) async { observed.append(problem.kind) }

  func deny() { approveStepUp = false }
}

/// Następny krok, który rzuca kolejne problemy, a potem odpowiada 200.
actor Failing {
  var problems: [APIProblem]
  var requests: [HTTPRequest] = []

  init(_ problems: [APIProblem]) { self.problems = problems }

  func next(_ request: HTTPRequest) throws -> (HTTPResponse, HTTPBody?) {
    requests.append(request)
    if !problems.isEmpty { throw problems.removeFirst() }
    return (HTTPResponse(status: .ok), nil)
  }
}

private func problem(_ type: String, _ status: Int) -> APIProblem {
  APIProblem(type: "/problems/\(type)", title: type, status: status)
}

private func send(_ authorizer: StubAuthorizer, _ failing: Failing, method: HTTPRequest.Method = .get)
  async throws -> HTTPResponse
{
  let middleware = SessionMiddleware(authorizer: authorizer)
  let request = HTTPRequest(method: method, scheme: nil, authority: nil, path: "/tasks?project=AP")
  return try await middleware.intercept(request, body: nil, baseURL: base, operationID: "listTasks") { r, _, _ in
    try await failing.next(r)
  }.0
}

@Suite("Pośrednik sesji")
struct SessionMiddlewareTests {
  @Test func tokenIDowódWNagłówkach() async throws {
    let failing = Failing([])
    _ = try await send(StubAuthorizer(), failing)
    let sent = try #require(await failing.requests.first)
    #expect(sent.headerFields[.authorization] == "Bearer ap_mat_0")
    #expect(sent.headerFields[.dpop] == "proof-GET-https://projekty.firma.pl/api/v1/tasks?project=AP")
  }

  @Test func poWygaśnięciuOdświeżaIPonawiaRaz() async throws {
    let authorizer = StubAuthorizer()
    let failing = Failing([problem("session-expired", 401)])
    let response = try await send(authorizer, failing)
    #expect(response.status == .ok)
    #expect(await authorizer.rejected == ["ap_mat_0"])
    #expect(await failing.requests.map { $0.headerFields[.authorization] } == ["Bearer ap_mat_0", "Bearer ap_mat_1"])
  }

  @Test func drugieWygaśnięcieNieZapętla() async throws {
    let authorizer = StubAuthorizer()
    let failing = Failing([problem("session-expired", 401), problem("session-expired", 401)])
    await #expect(throws: APIProblem.self) { try await send(authorizer, failing) }
    #expect(await failing.requests.count == 2)
  }

  @Test func stepUpPytaOKodIPonawia() async throws {
    let authorizer = StubAuthorizer()
    let failing = Failing([problem("step-up-required", 401)])
    let response = try await send(authorizer, failing, method: .delete)
    #expect(response.status == .ok)
    #expect(await authorizer.stepUps == 1)
    #expect(await failing.requests.count == 2)
  }

  @Test func anulowanyStepUpZwracaBłąd() async throws {
    let authorizer = StubAuthorizer()
    await authorizer.deny()
    let failing = Failing([problem("step-up-required", 401)])
    await #expect(throws: APIProblem.self) { try await send(authorizer, failing, method: .delete) }
    #expect(await failing.requests.count == 1)
  }

  @Test func błędyCałejAplikacjiTrafiająDoSesji() async throws {
    let authorizer = StubAuthorizer()
    await #expect(throws: APIProblem.self) { try await send(authorizer, Failing([problem("app-key-invalid", 401)])) }
    await #expect(throws: APIProblem.self) { try await send(authorizer, Failing([problem("not-found", 404)])) }
    #expect(await authorizer.observed == [.appKeyInvalid])
  }
}

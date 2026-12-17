import APCore
import Foundation
import HTTPTypes
import OpenAPIRuntime
import Testing

@testable import APNetworking

/// Następny krok łańcucha: zapisuje żądania i zwraca przygotowane odpowiedzi po kolei.
actor Recorder {
  var requests: [HTTPRequest] = []
  var responses: [(HTTPResponse, HTTPBody?)]

  init(_ responses: [(HTTPResponse, HTTPBody?)]) { self.responses = responses }

  func next(_ request: HTTPRequest) -> (HTTPResponse, HTTPBody?) {
    requests.append(request)
    return responses.count > 1 ? responses.removeFirst() : responses[0]
  }
}

let base = URL(string: "https://projekty.firma.pl/api/v1")!

func run(
  _ middleware: some ClientMiddleware, _ request: HTTPRequest, body: HTTPBody? = nil, recorder: Recorder
) async throws -> (HTTPResponse, HTTPBody?) {
  try await middleware.intercept(request, body: body, baseURL: base, operationID: "test") { request, _, _ in
    await recorder.next(request)
  }
}

func problemBody(_ json: String) -> HTTPBody { HTTPBody(json) }

@Suite("Pośredniki klienta")
struct MiddlewareTests {
  @Test func nagłówkiAplikacjiWKażdymŻądaniu() async throws {
    let recorder = Recorder([(HTTPResponse(status: .ok), nil)])
    let middleware = AppHeadersMiddleware(
      appKey: { "ap_app_abc" }, version: AppVersion(marketing: "1.2.0", build: "57"))
    _ = try await run(middleware, HTTPRequest(method: .get, scheme: nil, authority: nil, path: "/tasks"), recorder: recorder)
    let sent = try #require(await recorder.requests.first)
    #expect(sent.headerFields[.appKey] == "ap_app_abc")
    #expect(sent.headerFields[.appVersion] == "1.2.0 (57)")
    #expect(sent.headerFields[.acceptLanguage] == "pl")
  }

  @Test func kluczIdempotencjiTylkoWZapisach() async throws {
    let recorder = Recorder([(HTTPResponse(status: .ok), nil)])
    let middleware = IdempotencyMiddleware(makeKey: { "klucz-1" })
    _ = try await run(middleware, HTTPRequest(method: .get, scheme: nil, authority: nil, path: "/tasks"), recorder: recorder)
    _ = try await run(middleware, HTTPRequest(method: .post, scheme: nil, authority: nil, path: "/tasks"), recorder: recorder)
    var own = HTTPRequest(method: .patch, scheme: nil, authority: nil, path: "/tasks/1")
    own.headerFields[.idempotencyKey] = "własny"
    _ = try await run(middleware, own, recorder: recorder)
    let keys = await recorder.requests.map { $0.headerFields[.idempotencyKey] }
    #expect(keys == [nil, "klucz-1", "własny"])
  }

  @Test func problemJsonStajeSięWyjątkiem() async throws {
    var response = HTTPResponse(status: .tooManyRequests)
    response.headerFields[.retryAfter] = "30"
    let recorder = Recorder([
      (response, problemBody(#"{"type":"about:blank","title":"Za dużo żądań","status":429,"detail":"Spróbuj za 30 s"}"#))
    ])
    await #expect {
      _ = try await run(
        ProblemMiddleware(), HTTPRequest(method: .get, scheme: nil, authority: nil, path: "/tasks"), recorder: recorder)
    } throws: { error in
      let problem = APIProblem.from(error)
      return problem?.kind == .rateLimited && problem?.retryAfter == 30 && problem?.message == "Spróbuj za 30 s"
    }
  }

  @Test func błądBezTreściDajeKomunikatZastępczy() async throws {
    let recorder = Recorder([(HTTPResponse(status: .badGateway), HTTPBody("<html>"))])
    await #expect {
      _ = try await run(
        ProblemMiddleware(), HTTPRequest(method: .get, scheme: nil, authority: nil, path: "/tasks"), recorder: recorder)
    } throws: { APIProblem.from($0) == .unexpected(status: 502) }
  }

  @Test func ponawiaPo429ZgodnieZRetryAfter() async throws {
    var limited = HTTPResponse(status: .tooManyRequests)
    limited.headerFields[.retryAfter] = "2"
    let recorder = Recorder([(limited, nil), (limited, nil), (HTTPResponse(status: .ok), nil)])
    let waits = Waits()
    let middleware = RetryMiddleware(sleep: { await waits.add($0) })
    let (response, _) = try await run(
      middleware, HTTPRequest(method: .post, scheme: nil, authority: nil, path: "/tasks"), body: HTTPBody("{}"),
      recorder: recorder)
    #expect(response.status == .ok)
    #expect(await recorder.requests.count == 3)
    #expect(await waits.values == [2, 2])
  }

  @Test func nieCzekaDłużejNiżLimit() async throws {
    var limited = HTTPResponse(status: .tooManyRequests)
    limited.headerFields[.retryAfter] = "120"
    let recorder = Recorder([(limited, nil)])
    let (response, _) = try await run(
      RetryMiddleware(sleep: { _ in Issue.record("nie powinno czekać") }),
      HTTPRequest(method: .get, scheme: nil, authority: nil, path: "/tasks"), recorder: recorder)
    #expect(response.status == .tooManyRequests)
    #expect(await recorder.requests.count == 1)
  }
}

actor Waits {
  var values: [TimeInterval] = []
  func add(_ value: TimeInterval) { values.append(value) }
}

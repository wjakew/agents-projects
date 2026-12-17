import APCore
import Foundation
import Testing

@testable import APNetworking

private func client() -> APIClient {
  let configuration = URLSessionConfiguration.ephemeral
  configuration.protocolClasses = [StubProtocol.self]
  return APIClient(
    connection: Connection(server: URL(string: "https://projekty.firma.pl")!, appKey: "ap_app_test"),
    session: URLSession(configuration: configuration), authorizer: FixedAuthorizer())
}

private let proposalJSON = #"""
  {"id":"cr-1","agent":{"id":"a","name":"Hermes","avatarColor":"#000","kind":"agent"},"action":"update","objectType":"task",
   "objectKey":"WEB-1","project":null,"summary":"Status","changes":[],"status":"rejected","stale":false,"decidedBy":null,
   "decidedAt":"2026-12-16T10:00:00.000Z","reason":"Nie teraz","resultKey":null,"createdAt":"2026-12-16T09:00:00.000Z"}
  """#

private func body(_ data: Data) -> [String: Any] {
  (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
}

private func query(_ url: URL) -> [String: String] {
  Dictionary(
    (URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []).map { ($0.name, $0.value ?? "") },
    uniquingKeysWith: { a, _ in a })
}

/// Atrapa serwera jest wspólna z testami zapisów (`StubProtocol`), więc oba zestawy idą po kolei.
extension WorkTests {
  @Test func listaPropozycjiWedługStatusu() async throws {
    StubProtocol.reset([StubProtocol.Reply(json: "[\(proposalJSON)]")])
    let list = try await client().proposals(.rejected)
    #expect(list.first?.reason == "Nie teraz")
    let url = try #require(StubProtocol.requests.first?.url)
    #expect(url.path() == "/api/v1/proposals")
    #expect(query(url) == ["status": "rejected"])
  }

  @Test func odrzuceniePomijaPustyPowód() async throws {
    StubProtocol.reset([StubProtocol.Reply(json: proposalJSON), StubProtocol.Reply(json: proposalJSON)])
    let api = client()
    try await api.rejectProposal("cr-1", reason: "   ")
    try await api.rejectProposal("cr-1", reason: " Zła kolumna ")
    let requests = StubProtocol.requests
    #expect(requests[0].method == "POST")
    #expect(requests[0].url.path() == "/api/v1/proposals/cr-1/reject")
    #expect(body(requests[0].body).isEmpty)
    #expect(body(requests[1].body)["reason"] as? String == "Zła kolumna")
  }

  @Test func akceptacjaZwracaRozpatrzonąPropozycję() async throws {
    StubProtocol.reset([StubProtocol.Reply(json: proposalJSON)])
    let updated = try await client().acceptProposal("cr-1")
    #expect(updated.status == .rejected)
    #expect(StubProtocol.requests.first?.url.path() == "/api/v1/proposals/cr-1/accept")
    #expect(StubProtocol.requests.first?.headers["Idempotency-Key"] != nil)
  }

  @Test func podglądDiagramuWMotywie() async throws {
    StubProtocol.reset([
      StubProtocol.Reply(
        json: #"{"svg":"<svg/>","changes":{},"summary":"dodano 1 węzeł","baseVersion":2,"currentVersion":2,"error":null}"#)
    ])
    let preview = try await client().proposalPreview("cr-1", dark: true)
    #expect(preview.summary == "dodano 1 węzeł")
    #expect(query(try #require(StubProtocol.requests.first?.url)) == ["theme": "dark"])
  }

  @Test func aktywnośćStronamiWstecz() async throws {
    StubProtocol.reset([StubProtocol.Reply(json: #"{"items":[],"nextCursor":0}"#)])
    _ = try await client().activity(before: 120, actor: .agents, project: "WEB", limit: 50)
    let url = try #require(StubProtocol.requests.first?.url)
    #expect(url.path() == "/api/v1/events")
    #expect(query(url) == ["before": "120", "actor": "agents", "project": "WEB", "limit": "50"])
  }

  @Test func cofnięcieZmiany() async throws {
    StubProtocol.reset([
      StubProtocol.Reply(json: #"{"objectType":"task","objectKey":"WEB-1","message":"Cofnięto zmianę statusu"}"#)
    ])
    let result = try await client().revertEvent(77)
    #expect(result.message == "Cofnięto zmianę statusu")
    #expect(StubProtocol.requests.first?.url.path() == "/api/v1/events/77/revert")
  }

  @Test func przeczytaneWybraneIWszystkie() async throws {
    StubProtocol.reset([StubProtocol.Reply(json: #"{"unread":4}"#), StubProtocol.Reply(json: #"{"unread":0}"#)])
    let api = client()
    #expect(try await api.markNotificationsRead(ids: ["n1"]) == 4)
    #expect(try await api.markNotificationsRead(all: true) == 0)
    let requests = StubProtocol.requests
    #expect(body(requests[0].body)["ids"] as? [String] == ["n1"])
    #expect(body(requests[0].body)["all"] == nil)
    #expect(body(requests[1].body)["all"] as? Bool == true)
    #expect(body(requests[1].body)["ids"] == nil)
  }

  /// Zadanie w koszu: synchronizacja usuwa je z pamięci, zamiast zrywać strumień błędem 404.
  @Test func zadanieWKoszuToBrakNieBłąd() async throws {
    let problem = #"{"type":"about:blank","title":"Nie znaleziono","status":404,"detail":"Nie znaleziono zadania WEB-1"}"#
    StubProtocol.reset([StubProtocol.Reply(status: 404, json: problem)])
    #expect(try await client().task("WEB-1") == nil)
  }
}

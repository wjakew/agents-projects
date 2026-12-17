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

private func body(_ data: Data) -> [String: Any] {
  (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
}

private let noteJSON = #"""
  {"id":"1","key":"N-3","title":"Plan","body":"# A\n- [ ] b","pinned":false,"project":null,"createdBy":null,
   "updatedBy":null,"createdAt":"2026-12-16T09:00:00.000Z","updatedAt":"2026-12-16T09:00:00.000Z",
   "attachments":[],"comments":2,"pendingProposals":0}
  """#

private let diagramJSON = #"""
  {"id":"1","key":"D-1","title":"Proces","description":"","pinned":false,"project":null,"version":8,
   "doc":{"schema":1,"direction":"LR","nodes":[{"id":"a","label":"A","shape":"rect","x":0,"y":0}],"edges":[]},
   "refs":{"WEB-1":{"type":"task","title":"Logo","status":"in_review"}},"createdBy":null,"updatedBy":null,
   "createdAt":"2026-12-16T09:00:00.000Z","updatedAt":"2026-12-16T09:00:00.000Z","pendingProposals":0,
   "changes":{"nodes":{"added":["a"],"changed":[],"removed":[]},"edges":{"added":[],"changed":[],"removed":[]}},
   "warnings":[]}
  """#

/// Atrapa serwera jest wspólna z testami zapisów (`StubProtocol`), więc zestawy idą po kolei.
extension WorkTests {
  @Test func notatkaWyjętaZProjektuWysyłaNull() async throws {
    StubProtocol.reset([StubProtocol.Reply(json: noteJSON)])
    let note = try await client().updateNote("N-3", NoteChange(body: "x", projectKey: .some(nil))).value
    #expect(note?.comments == 2)
    let request = try #require(StubProtocol.requests.first)
    #expect(request.method == "PATCH" && request.url.path() == "/api/v1/notes/N-3")
    let sent = body(request.body)
    #expect(sent["projectKey"] is NSNull)
    #expect(sent["body"] as? String == "x")
    #expect(sent["title"] == nil && sent["pinned"] == nil)
  }

  @Test func listaNotatekBezProjektuZWyszukiwaniem() async throws {
    StubProtocol.reset([StubProtocol.Reply(json: "[]")])
    _ = try await client().noteList(project: "none", query: "plan")
    let url = try #require(StubProtocol.requests.first?.url)
    #expect(url.query()?.contains("project=none") == true && url.query()?.contains("q=plan") == true)
  }

  @Test func operacjeDiagramuZWersjąBazową() async throws {
    StubProtocol.reset([StubProtocol.Reply(json: diagramJSON)])
    let saved = try await client().applyDiagramOps("D-1", baseVersion: 7, ops: [.removeEdge("e1"), .setDirection(.tb)])
    #expect(saved.value?.version == 8)
    #expect(saved.value?.refs["WEB-1"]?.status == .inReview)
    let request = try #require(StubProtocol.requests.first)
    #expect(request.url.path() == "/api/v1/diagrams/D-1/ops")
    #expect(request.headers["Idempotency-Key"] != nil)
    let sent = body(request.body)
    #expect(sent["baseVersion"] as? Int == 7 && sent["layout"] as? String == "new")
    #expect((sent["ops"] as? [[String: Any]])?.map { $0["op"] as? String } == ["remove_edge", "set_direction"])
  }

  @Test func konfliktWersjiDiagramu() async throws {
    let problem = #"{"type":"about:blank","title":"Konflikt","status":409,"detail":"Diagram zmienił się od wersji 7 (aktualna: 9)","currentVersion":9}"#
    StubProtocol.reset([StubProtocol.Reply(status: 409, json: problem)])
    await #expect(throws: DiagramConflict.self) {
      _ = try await client().applyDiagramOps("D-1", baseVersion: 7, ops: [.removeNode("a")])
    }
  }

  @Test func htmlArtefaktuZPolitykąSerwera() async throws {
    let csp = "sandbox allow-scripts; default-src 'none'; connect-src 'none'"
    StubProtocol.reset([StubProtocol.Reply(json: "<h1>Raport</h1>", headers: ["Content-Security-Policy": csp, "Content-Type": "text/html"])])
    let page = try await client().artifactHTML("A-4", version: 2)
    #expect(String(decoding: page.html, as: UTF8.self) == "<h1>Raport</h1>")
    #expect(page.csp == csp)
    let request = try #require(StubProtocol.requests.first)
    #expect(request.url.path() == "/api/v1/artifacts/A-4/raw" && request.url.query() == "version=2")
    #expect(request.headers["Accept"] == "text/html")
  }

  @Test func nowaWersjaArtefaktu() async throws {
    let artifact = #"""
      {"id":"1","key":"A-4","title":"Raport","description":"","project":null,"task":null,"version":3,"size":10,
       "createdBy":null,"updatedBy":null,"createdAt":"2026-12-16T09:00:00Z","updatedAt":"2026-12-16T09:00:00Z",
       "versions":[{"version":3,"size":10,"createdBy":null,"createdAt":"2026-12-16T09:00:00Z"}],
       "rawUrl":"/api/v1/artifacts/A-4/raw","canEdit":true,"canDelete":false}
      """#
    StubProtocol.reset([StubProtocol.Reply(json: artifact)])
    let fresh = try await client().uploadArtifactVersion("A-4", html: "<p>v3</p>", baseVersion: 2)
    #expect(fresh.version == 3 && fresh.canEdit && !fresh.canDelete)
    let sent = body(try #require(StubProtocol.requests.first).body)
    #expect(sent["baseVersion"] as? Int == 2 && sent["html"] as? String == "<p>v3</p>")
  }
}

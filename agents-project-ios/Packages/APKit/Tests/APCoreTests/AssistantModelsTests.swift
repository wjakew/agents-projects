import Foundation
import Testing

@testable import APCore

/// Modele Agenta AI (ADR-029): tolerancja na nowe pola i wartości oraz składanie odpowiedzi ze strumienia.
@Suite("Agent AI: modele")
struct AssistantModelsTests {
  let decoder: JSONDecoder = {
    let d = JSONDecoder()
    d.dateDecodingStrategy = .custom { decoder in
      let s = try decoder.singleValueContainer().decode(String.self)
      return try Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(s)
    }
    return d
  }()

  @Test func wiadomośćZNieznanymBlokiemINieznanymStatusem() throws {
    let json = """
      {"id":"m1","role":"assistant","runId":"r1","createdAt":"2026-12-17T10:00:00.000Z","content":[
        {"type":"tool","callId":"c1","tool":"search_tasks","label":"Szukam zadań","status":"ok","write":false,"summary":"3 wyniki"},
        {"type":"chart","data":[1,2]},
        {"type":"text","text":"Gotowe."},
        {"type":"confirm","callId":"c2","tool":"delete_task","title":"Usunąć?","detail":"","status":"pending"}
      ]}
      """
    let m = try decoder.decode(AssistantMessage.self, from: Data(json.utf8))
    #expect(m.content.count == 4)
    #expect(m.text == "Gotowe.")
    #expect(m.pendingConfirmation?.callId == "c2")
    if case .unknown = m.content[1] {} else { Issue.record("Nieznany blok powinien zostać jako .unknown") }
  }

  @Test func nieznanyStatusPrzebieguToBłąd() throws {
    let s = try decoder.decode(AssistantRunStatus.self, from: Data(#""exploded""#.utf8))
    #expect(s == .failed)
    #expect(!s.isActive)
  }

  @Test func szkicSkładaTekstIKroki() throws {
    var draft = AssistantDraft()
    let events: [String] = [
      #"{"type":"run.started","runId":"r1"}"#,
      #"{"type":"tool.started","callId":"c1","tool":"get_task","label":"Czytam zadanie","write":false}"#,
      #"{"type":"tool.finished","callId":"c1","status":"ok","summary":"WEB-1","object":{"type":"task","key":"WEB-1","title":"Strona"}}"#,
      #"{"type":"text.delta","text":"Termin "}"#,
      #"{"type":"text.delta","text":"mija dziś."}"#,
      #"{"type":"something.new","x":1}"#,
    ]
    for e in events { draft.apply(try AssistantRunEvent.decode(Data(e.utf8), decoder: decoder)) }
    #expect(draft.blocks.count == 2)
    guard case .tool(let step) = draft.blocks[0], case .text(let text) = draft.blocks[1] else {
      Issue.record("Kolejność: krok, tekst")
      return
    }
    #expect(step.status == .ok)
    #expect(step.summary == "WEB-1")
    #expect(step.object?.key == "WEB-1")
    #expect(text == "Termin mija dziś.")
  }

  @Test func koniecPrzebieguBezWiadomości() throws {
    let e = try AssistantRunEvent.decode(
      Data(#"{"type":"run.finished","run":{"id":"r1","trigger":"chat","status":"succeeded","steps":1,"writes":0,"createdAt":"2026-12-17T10:00:00.000Z"},"message":null}"#.utf8),
      decoder: decoder)
    guard case .finished(let run, let message) = e else {
      Issue.record("Oczekiwano run.finished")
      return
    }
    #expect(run.status == .succeeded)
    #expect(message == nil)
  }

  @Test func trasaAgenta() {
    #expect(Route(path: "/agent") == .agent)
    #expect(Route(path: "/agent/abc") == .agentConversation("abc"))
    #expect(Route.agentConversation("abc").webPath == "/agent/abc")
  }
}

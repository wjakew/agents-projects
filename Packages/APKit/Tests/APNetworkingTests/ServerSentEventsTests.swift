import APCore
import Foundation
import Testing

@testable import APNetworking

/// Strumień w kawałkach o podanych długościach (w bajtach), jak z sieci.
private func feed(_ text: String, chunks: [Int]) -> (events: [ServerSentEvent], parser: ServerSentEventParser) {
  var parser = ServerSentEventParser()
  var bytes = Array(text.utf8)[...]
  var events: [ServerSentEvent] = []
  var sizes = chunks
  while !bytes.isEmpty {
    let n = sizes.isEmpty ? bytes.count : sizes.removeFirst()
    events += parser.feed(bytes.prefix(n))
    bytes = bytes.dropFirst(n)
  }
  return (events, parser)
}

/// Nagrany początek strumienia z serwera: odtworzenie, ping, gotowość, zmiana na żywo.
let recorded = """
  id: 41
  event: change
  data: {"seq":41,"type":"task.updated","at":"2026-12-16T08:06:37.083Z","objectType":"task","objectId":"a","objectKey":"WEB-1","project":{"key":"WEB","name":"Web"},"data":{}}

  : ping

  event: ready
  data: {"cursor":41}

  id: 42
  event: change
  data: {"seq":42,"type":"task.deleted","at":"2026-12-16T08:07:00Z","objectType":"task","objectId":"b","objectKey":"WEB-2","data":{}}


  """

@Suite("Strumień zdarzeń (SSE)")
struct ServerSentEventsTests {
  @Test func całyStrumień() {
    let (events, parser) = feed(recorded, chunks: [])
    #expect(events.map(\.event) == ["change", "ready", "change"])
    #expect(events[0].id == "41")
    #expect(parser.lastEventId == "42")
  }

  @Test(arguments: [1, 2, 3, 7, 13, 64])
  func podziałWPółLinii(size: Int) {
    let whole = feed(recorded, chunks: []).events
    let split = feed(recorded, chunks: Array(repeating: size, count: 10_000)).events
    #expect(split == whole)
  }

  @Test func znakUtf8MiędzyKawałkami() {
    let text = "data: zażółć\n\n"
    let bytes = Array(text.utf8)
    // „ż” ma dwa bajty: cięcie w środku znaku.
    let cut = bytes.firstIndex(of: 0xC5)! + 1
    let events = feed(text, chunks: [cut]).events
    #expect(events == [ServerSentEvent(data: "zażółć")])
  }

  @Test func crlfWieleLiniiDanychIKomentarze() {
    let text = ": witaj\r\nevent: note\r\ndata: a\r\ndata: b\r\n\r\ndata:bez spacji\r\n\r\n"
    let events = feed(text, chunks: [5, 1, 30]).events
    #expect(events == [ServerSentEvent(event: "note", data: "a\nb"), ServerSentEvent(data: "bez spacji")])
  }

  @Test func zdarzenieBezDanychNieJestWysyłane() {
    #expect(feed("event: x\n\n: ping\n\n", chunks: []).events.isEmpty)
  }

  @Test func wiadomościStrumienia() throws {
    let events = feed(recorded, chunks: []).events
    let messages = try events.map(APIClient.message)
    guard case .change(let first) = messages[0] else {
      Issue.record("pierwsza wiadomość to nie zmiana")
      return
    }
    #expect(first.seq == 41)
    #expect(first.objectType == .task)
    #expect(first.objectKey == "WEB-1")
    #expect(first.project?.key == "WEB")
    #expect(messages[1] == .ready(cursor: 41))
    guard case .change(let second) = messages[2] else { return }
    #expect(second.isDeletion)
    #expect(try APIClient.message(ServerSentEvent(event: "reset", data: "{}")) == .reset)
  }
}

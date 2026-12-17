import Foundation

/// Jedno zdarzenie Server-Sent Events: nazwa (`event:`), identyfikator (`id:`) i dane (`data:`).
public struct ServerSentEvent: Sendable, Equatable {
  public var event: String
  public var id: String?
  public var data: String

  public init(event: String = "message", id: String? = nil, data: String = "") {
    self.event = event
    self.id = id
    self.data = data
  }
}

/// Parser strumienia `text/event-stream` (specyfikacja WHATWG): przyjmuje kolejne bajty, zwraca gotowe
/// zdarzenia. Linia może być przecięta między kawałkami, a znak UTF-8 między bajtami; komentarze (`: ping`)
/// są pomijane, ale liczą się jako aktywność połączenia.
public struct ServerSentEventParser: Sendable {
  private var buffer: [UInt8] = []
  private var event = ""
  private var data: [String] = []
  private var id: String?
  private var skipNewline = false
  /// Ostatni identyfikator zdarzenia (do `Last-Event-ID` po ponownym połączeniu).
  public private(set) var lastEventId: String?

  public init() {}

  /// Dokłada bajty i zwraca zdarzenia, które się w nich domknęły.
  public mutating func feed(_ bytes: some Sequence<UInt8>) -> [ServerSentEvent] {
    var out: [ServerSentEvent] = []
    for byte in bytes {
      // CRLF liczy się jako jeden koniec linii.
      if skipNewline {
        skipNewline = false
        if byte == 0x0A { continue }
      }
      if byte == 0x0A || byte == 0x0D {
        skipNewline = byte == 0x0D
        if let ready = line(String(decoding: buffer, as: UTF8.self)) { out.append(ready) }
        buffer.removeAll(keepingCapacity: true)
      } else {
        buffer.append(byte)
      }
    }
    return out
  }

  private mutating func line(_ line: String) -> ServerSentEvent? {
    if line.isEmpty { return dispatch() }
    if line.hasPrefix(":") { return nil }
    let field: Substring
    var value: Substring
    if let colon = line.firstIndex(of: ":") {
      field = line[..<colon]
      value = line[line.index(after: colon)...]
      if value.hasPrefix(" ") { value = value.dropFirst() }
    } else {
      field = Substring(line)
      value = ""
    }
    switch field {
    case "event": event = String(value)
    case "data": data.append(String(value))
    case "id" where !value.contains("\0"): id = String(value)
    default: break  // retry i nieznane pola: serwer ustala przerwy sam
    }
    return nil
  }

  private mutating func dispatch() -> ServerSentEvent? {
    defer {
      event = ""
      data = []
    }
    if let id { lastEventId = id }
    guard !data.isEmpty else { return nil }
    return ServerSentEvent(event: event.isEmpty ? "message" : event, id: id, data: data.joined(separator: "\n"))
  }
}

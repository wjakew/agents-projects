import APCore
import Foundation
import Testing

@testable import APNetworking

/// Zdarzenia czatu w `/stream` nie mogą zerwać strumienia: idą osobno (`.chat`), nieznane typy są pomijane.
@Suite("Strumień: czat")
struct ChatStreamTests {
  @Test func zdarzenieCzatuToOsobnaWiadomość() throws {
    let data = #"""
      {"seq":77,"type":"chat_message.reacted","at":"2026-12-17T09:00:00.000Z","actor":{"id":"a1","name":"Hermes","avatarColor":"#6e5dc6","kind":"agent"},"objectType":"chat_message","objectId":"m-1","objectKey":"ogolny","project":null,"data":{"key":"ogolny","channel":"ogolny","messageId":"m-1","parentId":null,"code":"like","added":true}}
      """#
    let message = try APIClient.message(ServerSentEvent(event: "change", data: data))
    guard case .chat(let event) = message else {
      Issue.record("oczekiwano zdarzenia czatu, jest \(message)")
      return
    }
    #expect(event.seq == 77)
    #expect(event.channel == "ogolny")
    #expect(event.messageId == "m-1")
    #expect(event.parentId == nil)
    #expect(event.action == "reacted")
  }

  @Test func kanałCzatu() throws {
    let data = #"{"seq":78,"type":"chat_channel.created","at":"2026-12-17T09:00:00.000Z","actor":null,"objectType":"chat_channel","objectId":"c-1","objectKey":"release","project":null,"data":{"key":"release"}}"#
    guard case .chat(let event) = try APIClient.message(ServerSentEvent(event: "change", data: data)) else {
      Issue.record("oczekiwano zdarzenia czatu")
      return
    }
    #expect(event.messageId == nil)
    #expect(event.channel == "release")
  }

  @Test func nieznanyTypObiektuNieZrywaStrumienia() throws {
    let data = #"{"seq":79,"type":"calendar.created","at":"2026-12-17T09:00:00.000Z","actor":null,"objectType":"calendar","objectId":"x","objectKey":null,"project":null,"data":{}}"#
    #expect(try APIClient.message(ServerSentEvent(event: "change", data: data)) == .heartbeat)
  }
}

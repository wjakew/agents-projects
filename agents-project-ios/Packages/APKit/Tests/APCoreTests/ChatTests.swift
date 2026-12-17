import Foundation
import Testing

@testable import APCore

/// Czat i Tablica: modele z odpowiedzi serwera, trasy, wzmianki i odnośniki w treści, podpowiedzi kompozytora.
@Suite("Czat")
struct ChatTests {
  static let decoder: JSONDecoder = {
    let d = JSONDecoder()
    d.dateDecodingStrategy = .custom { decoder in
      let text = try decoder.singleValueContainer().decode(String.self)
      return try Date(text, strategy: .iso8601.year().month().day().time(includingFractionalSeconds: true))
    }
    return d
  }()

  static let message = """
    {
      "id": "0193f3a0-0000-7000-8000-000000000001",
      "channel": {"slug": "ogolny", "name": "ogólny", "kind": "channel"},
      "parentId": null,
      "author": {"id": "u1", "name": "Piotr Nowak", "avatarColor": "#00875a", "kind": "user"},
      "title": null,
      "body": "Makieta: #WEB-12 i #A-5, @Anna Kowalska i @Hermes zerknijcie. Stare: #N-9",
      "mentions": [
        {"id": "u2", "name": "Anna Kowalska", "avatarColor": "#0052cc", "kind": "user"},
        {"id": "a1", "name": "Hermes", "avatarColor": "#6e5dc6", "kind": "agent"}
      ],
      "refs": [
        {"type": "task", "key": "WEB-12", "available": true, "title": "Makieta strony", "status": "in_review",
         "project": {"key": "WEB", "name": "Strona"}},
        {"type": "artifact", "key": "A-5", "available": true, "title": "Raport", "status": null, "project": null},
        {"type": "note", "key": "N-9", "available": false, "title": null, "status": null, "project": null}
      ],
      "reactions": [
        {"code": "like", "count": 5, "mine": true, "by": ["Anna Kowalska", "Hermes"]},
        {"code": "rocket", "count": 1, "mine": false, "by": ["Ktoś"]},
        {"code": "blocked", "count": 1, "mine": false, "by": ["Jan Zieliński"]}
      ],
      "replyCount": 3,
      "lastReplyAt": "2026-12-17T10:05:00.000Z",
      "replyAuthors": [{"id": "a1", "name": "Hermes", "avatarColor": "#6e5dc6", "kind": "agent"}],
      "pinned": {"by": {"id": "u2", "name": "Anna Kowalska", "avatarColor": "#0052cc", "kind": "user"},
                 "at": "2026-12-17T10:06:00.000Z"},
      "source": "mobile",
      "createdAt": "2026-12-17T09:00:00.000Z",
      "editedAt": null,
      "deleted": false
    }
    """

  @Test func wiadomośćZSerwera() throws {
    let m = try Self.decoder.decode(ChatMessage.self, from: Data(Self.message.utf8))
    #expect(m.channel.slug == "ogolny")
    #expect(m.isRoot)
    #expect(m.author?.name == "Piotr Nowak")
    #expect(m.mentions.map(\.kind) == [.user, .agent])
    #expect(m.refs.count == 3)
    #expect(m.refs[0].status == .inReview)
    #expect(m.refs[0].route == .task("WEB-12"))
    #expect(!m.refs[2].available)
    // Nieznany kod reakcji z nowszego serwera jest pomijany.
    #expect(m.reactions.map(\.code) == [.like, .blocked])
    #expect(m.reactions[0].mine)
    #expect(m.reactions[0].whoText == "Anna Kowalska, Hermes i 3 inne")
    #expect(m.replyCount == 3)
    #expect(m.pinned?.by?.name == "Anna Kowalska")
    #expect(m.source == .mobile)
    #expect(m.artifactPreview?.key == "A-5")
  }

  @Test func kanałIStronaZBrakującymiPolami() throws {
    let json = """
      [{"slug": "tablica", "name": "Tablica"},
       {"id": "c2", "slug": "release", "name": "release", "topic": "Wydania", "kind": "channel", "archived": false,
        "unread": 4, "mentions": 1, "lastMessageAt": "2026-12-17T09:00:00.000Z", "canManage": true, "createdBy": null,
        "createdAt": "2026-12-01T09:00:00.000Z"}]
      """
    let channels = try Self.decoder.decode([ChatChannel].self, from: Data(json.utf8))
    #expect(channels[0].isWall)
    #expect(channels[0].unread == 0)
    #expect(!channels[0].canManage)
    #expect(channels[1].unread == 4)
    #expect(channels[1].mentions == 1)
    #expect(channels[1].lastMessageAt != nil)
    let page = try Self.decoder.decode(
      ChatMessagePage.self, from: Data(#"{"items": [\#(Self.message)], "hasMore": true, "lastReadAt": null}"#.utf8))
    #expect(page.items.count == 1)
    #expect(page.hasMore)
    #expect(page.lastReadAt == nil)
  }

  @Test func usuniętaWiadomośćToŚladWątku() throws {
    let m = try Self.decoder.decode(ChatMessage.self, from: Data(Self.message.utf8)).tombstone
    #expect(m.deleted)
    #expect(m.body.isEmpty)
    #expect(m.refs.isEmpty)
    #expect(m.replyCount == 3)
  }

  @Test func typOdnośnikaZKlucza() {
    #expect(ChatRefType(key: "WEB") == .project)
    #expect(ChatRefType(key: "WEB-12") == .task)
    #expect(ChatRefType(key: "T-3") == .task)
    #expect(ChatRefType(key: "N-8") == .note)
    #expect(ChatRefType(key: "D-4") == .diagram)
    #expect(ChatRefType(key: "A-5") == .artifact)
  }

  @Test func zdarzenieCzatu() throws {
    let json = """
      {"seq": 120, "type": "chat_message.created", "at": "2026-12-17T09:00:00.000Z", "actor": null,
       "objectType": "chat_message", "objectId": "m-2", "objectKey": "ogolny", "project": null,
       "data": {"key": "ogolny", "channel": "ogolny", "messageId": "m-2", "parentId": "m-1"}}
      """
    let e = try Self.decoder.decode(ChatEvent.self, from: Data(json.utf8))
    #expect(e.channel == "ogolny")
    #expect(e.messageId == "m-2")
    #expect(e.parentId == "m-1")
    #expect(e.action == "created")
    #expect(ChatEvent.isChat(objectType: "chat_channel"))
    #expect(!ChatEvent.isChat(objectType: "task"))
  }

  // MARK: Treść

  @Test func wzmiankiIOdnośnikiJakoLinki() throws {
    let m = try Self.decoder.decode(ChatMessage.self, from: Data(Self.message.utf8))
    let out = ChatText.decorate(m.body, mentions: m.mentions, refs: m.refs)
    #expect(out.contains("[@Anna Kowalska](apmention:user)"))
    #expect(out.contains("[@Hermes](apmention:agent)"))
    #expect(out.contains("[#WEB-12](apref:WEB-12)"))
    #expect(out.contains("[#A-5](apref:A-5)"))
    #expect(out.contains("[#N-9](apref:N-9)"))
  }

  @Test func kodZostajeDosłownie() {
    let refs = [ChatRef(type: .task, key: "WEB-1")]
    let mentions = [Principal(id: "1", name: "Anna", avatarColor: "#000")]
    let out = ChatText.decorate(
      "`#WEB-1 @Anna` i #WEB-1\n```\n#WEB-1\n```\nx.pl/#WEB-1 a#WEB-1 mail@Anna", mentions: mentions, refs: refs)
    #expect(out == "`#WEB-1 @Anna` i [#WEB-1](apref:WEB-1)\n```\n#WEB-1\n```\nx.pl/#WEB-1 a#WEB-1 mail@Anna")
  }

  @Test func dłuższyKluczNieŁapieKrótszego() {
    let refs = [ChatRef(type: .task, key: "WEB-1"), ChatRef(type: .task, key: "WEB-12")]
    #expect(ChatText.decorate("#WEB-12", mentions: [], refs: refs) == "[#WEB-12](apref:WEB-12)")
  }

  // MARK: Kompozytor

  @Test func tokenPodpowiedzi() {
    #expect(ChatText.activeToken(in: "Cześć @An") == .init(trigger: .mention, query: "An", range: 6..<9))
    #expect(ChatText.activeToken(in: "@Anna Ko")?.query == "Anna Ko")
    #expect(ChatText.activeToken(in: "zobacz #WE")?.trigger == .ref)
    #expect(ChatText.activeToken(in: "zobacz #")?.query == "")
    #expect(ChatText.activeToken(in: "mail@firma") == nil)
    #expect(ChatText.activeToken(in: "#WEB-1 gotowe") == nil)
    #expect(ChatText.activeToken(in: "@Anna Kowalska ") == nil)
    #expect(ChatText.activeToken(in: "@An\nna") == nil)
    // Kursor w środku tekstu.
    #expect(ChatText.activeToken(in: "@Pio i reszta", cursor: 4)?.query == "Pio")
  }

  @Test func wstawieniePodpowiedzi() throws {
    let token = try #require(ChatText.activeToken(in: "Hej @an"))
    let r = ChatText.insert("Anna Kowalska", for: token, in: "Hej @an")
    #expect(r.text == "Hej @Anna Kowalska ")
    #expect(r.cursor == r.text.count)
    let ref = try #require(ChatText.activeToken(in: "Patrz #we i dalej", cursor: 9))
    let r2 = ChatText.insert("WEB-12", for: ref, in: "Patrz #we i dalej")
    #expect(r2.text == "Patrz #WEB-12  i dalej")
    #expect(r2.cursor == 14)
  }

  @Test func adresKanału() {
    #expect(ChatText.slug("Aplikacja mobilna") == "aplikacja-mobilna")
    #expect(ChatText.slug("  Wdrożenia & łączność!! ") == "wdrozenia-lacznosc")
    #expect(ChatText.slug("ŁÓDŹ 2026") == "lodz-2026")
  }

  @Test func nagłówekDnia() throws {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = try #require(TimeZone(identifier: "Europe/Warsaw"))
    let now = try Date("2026-12-17T12:00:00Z", strategy: .iso8601)
    #expect(ChatText.dayLabel(now.addingTimeInterval(-3600), now: now, calendar: calendar) == "Dzisiaj")
    #expect(ChatText.dayLabel(now.addingTimeInterval(-86_400), now: now, calendar: calendar) == "Wczoraj")
    let older = ChatText.dayLabel(now.addingTimeInterval(-2 * 86_400), now: now, calendar: calendar)
    #expect(older.hasPrefix("Wtorek"))
    #expect(older.contains("15 grudnia"))
    #expect(ChatText.time(now, calendar: calendar) == "13:00")
  }

  // MARK: Trasy

  @Test func trasyCzatu() {
    #expect(Route(path: "/chat") == .chat)
    #expect(Route(path: "/chat/ogolny") == .chatChannel("ogolny"))
    #expect(Route(path: "/chat/tablica?m=abc") == .chatChannel("tablica", message: "abc"))
    #expect(Route(objectType: "chat_message", key: "release") == .chatChannel("release"))
    #expect(Route(objectType: "chat_channel", key: "release") == .chatChannel("release"))
    #expect(Route(objectType: "chat_message", key: nil) == .chat)
    #expect(Route.chatChannel("ogolny", message: "m-1").webPath == "/chat/ogolny?m=m-1")
    #expect(Route.chat.webPath == "/chat")
    for route in [Route.chat, .chatChannel("ogolny"), .chatChannel("tablica", message: "x-1")] {
      #expect(Route(path: route.webPath) == route)
    }
  }
}

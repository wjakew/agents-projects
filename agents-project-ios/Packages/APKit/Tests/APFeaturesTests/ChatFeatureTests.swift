import APCore
import APNetworking
import Foundation
import Testing

@testable import APFeatures

/// Lista wiadomości (dni, linia „Nowe”, grupowanie) i czat w trybie pokazowym przez prawdziwy klient API.
@Suite("Czat: ekrany")
struct ChatListItemTests {
  let anna = Principal(id: "u1", name: "Anna", avatarColor: "#000")
  let piotr = Principal(id: "u2", name: "Piotr", avatarColor: "#000")
  let base = Date(timeIntervalSince1970: 1_800_000_000)

  func message(_ id: String, _ author: Principal, minutes: Double, replies: Int = 0) -> ChatMessage {
    ChatMessage(
      id: id, channel: .init(slug: "ogolny", name: "ogólny"), author: author, body: id, replyCount: replies,
      createdAt: base.addingTimeInterval(minutes * 60))
  }

  @Test func grupowanieDniILiniaNowe() {
    let messages = [
      message("a", piotr, minutes: 0),
      message("b", piotr, minutes: 2),
      message("c", piotr, minutes: 3, replies: 2),
      message("d", piotr, minutes: 4),
      message("e", anna, minutes: 5),
      message("f", piotr, minutes: 20),
      message("g", piotr, minutes: 60 * 30),
    ]
    let items = ChatListItem.build(
      messages, meId: "u1", lastReadAt: base.addingTimeInterval(10 * 60), hasMore: false)
    let shape = items.map { item -> String in
      switch item {
      case .day: "day"
      case .new: "new"
      case .message(let m, let grouped): grouped ? "\(m.id)+" : m.id
      }
    }
    // b i c w grupie a; d po wiadomości z wątkiem zaczyna nową grupę; „Nowe” przed f (po znaczniku, nie moja);
    // g następnego dnia.
    #expect(shape == ["day", "a", "b+", "c+", "d", "e", "new", "f", "day", "g"])
  }

  @Test func bezLiniiNoweNadPierwsząWczytanąGdySąStarsze() {
    let items = ChatListItem.build(
      [message("a", piotr, minutes: 0)], meId: "u1", lastReadAt: base.addingTimeInterval(-60), hasMore: true)
    #expect(!items.contains { if case .new = $0 { true } else { false } })
  }
}

extension DemoServerSuite {
  @Suite("Czat w trybie pokazowym", .serialized)
  struct ChatDemoTests {
    let api: APIClient

    init() {
      DemoMode.server = DemoServer(scale: .small)
      api = DemoMode.client()
    }

    @Test func kanałyWiadomościIWątki() async throws {
      let channels = try await api.chatChannels()
      #expect(channels.first?.isWall == true)
      #expect(channels.map(\.slug).contains("ogolny"))
      #expect(channels.map(\.slug).contains("aplikacja-mobilna"))
      let unread = try await api.chatUnread()
      #expect(unread.unread > 0)
      let page = try await api.chatMessages("ogolny", limit: 3)
      #expect(page.items.count == 3)
      #expect(page.hasMore)
      let older = try await api.chatMessages("ogolny", before: try #require(page.items.first).id, limit: 50)
      #expect(!older.items.isEmpty)
      let all = try await api.chatMessages("ogolny", limit: 100).items
      let thread = try #require(all.first { $0.replyCount > 0 })
      #expect(thread.refs.first?.key == "WEB-1")
      #expect(thread.refs.first?.available == true)
      #expect(thread.mentions.map(\.name) == ["Anna Kowalska"])
      #expect(try await api.chatReplies(thread.id).count == thread.replyCount)
      let agentPost = try #require(all.first { $0.author?.kind == .agent })
      #expect(agentPost.artifactPreview?.key == "A-1")
      #expect(try await api.chatPinned(ChatLimits.wallSlug).count == 1)
    }

    @Test func pisanieReakcjePrzypięcieIPrzeczytanie() async throws {
      let sent = try await api.postChatMessage("release", body: "Wdrożenie #WEB-1 gotowe, @Piotr Nowak")
      #expect(sent.author?.name == "Anna Kowalska")
      #expect(sent.refs.map(\.key) == ["WEB-1"])
      let after = try await api.chatMessages("release", after: try #require(
        try await api.chatMessages("release", limit: 100).items.dropLast().last).id)
      #expect(after.items.map(\.id) == [sent.id])
      let reacted = try await api.reactToChatMessage(sent.id, .done, on: true)
      #expect(reacted.reactions.first?.mine == true)
      let undone = try await api.reactToChatMessage(sent.id, .done, on: false)
      #expect(undone.reactions.isEmpty)
      #expect(try await api.pinChatMessage(sent.id, on: true).pinned != nil)
      let reply = try await api.postChatMessage("release", body: "Dzięki!", parentId: sent.id)
      #expect(reply.parentId == sent.id)
      #expect(try await api.chatMessage(sent.id).replyCount == 1)
      let edited = try await api.updateChatMessage(reply.id, body: "Dzięki wielkie!")
      #expect(edited.editedAt != nil)
      try await api.deleteChatMessage(reply.id)
      #expect(try await api.chatReplies(sent.id).isEmpty)
      _ = try await api.markChatRead("ogolny")
      #expect(try await api.chatChannel("ogolny").unread == 0)
      let channel = try await api.createChatChannel(name: "Wdrożenia nocne", topic: "Dyżury")
      #expect(channel.slug == "wdrozenia-nocne")
    }
  }
}

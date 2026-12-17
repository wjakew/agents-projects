import APCore
import APDesign
import APNetworking
import SwiftUI

/// Działania na wiadomościach wspólne dla kanału, wątku i Tablicy. Odpowiedź serwera wraca od razu
/// (ekran podmienia wiadomość), błąd trafia do banera z komunikatem serwera po polsku.
@MainActor
enum ChatOps {
  static func react(_ m: ChatMessage, _ code: ChatReactionCode, data: AppData) async -> ChatMessage? {
    guard let client = data.client else { return nil }
    let mine = m.reactions.contains { $0.code == code && $0.mine }
    do {
      return try await client.reactToChatMessage(m.id, code, on: !mine)
    } catch {
      data.banner = TaskEditor.message(error)
      return nil
    }
  }

  static func pin(_ m: ChatMessage, data: AppData) async -> ChatMessage? {
    guard let client = data.client else { return nil }
    do {
      let updated = try await client.pinChatMessage(m.id, on: m.pinned == nil)
      data.confirm(updated.pinned == nil ? "Wiadomość odpięta." : "Wiadomość przypięta.")
      return updated
    } catch {
      data.banner = TaskEditor.message(error)
      return nil
    }
  }

  static func delete(_ m: ChatMessage, data: AppData) async -> Bool {
    guard let client = data.client else { return false }
    do {
      try await client.deleteChatMessage(m.id)
      return true
    } catch {
      data.banner = TaskEditor.message(error)
      return false
    }
  }

  static func edit(_ m: ChatMessage, body: String, title: String?, data: AppData) async -> ChatMessage? {
    guard let client = data.client else { return nil }
    do {
      return try await client.updateChatMessage(m.id, body: body, title: title)
    } catch {
      data.banner = TaskEditor.message(error)
      return nil
    }
  }

  /// Link do wiadomości w webie (`/chat/<kanał>?m=<wątek>`).
  static func link(_ m: ChatMessage, data: AppData) -> URL? {
    data.webURL(for: .chatChannel(m.channel.slug, message: m.parentId ?? m.id))
  }
}

/// Ostatnie obsłużone zdarzenie czatu na ekranie (zdarzenia z `AppData.chatEvents` po tym numerze).
@MainActor
final class ChatEventCursor {
  var seq: Int
  init(seq: Int) { self.seq = seq }

  func take(_ data: AppData) -> [ChatEvent] {
    let events = data.chatEvents(after: seq)
    if let last = events.last { seq = last.seq }
    return events
  }
}

/// Edycja wiadomości przez autora (post na Tablicy także z tytułem).
struct ChatEditSheet: View {
  let message: ChatMessage
  let onSaved: (ChatMessage) -> Void
  @Environment(AppData.self) private var data
  @Environment(\.dismiss) private var dismiss
  @State private var title = ""

  private var hasTitle: Bool { message.channel.kind == .wall && message.isRoot }

  var body: some View {
    NavigationStack {
      VStack(alignment: .leading, spacing: 12) {
        if hasTitle {
          TextField("Tytuł (opcjonalnie)", text: $title)
            .font(.headline)
            .padding(12)
            .background(APColor.soft, in: .rect(cornerRadius: 10))
            .onChange(of: title) { if title.count > ChatLimits.title { title = String(title.prefix(ChatLimits.title)) } }
            .padding(.horizontal, 12)
        }
        Spacer(minLength: 0)
        ChatComposer(
          placeholder: "Treść wiadomości", initialText: message.body, sendLabel: "Zapisz", focusOnAppear: true
        ) { body in
          guard
            let updated = await ChatOps.edit(
              message, body: body, title: hasTitle ? title.trimmingCharacters(in: .whitespacesAndNewlines) : nil,
              data: data)
          else { return false }
          onSaved(updated)
          dismiss()
          return true
        }
      }
      .padding(.top, 12)
      .navigationTitle("Edycja wiadomości")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Anuluj") { dismiss() } }
      }
      .onAppear { title = message.title ?? "" }
    }
    .presentationDetents([.medium, .large])
  }
}

/// Nowy kanał: nazwa (adres powstaje z niej) i opis.
struct ChatNewChannelSheet: View {
  let onCreated: (ChatChannel) -> Void
  @Environment(AppData.self) private var data
  @Environment(\.dismiss) private var dismiss
  @State private var name = ""
  @State private var topic = ""
  @State private var saving = false
  @State private var error: String?

  private var slug: String { ChatText.slug(name) }
  private var valid: Bool {
    let n = name.trimmingCharacters(in: .whitespacesAndNewlines)
    return n.count >= 2 && n.count <= ChatLimits.channelName && slug.count >= 2 && topic.count <= ChatLimits.topic
  }

  var body: some View {
    NavigationStack {
      Form {
        Section {
          TextField("Nazwa, np. wdrożenia", text: $name)
            .textInputAutocapitalization(.never)
            .onChange(of: name) { if name.count > ChatLimits.channelName { name = String(name.prefix(ChatLimits.channelName)) } }
        } header: {
          Text("Nazwa")
        } footer: {
          if !slug.isEmpty { Text("Adres kanału: #\(slug)") }
        }
        Section("Opis (opcjonalnie)") {
          TextField("O czym rozmawiamy w tym kanale", text: $topic, axis: .vertical)
            .lineLimit(2...5)
            .onChange(of: topic) { if topic.count > ChatLimits.topic { topic = String(topic.prefix(ChatLimits.topic)) } }
        }
        if let error {
          Section { Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(APColor.red) }
        }
      }
      .navigationTitle("Nowy kanał")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Anuluj") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button("Utwórz") { Task { await create() } }.disabled(!valid || saving)
        }
      }
    }
  }

  private func create() async {
    guard let client = data.client else { return }
    saving = true
    defer { saving = false }
    do {
      let channel = try await client.createChatChannel(name: name, topic: topic)
      dismiss()
      onCreated(channel)
    } catch {
      self.error = TaskEditor.message(error)
    }
  }
}

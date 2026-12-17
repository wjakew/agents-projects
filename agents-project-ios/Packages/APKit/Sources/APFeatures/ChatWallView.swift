import APCore
import APDesign
import SwiftUI

/// Tablica: posty z tytułem dla wszystkich (przypięte na górze, potem od najnowszych), komentarze w wątku.
struct ChatWallView: View {
  /// Post z linku albo powiadomienia (`?m=`): jego komentarze otwierają się od razu.
  var focus: String?
  @Environment(AppData.self) private var data
  @Environment(Router.self) private var router
  @Environment(\.horizontalSizeClass) private var sizeClass
  @State private var model = ChatConversation(slug: ChatLimits.wallSlug)
  @State private var thread: ChatMessage?
  @State private var editing: ChatMessage?
  @State private var deleting: ChatMessage?
  @State private var composing = false
  @State private var events: ChatEventCursor?

  var body: some View {
    ScrollView {
      LazyVStack(alignment: .leading, spacing: 12) {
        Text(model.channel?.topic.isEmpty == false ? model.channel!.topic : "Ogłoszenia i posty dla wszystkich: ludzi i agentów.")
          .font(.subheadline)
          .foregroundStyle(APColor.sub)
        if data.canWrite { composerCard }
        if let error = model.error, model.messages.isEmpty {
          ContentUnavailableView("Brak połączenia", systemImage: "wifi.slash", description: Text(error))
        } else if !model.loaded {
          ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
        } else if posts.isEmpty, model.pinned.isEmpty {
          ContentUnavailableView(
            "Na Tablicy nic jeszcze nie ma", systemImage: "megaphone",
            description: Text(
              data.canWrite
                ? "Napisz pierwszy post: @ wspomina osobę lub agenta, # wstawia projekt, zadanie, notatkę, diagram albo artefakt."
                : "Gdy ktoś coś opublikuje, zobaczysz to tutaj."))
        }
        ForEach(model.pinned) { m in
          ChatPostCard(message: model.messages.first { $0.id == m.id } ?? m, actions: actions)
        }
        ForEach(posts) { m in
          ChatPostCard(message: m, actions: actions)
        }
        if model.hasMore {
          ProgressView()
            .frame(maxWidth: .infinity, minHeight: 44)
            .onAppear { Task { await model.loadOlder(data) } }
            .accessibilityLabel("Wczytywanie starszych postów")
        } else if posts.count > 5 {
          Text("To wszystkie posty.").font(.caption).foregroundStyle(APColor.sub).frame(maxWidth: .infinity)
        }
      }
      .padding(.horizontal, 16)
      .padding(.vertical, 8)
      .frame(maxWidth: 760)
      .frame(maxWidth: .infinity)
    }
    .background(APColor.side)
    .navigationTitle("Tablica")
    .navigationBarTitleDisplayMode(.inline)
    .refreshable { await model.load(data) }
    .task {
      if events == nil { events = ChatEventCursor(seq: data.lastChatSeq) }
      await model.load(data)
      await model.markRead(data)
      await openFocus()
    }
    .onChange(of: router.refreshRequest) { Task { await model.load(data) } }
    .onChange(of: data.chatRevision) {
      guard let events else { return }
      let list = events.take(data)
      Task {
        for e in list { await model.handle(e, data: data) }
        await model.markRead(data)
      }
    }
    .sheet(isPresented: $composing) { ChatWallPostSheet(model: model) }
    .sheet(item: compactThread) { root in
      ChatThreadView(root: root, channel: model.channel, onChanged: model.upsert, onOpenRef: openFromSheet)
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
    }
    .inspector(isPresented: regularThread) {
      if let root = thread {
        ChatThreadView(
          root: root, channel: model.channel, onChanged: model.upsert, onOpenRef: open, onClose: { thread = nil }
        )
        .id(root.id)
        .inspectorColumnWidth(min: 320, ideal: 380, max: 520)
      }
    }
    .sheet(item: $editing) { m in ChatEditSheet(message: m) { model.upsert($0) } }
    .confirmationDialog(
      "Usunąć post?", isPresented: deletingShown, titleVisibility: .visible, presenting: deleting
    ) { m in
      Button("Usuń", role: .destructive) {
        Task { if await ChatOps.delete(m, data: data) { model.deleted(m) } }
      }
    } message: { _ in
      Text("Tej operacji nie można cofnąć.")
    }
  }

  /// Posty bez przypiętych, od najnowszych.
  private var posts: [ChatMessage] {
    let pinned = Set(model.pinned.map(\.id))
    return model.messages.filter { !pinned.contains($0.id) }.reversed()
  }

  private var composerCard: some View {
    Button {
      composing = true
    } label: {
      HStack(spacing: 12) {
        if let me = data.me { Avatar(name: me.name, colorHex: me.avatarColor, size: 32) }
        Text("Co słychać, \(firstName)?")
          .font(.body)
          .foregroundStyle(APColor.sub)
        Spacer(minLength: 0)
        Image(systemName: "square.and.pencil").foregroundStyle(APColor.blue)
      }
      .padding(14)
      .frame(minHeight: 56)
      .background(APColor.bg, in: .rect(cornerRadius: 10))
      .overlay(RoundedRectangle(cornerRadius: 10).stroke(APColor.line))
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityLabel("Nowy post na Tablicy")
  }

  private var firstName: String {
    data.me?.name.split(separator: " ").first.map(String.init) ?? "co u Ciebie"
  }

  private var actions: ChatMessageActions {
    var a = ChatMessageActions()
    a.canWrite = data.canWrite
    a.meId = data.me?.id
    a.isAdmin = data.me?.role == .admin
    a.canManage = model.channel?.canManage ?? false
    a.onReply = { thread = $0 }
    a.onReact = { m, code in Task { if let updated = await ChatOps.react(m, code, data: data) { model.upsert(updated) } } }
    a.onEdit = { editing = $0 }
    a.onPin = { m in Task { if let updated = await ChatOps.pin(m, data: data) { model.upsert(updated) } } }
    a.onDelete = { deleting = $0 }
    a.onOpenRef = { open($0) }
    a.link = { ChatOps.link($0, data: data) }
    return a
  }

  private var deletingShown: Binding<Bool> {
    Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } })
  }

  private var compactThread: Binding<ChatMessage?> {
    Binding(get: { sizeClass == .compact ? thread : nil }, set: { thread = $0 })
  }

  private var regularThread: Binding<Bool> {
    Binding(get: { sizeClass != .compact && thread != nil }, set: { if !$0 { thread = nil } })
  }

  private func open(_ ref: ChatRef) {
    guard ref.available, let route = ref.route else { return }
    router.open(route, compact: sizeClass == .compact)
  }

  private func openFromSheet(_ ref: ChatRef) {
    thread = nil
    Task {
      try? await Task.sleep(for: .milliseconds(350))
      open(ref)
    }
  }

  private func openFocus() async {
    guard let focus, let client = data.client, let m = try? await client.chatMessage(focus) else { return }
    if let parent = m.parentId {
      thread = try? await client.chatMessage(parent)
    } else {
      thread = m
    }
  }
}

/// Post na Tablicy jako karta: przypięcie, autor z datą, tytuł, treść, odnośniki, reakcje i komentarze.
struct ChatPostCard: View {
  let message: ChatMessage
  let actions: ChatMessageActions

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      if let pin = message.pinned { ChatPinnedMark(by: pin.by) }
      HStack(spacing: 10) {
        ChatAvatar(principal: message.author, size: 32)
        ChatAuthorLine(message: message, withDate: true)
      }
      ChatMessageContent(message: message, actions: actions, showsSummary: false)
      Divider()
      HStack(spacing: 6) {
        if !message.replyAuthors.isEmpty {
          HStack(spacing: -6) {
            ForEach(message.replyAuthors.prefix(3)) { ChatAvatar(principal: $0, size: 20) }
          }
        }
        Button {
          actions.onReply(message)
        } label: {
          Text(commentsText)
            .font(.subheadline.weight(.medium))
            .foregroundStyle(APColor.blue)
            .frame(minHeight: 44)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .disabled(!actions.canWrite && message.replyCount == 0)
        Spacer(minLength: 0)
        if actions.canWrite, !message.deleted {
          ChatReactionMenu(message: message, actions: actions) {
            Image(systemName: "face.smiling")
              .foregroundStyle(APColor.sub)
              .frame(width: 44, height: 44)
              .contentShape(.rect)
          }
        }
      }
    }
    .padding(14)
    .background(APColor.bg, in: .rect(cornerRadius: 10))
    .overlay(RoundedRectangle(cornerRadius: 10).stroke(message.pinned != nil ? APColor.amber.opacity(0.5) : APColor.line))
    .contentShape(.rect)
    .contextMenu { ChatMessageMenu(message: message, actions: actions) }
    .chatAccessibility(message, actions: actions)
  }

  private var commentsText: String {
    let n = message.replyCount
    let count = n > 0 ? APCore.Text.plural(n, ("komentarz", "komentarze", "komentarzy")) : nil
    if actions.canWrite { return [count, "Skomentuj"].compactMap { $0 }.joined(separator: " · ") }
    return count ?? "Brak komentarzy"
  }
}

/// Nowy post: opcjonalny tytuł i treść z podpowiedziami `@` i `#`.
struct ChatWallPostSheet: View {
  let model: ChatConversation
  @Environment(AppData.self) private var data
  @Environment(\.dismiss) private var dismiss
  @State private var title = ""

  var body: some View {
    NavigationStack {
      VStack(alignment: .leading, spacing: 12) {
        TextField("Tytuł (opcjonalnie)", text: $title)
          .font(.headline)
          .padding(12)
          .background(APColor.soft, in: .rect(cornerRadius: 10))
          .onChange(of: title) { if title.count > ChatLimits.title { title = String(title.prefix(ChatLimits.title)) } }
          .padding(.horizontal, 12)
          .accessibilityHint("Najwyżej \(ChatLimits.title) znaków")
        Spacer(minLength: 0)
        ChatComposer(
          placeholder: "Co słychać? @ wspomina osobę lub agenta, # wstawia projekt, zadanie, notatkę…",
          sendLabel: "Opublikuj", focusOnAppear: true
        ) { body in
          guard await model.send(body, title: title, data: data) else { return false }
          dismiss()
          return true
        }
      }
      .padding(.top, 12)
      .navigationTitle("Nowy post")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Anuluj") { dismiss() } }
      }
    }
    .presentationDetents([.medium, .large])
  }
}

import APCore
import APDesign
import SwiftUI

/// Rozmowa w kanale: wiadomości od najstarszej (start na dole), starsze po przewinięciu w górę, nowe na
/// żywo, linia „Nowe” i kompozytor na dole. Wątek: arkusz na iPhonie, inspektor obok na iPadzie.
struct ChatChannelView: View {
  let slug: String
  /// Wiadomość z linku albo powiadomienia (`?m=`): wątek otwiera się od razu.
  var focus: String?
  @Environment(AppData.self) private var data
  @Environment(Router.self) private var router
  @Environment(\.horizontalSizeClass) private var sizeClass
  @State private var model: ChatConversation
  @State private var thread: ChatMessage?
  @State private var editing: ChatMessage?
  @State private var deleting: ChatMessage?
  @State private var showsPinned = false
  @State private var atBottom = true
  @State private var highlighted: String?
  @State private var events: ChatEventCursor?

  init(slug: String, focus: String? = nil) {
    self.slug = slug
    self.focus = focus
    _model = State(initialValue: ChatConversation(slug: slug))
  }

  var body: some View {
    ScrollViewReader { proxy in
      content
        .safeAreaInset(edge: .bottom, spacing: 0) {
          if model.loaded, !model.missing { composer(proxy) }
        }
        .task {
          if events == nil { events = ChatEventCursor(seq: data.lastChatSeq) }
          await model.load(data)
          await openFocus(proxy)
        }
        .onChange(of: router.refreshRequest) { Task { await model.load(data) } }
    }
    .navigationTitle(model.channel.map { "#\($0.name)" } ?? "#\(slug)")
    .navigationSubtitle(model.channel?.topic ?? "")
    .navigationBarTitleDisplayMode(.inline)
    .toolbar {
      ToolbarItem(placement: .primaryAction) {
        Button {
          showsPinned = true
        } label: {
          Label("Przypięte (\(model.pinned.count))", systemImage: "pin")
        }
        .disabled(!model.loaded)
      }
    }
    .onChange(of: data.chatRevision) {
      guard let events else { return }
      let list = events.take(data)
      Task { for e in list { await model.handle(e, data: data) } }
    }
    .onChange(of: model.newest?.id) { if atBottom { Task { await model.markRead(data) } } }
    .sheet(isPresented: $showsPinned) { pinnedSheet }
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
      "Usunąć wiadomość?", isPresented: deletingShown, titleVisibility: .visible, presenting: deleting
    ) { m in
      Button("Usuń", role: .destructive) {
        Task { if await ChatOps.delete(m, data: data) { model.deleted(m) } }
      }
    } message: { m in
      Text(m.replyCount > 0 ? "Odpowiedzi w wątku zostaną, a wiadomość zmieni się w „Wiadomość usunięta”." : "Tej operacji nie można cofnąć.")
    }
  }

  @ViewBuilder private var content: some View {
    if model.missing {
      ContentUnavailableView(
        "Nie znaleziono kanału", systemImage: "number",
        description: Text("Kanał mógł zostać usunięty albo adres jest nieprawidłowy."))
    } else if let error = model.error, model.messages.isEmpty {
      ContentUnavailableView("Brak połączenia", systemImage: "wifi.slash", description: Text(error))
    } else if !model.loaded {
      ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
    } else {
      messageList
    }
  }

  private var messageList: some View {
    ScrollView {
      LazyVStack(alignment: .leading, spacing: 0) {
        if model.hasMore {
          ProgressView()
            .frame(maxWidth: .infinity, minHeight: 44)
            .onAppear { Task { await model.loadOlder(data) } }
            .accessibilityLabel("Wczytywanie starszych wiadomości")
        } else if model.messages.isEmpty {
          ContentUnavailableView(
            "Nie ma jeszcze wiadomości", systemImage: "bubble.left.and.bubble.right",
            description: Text(data.canWrite ? "Napisz pierwszą: @ wspomina osobę lub agenta, # wstawia odnośnik." : ""))
            .padding(.top, 40)
        } else {
          Text("To początek kanału.")
            .font(.caption).foregroundStyle(APColor.sub)
            .frame(maxWidth: .infinity)
            .padding(.vertical, 16)
        }
        ForEach(items) { item in
          switch item {
          case .day(let date): ChatDayDivider(date: date)
          case .new: ChatNewDivider()
          case .message(let m, let grouped):
            ChatMessageRow(message: m, grouped: grouped, highlighted: highlighted == m.id || thread?.id == m.id, actions: actions)
              .id(m.id)
          }
        }
        Color.clear.frame(height: 1).id(Self.bottom)
          .onAppear {
            atBottom = true
            Task { await model.markRead(data) }
          }
          .onDisappear { atBottom = false }
      }
      .padding(.bottom, 8)
    }
    .defaultScrollAnchor(.bottom)
    .defaultScrollAnchor(.bottom, for: .sizeChanges)
    .scrollDismissesKeyboard(.interactively)
    .refreshable { await model.load(data) }
    .accessibilityLabel("Wiadomości: \(model.channel?.name ?? slug)")
  }

  private static let bottom = "chat-bottom"

  private var items: [ChatListItem] {
    ChatListItem.build(model.messages, meId: data.me?.id, lastReadAt: model.lastReadAt, hasMore: model.hasMore)
  }

  private var canPost: Bool { data.canWrite && !(model.channel?.archived ?? false) }

  @ViewBuilder private func composer(_ proxy: ScrollViewProxy) -> some View {
    ChatComposer(
      placeholder: "Napisz do #\(model.channel?.name ?? slug)…",
      disabledNote: !data.canWrite
        ? "Masz dostęp tylko do odczytu: nie możesz pisać w czacie."
        : (model.channel?.archived == true ? "Kanał jest w archiwum: nie można w nim pisać." : nil)
    ) { body in
      guard await model.send(body, data: data) else { return false }
      withMotionSafeAnimation(.snappy) { proxy.scrollTo(Self.bottom, anchor: .bottom) }
      return true
    }
  }

  private var actions: ChatMessageActions {
    var a = ChatMessageActions()
    a.canWrite = canPost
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

  /// Z arkusza wątku: najpierw zamknięcie arkusza (arkusz zadania otwiera szkielet aplikacji).
  private func openFromSheet(_ ref: ChatRef) {
    thread = nil
    Task {
      try? await Task.sleep(for: .milliseconds(350))
      open(ref)
    }
  }

  /// Wiadomość z linku: odpowiedź albo wiadomość z wątkiem otwiera wątek, inna jest wyróżniona na liście.
  private func openFocus(_ proxy: ScrollViewProxy) async {
    guard let focus, let client = data.client, let m = try? await client.chatMessage(focus) else { return }
    if let parent = m.parentId {
      if let known = model.messages.first(where: { $0.id == parent }) {
        thread = known
      } else {
        thread = try? await client.chatMessage(parent)
      }
    } else if m.replyCount > 0 {
      thread = m
    } else {
      highlighted = m.id
      try? await Task.sleep(for: .milliseconds(200))
      proxy.scrollTo(m.id, anchor: .center)
    }
  }

  private var pinnedSheet: some View {
    NavigationStack {
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 0) {
          if model.pinned.isEmpty {
            ContentUnavailableView(
              "Brak przypiętych wiadomości", systemImage: "pin",
              description: Text("Twórca kanału albo administrator może przypiąć ważne wiadomości."))
          }
          ForEach(model.pinned) { m in
            ChatMessageRow(message: m, actions: pinnedActions)
            Divider().padding(.leading, 58)
          }
        }
      }
      .navigationTitle("Przypięte wiadomości")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .confirmationAction) { Button("Gotowe") { showsPinned = false } }
      }
      .task { await model.loadPinned(data) }
    }
    .presentationDetents([.medium, .large])
  }

  /// W arkuszu przypiętych: wątek i odnośniki po zamknięciu arkusza.
  private var pinnedActions: ChatMessageActions {
    var a = actions
    a.onReply = { m in
      showsPinned = false
      Task {
        try? await Task.sleep(for: .milliseconds(350))
        thread = m
      }
    }
    a.onOpenRef = { ref in
      showsPinned = false
      Task {
        try? await Task.sleep(for: .milliseconds(350))
        open(ref)
      }
    }
    a.onEdit = { m in
      showsPinned = false
      Task {
        try? await Task.sleep(for: .milliseconds(350))
        editing = m
      }
    }
    return a
  }
}

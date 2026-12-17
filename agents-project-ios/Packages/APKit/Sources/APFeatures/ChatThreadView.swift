import APCore
import APDesign
import SwiftUI

/// Wątek: wiadomość główna, liczba odpowiedzi, odpowiedzi i własny kompozytor. Arkusz na iPhonie,
/// inspektor obok rozmowy na iPadzie.
struct ChatThreadView: View {
  let channel: ChatChannel?
  /// Zmieniona wiadomość główna (licznik odpowiedzi, reakcje) wraca do listy kanału.
  let onChanged: (ChatMessage) -> Void
  let onOpenRef: (ChatRef) -> Void
  /// Zamknięcie (inspektor na iPadzie); bez niego `dismiss` arkusza.
  var onClose: (() -> Void)?
  @Environment(AppData.self) private var data
  @Environment(\.dismiss) private var dismiss
  @State private var thread: ChatThread
  @State private var editing: ChatMessage?
  @State private var deleting: ChatMessage?
  @State private var events: ChatEventCursor?

  init(
    root: ChatMessage, channel: ChatChannel?, onChanged: @escaping (ChatMessage) -> Void,
    onOpenRef: @escaping (ChatRef) -> Void, onClose: (() -> Void)? = nil
  ) {
    self.onClose = onClose
    self.channel = channel
    self.onChanged = onChanged
    self.onOpenRef = onOpenRef
    _thread = State(initialValue: ChatThread(root: root))
  }

  var body: some View {
    NavigationStack {
      ScrollViewReader { proxy in
        ScrollView {
          LazyVStack(alignment: .leading, spacing: 0) {
            if let root = thread.root {
              ChatMessageRow(message: root, actions: actions(root: true))
              HStack(spacing: 8) {
                Text(
                  root.replyCount > 0
                    ? APCore.Text.plural(root.replyCount, ("odpowiedź", "odpowiedzi", "odpowiedzi")) : "Brak odpowiedzi"
                )
                .font(.caption.weight(.semibold))
                .foregroundStyle(APColor.sub)
                .fixedSize()
                Rectangle().fill(APColor.line).frame(height: 1)
              }
              .padding(.horizontal, 16)
              .padding(.vertical, 8)
              .accessibilityAddTraits(.isHeader)
            } else if thread.loaded {
              Text("Ta wiadomość nie istnieje albo została usunięta.")
                .font(.subheadline).foregroundStyle(APColor.sub).padding(16)
            }
            ForEach(Array(thread.replies.enumerated()), id: \.element.id) { i, reply in
              ChatMessageRow(message: reply, grouped: grouped(i), actions: actions(root: false))
            }
            if !thread.loaded { ProgressView().frame(maxWidth: .infinity).padding() }
            Color.clear.frame(height: 1).id(Self.bottom)
          }
          .padding(.bottom, 8)
        }
        .defaultScrollAnchor(.bottom)
        .scrollDismissesKeyboard(.interactively)
        .safeAreaInset(edge: .bottom, spacing: 0) {
          if thread.root != nil {
            ChatComposer(
              placeholder: "Odpowiedz w wątku…",
              disabledNote: !data.canWrite
                ? "Masz dostęp tylko do odczytu: nie możesz pisać w czacie."
                : (channel?.archived == true ? "Kanał jest w archiwum: nie można w nim pisać." : nil),
              sendLabel: "Wyślij odpowiedź"
            ) { body in
              guard await thread.send(body, data: data) != nil else { return false }
              if let root = thread.root { onChanged(root) }
              withMotionSafeAnimation(.snappy) { proxy.scrollTo(Self.bottom, anchor: .bottom) }
              return true
            }
          }
        }
      }
      .navigationTitle("Wątek")
      .navigationSubtitle(subtitle)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Zamknij", systemImage: "xmark") { close() }
        }
      }
    }
    .task {
      if events == nil { events = ChatEventCursor(seq: data.lastChatSeq) }
      await thread.load(data)
    }
    .onChange(of: data.chatRevision) {
      guard let events else { return }
      let list = events.take(data)
      Task {
        for e in list { await thread.handle(e, data: data) }
        if !list.isEmpty, let root = thread.root { onChanged(root) }
      }
    }
    .sheet(item: $editing) { m in
      ChatEditSheet(message: m) { updated in
        thread.upsert(updated)
        if updated.isRoot { onChanged(updated) }
      }
    }
    .confirmationDialog(
      "Usunąć wiadomość?", isPresented: deletingShown, titleVisibility: .visible, presenting: deleting
    ) { m in
      Button("Usuń", role: .destructive) {
        Task {
          guard await ChatOps.delete(m, data: data) else { return }
          thread.deleted(m)
          if m.isRoot {
            if m.replyCount > 0 { onChanged(m.tombstone) } else { close() }
          } else if let root = thread.root {
            onChanged(root)
          }
        }
      }
    } message: { _ in
      Text("Tej operacji nie można cofnąć.")
    }
  }

  private static let bottom = "thread-bottom"

  private func close() {
    if let onClose { onClose() } else { dismiss() }
  }

  private var subtitle: String {
    guard let channel else { return "" }
    return channel.isWall ? "Tablica" : "#\(channel.name)"
  }

  private func grouped(_ i: Int) -> Bool {
    guard i > 0 else { return false }
    let a = thread.replies[i - 1]
    let b = thread.replies[i]
    return a.author?.id != nil && a.author?.id == b.author?.id && !a.deleted && !b.deleted
      && b.createdAt.timeIntervalSince(a.createdAt) < ChatLimits.groupInterval
  }

  private var deletingShown: Binding<Bool> {
    Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } })
  }

  private func actions(root: Bool) -> ChatMessageActions {
    var a = ChatMessageActions()
    a.canWrite = data.canWrite && channel?.archived != true
    a.meId = data.me?.id
    a.isAdmin = data.me?.role == .admin
    a.canManage = channel?.canManage ?? false
    a.showsThread = false
    a.onReact = { m, code in
      Task {
        guard let updated = await ChatOps.react(m, code, data: data) else { return }
        thread.upsert(updated)
        if updated.isRoot { onChanged(updated) }
      }
    }
    a.onEdit = { editing = $0 }
    a.onPin = { m in
      Task {
        guard let updated = await ChatOps.pin(m, data: data) else { return }
        thread.upsert(updated)
        onChanged(updated)
      }
    }
    a.onDelete = { deleting = $0 }
    a.onOpenRef = onOpenRef
    a.link = { ChatOps.link($0, data: data) }
    return a
  }
}

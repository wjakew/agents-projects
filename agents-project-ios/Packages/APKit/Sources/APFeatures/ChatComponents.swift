import APCore
import APDesign
import SwiftUI

// Elementy wiadomości czatu w stylu Jiry/Teams (lista, nie dymki): autor, treść z wzmiankami
// i odnośnikami, reakcje i podsumowanie wątku. Wspólne dla kanału, wątku i Tablicy.

extension ChatReactionCode {
  /// Symbol SF zamiast emoji (ten sam wygląd na każdym urządzeniu).
  var symbol: String {
    switch self {
    case .like: "hand.thumbsup"
    case .done: "checkmark.circle"
    case .eyes: "eye"
    case .question: "questionmark.circle"
    case .celebrate: "party.popper"
    case .blocked: "hand.raised"
    }
  }
}

extension ChatRefType {
  var icon: APIcon {
    switch self {
    case .task: .list
    case .project: .folder
    case .note: .note
    case .diagram: .diagram
    case .artifact: .artifact
    }
  }
}

/// Co wolno zrobić z wiadomością i co się dzieje po wybraniu działania.
struct ChatMessageActions {
  var canWrite = false
  var meId: String?
  var isAdmin = false
  /// Twórca kanału albo administrator (przypinanie).
  var canManage = false
  /// Podsumowanie wątku pod wiadomością (w samym wątku bez niego).
  var showsThread = true
  var onReply: (ChatMessage) -> Void = { _ in }
  var onReact: (ChatMessage, ChatReactionCode) -> Void = { _, _ in }
  var onEdit: (ChatMessage) -> Void = { _ in }
  var onPin: (ChatMessage) -> Void = { _ in }
  var onDelete: (ChatMessage) -> Void = { _ in }
  var onOpenRef: (ChatRef) -> Void = { _ in }
  var link: (ChatMessage) -> URL? = { _ in nil }

  func isAuthor(_ m: ChatMessage) -> Bool { m.author?.id != nil && m.author?.id == meId }
  func canEdit(_ m: ChatMessage) -> Bool { canWrite && !m.deleted && isAuthor(m) }
  func canDelete(_ m: ChatMessage) -> Bool { canWrite && !m.deleted && (isAuthor(m) || isAdmin) }
  func canPin(_ m: ChatMessage) -> Bool { canManage && !m.deleted && m.isRoot }
  func canReply(_ m: ChatMessage) -> Bool { showsThread && m.isRoot && (canWrite || m.replyCount > 0) }
}

/// Wiadomość na liście: awatar, nagłówek (bez niego w grupie kolejnych wiadomości autora), treść,
/// odnośniki, reakcje i wątek. Przytrzymanie otwiera menu działań; VoiceOver dostaje je jako akcje.
struct ChatMessageRow: View {
  let message: ChatMessage
  var grouped = false
  var highlighted = false
  let actions: ChatMessageActions
  @ScaledMetric(relativeTo: .body) private var avatarSize: CGFloat = 32

  var body: some View {
    HStack(alignment: .top, spacing: 10) {
      if grouped {
        Color.clear.frame(width: avatarSize, height: 1)
      } else {
        ChatAvatar(principal: message.author, size: 32)
      }
      VStack(alignment: .leading, spacing: 6) {
        if !grouped { ChatAuthorLine(message: message) }
        ChatMessageContent(message: message, actions: actions)
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
    .padding(.horizontal, 16)
    .padding(.top, grouped ? 2 : 10)
    .padding(.bottom, 4)
    .background(highlighted ? APColor.bluebg : Color.clear)
    .contentShape(.rect)
    .contextMenu { ChatMessageMenu(message: message, actions: actions) }
    .chatAccessibility(message, actions: actions)
  }
}

/// Treść wiadomości bez nagłówka: tytuł posta, markdown, odnośniki, artefakt, reakcje i wątek.
struct ChatMessageContent: View {
  let message: ChatMessage
  let actions: ChatMessageActions
  /// Podsumowanie wątku pod treścią (Tablica ma własną stopkę z komentarzami).
  var showsSummary = true

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      if message.deleted {
        Text("Wiadomość usunięta").font(.subheadline.italic()).foregroundStyle(APColor.sub)
      } else {
        if let title = message.title, !title.isEmpty {
          Text(title).font(.headline).foregroundStyle(APColor.ink)
        }
        ChatBodyView(message: message, onOpenRef: actions.onOpenRef)
        if !message.refs.isEmpty {
          FlowLayout(spacing: 6) {
            ForEach(message.refs) { ref in ChatRefChip(ref: ref) { actions.onOpenRef(ref) } }
          }
        }
        if let artifact = message.artifactPreview {
          ChatArtifactCard(ref: artifact) { actions.onOpenRef(artifact) }
        }
        if !message.reactions.isEmpty {
          ChatReactionsRow(message: message, actions: actions)
        }
      }
      if showsSummary, actions.showsThread, message.isRoot, message.replyCount > 0 {
        ChatThreadSummary(message: message) { actions.onReply(message) }
      }
    }
  }
}

/// Imię, znacznik agenta, godzina, „(edytowano)”, źródło i przypięcie.
struct ChatAuthorLine: View {
  let message: ChatMessage
  var withDate = false

  var body: some View {
    FlowLayout(spacing: 6) {
      Text(message.author?.name ?? "Usunięty użytkownik").font(.subheadline.weight(.semibold))
        .foregroundStyle(APColor.ink)
      if message.author?.kind == .agent { Lozenge("Agent", tone: .agent) }
      Text(withDate ? "\(ChatText.dayLabel(message.createdAt)), \(ChatText.time(message.createdAt))" : ChatText.time(message.createdAt))
        .font(.caption).foregroundStyle(APColor.sub)
      if message.editedAt != nil, !message.deleted {
        Text("(edytowano)").font(.caption).foregroundStyle(APColor.sub)
      }
      if let hint = message.source.hint, message.author?.kind == .agent || message.source == .mobile {
        Text(hint).font(.caption).foregroundStyle(APColor.sub)
      }
      if message.pinned != nil, !withDate { ChatPinnedMark() }
    }
  }
}

struct ChatPinnedMark: View {
  var by: Principal?

  var body: some View {
    Label {
      Text(by.map { "Przypięte przez \($0.name)" } ?? "Przypięte")
    } icon: {
      Image(systemName: "pin.fill")
    }
    .font(.caption2.weight(.semibold))
    .foregroundStyle(APColor.amber)
    .padding(.horizontal, 6)
    .padding(.vertical, 2)
    .background(APColor.amberbg, in: .rect(cornerRadius: 3))
  }
}

/// Awatar osoby albo agenta (agent w kolorze motywu).
struct ChatAvatar: View {
  let principal: Principal?
  var size: CGFloat = 32

  var body: some View {
    if let principal {
      if principal.kind == .agent {
        Avatar(agentNamed: principal.name, size: size)
      } else {
        Avatar(name: principal.name, colorHex: principal.avatarColor, size: size)
      }
    } else {
      Avatar(name: "?", colorHex: "#8590a2", size: size)
    }
  }
}

/// Markdown wiadomości z wyróżnionymi wzmiankami i odnośnikami `#KLUCZ` (stuknięcie otwiera obiekt).
struct ChatBodyView: View {
  let message: ChatMessage
  let onOpenRef: (ChatRef) -> Void

  var body: some View {
    MarkdownView(ChatText.decorate(message.body, mentions: message.mentions, refs: message.refs))
      .environment(\.inlineDecorator, InlineDecorator(apply: Self.decorate))
      .environment(
        \.openURL,
        OpenURLAction { url in
          switch url.scheme {
          case ChatText.refScheme:
            let key = url.absoluteString.dropFirst(ChatText.refScheme.count + 1)
            let ref = message.refs.first { $0.key == key } ?? ChatRef(type: ChatRefType(key: String(key)), key: String(key))
            onOpenRef(ref)
            return .handled
          case ChatText.mentionScheme: return .handled
          default: return .systemAction
          }
        })
  }

  /// Wzmianka: tło i kolor (agent fioletowy); odnośnik: klucz pogrubiony w kolorze linku.
  nonisolated static func decorate(_ text: AttributedString) -> AttributedString {
    var out = text
    for run in out.runs {
      guard let link = run.link else { continue }
      switch link.scheme {
      case ChatText.mentionScheme:
        let agent = link.absoluteString.hasSuffix("agent")
        out[run.range].link = nil
        out[run.range].foregroundColor = agent ? APColor.agent : APColor.blue
        out[run.range].backgroundColor = agent ? APColor.agentbg : APColor.bluebg
        out[run.range].inlinePresentationIntent = .stronglyEmphasized
      case ChatText.refScheme:
        out[run.range].foregroundColor = APColor.blue
        out[run.range].inlinePresentationIntent = .stronglyEmphasized
      default:
        break
      }
    }
    return out
  }
}

/// Odnośnik do obiektu jako „smart link”: ikona, klucz, tytuł i status zadania; niedostępny przerywany.
struct ChatRefChip: View {
  let ref: ChatRef
  let open: () -> Void

  var body: some View {
    if ref.available {
      Button(action: open) {
        HStack(spacing: 5) {
          Icon(ref.type.icon, size: 12).foregroundStyle(APColor.sub)
          Text(ref.key).font(.caption.monospaced().weight(.semibold)).foregroundStyle(APColor.blue)
          if let title = ref.title {
            Text(title).font(.caption).foregroundStyle(APColor.ink).lineLimit(1).layoutPriority(-1)
          }
          if ref.type == .task, let status = ref.status { StatusLozenge(status) }
        }
        .padding(.horizontal, 6)
        .padding(.vertical, 4)
        .frame(minHeight: 28)
        .background(APColor.bg, in: .rect(cornerRadius: 4))
        .overlay(RoundedRectangle(cornerRadius: 4).stroke(APColor.line))
        .padding(.vertical, 8)
        .contentShape(.rect)
      }
      .buttonStyle(.plain)
      .padding(.vertical, -8)
      .accessibilityLabel("\(ref.type.label) \(ref.key)\(ref.title.map { ", \($0)" } ?? "")")
      .accessibilityValue(ref.status.map { A11yText.status($0) } ?? "")
      .accessibilityHint("Otwiera obiekt")
    } else {
      HStack(spacing: 4) {
        Text(ref.key).font(.caption.monospaced())
        Text("· niedostępne").font(.caption)
      }
      .foregroundStyle(APColor.sub)
      .padding(.horizontal, 6)
      .padding(.vertical, 4)
      .overlay(RoundedRectangle(cornerRadius: 4).stroke(APColor.line, style: StrokeStyle(lineWidth: 1, dash: [3, 2])))
      .accessibilityElement(children: .ignore)
      .accessibilityLabel("\(ref.key), obiekt usunięty albo poza Twoim dostępem")
    }
  }
}

/// Podgląd pierwszego artefaktu pod wiadomością.
struct ChatArtifactCard: View {
  let ref: ChatRef
  let open: () -> Void

  var body: some View {
    HStack(spacing: 12) {
      Icon(.artifact, size: 18)
        .foregroundStyle(APColor.blue)
        .frame(width: 36, height: 36)
        .background(APColor.bluebg, in: .rect(cornerRadius: 6))
      VStack(alignment: .leading, spacing: 2) {
        Text(ref.title ?? ref.key).font(.subheadline.weight(.semibold)).foregroundStyle(APColor.ink).lineLimit(2)
        Text("Artefakt \(ref.key)\(ref.project.map { " · \($0.name)" } ?? "")")
          .font(.caption).foregroundStyle(APColor.sub).lineLimit(1)
      }
      Spacer(minLength: 0)
      Button("Otwórz", action: open)
        .font(.subheadline.weight(.medium))
        .frame(minHeight: 44)
        .accessibilityLabel("Otwórz artefakt \(ref.title ?? ref.key)")
    }
    .padding(10)
    .frame(maxWidth: 420, alignment: .leading)
    .background(APColor.side, in: .rect(cornerRadius: 8))
    .overlay(RoundedRectangle(cornerRadius: 8).stroke(APColor.line))
  }
}

/// Reakcje pod wiadomością; moja wyróżniona, stuknięcie dodaje albo cofa.
struct ChatReactionsRow: View {
  let message: ChatMessage
  let actions: ChatMessageActions

  var body: some View {
    FlowLayout(spacing: 6) {
      ForEach(message.reactions) { reaction in
        Button {
          actions.onReact(message, reaction.code)
        } label: {
          HStack(spacing: 4) {
            Image(systemName: reaction.code.symbol).imageScale(.small)
            Text("\(reaction.count)").font(.caption.weight(.semibold)).monospacedDigit()
          }
          .foregroundStyle(reaction.mine ? APColor.blue : APColor.sub)
          .padding(.horizontal, 8)
          .frame(minHeight: 28)
          .background(reaction.mine ? APColor.bluebg : APColor.soft, in: .capsule)
          .overlay(Capsule().stroke(reaction.mine ? APColor.blue : Color.clear))
          .padding(.vertical, 8)
          .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .padding(.vertical, -8)
        .disabled(!actions.canWrite)
        .accessibilityLabel("\(reaction.code.label): \(reaction.count)")
        .accessibilityValue(reaction.mine ? "Twoja reakcja" : "")
        .accessibilityHint(reaction.whoText)
        .help(reaction.whoText)
      }
      if actions.canWrite {
        ChatReactionMenu(message: message, actions: actions) {
          Image(systemName: "face.smiling").imageScale(.small)
            .foregroundStyle(APColor.sub)
            .padding(.horizontal, 8)
            .frame(minHeight: 28)
            .background(APColor.soft, in: .capsule)
        }
      }
    }
  }
}

/// Menu sześciu reakcji (zaznaczone moje).
struct ChatReactionMenu<MenuLabel: View>: View {
  let message: ChatMessage
  let actions: ChatMessageActions
  @ViewBuilder let label: () -> MenuLabel

  var body: some View {
    Menu {
      ForEach(ChatReactionCode.allCases) { code in
        let mine = message.reactions.contains { $0.code == code && $0.mine }
        Button(mine ? "\(code.label) (cofnij)" : code.label, systemImage: code.symbol) {
          actions.onReact(message, code)
        }
      }
    } label: {
      label()
    }
    .accessibilityLabel("Dodaj reakcję")
  }
}

/// „3 odpowiedzi · ostatnia 14:05” z awatarami ostatnich autorów; otwiera wątek.
struct ChatThreadSummary: View {
  let message: ChatMessage
  let open: () -> Void

  var body: some View {
    Button(action: open) {
      HStack(spacing: 6) {
        HStack(spacing: -6) {
          ForEach(message.replyAuthors.prefix(3)) { author in
            ChatAvatar(principal: author, size: 20)
              .overlay(Circle().stroke(APColor.bg, lineWidth: 1.5))
          }
        }
        Text(Self.text(message)).font(.caption.weight(.semibold)).foregroundStyle(APColor.blue)
        Image(systemName: "chevron.right").font(.caption2).foregroundStyle(APColor.sub)
      }
      .frame(minHeight: 44, alignment: .leading)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityLabel(Self.text(message))
    .accessibilityHint("Otwiera wątek")
  }

  static func text(_ m: ChatMessage) -> String {
    let count = APCore.Text.plural(m.replyCount, ("odpowiedź", "odpowiedzi", "odpowiedzi"))
    guard let last = m.lastReplyAt else { return count }
    let when = Calendar.current.isDateInToday(last) ? ChatText.time(last) : ChatText.listTime(last)
    return "\(count) · ostatnia \(when)"
  }
}

/// Działania z przytrzymania wiadomości.
struct ChatMessageMenu: View {
  let message: ChatMessage
  let actions: ChatMessageActions

  var body: some View {
    if actions.canWrite, !message.deleted {
      ControlGroup {
        ForEach(ChatReactionCode.allCases.prefix(3)) { reactionButton($0) }
      }
      ControlGroup {
        ForEach(ChatReactionCode.allCases.suffix(3)) { reactionButton($0) }
      }
    }
    if actions.canReply(message) {
      Button("Odpowiedz w wątku", systemImage: "bubble.left.and.text.bubble.right") { actions.onReply(message) }
    }
    if !message.deleted {
      Button("Kopiuj tekst", systemImage: "doc.on.doc") { UIPasteboard.general.string = message.body }
    }
    if let url = actions.link(message) {
      Button("Kopiuj link", systemImage: "link") { UIPasteboard.general.url = url }
      ShareLink(item: url) { Label("Udostępnij", systemImage: "square.and.arrow.up") }
    }
    if actions.canEdit(message) {
      Button("Edytuj", systemImage: "pencil") { actions.onEdit(message) }
    }
    if actions.canPin(message) {
      Button(message.pinned == nil ? "Przypnij" : "Odepnij", systemImage: message.pinned == nil ? "pin" : "pin.slash") {
        actions.onPin(message)
      }
    }
    if actions.canDelete(message) {
      Button("Usuń", systemImage: "trash", role: .destructive) { actions.onDelete(message) }
    }
  }

  private func reactionButton(_ code: ChatReactionCode) -> some View {
    let mine = message.reactions.contains { $0.code == code && $0.mine }
    return Button {
      actions.onReact(message, code)
    } label: {
      Label(code.label, systemImage: mine ? "\(code.symbol).fill" : code.symbol)
    }
  }
}

extension View {
  /// VoiceOver: „autor, godzina, treść, reakcje” jednym elementem i działania z menu jako akcje.
  func chatAccessibility(_ m: ChatMessage, actions: ChatMessageActions) -> some View {
    modifier(ChatMessageAccessibility(message: m, actions: actions))
  }
}

private struct ChatMessageAccessibility: ViewModifier {
  let message: ChatMessage
  let actions: ChatMessageActions

  func body(content: Content) -> some View {
    content
      .accessibilityElement(children: .ignore)
      .accessibilityLabel(Self.label(message))
      .accessibilityActions {
        if actions.canReply(message) {
          Button(message.replyCount > 0 ? "Otwórz wątek" : "Odpowiedz w wątku") { actions.onReply(message) }
        }
        ForEach(message.refs.filter(\.available)) { ref in
          Button("Otwórz \(ref.key)") { actions.onOpenRef(ref) }
        }
        if actions.canWrite, !message.deleted {
          ForEach(ChatReactionCode.allCases) { code in
            Button("Reakcja: \(code.label)") { actions.onReact(message, code) }
          }
        }
        if !message.deleted {
          Button("Kopiuj tekst") { UIPasteboard.general.string = message.body }
        }
        if actions.canEdit(message) { Button("Edytuj") { actions.onEdit(message) } }
        if actions.canPin(message) {
          Button(message.pinned == nil ? "Przypnij" : "Odepnij") { actions.onPin(message) }
        }
        if actions.canDelete(message) { Button("Usuń") { actions.onDelete(message) } }
      }
  }

  static func label(_ m: ChatMessage) -> String {
    var parts = [m.author?.name ?? "Usunięty użytkownik"]
    if m.author?.kind == .agent { parts.append("agent") }
    parts.append(ChatText.time(m.createdAt))
    if m.deleted {
      parts.append("wiadomość usunięta")
    } else {
      if let title = m.title, !title.isEmpty { parts.append(title) }
      parts.append(ChatText.plain(m.body))
    }
    if m.pinned != nil { parts.append("przypięte") }
    if !m.reactions.isEmpty {
      parts.append("reakcje: " + m.reactions.map { "\($0.code.label) \($0.count)" }.joined(separator: ", "))
    }
    if m.isRoot, m.replyCount > 0 { parts.append(ChatThreadSummary.text(m)) }
    return parts.joined(separator: ", ")
  }
}

/// Nagłówek dnia na liście wiadomości.
struct ChatDayDivider: View {
  let date: Date

  var body: some View {
    HStack(spacing: 10) {
      Rectangle().fill(APColor.line).frame(height: 1)
      Text(ChatText.dayLabel(date))
        .font(.caption.weight(.semibold))
        .foregroundStyle(APColor.sub)
        .padding(.horizontal, 10)
        .padding(.vertical, 3)
        .overlay(Capsule().stroke(APColor.line))
        .fixedSize()
      Rectangle().fill(APColor.line).frame(height: 1)
    }
    .padding(.horizontal, 16)
    .padding(.vertical, 10)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(ChatText.dayLabel(date))
    .accessibilityAddTraits(.isHeader)
  }
}

/// Czerwona linia nad pierwszą nieprzeczytaną wiadomością.
struct ChatNewDivider: View {
  var body: some View {
    HStack(spacing: 8) {
      Rectangle().fill(APColor.red).frame(height: 1)
      Text("NOWE").font(.caption.weight(.bold)).foregroundStyle(APColor.red)
    }
    .padding(.horizontal, 16)
    .padding(.vertical, 6)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("Nowe wiadomości")
  }
}

/// Elementy listy wiadomości: dni, linia „Nowe” i wiadomości z grupowaniem jak w webie.
enum ChatListItem: Identifiable {
  case day(Date)
  case new
  case message(ChatMessage, grouped: Bool)

  var id: String {
    switch self {
    case .day(let date): "day-\(date.timeIntervalSince1970)"
    case .new: "new"
    case .message(let m, _): m.id
    }
  }

  static func build(
    _ messages: [ChatMessage], meId: String?, lastReadAt: Date?, hasMore: Bool, calendar: Calendar = .current
  ) -> [ChatListItem] {
    var items: [ChatListItem] = []
    var newShown = false
    for (i, m) in messages.enumerated() {
      let before = i > 0 ? messages[i - 1] : nil
      let newDay = before.map { !calendar.isDate($0.createdAt, inSameDayAs: m.createdAt) } ?? true
      var isNew = false
      if !newShown, let lastReadAt, m.createdAt > lastReadAt, let author = m.author, author.id != meId, i > 0 || !hasMore {
        isNew = true
        newShown = true
      }
      var grouped = false
      if let before, !newDay, !isNew, let author = m.author, before.author?.id == author.id, !before.deleted, !m.deleted,
        before.replyCount == 0, m.title == nil,
        m.createdAt.timeIntervalSince(before.createdAt) < ChatLimits.groupInterval
      {
        grouped = true
      }
      if newDay { items.append(.day(calendar.startOfDay(for: m.createdAt))) }
      if isNew { items.append(.new) }
      items.append(.message(m, grouped: grouped))
    }
    return items
  }
}

extension View {
  /// Wątek obok rozmowy (kanał, Tablica): arkusz w wąskim układzie, inspektor obok w szerokim.
  func chatThread(
    _ thread: Binding<ChatMessage?>, compact: Bool,
    @ViewBuilder sheet: @escaping (ChatMessage) -> some View,
    @ViewBuilder inspector: @escaping (ChatMessage) -> some View
  ) -> some View {
    modifier(ChatThreadPresentation(thread: thread, compact: compact, sheet: sheet, inspector: inspector))
  }
}

/// Tylko jedna prezentacja wątku naraz. `.inspector` w wąskim układzie sam jest arkuszem: obok `.sheet`
/// na ekranie ze stosu nawigacji otwarcie wątku (np. z odpowiedzią agenta) zrywało stos karty Czat. Ekran
/// wracał do listy kanałów, ścieżka stosu zostawała z kanałem, a kanały przestawały się otwierać.
private struct ChatThreadPresentation<Sheet: View, Inspector: View>: ViewModifier {
  @Binding var thread: ChatMessage?
  let compact: Bool
  let sheet: (ChatMessage) -> Sheet
  let inspector: (ChatMessage) -> Inspector

  func body(content: Content) -> some View {
    if compact {
      content.sheet(item: $thread) { root in
        sheet(root)
          .presentationDetents([.medium, .large])
          .presentationDragIndicator(.visible)
      }
    } else {
      content.inspector(isPresented: Binding(get: { thread != nil }, set: { if !$0 { thread = nil } })) {
        if let root = thread {
          inspector(root)
            .id(root.id)
            .inspectorColumnWidth(min: 320, ideal: 380, max: 520)
        }
      }
    }
  }
}

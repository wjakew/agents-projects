import APCore
import APDesign
import APNetworking
import SwiftUI

/// Podpowiedź kompozytora: osoba albo agent (`@`) albo obiekt (`#`).
enum ChatSuggestion: Identifiable, Hashable {
  case person(Principal)
  case object(type: ChatRefType, key: String, title: String, subtitle: String)

  var id: String {
    switch self {
    case .person(let p): "p-\(p.id)"
    case .object(let type, let key, _, _): "o-\(type.rawValue)-\(key)"
    }
  }

  /// Tekst wstawiany po `@` albo `#`.
  var insertion: String {
    switch self {
    case .person(let p): p.name
    case .object(_, let key, _, _): key
    }
  }
}

/// Kompozytor czatu (Liquid Glass na dole ekranu): pole wielowierszowe (Return to nowa linia), przycisk
/// wysyłania, formatowanie B / I / kod i podpowiedzi `@` oraz `#` nad polem, jak w webie.
struct ChatComposer: View {
  let placeholder: String
  /// Stały tekst zamiast pola (przeglądający, kanał w archiwum).
  var disabledNote: String?
  /// Treść na start (edycja wiadomości).
  var initialText = ""
  var sendLabel = "Wyślij"
  var focusOnAppear = false
  /// Wysyła treść; `true` czyści pole.
  let onSend: (String) async -> Bool
  @Environment(AppData.self) private var data
  @State private var text = ""
  @State private var selection: TextSelection?
  @State private var suggestions: [ChatSuggestion] = []
  @State private var sending = false
  @FocusState private var focused: Bool

  var body: some View {
    if let disabledNote {
      Label(disabledNote, systemImage: "lock")
        .font(.subheadline)
        .foregroundStyle(APColor.sub)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .apGlass(in: .rect(cornerRadius: 22))
        .padding(.horizontal, 12)
        .padding(.bottom, 8)
    } else {
      VStack(spacing: 8) {
        if !suggestions.isEmpty { suggestionList }
        VStack(spacing: 6) {
          HStack(alignment: .bottom, spacing: 8) {
            TextField(placeholder, text: $text, selection: $selection, axis: .vertical)
              .lineLimit(1...8)
              .focused($focused)
              .padding(.vertical, 8)
              .padding(.leading, 6)
              .accessibilityLabel(placeholder)
              .accessibilityHint("Markdown. @ wspomina osobę lub agenta, # wstawia odnośnik do obiektu.")
            Button {
              send()
            } label: {
              Image(systemName: sending ? "ellipsis" : "arrow.up")
                .font(.body.weight(.semibold))
                .frame(width: 24, height: 24)
            }
            .buttonStyle(.glassProminent)
            .buttonBorderShape(.circle)
            .disabled(!canSend)
            .keyboardShortcut(.return, modifiers: .command)
            .accessibilityLabel(sendLabel)
          }
          formattingBar
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .apGlass(in: .rect(cornerRadius: 22))
      }
      .padding(.horizontal, 12)
      .padding(.bottom, 8)
      .task(id: tokenKey) { await suggest() }
      .onAppear {
        if text.isEmpty, !initialText.isEmpty { text = initialText }
        if focusOnAppear { focused = true }
      }
    }
  }

  private var trimmed: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var canSend: Bool { !trimmed.isEmpty && text.count <= ChatLimits.body && !sending }

  private var formattingBar: some View {
    HStack(spacing: 2) {
      tool("bold", "Pogrubienie") { MarkdownEdit.wrap($0, $1, marker: "**") }
      tool("italic", "Kursywa") { MarkdownEdit.wrap($0, $1, marker: "*") }
      tool("chevron.left.forwardslash.chevron.right", "Kod w tekście") { MarkdownEdit.wrap($0, $1, marker: "`") }
      tool("at", "Wspomnij osobę lub agenta") { MarkdownEdit.insertTrigger($0, $1, "@") }
      tool("number", "Wstaw odnośnik do obiektu") { MarkdownEdit.insertTrigger($0, $1, "#") }
      Spacer(minLength: 0)
      if text.count > ChatLimits.body - 500 {
        Text("\(text.count)/\(ChatLimits.body)")
          .font(.caption.monospacedDigit())
          .foregroundStyle(text.count > ChatLimits.body ? APColor.red : APColor.sub)
          .accessibilityLabel("Znaki: \(text.count) z \(ChatLimits.body)")
      }
    }
    .foregroundStyle(APColor.sub)
  }

  private func tool(
    _ symbol: String, _ label: String, _ edit: @escaping (String, Range<Int>) -> MarkdownEdit.Result
  ) -> some View {
    Button {
      apply(edit)
      focused = true
    } label: {
      Image(systemName: symbol).frame(width: 36, height: 32).contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityLabel(label)
  }

  // MARK: Podpowiedzi

  private var suggestionList: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 0) {
        ForEach(suggestions) { suggestion in
          Button {
            insert(suggestion)
          } label: {
            SuggestionRow(suggestion: suggestion)
          }
          .buttonStyle(.plain)
          if suggestion != suggestions.last { Divider().padding(.leading, 48) }
        }
      }
    }
    .scrollBounceBehavior(.basedOnSize)
    .frame(maxHeight: 220)
    .fixedSize(horizontal: false, vertical: true)
    .background(APColor.bg, in: .rect(cornerRadius: 14))
    .overlay(RoundedRectangle(cornerRadius: 14).stroke(APColor.line))
    .accessibilityElement(children: .contain)
    .accessibilityLabel("Podpowiedzi")
  }

  /// Zaznaczenie w przesunięciach znaków (jak w `MarkdownEdit`).
  private var cursor: Range<Int> {
    guard case .selection(let range) = selection?.indices, range.upperBound <= text.endIndex else {
      return text.count..<text.count
    }
    return text.distance(from: text.startIndex, to: range.lowerBound)..<text.distance(from: text.startIndex, to: range.upperBound)
  }

  private var token: ChatText.Token? { ChatText.activeToken(in: text, cursor: cursor.upperBound) }

  private var tokenKey: String {
    guard let token else { return "" }
    return "\(token.trigger.rawValue)\(token.query)"
  }

  private func suggest() async {
    guard let token, let client = data.client else {
      suggestions = []
      return
    }
    if token.trigger == .ref, token.query.isEmpty {
      suggestions = []
      return
    }
    try? await Task.sleep(for: .milliseconds(150))
    guard !Task.isCancelled else { return }
    switch token.trigger {
    case .mention:
      let people = (try? await client.searchPrincipals(token.query, limit: 8)) ?? []
      guard !Task.isCancelled else { return }
      suggestions = people.map(ChatSuggestion.person)
    case .ref:
      async let hits = try? client.search(token.query, limit: 10)
      async let artifacts = try? client.artifactList(query: token.query)
      let (h, a) = await (hits ?? [], artifacts ?? [])
      guard !Task.isCancelled else { return }
      suggestions =
        h.map { .object(type: ChatRefType(rawValue: $0.type.rawValue) ?? .task, key: $0.key, title: $0.title, subtitle: $0.subtitle) }
        + a.prefix(4).map { .object(type: .artifact, key: $0.key, title: $0.title, subtitle: $0.project?.name ?? "Artefakt") }
    }
  }

  private func insert(_ suggestion: ChatSuggestion) {
    guard let token else { return }
    let result = ChatText.insert(suggestion.insertion, for: token, in: text)
    text = result.text
    let at = text.index(text.startIndex, offsetBy: min(result.cursor, text.count))
    selection = TextSelection(insertionPoint: at)
    suggestions = []
    focused = true
  }

  private func apply(_ edit: (String, Range<Int>) -> MarkdownEdit.Result) {
    let result = edit(text, cursor)
    text = result.text
    let start = text.index(text.startIndex, offsetBy: min(result.selection.lowerBound, text.count))
    let end = text.index(text.startIndex, offsetBy: min(result.selection.upperBound, text.count))
    selection = TextSelection(range: start..<end)
  }

  private func send() {
    guard canSend else { return }
    let body = trimmed
    sending = true
    Task {
      defer { sending = false }
      if await onSend(body) {
        text = ""
        selection = nil
        suggestions = []
      }
    }
  }
}

private struct SuggestionRow: View {
  let suggestion: ChatSuggestion

  var body: some View {
    HStack(spacing: 10) {
      switch suggestion {
      case .person(let p):
        ChatAvatar(principal: p, size: 28)
        Text(p.name).font(.subheadline).foregroundStyle(APColor.ink)
        if p.kind == .agent { Lozenge("Agent", tone: .agent) }
      case .object(let type, let key, let title, let subtitle):
        Icon(type.icon, size: 16).foregroundStyle(APColor.sub).frame(width: 28)
        VStack(alignment: .leading, spacing: 1) {
          HStack(spacing: 6) {
            Text(key).font(.caption.monospaced().weight(.semibold)).foregroundStyle(APColor.blue)
            Text(title).font(.subheadline).foregroundStyle(APColor.ink).lineLimit(1)
          }
          if !subtitle.isEmpty, subtitle != key {
            Text(subtitle).font(.caption).foregroundStyle(APColor.sub).lineLimit(1)
          }
        }
      }
      Spacer(minLength: 0)
    }
    .padding(.horizontal, 10)
    .frame(minHeight: 44)
    .contentShape(.rect)
    .accessibilityElement(children: .combine)
  }
}

extension MarkdownEdit {
  /// Znak `@` albo `#` w miejscu kursora (ze spacją przed nim w środku słowa): otwiera podpowiedzi.
  static func insertTrigger(_ text: String, _ selection: Range<Int>, _ trigger: String) -> Result {
    var chars = Array(text)
    let at = min(selection.lowerBound, chars.count)
    let needsSpace = at > 0 && !chars[at - 1].isWhitespace
    let inserted = Array((needsSpace ? " " : "") + trigger)
    chars.replaceSubrange(at..<min(selection.upperBound, chars.count), with: inserted)
    let cursor = at + inserted.count
    return Result(text: String(chars), selection: cursor..<cursor)
  }
}

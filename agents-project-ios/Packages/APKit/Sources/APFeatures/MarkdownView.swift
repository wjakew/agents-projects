import APCore
import APDesign
import APNetworking
import SwiftUI

/// Markdown notatki albo opisu zadania narysowany natywnie (bloki jak w webie).
/// `onToggleTask` pozwala odhaczać listy zadań bez wchodzenia w edycję.
struct MarkdownView: View {
  let blocks: [MarkdownBlock]
  var onToggleTask: ((Int) -> Void)?

  init(_ source: String, onToggleTask: ((Int) -> Void)? = nil) {
    blocks = Markdown.parse(source)
    self.onToggleTask = onToggleTask
  }

  init(blocks: [MarkdownBlock], onToggleTask: ((Int) -> Void)? = nil) {
    self.blocks = blocks
    self.onToggleTask = onToggleTask
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      ForEach(Array(blocks.enumerated()), id: \.offset) { _, block in
        BlockView(block: block, onToggleTask: onToggleTask)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}

private struct BlockView: View {
  let block: MarkdownBlock
  let onToggleTask: ((Int) -> Void)?

  var body: some View {
    switch block {
    case .heading(let level, let text):
      InlineText(text)
        .font(level == 1 ? .title2.bold() : level == 2 ? .title3.bold() : .headline)
        .padding(.top, level == 1 ? 8 : 4)
        .accessibilityAddTraits(.isHeader)
    case .paragraph(let text):
      InlineText(text)
    case .list(let items):
      VStack(alignment: .leading, spacing: 6) {
        ForEach(Array(items.enumerated()), id: \.offset) { _, item in
          ListItemView(item: item, onToggle: onToggleTask)
        }
      }
    case .quote(let blocks):
      HStack(alignment: .top, spacing: 10) {
        RoundedRectangle(cornerRadius: 1.5).fill(APColor.line).frame(width: 3)
        MarkdownView(blocks: blocks, onToggleTask: onToggleTask).foregroundStyle(APColor.sub)
      }
      .fixedSize(horizontal: false, vertical: true)
    case .code(let language, let text):
      VStack(alignment: .leading, spacing: 4) {
        if !language.isEmpty { Text(language).font(.caption2.monospaced()).foregroundStyle(APColor.sub) }
        ScrollView(.horizontal, showsIndicators: false) {
          Text(text).font(.callout.monospaced()).textSelection(.enabled).fixedSize()
        }
      }
      .padding(12)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(APColor.soft, in: .rect(cornerRadius: 8))
    case .rule:
      Divider().padding(.vertical, 4)
    case .table(let header, let rows):
      ScrollView(.horizontal, showsIndicators: false) {
        Grid(alignment: .leading, horizontalSpacing: 0, verticalSpacing: 0) {
          GridRow {
            ForEach(Array(header.enumerated()), id: \.offset) { _, cell in
              InlineText(cell).font(.subheadline.weight(.semibold)).tableCell(header: true)
            }
          }
          ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
            GridRow {
              ForEach(0..<header.count, id: \.self) { i in
                InlineText(i < row.count ? row[i] : "").font(.subheadline).tableCell(header: false)
              }
            }
          }
        }
        .overlay(RoundedRectangle(cornerRadius: 6).stroke(APColor.line))
        .clipShape(.rect(cornerRadius: 6))
      }
    case .image(let alt, let src):
      AuthImage(src: src, alt: alt)
    case .spacer:
      Color.clear.frame(height: 8)
    }
  }
}

private struct ListItemView: View {
  let item: MarkdownBlock.ListItem
  let onToggle: ((Int) -> Void)?

  var body: some View {
    HStack(alignment: .firstTextBaseline, spacing: 8) {
      if let checked = item.checked {
        Button {
          onToggle?(item.line)
        } label: {
          Image(systemName: checked ? "checkmark.square.fill" : "square")
            .foregroundStyle(checked ? APColor.blue : APColor.sub)
        }
        .buttonStyle(.plain)
        .disabled(onToggle == nil)
        .accessibilityLabel(checked ? "Odhaczone" : "Do zrobienia")
      } else if let number = item.number {
        Text("\(number).").monospacedDigit().foregroundStyle(APColor.sub)
      } else {
        Text(item.depth.isMultiple(of: 2) ? "•" : "◦").foregroundStyle(APColor.sub)
      }
      InlineText(item.text)
        .strikethrough(item.checked == true, color: APColor.sub)
        .foregroundStyle(item.checked == true ? APColor.sub : APColor.ink)
        // W wierszu `List` HStack dostawał wysokość jednej linii i długi punkt kończył się wielokropkiem.
        .fixedSize(horizontal: false, vertical: true)
    }
    .padding(.leading, CGFloat(item.depth) * 18)
  }
}

/// Formatowanie w wierszu (pogrubienie, kursywa, przekreślenie, kod, odnośniki).
struct InlineText: View {
  let text: String
  /// Dodatkowy wygląd fragmentów (np. wzmianki i odnośniki w czacie).
  @Environment(\.inlineDecorator) private var decorator
  init(_ text: String) { self.text = text }

  var body: some View {
    let attributed = Self.attributed(text)
    Text(decorator?.apply(attributed) ?? attributed).textSelection(.enabled)
  }

  static func attributed(_ text: String) -> AttributedString {
    (try? AttributedString(
      markdown: text,
      options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace, failurePolicy: .returnPartiallyParsedIfPossible)))
      ?? AttributedString(text)
  }
}

extension View {
  fileprivate func tableCell(header: Bool) -> some View {
    padding(.horizontal, 10)
      .padding(.vertical, 7)
      .frame(minWidth: 80, maxWidth: 280, alignment: .leading)
      .background(header ? APColor.soft : Color.clear)
      .overlay(alignment: .bottom) { Rectangle().fill(APColor.line).frame(height: 0.5) }
      .overlay(alignment: .trailing) { Rectangle().fill(APColor.line).frame(width: 0.5) }
  }
}

/// Obraz z treści: załączniki serwera pobierane z nagłówkami sesji, zewnętrzne adresy https bezpośrednio.
struct AuthImage: View {
  let src: String
  let alt: String
  @Environment(AppData.self) private var data
  @State private var image: UIImage?
  @State private var failed = false

  @MainActor static let cache = NSCache<NSString, UIImage>()

  var body: some View {
    Group {
      if let image {
        Image(uiImage: image)
          .resizable()
          .scaledToFit()
          .frame(maxWidth: min(image.size.width, 640), alignment: .leading)
          .clipShape(.rect(cornerRadius: 8))
          .accessibilityLabel(alt.isEmpty ? "Obraz" : alt)
      } else if failed {
        Label(alt.isEmpty ? "Obraz niedostępny" : alt, systemImage: "photo")
          .font(.subheadline)
          .foregroundStyle(APColor.sub)
      } else {
        RoundedRectangle(cornerRadius: 8).fill(APColor.soft).frame(height: 160)
          .overlay { ProgressView() }
      }
    }
    .task(id: src) { await load() }
  }

  private func load() async {
    if let cached = Self.cache.object(forKey: src as NSString) {
      image = cached
      return
    }
    do {
      let bytes: Data
      if src.hasPrefix("/api/v1/"), let client = data.client {
        bytes = try await client.fetch(.get, String(src.dropFirst("/api/v1".count)), accept: "image/*").data
      } else if let url = URL(string: src), url.scheme == "https" {
        bytes = try await URLSession.shared.data(from: url).0
      } else {
        failed = true
        return
      }
      guard let decoded = UIImage(data: bytes) else {
        failed = true
        return
      }
      Self.cache.setObject(decoded, forKey: src as NSString)
      image = decoded
    } catch {
      failed = !error.isCancellation
    }
  }
}

/// Przekształcenie tekstu w wierszu przed narysowaniem (`InlineText`), np. wyróżnienie wzmianek w czacie.
struct InlineDecorator: Sendable {
  let apply: @Sendable (AttributedString) -> AttributedString
}

private struct InlineDecoratorKey: EnvironmentKey {
  static let defaultValue: InlineDecorator? = nil
}

extension EnvironmentValues {
  var inlineDecorator: InlineDecorator? {
    get { self[InlineDecoratorKey.self] }
    set { self[InlineDecoratorKey.self] = newValue }
  }
}

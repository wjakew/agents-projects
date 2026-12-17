import Foundation

/// Bloki markdownu notatki w dialekcie edytora webowego (tiptap + GFM): do podglądu w aplikacji.
/// Treść edytowana jest jako źródło, więc nic nie ginie; ten parser tylko rysuje.
public enum MarkdownBlock: Sendable, Hashable {
  case heading(level: Int, text: String)
  case paragraph(String)
  case list([ListItem])
  case quote([MarkdownBlock])
  case code(language: String, text: String)
  case rule
  case table(header: [String], rows: [[String]])
  case image(alt: String, src: String)
  /// Pusty akapit z webu (`&nbsp;`).
  case spacer

  public struct ListItem: Sendable, Hashable {
    public let depth: Int
    /// Numer elementu listy numerowanej; nil dla punktowanej.
    public let number: Int?
    /// Stan pola listy zadań; nil dla zwykłego elementu.
    public let checked: Bool?
    public let text: String
    /// Numer wiersza w źródle (0…): do odhaczania zadań z podglądu.
    public let line: Int
  }
}

public enum Markdown {
  public static func parse(_ source: String) -> [MarkdownBlock] {
    let lines = source.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
    return parse(lines[...], offset: 0)
  }

  static func parse(_ lines: ArraySlice<String>, offset: Int) -> [MarkdownBlock] {
    var blocks: [MarkdownBlock] = []
    var i = lines.startIndex
    var paragraph: [String] = []

    func flush() {
      guard !paragraph.isEmpty else { return }
      let text = paragraph.map { $0.hasSuffix("  ") ? String($0.dropLast(2)) : $0 }.joined(separator: "\n")
      paragraph = []
      if text.trimmingCharacters(in: .whitespaces) == "&nbsp;" {
        blocks.append(.spacer)
      } else if let image = imageOnly(text) {
        blocks.append(image)
      } else {
        blocks.append(.paragraph(text))
      }
    }

    while i < lines.endIndex {
      let line = lines[i]
      let trimmed = line.trimmingCharacters(in: .whitespaces)

      if trimmed.hasPrefix("```") || trimmed.hasPrefix("~~~") {
        flush()
        let fence = String(trimmed.prefix(3))
        let language = String(trimmed.dropFirst(3)).trimmingCharacters(in: .whitespaces)
        var body: [String] = []
        i += 1
        while i < lines.endIndex, !lines[i].trimmingCharacters(in: .whitespaces).hasPrefix(fence) {
          body.append(lines[i])
          i += 1
        }
        blocks.append(.code(language: language, text: body.joined(separator: "\n")))
        i += 1
        continue
      }
      if trimmed.isEmpty {
        flush()
        i += 1
        continue
      }
      if let heading = heading(trimmed) {
        flush()
        blocks.append(heading)
        i += 1
        continue
      }
      if trimmed == "---" || trimmed == "***" || trimmed == "___" {
        flush()
        blocks.append(.rule)
        i += 1
        continue
      }
      if trimmed.hasPrefix(">") {
        flush()
        var inner: [String] = []
        let start = i
        while i < lines.endIndex, lines[i].trimmingCharacters(in: .whitespaces).hasPrefix(">") {
          var l = Substring(lines[i].trimmingCharacters(in: .whitespaces).dropFirst())
          if l.hasPrefix(" ") { l = l.dropFirst() }
          inner.append(String(l))
          i += 1
        }
        blocks.append(.quote(parse(inner[...], offset: offset + start - lines.startIndex)))
        continue
      }
      if listItem(line, line: 0) != nil {
        flush()
        var items: [MarkdownBlock.ListItem] = []
        while i < lines.endIndex {
          let l = lines[i]
          if let item = listItem(l, line: offset + i - lines.startIndex) {
            items.append(item)
          } else if !l.trimmingCharacters(in: .whitespaces).isEmpty, l.hasPrefix("  "), let last = items.popLast() {
            // Kontynuacja elementu (wcięty tekst bez znacznika).
            items.append(
              .init(
                depth: last.depth, number: last.number, checked: last.checked,
                text: last.text + "\n" + l.trimmingCharacters(in: .whitespaces), line: last.line))
          } else {
            break
          }
          i += 1
        }
        blocks.append(.list(items))
        continue
      }
      if trimmed.hasPrefix("|"), i + 1 < lines.endIndex, isTableSeparator(lines[i + 1]) {
        flush()
        let header = cells(trimmed)
        var rows: [[String]] = []
        i += 2
        while i < lines.endIndex, lines[i].trimmingCharacters(in: .whitespaces).hasPrefix("|") {
          rows.append(cells(lines[i].trimmingCharacters(in: .whitespaces)))
          i += 1
        }
        blocks.append(.table(header: header, rows: rows))
        continue
      }
      paragraph.append(line)
      i += 1
    }
    flush()
    return blocks
  }

  static func heading(_ line: String) -> MarkdownBlock? {
    let hashes = line.prefix { $0 == "#" }.count
    guard (1...6).contains(hashes), line.dropFirst(hashes).first == " " else { return nil }
    return .heading(level: hashes, text: String(line.dropFirst(hashes + 1)).trimmingCharacters(in: .whitespaces))
  }

  static func listItem(_ line: String, line number: Int) -> MarkdownBlock.ListItem? {
    let indent = line.prefix { $0 == " " }.count
    var rest = Substring(line.dropFirst(indent))
    var ordinal: Int?
    if rest.hasPrefix("- ") || rest.hasPrefix("* ") || rest.hasPrefix("+ ") {
      rest = rest.dropFirst(2)
    } else {
      let digits = rest.prefix { $0.isNumber }
      guard !digits.isEmpty, digits.count <= 9 else { return nil }
      let after = rest.dropFirst(digits.count)
      guard after.hasPrefix(". ") || after.hasPrefix(") ") else { return nil }
      ordinal = Int(digits)
      rest = after.dropFirst(2)
    }
    var checked: Bool?
    if rest.hasPrefix("[ ] ") || rest == "[ ]" {
      checked = false
      rest = rest.dropFirst(min(4, rest.count))
    } else if rest.lowercased().hasPrefix("[x] ") || rest.lowercased() == "[x]" {
      checked = true
      rest = rest.dropFirst(min(4, rest.count))
    }
    return .init(depth: indent / 2, number: ordinal, checked: checked, text: String(rest), line: number)
  }

  static func isTableSeparator(_ line: String) -> Bool {
    let t = line.trimmingCharacters(in: .whitespaces)
    guard t.hasPrefix("|"), t.contains("-") else { return false }
    return t.allSatisfy { "|-: ".contains($0) }
  }

  static func cells(_ row: String) -> [String] {
    var t = Substring(row)
    if t.hasPrefix("|") { t = t.dropFirst() }
    if t.hasSuffix("|") && !t.hasSuffix("\\|") { t = t.dropLast() }
    var cells: [String] = []
    var current = ""
    var escaped = false
    for ch in t {
      if escaped {
        current.append(ch == "|" ? "|" : "\\\(ch)")
        escaped = false
      } else if ch == "\\" {
        escaped = true
      } else if ch == "|" {
        cells.append(current)
        current = ""
      } else {
        current.append(ch)
      }
    }
    cells.append(current)
    return cells.map { $0.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: "<br>", with: "\n") }
  }

  static func imageOnly(_ text: String) -> MarkdownBlock? {
    let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard t.hasPrefix("!["), t.hasSuffix(")"), let close = t.range(of: "]("),
      !t[close.upperBound...].contains("](")
    else { return nil }
    let alt = String(t[t.index(t.startIndex, offsetBy: 2)..<close.lowerBound])
    var src = String(t[close.upperBound..<t.index(before: t.endIndex)])
    if let space = src.firstIndex(of: " ") { src = String(src[..<space]) }  // tytuł po spacji
    return .image(alt: alt, src: src)
  }

  /// Zwykły tekst bez znaczników (podgląd na liście, dostępność).
  public static func plain(_ source: String) -> String {
    parse(source).map(\.plain).filter { !$0.isEmpty }.joined(separator: " ")
  }
}

extension MarkdownBlock {
  var plain: String {
    switch self {
    case .heading(_, let t), .paragraph(let t): Markdown.stripInline(t)
    case .list(let items): items.map { Markdown.stripInline($0.text) }.joined(separator: " ")
    case .quote(let blocks): blocks.map(\.plain).joined(separator: " ")
    case .code(_, let t): t
    case .table(let h, let rows): (h + rows.flatMap { $0 }).joined(separator: " ")
    case .image(let alt, _): alt
    case .rule, .spacer: ""
    }
  }
}

extension Markdown {
  static func stripInline(_ text: String) -> String {
    (try? AttributedString(
      markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)))
      .map { String($0.characters) } ?? text
  }
}

// MARK: Edycja źródła

/// Operacje paska formatowania na źródle markdownu. Zwracają nowy tekst i zaznaczenie (przesunięcia w znakach).
public enum MarkdownEdit {
  public struct Result: Sendable, Equatable {
    public let text: String
    public let selection: Range<Int>

    public init(text: String, selection: Range<Int>) {
      self.text = text
      self.selection = selection
    }
  }

  /// Formatowanie wewnątrz wiersza: `**`, `*`, `~~`, `` ` ``. Ponowne użycie zdejmuje znacznik.
  public static func wrap(_ text: String, _ selection: Range<Int>, marker: String) -> Result {
    let chars = Array(text)
    let m = Array(marker)
    let lo = selection.lowerBound
    let hi = selection.upperBound
    let before = lo >= m.count ? Array(chars[(lo - m.count)..<lo]) : []
    let after = hi + m.count <= chars.count ? Array(chars[hi..<(hi + m.count)]) : []
    if before == m && after == m {
      var out = chars
      out.removeSubrange(hi..<(hi + m.count))
      out.removeSubrange((lo - m.count)..<lo)
      return Result(text: String(out), selection: (lo - m.count)..<(hi - m.count))
    }
    var out = chars
    out.insert(contentsOf: m, at: hi)
    out.insert(contentsOf: m, at: lo)
    return Result(text: String(out), selection: (lo + m.count)..<(hi + m.count))
  }

  /// Odnośnik: zaznaczony tekst staje się treścią, adres do uzupełnienia jest zaznaczony.
  public static func link(_ text: String, _ selection: Range<Int>, url: String = "https://") -> Result {
    var chars = Array(text)
    let label = String(chars[selection])
    let insert = Array("[\(label.isEmpty ? "tekst" : label)](\(url))")
    chars.replaceSubrange(selection, with: insert)
    let urlStart = selection.lowerBound + insert.count - url.count - 1
    return Result(text: String(chars), selection: urlStart..<(urlStart + url.count))
  }

  public enum LineStyle: String, Sendable, CaseIterable {
    case paragraph, h1, h2, h3, bullet, numbered, task, quote

    var prefix: String {
      switch self {
      case .paragraph: ""
      case .h1: "# "
      case .h2: "## "
      case .h3: "### "
      case .bullet: "- "
      case .numbered: "1. "
      case .task: "- [ ] "
      case .quote: "> "
      }
    }
  }

  /// Styl wierszy objętych zaznaczeniem: zastępuje istniejący znacznik bloku (nagłówek, lista, cytat).
  /// Ten sam styl drugi raz wraca do zwykłego akapitu.
  public static func setLineStyle(_ text: String, _ selection: Range<Int>, _ style: LineStyle) -> Result {
    var lines = text.components(separatedBy: "\n")
    let (first, last) = lineRange(text, selection)
    let currentStyles = (first...last).map { lineStyle(lines[$0]) }
    let target: LineStyle = currentStyles.allSatisfy { $0 == style } ? .paragraph : style
    var delta = 0
    var firstDelta = 0
    var number = 1
    for index in first...last {
      let (indent, _, body) = split(lines[index])
      var prefix = target.prefix
      if target == .numbered {
        prefix = "\(number). "
        number += 1
      }
      let new = indent + prefix + body
      let change = new.count - lines[index].count
      if index == first { firstDelta = change }
      delta += change
      lines[index] = new
    }
    let lower = max(lineStart(lines, first), selection.lowerBound + firstDelta)
    let upper = max(lower, selection.upperBound + delta)
    return Result(text: lines.joined(separator: "\n"), selection: lower..<upper)
  }

  /// Wstawia blok w osobnych wierszach (blok kodu, tabela, separator, obraz).
  public static func insertBlock(_ text: String, at selection: Range<Int>, _ block: String, cursorOffset: Int? = nil)
    -> Result
  {
    var chars = Array(text)
    let lo = selection.lowerBound
    let needsLead = lo > 0 && chars[lo - 1] != "\n"
    let needsTail = selection.upperBound < chars.count && chars[selection.upperBound] != "\n"
    let insert = (needsLead ? "\n" : "") + block + (needsTail ? "\n" : "")
    chars.replaceSubrange(selection, with: Array(insert))
    let cursor = lo + (needsLead ? 1 : 0) + (cursorOffset ?? block.count)
    return Result(text: String(chars), selection: cursor..<cursor)
  }

  public static let codeBlock = "```\n\n```"
  public static let table = "| Kolumna 1 | Kolumna 2 | Kolumna 3 |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |"
  public static let rule = "---"

  /// Odhacza pole listy zadań w podanym wierszu źródła (dotknięcie w podglądzie).
  public static func toggleTask(_ text: String, line: Int) -> String {
    var lines = text.components(separatedBy: "\n")
    guard lines.indices.contains(line) else { return text }
    let l = lines[line]
    if let r = l.range(of: "[ ]") {
      lines[line] = l.replacingCharacters(in: r, with: "[x]")
    } else if let r = l.range(of: "[x]") ?? l.range(of: "[X]") {
      lines[line] = l.replacingCharacters(in: r, with: "[ ]")
    }
    return lines.joined(separator: "\n")
  }

  /// Polecenie „/” na początku wiersza z kursorem: zwraca wpisane zapytanie (bez ukośnika).
  public static func slashQuery(_ text: String, cursor: Int) -> String? {
    let chars = Array(text)
    guard cursor <= chars.count else { return nil }
    var start = cursor
    while start > 0, chars[start - 1] != "\n" { start -= 1 }
    let line = String(chars[start..<cursor])
    guard line.hasPrefix("/"), !line.contains(" "), line.count <= 20 else { return nil }
    return String(line.dropFirst())
  }

  /// Usuwa wpisane „/zapytanie” z wiersza (przed zastosowaniem polecenia).
  public static func removeSlash(_ text: String, cursor: Int) -> Result {
    var chars = Array(text)
    var start = cursor
    while start > 0, chars[start - 1] != "\n" { start -= 1 }
    chars.removeSubrange(start..<cursor)
    return Result(text: String(chars), selection: start..<start)
  }

  // Pomocnicze

  static func lineRange(_ text: String, _ selection: Range<Int>) -> (Int, Int) {
    let chars = Array(text)
    func line(at offset: Int) -> Int { chars[..<min(offset, chars.count)].filter { $0 == "\n" }.count }
    let first = line(at: selection.lowerBound)
    var last = line(at: selection.upperBound)
    if selection.upperBound > selection.lowerBound, selection.upperBound > 0, chars[selection.upperBound - 1] == "\n" {
      last = max(first, last - 1)
    }
    return (first, last)
  }

  static func lineStart(_ lines: [String], _ index: Int) -> Int {
    lines[..<index].reduce(0) { $0 + $1.count + 1 }
  }

  /// Wcięcie, znacznik bloku i treść wiersza.
  static func split(_ line: String) -> (String, String, String) {
    let indent = String(line.prefix { $0 == " " })
    let rest = String(line.dropFirst(indent.count))
    for marker in ["- [ ] ", "- [x] ", "- [X] ", "### ", "## ", "# ", "- ", "* ", "> "] where rest.hasPrefix(marker) {
      return (indent, marker, String(rest.dropFirst(marker.count)))
    }
    let digits = rest.prefix { $0.isNumber }
    if !digits.isEmpty, rest.dropFirst(digits.count).hasPrefix(". ") {
      return (indent, String(rest.prefix(digits.count + 2)), String(rest.dropFirst(digits.count + 2)))
    }
    return (indent, "", rest)
  }

  static func lineStyle(_ line: String) -> LineStyle {
    switch split(line).1 {
    case "# ": .h1
    case "## ": .h2
    case "### ": .h3
    case "- ", "* ": .bullet
    case "- [ ] ", "- [x] ", "- [X] ": .task
    case "> ": .quote
    case "": .paragraph
    default: .numbered
    }
  }
}

/// Polecenia „/” jak w edytorze webowym (`slash.tsx`).
public struct SlashCommand: Sendable, Hashable, Identifiable {
  public enum Action: Sendable, Hashable {
    case line(MarkdownEdit.LineStyle), block(String, cursor: Int?), image
  }

  public let title: String
  public let hint: String
  public let symbol: String
  public let keywords: [String]
  public let action: Action
  public var id: String { title }

  public static let all: [SlashCommand] = [
    .init(title: "Tekst", hint: "Zwykły akapit", symbol: "text.alignleft", keywords: ["tekst", "akapit"], action: .line(.paragraph)),
    .init(title: "Nagłówek 1", hint: "Duży tytuł sekcji", symbol: "textformat.size.larger", keywords: ["naglowek", "h1", "tytul"], action: .line(.h1)),
    .init(title: "Nagłówek 2", hint: "Średni nagłówek", symbol: "textformat.size", keywords: ["naglowek", "h2"], action: .line(.h2)),
    .init(title: "Nagłówek 3", hint: "Mały nagłówek", symbol: "textformat.size.smaller", keywords: ["naglowek", "h3"], action: .line(.h3)),
    .init(title: "Lista punktowana", hint: "Prosta lista", symbol: "list.bullet", keywords: ["lista", "punkty"], action: .line(.bullet)),
    .init(title: "Lista numerowana", hint: "Kolejne kroki", symbol: "list.number", keywords: ["lista", "numery", "kroki"], action: .line(.numbered)),
    .init(title: "Lista zadań", hint: "Pola do odhaczania", symbol: "checklist", keywords: ["zadania", "todo", "checkbox"], action: .line(.task)),
    .init(title: "Cytat", hint: "Wyróżniony fragment", symbol: "text.quote", keywords: ["cytat", "quote"], action: .line(.quote)),
    .init(title: "Blok kodu", hint: "Kod lub logi", symbol: "chevron.left.forwardslash.chevron.right", keywords: ["kod", "code", "logi"], action: .block(MarkdownEdit.codeBlock, cursor: 4)),
    .init(title: "Tabela", hint: "3 × 3 z nagłówkiem", symbol: "tablecells", keywords: ["tabela", "table"], action: .block(MarkdownEdit.table, cursor: 2)),
    .init(title: "Obraz", hint: "Zdjęcie lub plik", symbol: "photo", keywords: ["obraz", "zdjecie", "image"], action: .image),
    .init(title: "Separator", hint: "Pozioma linia", symbol: "minus", keywords: ["separator", "linia", "hr"], action: .block(MarkdownEdit.rule, cursor: nil)),
  ]

  /// Dopasowanie bez polskich znaków (jak w webie).
  public static func matching(_ query: String) -> [SlashCommand] {
    let q = query.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: nil)
    guard !q.isEmpty else { return all }
    return all.filter { c in
      c.title.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: nil).contains(q)
        || c.keywords.contains { $0.hasPrefix(q) }
    }
  }
}

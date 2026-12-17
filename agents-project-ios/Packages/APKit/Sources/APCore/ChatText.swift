public import Foundation

/// Tekst czatu: wzmianki i odnośniki w treści, podpowiedzi `@` i `#` w kompozytorze, nagłówki dni.
public enum ChatText {
  /// Schemat linków-znaczników wzmianek (`apmention:user`, `apmention:agent`).
  public static let mentionScheme = "apmention"
  /// Schemat linków-znaczników odnośników (`apref:WEB-12`).
  public static let refScheme = "apref"

  // MARK: Treść

  /// Wzmianki `@Imię Nazwisko` i odnośniki `#KLUCZ` jako linki-znaczniki markdown (jak `decorate` w webie),
  /// tylko poza kodem: bloki ``` i fragmenty `kod` zostają dosłownie.
  public static func decorate(_ body: String, mentions: [Principal], refs: [ChatRef]) -> String {
    guard !mentions.isEmpty || !refs.isEmpty else { return body }
    let code = try! NSRegularExpression(pattern: "```[\\s\\S]*?(?:```|$)|`[^`\\n]*`")
    let ns = body as NSString
    var out = ""
    var last = 0
    for match in code.matches(in: body, range: NSRange(location: 0, length: ns.length)) {
      out += decoratePlain(ns.substring(with: NSRange(location: last, length: match.range.location - last)), mentions, refs)
      out += ns.substring(with: match.range)
      last = match.range.location + match.range.length
    }
    out += decoratePlain(ns.substring(from: last), mentions, refs)
    return out
  }

  private static func decoratePlain(_ text: String, _ mentions: [Principal], _ refs: [ChatRef]) -> String {
    var out = text
    for m in mentions.sorted(by: { $0.name.count > $1.name.count }) {
      let pattern = "(^|[^\\p{L}\\p{N}_.\\[])@\(NSRegularExpression.escapedPattern(for: m.name))(?![\\p{L}\\p{N}_])"
      guard let re = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]) else { continue }
      let template = "$1[@\(NSRegularExpression.escapedTemplate(for: m.name))](\(mentionScheme):\(m.kind.rawValue))"
      out = re.stringByReplacingMatches(in: out, range: NSRange(location: 0, length: (out as NSString).length), withTemplate: template)
    }
    for r in refs.sorted(by: { $0.key.count > $1.key.count }) {
      let pattern = "(^|[^\\p{L}\\p{N}_/#&\\[-])#\(NSRegularExpression.escapedPattern(for: r.key))(?![\\p{L}\\p{N}_-])"
      guard let re = try? NSRegularExpression(pattern: pattern) else { continue }
      let key = NSRegularExpression.escapedTemplate(for: r.key)
      out = re.stringByReplacingMatches(
        in: out, range: NSRange(location: 0, length: (out as NSString).length), withTemplate: "$1[#\(key)](\(refScheme):\(key))")
    }
    return out
  }

  /// Treść bez markdownu do VoiceOver i podglądów (np. ostatnia wiadomość wątku).
  public static func plain(_ body: String) -> String {
    Markdown.plain(body).trimmingCharacters(in: .whitespacesAndNewlines)
  }

  // MARK: Kompozytor

  /// Podpowiedź w trakcie pisania: `@` (osoba lub agent) albo `#` (obiekt) przed kursorem.
  public struct Token: Sendable, Equatable {
    public enum Trigger: Character, Sendable { case mention = "@", ref = "#" }
    public let trigger: Trigger
    /// Tekst po znaku (bez niego).
    public let query: String
    /// Zakres od znaku do kursora (przesunięcia znaków).
    public let range: Range<Int>

    public init(trigger: Trigger, query: String, range: Range<Int>) {
      self.trigger = trigger
      self.query = query
      self.range = range
    }
  }

  /// Ostatni `@` albo `#` przed kursorem na początku słowa. Wzmianka może mieć spację („@Anna Ko”),
  /// odnośnik nie. Bez podpowiedzi po nowej linii i przy dłuższym tekście niż imię i nazwisko.
  public static func activeToken(in text: String, cursor: Int? = nil) -> Token? {
    let chars = Array(text)
    let end = min(cursor ?? chars.count, chars.count)
    var i = end - 1
    while i >= 0 {
      let ch = chars[i]
      if ch == "\n" { return nil }
      if ch == "@" || ch == "#" {
        let startsWord = i == 0 || chars[i - 1].isWhitespace || chars[i - 1] == "("
        let query = String(chars[(i + 1)..<end])
        if startsWord {
          if ch == "#" {
            guard !query.contains(where: \.isWhitespace), query.count <= 20 else { return nil }
            return Token(trigger: .ref, query: query, range: i..<end)
          }
          // Najwyżej jedna spacja („@Anna Ko”); po wstawieniu „@Anna Kowalska ” podpowiedź znika.
          guard query.count <= 30, !query.hasPrefix(" "), query.count(where: { $0 == " " }) <= 1 else { return nil }
          return Token(trigger: .mention, query: query, range: i..<end)
        }
      }
      if end - i > 32 { return nil }
      i -= 1
    }
    return nil
  }

  /// Wstawia wybraną podpowiedź w miejsce tokenu: `@Imię Nazwisko ` albo `#KLUCZ `; zwraca nowy tekst i kursor.
  public static func insert(_ value: String, for token: Token, in text: String) -> (text: String, cursor: Int) {
    var chars = Array(text)
    let range = max(0, token.range.lowerBound)..<min(token.range.upperBound, chars.count)
    let inserted = Array("\(token.trigger.rawValue)\(value) ")
    chars.replaceSubrange(range, with: inserted)
    return (String(chars), range.lowerBound + inserted.count)
  }

  /// Nazwa kanału jako adres (`chatSlug`): małe litery bez polskich znaków, myślniki zamiast spacji.
  public static func slug(_ name: String) -> String {
    let folded = name.replacingOccurrences(of: "ł", with: "l").replacingOccurrences(of: "Ł", with: "L")
      .folding(options: [.diacriticInsensitive], locale: Locale(identifier: "pl_PL")).lowercased()
    var out = ""
    var dash = false
    for scalar in folded.unicodeScalars {
      if ("a"..."z").contains(scalar) || ("0"..."9").contains(scalar) {
        out.unicodeScalars.append(scalar)
        dash = false
      } else if !dash {
        out += "-"
        dash = true
      }
    }
    let trimmed = out.trimmingCharacters(in: CharacterSet(charactersIn: "-"))
    return String(String(trimmed.prefix(40))).trimmingCharacters(in: CharacterSet(charactersIn: "-"))
  }

  // MARK: Daty

  /// Nagłówek dnia w rozmowie: „Dzisiaj”, „Wczoraj” albo „wtorek, 15 grudnia” (z rokiem, gdy inny).
  public static func dayLabel(_ date: Date, now: Date = Date(), calendar: Calendar = .current) -> String {
    if calendar.isDate(date, inSameDayAs: now) { return "Dzisiaj" }
    if let yesterday = calendar.date(byAdding: .day, value: -1, to: now), calendar.isDate(date, inSameDayAs: yesterday) {
      return "Wczoraj"
    }
    var style = Date.FormatStyle(locale: Locale(identifier: "pl_PL"), calendar: calendar, timeZone: calendar.timeZone)
      .weekday(.wide).day().month(.wide)
    if calendar.component(.year, from: date) != calendar.component(.year, from: now) { style = style.year() }
    let text = date.formatted(style)
    return text.prefix(1).uppercased() + text.dropFirst()
  }

  /// Godzina „14:05”.
  public static func time(_ date: Date, calendar: Calendar = .current) -> String {
    date.formatted(
      Date.FormatStyle(locale: Locale(identifier: "pl_PL"), calendar: calendar, timeZone: calendar.timeZone)
        .hour(.twoDigits(amPM: .omitted)).minute(.twoDigits))
  }

  /// Czas na liście kanałów: godzina dziś, „wczoraj”, dzień tygodnia w tym tygodniu, inaczej data.
  public static func listTime(_ date: Date, now: Date = Date(), calendar: Calendar = .current) -> String {
    if calendar.isDate(date, inSameDayAs: now) { return time(date, calendar: calendar) }
    if let yesterday = calendar.date(byAdding: .day, value: -1, to: now), calendar.isDate(date, inSameDayAs: yesterday) {
      return "wczoraj"
    }
    let locale = Locale(identifier: "pl_PL")
    if let days = calendar.dateComponents([.day], from: date, to: now).day, days < 7 {
      return date.formatted(Date.FormatStyle(locale: locale, calendar: calendar, timeZone: calendar.timeZone).weekday(.abbreviated))
    }
    return date.formatted(Date.FormatStyle(locale: locale, calendar: calendar, timeZone: calendar.timeZone).day().month(.abbreviated))
  }
}

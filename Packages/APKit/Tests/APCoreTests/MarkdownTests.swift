import Foundation
import Testing

@testable import APCore

/// Notatka w dialekcie edytora webowego (tiptap + @tiptap/markdown): każdy element, który web zapisuje.
private let webNote = """
  # Plan wdrożenia
  Zwykły akapit z **pogrubieniem**, *kursywą*, ~~skreśleniem~~, `kodem` i [odnośnikiem](https://example.com "tytuł").
  Druga linia po twardym łamaniu.

  ## Kroki
  1. Przygotuj środowisko
  2. Uruchom migracje
    - podpunkt z wcięciem 2 spacji
  - [ ] Sprawdzić logi
  - [x] Wysłać raport

  > Cytat w dwóch
  > wierszach

  ```swift
  let x = 1
  ```

  ---

  | Kolumna | Opis |
  | --- | --- |
  | a \\| b | linia<br>druga |

  ![skan](/api/v1/attachments/0a1b/content)

  &nbsp;

  ### Koniec
  """

@Suite("Markdown notatek")
struct MarkdownTests {
  @Test func wszystkieElementyZWebu() {
    let blocks = Markdown.parse(webNote)
    #expect(blocks.first == .heading(level: 1, text: "Plan wdrożenia"))
    guard case .paragraph(let p) = blocks[1] else { Issue.record("akapit"); return }
    #expect(p.contains("**pogrubieniem**") && p.hasSuffix("Druga linia po twardym łamaniu."))
    #expect(!p.contains("  \n"), "twarde łamanie bez spacji na końcu")
    #expect(blocks.contains(.heading(level: 2, text: "Kroki")))
    #expect(blocks.contains(.rule))
    #expect(blocks.contains(.code(language: "swift", text: "let x = 1")))
    #expect(blocks.contains(.image(alt: "skan", src: "/api/v1/attachments/0a1b/content")))
    #expect(blocks.contains(.spacer))
    #expect(blocks.last == .heading(level: 3, text: "Koniec"))
  }

  @Test func listyNumerowaneZagnieżdżoneIZadania() throws {
    let lists = Markdown.parse(webNote).compactMap { block -> [MarkdownBlock.ListItem]? in
      if case .list(let items) = block { return items }
      return nil
    }
    let items = try #require(lists.first)
    #expect(items.map(\.number) == [1, 2, nil, nil, nil])
    #expect(items[2].depth == 1)
    #expect(items[3].checked == false && items[3].text == "Sprawdzić logi")
    #expect(items[4].checked == true)
    let lines = webNote.components(separatedBy: "\n")
    #expect(lines[items[3].line].contains("Sprawdzić logi"), "numer wiersza wskazuje źródło")
  }

  @Test func cytatITabela() {
    let blocks = Markdown.parse(webNote)
    #expect(blocks.contains(.quote([.paragraph("Cytat w dwóch\nwierszach")])))
    #expect(blocks.contains(.table(header: ["Kolumna", "Opis"], rows: [["a | b", "linia\ndruga"]])))
  }

  @Test func odhaczanieZadaniaZmieniaTylkoJedenWiersz() {
    let source = "- [ ] Jeden\n- [x] Dwa\nTekst [ ] bez listy"
    let toggled = MarkdownEdit.toggleTask(source, line: 0)
    #expect(toggled == "- [x] Jeden\n- [x] Dwa\nTekst [ ] bez listy")
    #expect(MarkdownEdit.toggleTask(toggled, line: 1) == "- [x] Jeden\n- [ ] Dwa\nTekst [ ] bez listy")
    #expect(MarkdownEdit.toggleTask(source, line: 9) == source)
  }

  @Test func pogrubienieIZdjęcieZnacznika() {
    let on = MarkdownEdit.wrap("Ala ma kota", 4..<6, marker: "**")
    #expect(on.text == "Ala **ma** kota")
    #expect(on.selection == 6..<8)
    let off = MarkdownEdit.wrap(on.text, on.selection, marker: "**")
    #expect(off.text == "Ala ma kota")
    #expect(off.selection == 4..<6)
  }

  @Test func stylWierszaZastępujeZnacznikIWraca() {
    let text = "# Tytuł\nPierwszy\nDrugi"
    let list = MarkdownEdit.setLineStyle(text, 9..<20, .bullet)
    #expect(list.text == "# Tytuł\n- Pierwszy\n- Drugi")
    let numbered = MarkdownEdit.setLineStyle(list.text, 10..<24, .numbered)
    #expect(numbered.text == "# Tytuł\n1. Pierwszy\n2. Drugi")
    let h2 = MarkdownEdit.setLineStyle(text, 0..<0, .h2)
    #expect(h2.text == "## Tytuł\nPierwszy\nDrugi")
    let back = MarkdownEdit.setLineStyle(h2.text, 0..<0, .h2)
    #expect(back.text == "Tytuł\nPierwszy\nDrugi", "ten sam styl drugi raz wraca do akapitu")
  }

  @Test func blokWOsobnychWierszachIOdnośnik() {
    let code = MarkdownEdit.insertBlock("abc", at: 3..<3, MarkdownEdit.codeBlock, cursorOffset: 4)
    #expect(code.text == "abc\n```\n\n```")
    #expect(code.selection == 8..<8)
    let link = MarkdownEdit.link("zobacz to", 7..<9)
    #expect(link.text == "zobacz [to](https://)")
    #expect(Array(link.text)[link.selection].map(String.init).joined() == "https://")
  }

  @Test func poleceniaUkośnikaBezPolskichZnaków() {
    #expect(MarkdownEdit.slashQuery("Tekst\n/nag", cursor: 10) == "nag")
    #expect(MarkdownEdit.slashQuery("a /nag", cursor: 6) == nil, "tylko na początku wiersza")
    #expect(SlashCommand.matching("naglowek").map(\.title) == ["Nagłówek 1", "Nagłówek 2", "Nagłówek 3"])
    #expect(SlashCommand.matching("").count == 12)
    #expect(MarkdownEdit.removeSlash("x\n/tab", cursor: 6).text == "x\n")
  }

  @Test func czystyTekstDoPodglądu() {
    #expect(Markdown.plain("# A\n**B** i [C](https://x)") == "A B i C")
  }
}

import APCore
import APDesign
import APWidgetData
import SwiftUI
import WidgetKit

// Wspólne elementy widgetów: treść płaska w tokenach webu, jak w aplikacji (ADR-030, docs/widgety-ios.html).

/// Nagłówek widgetu: ikona sekcji, nazwa i dopisek po prawej (data, liczba albo godzina starych danych).
struct WidgetHeader: View {
  let icon: APIcon
  let title: String
  var trailing: String?
  /// Dane starsze niż 2 godziny: godzina zapisu na bursztynowo zamiast dopisku.
  var staleSince: Date?

  var body: some View {
    HStack(spacing: 5) {
      Icon(icon, size: 12).foregroundStyle(APColor.sub)
      Text(title)
        .wfont(11, .bold)
        .foregroundStyle(APColor.sub)
        .lineLimit(1)
        .layoutPriority(1)
      Spacer(minLength: 4)
      if let staleSince {
        HStack(spacing: 3) {
          Icon(.clock, size: 11)
          Text("dane z \(staleSince.formatted(.dateTime.hour().minute()))")
        }
        .wfont(10, .semibold)
        .foregroundStyle(APColor.amber)
        .lineLimit(1)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Dane z \(staleSince.formatted(.dateTime.hour().minute())), bez nowszej synchronizacji")
      } else if let trailing {
        Text(trailing)
          .wfont(10.5, .semibold)
          .foregroundStyle(APColor.sub)
          .lineLimit(1)
      }
    }
    .accessibilityElement(children: .combine)
  }
}

/// Duża liczba z podpisem („3 na dziś”). Liczba ma akcent w trybie przyciemnionym.
struct BigCount: View {
  let value: Int
  let caption: String
  var color: Color = APColor.ink

  var body: some View {
    VStack(alignment: .leading, spacing: 1) {
      Text(value, format: .number)
        .wfont(30, .bold)
        .monospacedDigit()
        .foregroundStyle(color)
        .widgetAccentable()
      Text(caption)
        .wfont(11)
        .foregroundStyle(APColor.sub)
        .lineLimit(1)
    }
    .accessibilityElement(children: .combine)
  }
}

/// Wiersz z kropką w kolorze („1 zaległe”, „2 do decyzji”).
struct DotLine: View {
  let text: String
  let color: Color

  var body: some View {
    HStack(spacing: 5) {
      Circle().fill(color).frame(width: 7, height: 7).accessibilityHidden(true)
      Text(text).wfont(11, .semibold).lineLimit(1).minimumScaleFactor(0.75)
    }
    .foregroundStyle(color)
  }
}

/// Zadania odhaczone w widgecie, których aplikacja jeszcze nie wysłała (z wpisu osi czasu).
extension EnvironmentValues {
  @Entry var widgetPendingTasks: Set<String> = []
}

/// Pole wyboru przy zadaniu (W3): odhacza przez intent, bez otwierania aplikacji.
struct TaskCheck: View {
  let key: String
  let done: Bool
  var size: CGFloat = 16
  @Environment(\.dynamicTypeSize) private var typeSize
  private var scale: CGFloat { WidgetFont.scale(typeSize) }

  var body: some View {
    Button(intent: ToggleTaskIntent(taskKey: key)) {
      // Symbol z wyciętym znakiem: czytelny także w trybie przyciemnionym (jeden kolor).
      Image(systemName: done ? "checkmark.circle.fill" : "circle")
        .resizable()
        .fontWeight(done ? .regular : .light)
        .foregroundStyle(done ? APColor.green : APColor.sub.opacity(0.8))
        .frame(width: size * scale, height: size * scale)
        .widgetAccentable()
      .padding(2)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    // Jak w aplikacji („Oznacz jako gotowe”); klucz odróżnia przyciski sąsiednich wierszy.
    .accessibilityLabel(done ? "Przywróć zadanie \(key)" : "Oznacz \(key) jako gotowe")
    .accessibilityAddTraits(done ? .isSelected : [])
  }
}

/// Tytuł zadania; odhaczone przekreślone i wyszarzone.
struct TaskTitle: View {
  let title: String
  let done: Bool
  let hide: Bool
  var size: CGFloat = 12.5

  var body: some View {
    Text(title)
      .wfont(size, .medium)
      .strikethrough(done, color: APColor.sub)
      .foregroundStyle(done ? APColor.sub : APColor.ink)
      .lineLimit(1)
      .privacySensitive(hide)
  }
}

/// Po prawej: zegar, dopóki odhaczenie czeka na wysłanie, potem termin.
struct TaskTrailing: View {
  let key: String
  let due: String?
  let today: String
  var done = false
  @Environment(\.widgetPendingTasks) private var pending

  var body: some View {
    if pending.contains(key) {
      Icon(.clock, size: 11)
        .foregroundStyle(APColor.sub)
        .accessibilityLabel("czeka na wysłanie")
    } else if !done, let due {
      DueText(due: due, today: today)
    }
  }
}

/// Zadanie w jednym wierszu: pole wyboru, priorytet, tytuł, termin (widget średni).
struct CompactTaskRow: View {
  let task: WidgetTask
  let today: String
  let hide: Bool

  var body: some View {
    HStack(spacing: 4) {
      TaskCheck(key: task.key, done: task.isDone, size: 15)
      Link(destination: WidgetLink.url(path: task.path)) {
        HStack(spacing: 6) {
          PriorityIcon(task.priority, size: 11)
          TaskTitle(title: task.title, done: task.isDone, hide: hide, size: 12)
          Spacer(minLength: 2)
          TaskTrailing(key: task.key, due: task.dueDate, today: today, done: task.isDone).wfont(10)
        }
      }
      .accessibilityElement(children: .combine)
    }
  }
}

/// Zadanie w dwóch wierszach: pole wyboru, tytuł, a pod nim priorytet, klucz i termin (widget duży).
struct TaskRow: View {
  let task: WidgetTask
  let today: String
  let hide: Bool

  var body: some View {
    HStack(alignment: .top, spacing: 6) {
      TaskCheck(key: task.key, done: task.isDone)
      Link(destination: WidgetLink.url(path: task.path)) {
        VStack(alignment: .leading, spacing: 2) {
          TaskTitle(title: task.title, done: task.isDone, hide: hide)
          HStack(spacing: 5) {
            PriorityIcon(task.priority, size: 11)
            Text(task.key).wfont(10.5, .semibold).foregroundStyle(APColor.sub)
            if task.status != .todo && !task.isDone { WidgetLozenge(task.status).scaleEffect(0.85, anchor: .leading) }
            TaskTrailing(key: task.key, due: task.dueDate, today: today, done: task.isDone).wfont(10.5)
          }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
      }
      .accessibilityElement(children: .combine)
    }
  }
}

/// Termin względem dnia wpisu: „wczoraj” na czerwono, „dziś”, „jutro”, data.
struct DueText: View {
  let due: String
  let today: String

  var body: some View {
    Text(DateText.dueLabel(due, today: today))
      .fontWeight(due < today ? .semibold : .regular)
      .foregroundStyle(due < today ? APColor.red : APColor.sub)
      .lineLimit(1)
  }
}

/// Komunikat zamiast treści (wylogowany, pusto).
struct WidgetMessage: View {
  let title: String
  let detail: String
  var icon: APIcon?
  var color: Color = APColor.ink

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      if let icon { Icon(icon, size: 16).foregroundStyle(color) }
      Text(title).wfont(13, .semibold).foregroundStyle(APColor.ink)
      Text(detail).wfont(11).foregroundStyle(APColor.sub).fixedSize(horizontal: false, vertical: true)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    .accessibilityElement(children: .combine)
  }
}

/// Wylogowany albo przed pierwszą synchronizacją: migawki nie ma.
struct SignedOutView: View {
  let icon: APIcon
  let title: String

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      WidgetHeader(icon: icon, title: title)
      WidgetMessage(title: "Zaloguj się", detail: "Otwórz Agents Project, aby zobaczyć swoje zadania.")
    }
  }
}

/// Podpis z liczbą w poprawnej formie („2 propozycje”, „5 wzmianek”).
func count(_ n: Int, _ forms: (String, String, String)) -> String { APCore.Text.plural(n, forms) }

/// Samo słowo w formie dla liczby („nieprzeczytanych” pod dużą liczbą).
func word(_ n: Int, _ forms: (String, String, String)) -> String {
  String(count(n, forms).drop { $0 != " " }.dropFirst())
}

extension View {
  /// Tło widgetu w kolorze aplikacji (w trybie przyciemnionym system je zastępuje).
  func widgetBackground() -> some View {
    containerBackground(for: .widget) { APColor.bg }
  }
}

// MARK: Duży tekst i tryb przyciemniony (W4)

extension EnvironmentValues {
  /// Testy zrzutów: widok jak w trybie przyciemnionym albo przezroczystym (system ustawia go sam).
  @Entry var widgetForceTinted = false
}

/// Czcionka widgetu rośnie z rozmiarem tekstu, ale najwyżej o 30%: widget ma stałą wielkość,
/// więc przy dużym tekście pokazuje mniej wierszy (`rowLimit`) zamiast ucinać.
struct WidgetFont: ViewModifier {
  let size: CGFloat
  let weight: Font.Weight
  @Environment(\.dynamicTypeSize) private var typeSize

  func body(content: Content) -> some View {
    content.font(.system(size: size * Self.scale(typeSize), weight: weight))
  }

  static func scale(_ size: DynamicTypeSize) -> CGFloat {
    switch size {
    case .xSmall: 0.88
    case .small: 0.92
    case .medium: 0.96
    case .large: 1
    case .xLarge: 1.08
    case .xxLarge: 1.16
    case .xxxLarge: 1.24
    default: 1.3
    }
  }
}

extension View {
  func wfont(_ size: CGFloat, _ weight: Font.Weight = .regular) -> some View {
    modifier(WidgetFont(size: size, weight: weight))
  }
}

/// Liczba wierszy listy przy danym rozmiarze tekstu: o jeden mniej od xxLarge (czcionka i tak rośnie najwyżej o 30%).
func rowLimit(_ normal: Int, _ size: DynamicTypeSize) -> Int {
  max(1, normal - (size >= .xxLarge ? 1 : 0))
}

/// Tryb przyciemniony i przezroczysty: system zostawia tylko kształt treści (kanał alfa) w jednym kolorze.
/// Wypełnione tło z tekstem na nim zlewa się wtedy w jedną plamę, więc takie elementy dostają obrys.
struct Tint {
  @MainActor static func isTinted(_ mode: WidgetRenderingMode, force: Bool) -> Bool { force || mode != .fullColor }
}

/// Znacznik jak w aplikacji; w trybie przyciemnionym obrys zamiast wypełnienia.
struct WidgetLozenge: View {
  let text: String
  let tone: Tone
  @Environment(\.dynamicTypeSize) private var typeSize
  @Environment(\.widgetRenderingMode) private var mode
  @Environment(\.widgetForceTinted) private var force

  init(_ text: String, tone: Tone = .grey) {
    self.text = text
    self.tone = tone
  }

  init(_ status: TaskStatus) {
    self.init(status.label, tone: status.tone)
  }

  var body: some View {
    // Własny rysunek zamiast Lozenge z APDesign: tamten rośnie z tekstem bez limitu i w widgecie się ucina.
    let tinted = Tint.isTinted(mode, force: force)
    let colors = APColor.lozenge(tone)
    Text(text.uppercased())
      .wfont(11, .bold)
      .lineLimit(1)
      .padding(.horizontal, 6)
      .frame(minHeight: 18 * WidgetFont.scale(typeSize))
      .foregroundStyle(tinted ? Color.primary : colors.foreground)
      .background(tinted ? .clear : colors.background, in: .rect(cornerRadius: 3))
      .overlay { if tinted { RoundedRectangle(cornerRadius: 3).stroke(lineWidth: 1) } }
      .layoutPriority(1)
      .accessibilityLabel(text)
  }
}

/// Awatar osoby; w trybie przyciemnionym inicjały w obrysie.
struct WidgetAvatar: View {
  let name: String
  let colorHex: String
  var size: CGFloat = 20
  @Environment(\.widgetRenderingMode) private var mode
  @Environment(\.widgetForceTinted) private var force

  var body: some View {
    if Tint.isTinted(mode, force: force) {
      Text(initials)
        .font(.system(size: size * 0.42, weight: .bold))
        .frame(width: size, height: size)
        .overlay(Circle().stroke(lineWidth: 1))
        .accessibilityLabel(name)
    } else {
      Avatar(name: name, colorHex: colorHex, size: size)
    }
  }

  private var initials: String {
    name.split(separator: " ").prefix(2).compactMap(\.first).map(String.init).joined().uppercased()
  }
}

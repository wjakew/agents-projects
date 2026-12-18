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
        .font(.system(size: 11, weight: .bold))
        .foregroundStyle(APColor.sub)
        .lineLimit(1)
        .layoutPriority(1)
      Spacer(minLength: 4)
      if let staleSince {
        HStack(spacing: 3) {
          Icon(.clock, size: 11)
          Text("dane z \(staleSince.formatted(.dateTime.hour().minute()))")
        }
        .font(.system(size: 10, weight: .semibold))
        .foregroundStyle(APColor.amber)
        .lineLimit(1)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Dane z \(staleSince.formatted(.dateTime.hour().minute())), bez nowszej synchronizacji")
      } else if let trailing {
        Text(trailing)
          .font(.system(size: 10.5, weight: .semibold))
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
        .font(.system(size: 30, weight: .bold))
        .monospacedDigit()
        .foregroundStyle(color)
        .widgetAccentable()
      Text(caption)
        .font(.system(size: 11))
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
      Text(text).font(.system(size: 11, weight: .semibold)).lineLimit(1)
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

  var body: some View {
    Button(intent: ToggleTaskIntent(taskKey: key)) {
      ZStack {
        if done {
          Circle().fill(APColor.green)
          Image(systemName: "checkmark")
            .font(.system(size: size * 0.55, weight: .bold))
            .foregroundStyle(APColor.onAccent)
        } else {
          Circle().strokeBorder(APColor.sub.opacity(0.7), lineWidth: 1.5)
        }
      }
      .frame(width: size, height: size)
      .widgetAccentable()
      .padding(2)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityLabel(done ? "Cofnij odhaczenie \(key)" : "Odhacz \(key)")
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
      .font(.system(size: size, weight: .medium))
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
          TaskTrailing(key: task.key, due: task.dueDate, today: today, done: task.isDone).font(.system(size: 10))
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
            Text(task.key).font(.system(size: 10.5, weight: .semibold)).foregroundStyle(APColor.sub)
            if task.status != .todo && !task.isDone { StatusLozenge(task.status).scaleEffect(0.85, anchor: .leading) }
            TaskTrailing(key: task.key, due: task.dueDate, today: today, done: task.isDone).font(.system(size: 10.5))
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
      Text(title).font(.system(size: 13, weight: .semibold)).foregroundStyle(APColor.ink)
      Text(detail).font(.system(size: 11)).foregroundStyle(APColor.sub).fixedSize(horizontal: false, vertical: true)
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

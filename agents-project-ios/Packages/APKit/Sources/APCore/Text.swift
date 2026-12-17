import Foundation

/// Pomocnicze funkcje tekstu przeniesione z `@ap/shared` i apps/web/components/ui.tsx.
public enum Text {
  /// Inicjały do awatara (`initials` w @ap/shared): pierwsza litera imienia i nazwiska.
  public static func initials(_ name: String) -> String {
    let parts = name.split(whereSeparator: \.isWhitespace)
    let first = parts.first?.first.map(String.init) ?? "?"
    let last = parts.count > 1 ? (parts.last?.first.map(String.init) ?? "") : ""
    return (first + last).uppercased()
  }

  /// Polska odmiana liczebnika (`plural` w webie): `plural(5, ("zadanie", "zadania", "zadań"))` = „5 zadań”.
  public static func plural(_ n: Int, _ forms: (one: String, few: String, many: String)) -> String {
    let m10 = n % 10
    let m100 = n % 100
    let word: String
    if n == 1 {
      word = forms.one
    } else if (2...4).contains(m10) && !(12...14).contains(m100) {
      word = forms.few
    } else {
      word = forms.many
    }
    return "\(n) \(word)"
  }
}

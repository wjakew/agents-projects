import APDesign
import SwiftUI

/// Główny przycisk ekranu: Liquid Glass w kolorze `blue`, tekst `onAccent`, wysokość 44 (50 na ekranach
/// połączenia i logowania).
struct PrimaryButton: View {
  let title: String
  let systemImage: String?
  let working: Bool
  let height: CGFloat
  let action: () -> Void

  init(
    _ title: String, systemImage: String? = nil, working: Bool, height: CGFloat = 44,
    action: @escaping () -> Void
  ) {
    self.title = title
    self.systemImage = systemImage
    self.working = working
    self.height = height
    self.action = action
  }

  var body: some View {
    Button(action: action) {
      HStack(spacing: 8) {
        if working {
          ProgressView().tint(APColor.onAccent)
        } else if let systemImage {
          Image(systemName: systemImage)
        }
        SwiftUI.Text(title)
      }
      .font(height > 44 ? .body.weight(.semibold) : .body)
      .frame(maxWidth: .infinity, minHeight: height)
      .foregroundStyle(APColor.onAccent)
    }
    .buttonStyle(.glassProminent)
    .tint(APColor.blue)
  }
}

/// Etykieta nad polem formularza.
struct FieldLabel: View {
  let text: String

  init(_ text: String) { self.text = text }

  var body: some View {
    SwiftUI.Text(text).font(.footnote.weight(.semibold))
  }
}

/// Komunikat błędu pod formularzem.
struct ErrorLine: View {
  let message: String

  var body: some View {
    Label(message, systemImage: "exclamationmark.triangle")
      .font(.subheadline)
      .foregroundStyle(APColor.red)
  }
}

/// Ramka informacji (zegar, zakończona sesja): tło `side`, obramowanie `line`.
struct NoticeBox: View {
  let message: String
  var systemImage = "info.circle"
  var tint = APColor.blue

  var body: some View {
    Label {
      SwiftUI.Text(message).foregroundStyle(APColor.ink)
    } icon: {
      Image(systemName: systemImage).foregroundStyle(tint)
    }
    .font(.subheadline)
    .padding(12)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(APColor.side, in: .rect(cornerRadius: 8))
    .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(APColor.line))
  }
}

/// Kod z aplikacji uwierzytelniającej: sześć pól na cyfry (3 + 3) nad jednym ukrytym polem tekstowym,
/// więc działa autouzupełnianie kodu jednorazowego i wklejanie; wysyłka po wpisaniu ostatniej cyfry.
struct CodeField: View {
  static let length = 6
  @Binding var code: String
  var onComplete: () -> Void = {}
  @FocusState private var focused: Bool

  var body: some View {
    ZStack {
      TextField("", text: $code)
        .keyboardType(.numberPad)
        .textContentType(.oneTimeCode)
        .focused($focused)
        .opacity(0.02)
        .accessibilityLabel("Kod z aplikacji uwierzytelniającej")
        .accessibilityValue("wpisano \(code.count) z \(Self.length) cyfr")
        .onChange(of: code) { _, new in
          let digits = String(new.filter(\.isNumber).prefix(Self.length))
          if digits != new { code = digits }
          if digits.count == Self.length, new.count == Self.length { onComplete() }
        }
      HStack(spacing: 8) {
        boxes(0..<3)
        SwiftUI.Text("–").font(.title3).foregroundStyle(APColor.sub)
        boxes(3..<6)
      }
      .allowsHitTesting(false)
      .accessibilityHidden(true)
    }
    .contentShape(.rect)
    .onTapGesture { focused = true }
    .onAppear { focused = true }
  }

  private func boxes(_ range: Range<Int>) -> some View {
    let chars = Array(code)
    let active = min(chars.count, Self.length - 1)
    return HStack(spacing: 6) {
      ForEach(range, id: \.self) { index in
        let current = focused && index == active
        SwiftUI.Text(index < chars.count ? String(chars[index]) : "")
          .font(.title2.monospacedDigit().weight(.semibold))
          .frame(maxWidth: .infinity, minHeight: 54)
          .background(current ? APColor.bluebg : APColor.bg, in: .rect(cornerRadius: 10))
          .overlay(
            RoundedRectangle(cornerRadius: 10)
              .strokeBorder(current ? APColor.blue : APColor.line, lineWidth: current ? 2 : 1))
      }
    }
  }
}

extension View {
  /// Pole formularza jak w webie: obramowanie `line`, zaokrąglenie 6, wysokość dotykowa 44.
  func fieldStyle() -> some View {
    padding(.horizontal, 12)
      .frame(minHeight: 44)
      .background(APColor.bg, in: .rect(cornerRadius: 6))
      .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(APColor.line))
  }

  /// Układ ekranów formularzy przed wejściem do aplikacji (konfiguracja konta, ekrany blokujące): karta
  /// wyśrodkowana na falującym tle, jak logowanie.
  func formScreen() -> some View {
    AuthScreen { AuthCard(spacing: 20) { self } }
  }
}

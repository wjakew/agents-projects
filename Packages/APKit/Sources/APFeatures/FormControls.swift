import APDesign
import SwiftUI

/// Główny przycisk ekranu: Liquid Glass w kolorze `blue`, tekst `onAccent`, wysokość 44.
struct PrimaryButton: View {
  let title: String
  let systemImage: String?
  let working: Bool
  let action: () -> Void

  init(_ title: String, systemImage: String? = nil, working: Bool, action: @escaping () -> Void) {
    self.title = title
    self.systemImage = systemImage
    self.working = working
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
      .frame(maxWidth: .infinity, minHeight: 44)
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

/// Kod z aplikacji uwierzytelniającej: sześć pól na cyfry, autouzupełnianie kodu jednorazowego,
/// wysyłka po wpisaniu ostatniej cyfry.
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
        .onChange(of: code) { _, new in
          let digits = String(new.filter(\.isNumber).prefix(Self.length))
          if digits != new { code = digits }
          if digits.count == Self.length { onComplete() }
        }
      HStack(spacing: 8) {
        ForEach(0..<Self.length, id: \.self) { index in
          let chars = Array(code)
          SwiftUI.Text(index < chars.count ? String(chars[index]) : "")
            .font(.title2.monospacedDigit().weight(.semibold))
            .frame(maxWidth: .infinity, minHeight: 52)
            .background(APColor.bg, in: .rect(cornerRadius: 6))
            .overlay(
              RoundedRectangle(cornerRadius: 6)
                .strokeBorder(focused && index == min(chars.count, Self.length - 1) ? APColor.blue : APColor.line,
                  lineWidth: focused && index == min(chars.count, Self.length - 1) ? 2 : 1))
        }
      }
      .allowsHitTesting(false)
      .accessibilityHidden(true)
    }
    .contentShape(.rect)
    .onTapGesture { focused = true }
    .onAppear { focused = true }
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

  /// Układ ekranów formularzy: przewijanie, odstępy 24, szerokość do 480 (iPad), tło i kolor tekstu.
  func formScreen() -> some View {
    ScrollView {
      self
        .padding(24)
        .frame(maxWidth: 480)
        .frame(maxWidth: .infinity)
    }
    .scrollDismissesKeyboard(.interactively)
    .background(APColor.bg)
    .foregroundStyle(APColor.ink)
  }
}

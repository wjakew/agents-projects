import APDesign
import SwiftUI
import UIKit

/// Układ ekranów połączenia, logowania i konfiguracji konta (jak (auth)/layout.tsx w webie): treść
/// wyśrodkowana w pionie i poziomie, szerokość do 420 pt, falujące tło. Przy klawiaturze i dużym tekście
/// treść się przewija zamiast ucinać.
struct AuthScreen<Content: View>: View {
  @ViewBuilder let content: Content
  @State private var waves = WavesField()

  var body: some View {
    GeometryReader { proxy in
      ScrollViewReader { reader in
        ScrollView {
          VStack(spacing: 22) { content }
            .padding(.horizontal, 20)
            .padding(.vertical, 24)
            .frame(maxWidth: 420)
            .frame(maxWidth: .infinity, minHeight: proxy.size.height)
        }
        .scrollBounceBehavior(.basedOnSize)
        .scrollDismissesKeyboard(.interactively)
        // System przewija tylko do pola z fokusem, więc przycisk pod nim zostawał za klawiaturą. Gdy
        // klawiatura zmniejsza widok, przewijamy do kotwicy (`authKeyboardAnchor`) nad klawiaturę.
        // Po pokazaniu klawiatury, bo wcześniej własne przewinięcie systemu do pola nadpisuje nasze.
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardDidShowNotification)) { _ in
          withAnimation(.smooth(duration: 0.25)) { reader.scrollTo(AuthKeyboardAnchor.id, anchor: .bottom) }
        }
      }
    }
    // Dotyk odpycha linie tła; gest równoczesny, więc nie zabiera dotknięć polom i przyciskom.
    .simultaneousGesture(
      DragGesture(minimumDistance: 0, coordinateSpace: .global)
        .onChanged { waves.touch(at: $0.location) }
        .onEnded { _ in waves.touch(at: nil) }
    )
    .background { WavesBackground(field: waves).ignoresSafeArea() }
    .foregroundStyle(APColor.ink)
    .toolbarBackground(.hidden, for: .navigationBar)
  }
}

/// Kotwica ekranu `AuthScreen`: widok, który przy otwartej klawiaturze ma być cały widoczny nad nią.
enum AuthKeyboardAnchor {
  static let id = "auth.keyboardAnchor"
  /// Odstęp między kotwicą a klawiaturą.
  static let margin: CGFloat = 20
}

extension View {
  /// Przy pokazaniu klawiatury `AuthScreen` przewija tak, by ten widok (z odstępem) był nad klawiaturą.
  func authKeyboardAnchor() -> some View {
    background(alignment: .top) {
      GeometryReader { proxy in
        Color.clear
          .frame(height: proxy.size.height + AuthKeyboardAnchor.margin)
          .id(AuthKeyboardAnchor.id)
      }
    }
  }
}

/// Karta formularza na tle fal: rozmyte tło materiału, zaokrąglenie 22, delikatny cień.
struct AuthCard<Content: View>: View {
  var spacing: CGFloat = 16
  @ViewBuilder let content: Content
  @Environment(\.colorScheme) private var scheme
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    VStack(alignment: .leading, spacing: spacing) { content }
      .padding(typeSize.isAccessibilitySize ? 16 : 22)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(.regularMaterial, in: .rect(cornerRadius: 22))
      .overlay(RoundedRectangle(cornerRadius: 22).strokeBorder(APColor.line.opacity(0.7)))
      .shadow(color: .black.opacity(scheme == .dark ? 0.45 : 0.1), radius: 28, y: 14)
  }
}

/// Znak aplikacji z miękką niebieską poświatą (jak drop-shadow logo w webie).
struct BrandLogo: View {
  var size: CGFloat = 88

  var body: some View {
    LogoMark(size: size)
      .shadow(color: Color(red: 12 / 255, green: 102 / 255, blue: 228 / 255).opacity(0.38), radius: size / 5, y: size / 14)
  }
}

/// Logo, tytuł i opcjonalny podtytuł nad kartą.
struct AuthHeader: View {
  let title: String
  var subtitle: String?
  var logo: CGFloat = 88

  var body: some View {
    VStack(spacing: 14) {
      BrandLogo(size: logo)
        .padding(.bottom, 4)
      SwiftUI.Text(title)
        .font(.title.bold())
        .multilineTextAlignment(.center)
        .accessibilityHeading()
      if let subtitle {
        SwiftUI.Text(subtitle)
          .font(.subheadline)
          .foregroundStyle(APColor.sub)
          .multilineTextAlignment(.center)
      }
    }
    .frame(maxWidth: .infinity)
  }
}

/// Podpis pod kartą na pierwszym ekranie i przy logowaniu.
struct AuthFooter: View {
  var body: some View {
    SwiftUI.Text("by Jakub Wawak")
      .font(.caption)
      .foregroundStyle(APColor.sub)
      .padding(.top, 4)
  }
}

/// Drugi przycisk ekranu: kapsuła z obramowaniem, tekst w kolorze `blue`, wysokość 50.
struct SecondaryButtonStyle: ButtonStyle {
  @Environment(\.isEnabled) private var enabled

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .font(.body.weight(.semibold))
      .frame(maxWidth: .infinity, minHeight: 50)
      .padding(.horizontal, 12)
      .foregroundStyle(APColor.blue)
      .background(APColor.bg.opacity(configuration.isPressed ? 0.6 : 1), in: .capsule)
      .overlay(Capsule().strokeBorder(APColor.line))
      .opacity(enabled ? 1 : 0.5)
      .contentShape(.capsule)
  }
}

extension ButtonStyle where Self == SecondaryButtonStyle {
  static var secondary: SecondaryButtonStyle { SecondaryButtonStyle() }
}

/// Separator „albo” między dwiema drogami.
struct OrDivider: View {
  var body: some View {
    HStack(spacing: 12) {
      Rectangle().fill(APColor.line).frame(height: 1)
      SwiftUI.Text("albo").font(.footnote).foregroundStyle(APColor.sub)
      Rectangle().fill(APColor.line).frame(height: 1)
    }
    .accessibilityHidden(true)
  }
}

/// Pole z ikoną na początku (globus, koperta, kłódka) i opcjonalnym przyciskiem na końcu.
struct IconField<Field: View, Trailing: View>: View {
  let systemImage: String
  @ViewBuilder let field: Field
  @ViewBuilder var trailing: Trailing

  var body: some View {
    HStack(spacing: 10) {
      Image(systemName: systemImage)
        .foregroundStyle(APColor.sub)
        .frame(width: 22)
        .accessibilityHidden(true)
      field
      trailing
    }
    .padding(.horizontal, 14)
    .frame(minHeight: 50)
    .background(APColor.bg, in: .rect(cornerRadius: 12))
    .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(APColor.line))
  }
}

extension IconField where Trailing == EmptyView {
  init(systemImage: String, @ViewBuilder field: () -> Field) {
    self.init(systemImage: systemImage, field: field, trailing: { EmptyView() })
  }
}

/// Wskaźnik kroków połączenia: zrobione na zielono, bieżący na niebiesko.
struct StepIndicator: View {
  let current: Int
  let total: Int

  var body: some View {
    HStack(spacing: 6) {
      ForEach(1...total, id: \.self) { index in
        Capsule()
          .fill(index < current ? APColor.green : index == current ? APColor.blue : APColor.line)
          .frame(width: 28, height: 5)
      }
    }
    .accessibilityElement()
    .accessibilityLabel("Krok \(current) z \(total)")
  }
}

/// Ramka błędu w karcie: tytuł, wyjaśnienie i jedno działanie.
struct FailureBox: View {
  let title: String
  let message: String
  var systemImage = "exclamationmark.triangle.fill"
  var tint = APColor.red
  var background = APColor.redbg
  var action: (title: String, run: () -> Void)?

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      Label {
        SwiftUI.Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(APColor.ink)
      } icon: {
        Image(systemName: systemImage).foregroundStyle(tint)
      }
      SwiftUI.Text(message)
        .font(.footnote)
        .foregroundStyle(APColor.ink.opacity(0.8))
        .fixedSize(horizontal: false, vertical: true)
      if let action {
        Button(action.title, action: action.run)
          .font(.subheadline.weight(.semibold))
          .foregroundStyle(APColor.blue)
          .frame(minHeight: 44)
      }
    }
    .padding(14)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(background, in: .rect(cornerRadius: 12))
    .accessibilityElement(children: .contain)
  }
}

import APCore
import APDesign
import CoreImage
import CoreImage.CIFilterBuiltins
import SwiftUI
import UIKit

// Kod QR klucza aplikacji generowany na telefonie (Core Image), do zeskanowania drugim telefonem.
// Treść to link połączenia z serwera (`connectUri`, jak `QrImage` w webie): `agentsproject://connect?server=…&key=…`.

/// Generator kodu QR (`CIQRCodeGenerator`, poziom korekcji M jak w webie).
enum AppKeyQR {
  /// Obraz kodu: każdy moduł to `scale` pikseli, bez wygładzania; nil przy pustej treści.
  static func image(_ payload: String, scale: CGFloat = 12) -> UIImage? {
    guard !payload.isEmpty else { return nil }
    let filter = CIFilter.qrCodeGenerator()
    filter.message = Data(payload.utf8)
    filter.correctionLevel = "M"
    guard let output = filter.outputImage?.transformed(by: CGAffineTransform(scaleX: scale, y: scale)),
      let cgImage = CIContext(options: [.useSoftwareRenderer: false]).createCGImage(output, from: output.extent)
    else { return nil }
    return UIImage(cgImage: cgImage)
  }
}

/// Sam kod QR: czarny na białym (czytelny także w ciemnym motywie), bez interpolacji.
struct AppKeyQRImage: View {
  let image: UIImage?

  init(payload: String) { image = AppKeyQR.image(payload) }

  var body: some View {
    Group {
      if let image {
        Image(uiImage: image)
          .interpolation(.none)
          .resizable()
          .scaledToFit()
      } else {
        Image(systemName: "qrcode").font(.largeTitle).foregroundStyle(.black)
      }
    }
    .padding(12)
    .background(.white, in: .rect(cornerRadius: 12))
    .accessibilityLabel("Kod QR z adresem serwera i kluczem aplikacji")
    .privacySensitive()
  }
}

/// Kod QR z opisem pod sekretem nowego klucza (`AppKeyReveal` w webie).
struct AppKeyQRCard: View {
  let payload: String
  let server: String
  var size: CGFloat = 200

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      AppKeyQRImage(payload: payload)
        .frame(width: size, height: size)
        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(APColor.line))
        .frame(maxWidth: .infinity)
      Text("Kod QR do aplikacji").font(.headline)
      Text("Zawiera adres serwera i klucz. Po zeskanowaniu aplikacja od razu sprawdza serwer i przechodzi do logowania.")
        .font(.subheadline)
        .foregroundStyle(APColor.sub)
      VStack(alignment: .leading, spacing: 2) {
        Text("Adres serwera").font(.subheadline).foregroundStyle(APColor.sub)
        Text(server).font(.subheadline.monospaced()).foregroundStyle(APColor.ink).textSelection(.enabled)
      }
    }
    .foregroundStyle(APColor.ink)
  }
}

/// Kod QR i przycisk pełnego ekranu: treść dodatkowa arkusza `SecretOnceSheet`.
struct AppKeyQRSection: View {
  let created: AppKeyCreated
  @State private var fullScreen = false

  var body: some View {
    VStack(alignment: .leading, spacing: 16) {
      Divider()
      AppKeyQRCard(payload: created.connectUri, server: created.server)
      Button {
        fullScreen = true
      } label: {
        Label("Pokaż kod na pełnym ekranie", systemImage: "qrcode.viewfinder").frame(maxWidth: .infinity)
      }
      .buttonStyle(.glass)
      .controlSize(.large)
    }
    .fullScreenCover(isPresented: $fullScreen) {
      AppKeyQRFullScreen(payload: created.connectUri, keyName: created.key.name, server: created.server)
    }
  }
}

/// Kod QR na cały ekran z rozjaśnionym wyświetlaczem: drugi telefon skanuje go aparatem.
/// Jasność i blokada wygaszania wracają do poprzednich po zamknięciu albo wyjściu z aplikacji.
struct AppKeyQRFullScreen: View {
  let payload: String
  let keyName: String
  let server: String
  @Environment(\.dismiss) private var dismiss
  @Environment(\.scenePhase) private var scenePhase
  @State private var brightness = AppKeyBrightness()

  var body: some View {
    VStack(spacing: 20) {
      Spacer(minLength: 0)
      Text("Zeskanuj w aplikacji Agents Project")
        .font(.title3.bold())
        .multilineTextAlignment(.center)
      AppKeyQRImage(payload: payload)
        .frame(maxWidth: 360)
        .padding(.horizontal, 24)
      VStack(spacing: 4) {
        Text("Klucz „\(keyName)”").font(.headline)
        Text(server).font(.subheadline.monospaced()).foregroundStyle(Color(white: 0.35))
      }
      Text("Na drugim telefonie: Połącz z serwerem → Zeskanuj kod QR.")
        .font(.footnote)
        .foregroundStyle(Color(white: 0.35))
        .multilineTextAlignment(.center)
        .padding(.horizontal, 32)
      Spacer(minLength: 0)
      Button {
        dismiss()
      } label: {
        Text("Gotowe").frame(maxWidth: .infinity)
      }
      .buttonStyle(.glassProminent)
      .controlSize(.large)
      .padding(.horizontal, 24)
    }
    .padding(.vertical, 24)
    .foregroundStyle(.black)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background(Color.white.ignoresSafeArea())
    .environment(\.colorScheme, .light)
    .overlay {
      // Kod zawiera klucz: zasłonięty w przełączniku aplikacji.
      if scenePhase != .active { PrivacyCover().ignoresSafeArea() }
    }
    .statusBarHidden()
    .persistentSystemOverlays(.hidden)
    .onAppear { brightness.raise() }
    .onDisappear { brightness.restore() }
    .onChange(of: scenePhase) { _, phase in
      if phase == .active { brightness.raise() } else { brightness.restore() }
    }
  }
}

/// Jasność ekranu na czas pokazywania kodu: zapamiętuje poprzednią i ją przywraca.
@MainActor
final class AppKeyBrightness {
  private var saved: CGFloat?
  private var savedIdle = false

  private var screen: UIScreen? {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    return (scenes.first { $0.activationState == .foregroundActive } ?? scenes.first)?.screen
  }

  func raise() {
    guard saved == nil, let screen else { return }
    saved = screen.brightness
    savedIdle = UIApplication.shared.isIdleTimerDisabled
    UIApplication.shared.isIdleTimerDisabled = true
    screen.brightness = 1
  }

  func restore() {
    guard let saved else { return }
    screen?.brightness = saved
    UIApplication.shared.isIdleTimerDisabled = savedIdle
    self.saved = nil
  }
}

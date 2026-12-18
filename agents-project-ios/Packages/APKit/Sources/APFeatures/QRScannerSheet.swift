import APCore
import APDesign
import APNetworking
import AVFoundation
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// Serwer sprawdzony w kroku 1 (porównanie z serwerem z kodu QR).
struct VerifiedServer: Equatable {
  let server: URL
  let name: String
}

/// Pełnoekranowy skaner kodu QR: ciemny podgląd z aparatu, ramka z narożnikami i linią skanowania,
/// zamknięcie i latarka. Po odczytaniu kodu karta na dole pokazuje serwer i klucz; połączenie dopiero po „Połącz”.
struct QRScannerSheet: View {
  /// Serwer sprawdzony wcześniej; nil przy skanowaniu z pierwszego ekranu.
  let verified: VerifiedServer?
  let onConnect: (Connection) -> Void
  /// Kod odczytany od razu (tylko tryb pokazowy, symulator nie ma aparatu).
  var initialCode: String?

  @State private var detected: ScannedCode?
  @State private var codeName: String?
  @State private var message: String?
  @State private var torch = false
  @State private var photo: PhotosPickerItem?
  @State private var importing = false
  @Environment(\.dismiss) private var dismiss
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    ZStack {
      if QRScanner.isAvailable {
        QRScanner { handle($0) }.ignoresSafeArea()
      } else {
        Color.black.ignoresSafeArea()
      }
      GeometryReader { proxy in
        let side = min(proxy.size.width - 96, 280)
        let frame = CGRect(
          x: (proxy.size.width - side) / 2, y: max(60, (proxy.size.height - side) / 2 - (detected == nil ? 20 : 110)),
          width: side, height: side)
        ZStack(alignment: .topLeading) {
          // Przyciemnienie poza ramką.
          Path { path in
            path.addRect(CGRect(origin: .zero, size: proxy.size).insetBy(dx: -200, dy: -200))
            path.addRoundedRect(in: frame, cornerSize: CGSize(width: 28, height: 28))
          }
          .fill(.black.opacity(0.55), style: FillStyle(eoFill: true))
          ViewfinderCorners(radius: 28, length: 40)
            .stroke(Self.bracket, style: StrokeStyle(lineWidth: 5, lineCap: .round, lineJoin: .round))
            .frame(width: frame.width, height: frame.height)
            .offset(x: frame.minX, y: frame.minY)
          if detected == nil, !reduceMotion {
            ScanLine(width: frame.width - 40, travel: frame.height - 40)
              .offset(x: frame.minX + 20, y: frame.minY + 20)
          }
          SwiftUI.Text(message ?? "Skieruj aparat na kod w panelu webowym. Kod odczyta też aparat systemowy.")
            .font(.subheadline)
            .foregroundStyle(message == nil ? .white : Color(red: 1, green: 0.78, blue: 0.4))
            .multilineTextAlignment(.center)
            .frame(width: min(proxy.size.width - 48, 340))
            .offset(x: (proxy.size.width - min(proxy.size.width - 48, 340)) / 2, y: frame.maxY + 24)
        }
        .motionSafeAnimation(.snappy, value: detected)
      }
      .ignoresSafeArea(.keyboard)
      .accessibilityElement(children: .contain)

      VStack {
        HStack {
          Button {
            dismiss()
          } label: {
            Image(systemName: "xmark")
              .font(.title3.weight(.semibold))
              .frame(width: 44, height: 44)
          }
          .buttonStyle(.glass)
          .buttonBorderShape(.circle)
          .accessibilityLabel("Zamknij")
          Spacer()
          if QRScanner.isAvailable, Self.torchDevice != nil {
            Button {
              torch.toggle()
              Self.setTorch(torch)
            } label: {
              Image(systemName: torch ? "flashlight.on.fill" : "flashlight.off.fill")
                .font(.title3.weight(.semibold))
                .frame(width: 44, height: 44)
            }
            .buttonStyle(.glass)
            .buttonBorderShape(.circle)
            .accessibilityLabel("Latarka")
            .accessibilityValue(torch ? "włączona" : "wyłączona")
          }
        }
        .padding(.horizontal, 20)
        Spacer()
        if let detected {
          card(detected)
            .transition(.move(edge: .bottom).combined(with: .opacity))
        }
      }
      .motionSafeAnimation(.snappy, value: detected)
    }
    .foregroundStyle(.white)
    .environment(\.colorScheme, .dark)
    .sensoryFeedback(.success, trigger: detected) { _, new in new != nil }
    .onChange(of: photo) { _, item in
      guard let item else { return }
      photo = nil
      Task { await read(photo: item) }
    }
    .fileImporter(isPresented: $importing, allowedContentTypes: [.image]) { result in
      if case .success(let url) = result { Task { await read(file: url) } }
    }
    .onAppear {
      if let initialCode { handle(initialCode) }
    }
    .onDisappear { if torch { Self.setTorch(false) } }
  }

  private static let bracket = Color(red: 87 / 255, green: 157 / 255, blue: 1)

  // MARK: Karta odczytanego kodu

  private func card(_ code: ScannedCode) -> some View {
    let link = code.connection
    let mismatch = code.mismatchMessage
    return VStack(alignment: .leading, spacing: 14) {
      HStack(alignment: .top, spacing: 12) {
        Image(systemName: mismatch == nil ? "checkmark.circle.fill" : "exclamationmark.triangle.fill")
          .font(.title2)
          .foregroundStyle(mismatch == nil ? APColor.green : APColor.amber)
          .accessibilityHidden(true)
        VStack(alignment: .leading, spacing: 3) {
          SwiftUI.Text(mismatch == nil ? (codeName ?? "Kod połączenia odczytany") : "Kod QR z innego serwera")
            .font(.headline)
          SwiftUI.Text(ScannedCode.display(link.server))
            .font(.subheadline)
            .foregroundStyle(.white.opacity(0.75))
          SwiftUI.Text("Klucz aplikacji \(ScannedCode.keyLabel(link.appKey))")
            .font(.footnote.monospaced())
            .foregroundStyle(.white.opacity(0.6))
        }
        Spacer(minLength: 0)
      }
      .accessibilityElement(children: .combine)
      if case .sameServer = code {
        Label("Ten sam serwer, który właśnie sprawdziłeś", systemImage: "checkmark.shield")
          .font(.footnote.weight(.medium))
          .foregroundStyle(APColor.green)
      }
      if let mismatch {
        SwiftUI.Text(mismatch)
          .font(.footnote)
          .foregroundStyle(.white.opacity(0.85))
          .fixedSize(horizontal: false, vertical: true)
      }
      PrimaryButton(mismatch == nil ? "Połącz" : "Użyj serwera z kodu", working: false, height: 50) {
        dismiss()
        onConnect(link)
      }
      PhotosPicker(selection: $photo, matching: .images) {
        Label("Wybierz zdjęcie z kodem", systemImage: "photo")
      }
      .buttonStyle(.secondary)
      Button { importing = true } label: { Label("Wybierz plik z kodem", systemImage: "folder") }
        .buttonStyle(.secondary)
    }
    .padding(20)
    .apGlass(in: .rect(cornerRadius: 28))
    .padding(.horizontal, 16)
    .padding(.bottom, 8)
    .frame(maxWidth: 460)
  }

  // MARK: Działania

  private func handle(_ payload: String) {
    guard detected == nil else { return }
    guard let link = Connection.parse(payload) else {
      message = "To nie jest kod połączenia z Agents Project. Użyj kodu ze strony Administracja → Aplikacja mobilna."
      return
    }
    message = nil
    let code = ScannedCode(link, verified: verified?.server)
    detected = code
    if case .sameServer = code {
      codeName = verified?.name
    } else {
      codeName = nil
      Task { codeName = try? await APIClient(server: link.server).serverInfo().name }
    }
  }

  private func read(photo item: PhotosPickerItem) async {
    var payload: String?
    if let data = try? await item.loadTransferable(type: Data.self) { payload = try? await QRImageReader.read(data) }
    use(payload)
  }

  private func read(file url: URL) async {
    use((try? await QRImageReader.read(fileAt: url)) ?? nil)
  }

  private func use(_ payload: String?) {
    guard let payload else {
      message = "Na zdjęciu nie ma kodu QR. Wybierz wyraźne zdjęcie albo zrzut ekranu z kodem."
      return
    }
    detected = nil
    handle(payload)
  }

  private static var torchDevice: AVCaptureDevice? {
    guard let device = AVCaptureDevice.default(for: .video), device.hasTorch else { return nil }
    return device
  }

  private static func setTorch(_ on: Bool) {
    guard let device = torchDevice, (try? device.lockForConfiguration()) != nil else { return }
    device.torchMode = on ? .on : .off
    device.unlockForConfiguration()
  }
}

/// Narożniki ramki celownika (cztery łuki z ramionami).
struct ViewfinderCorners: Shape {
  let radius: CGFloat
  let length: CGFloat

  func path(in rect: CGRect) -> Path {
    var path = Path()
    let r = radius
    let l = max(length, r)
    // Lewy górny.
    path.move(to: CGPoint(x: rect.minX, y: rect.minY + l))
    path.addArc(
      tangent1End: CGPoint(x: rect.minX, y: rect.minY), tangent2End: CGPoint(x: rect.minX + r, y: rect.minY), radius: r)
    path.addLine(to: CGPoint(x: rect.minX + l, y: rect.minY))
    // Prawy górny.
    path.move(to: CGPoint(x: rect.maxX - l, y: rect.minY))
    path.addArc(
      tangent1End: CGPoint(x: rect.maxX, y: rect.minY), tangent2End: CGPoint(x: rect.maxX, y: rect.minY + r), radius: r)
    path.addLine(to: CGPoint(x: rect.maxX, y: rect.minY + l))
    // Prawy dolny.
    path.move(to: CGPoint(x: rect.maxX, y: rect.maxY - l))
    path.addArc(
      tangent1End: CGPoint(x: rect.maxX, y: rect.maxY), tangent2End: CGPoint(x: rect.maxX - r, y: rect.maxY), radius: r)
    path.addLine(to: CGPoint(x: rect.maxX - l, y: rect.maxY))
    // Lewy dolny.
    path.move(to: CGPoint(x: rect.minX + l, y: rect.maxY))
    path.addArc(
      tangent1End: CGPoint(x: rect.minX, y: rect.maxY), tangent2End: CGPoint(x: rect.minX, y: rect.maxY - r), radius: r)
    path.addLine(to: CGPoint(x: rect.minX, y: rect.maxY - l))
    return path
  }
}

/// Linia skanowania przesuwająca się w górę i w dół ramki.
private struct ScanLine: View {
  let width: CGFloat
  let travel: CGFloat

  var body: some View {
    TimelineView(.animation) { timeline in
      let phase = (sin(timeline.date.timeIntervalSinceReferenceDate * 2.2) + 1) / 2
      LinearGradient(
        colors: [.clear, Color(red: 87 / 255, green: 157 / 255, blue: 1), .clear], startPoint: .leading,
        endPoint: .trailing
      )
      .frame(width: width, height: 2)
      .shadow(color: Color(red: 87 / 255, green: 157 / 255, blue: 1).opacity(0.8), radius: 6)
      .offset(y: phase * travel)
    }
    .accessibilityHidden(true)
  }
}

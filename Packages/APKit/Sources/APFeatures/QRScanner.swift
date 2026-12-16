import APDesign
import CoreImage
import SwiftUI
import Vision
import VisionKit

/// Skaner kodów QR z aparatu (VisionKit). Zwraca treść pierwszego rozpoznanego kodu QR.
/// Na urządzeniu bez aparatu (np. symulator) `isAvailable` jest fałszywe: zostaje zdjęcie kodu.
struct QRScanner: UIViewControllerRepresentable {
  let onCode: (String) -> Void

  static var isAvailable: Bool {
    DataScannerViewController.isSupported && DataScannerViewController.isAvailable
  }

  func makeUIViewController(context: Context) -> DataScannerViewController {
    let scanner = DataScannerViewController(
      recognizedDataTypes: [.barcode(symbologies: [.qr])],
      qualityLevel: .balanced,
      isHighlightingEnabled: true)
    scanner.delegate = context.coordinator
    try? scanner.startScanning()
    return scanner
  }

  func updateUIViewController(_ controller: DataScannerViewController, context: Context) {}

  static func dismantleUIViewController(_ controller: DataScannerViewController, coordinator: Coordinator) {
    controller.stopScanning()
  }

  func makeCoordinator() -> Coordinator { Coordinator(onCode: onCode) }

  final class Coordinator: NSObject, DataScannerViewControllerDelegate {
    let onCode: (String) -> Void
    private var done = false

    init(onCode: @escaping (String) -> Void) { self.onCode = onCode }

    func dataScanner(
      _ dataScanner: DataScannerViewController, didAdd addedItems: [RecognizedItem], allItems: [RecognizedItem]
    ) {
      guard !done else { return }
      for case .barcode(let code) in addedItems {
        if let payload = code.payloadStringValue {
          done = true
          dataScanner.stopScanning()
          onCode(payload)
          return
        }
      }
    }
  }
}

/// Kod QR ze zdjęcia (zrzut ekranu z kodem albo zdjęcie z aparatu). nil, gdy na zdjęciu nie ma kodu QR.
/// Najpierw Vision; gdy detektor nie działa (np. symulator), CoreImage, które działa wszędzie.
enum QRImageReader {
  static func read(_ data: Data) async throws -> String? {
    var request = DetectBarcodesRequest()
    request.symbologies = [.qr]
    if let observations = try? await request.perform(on: data) {
      return observations.lazy.compactMap(\.payloadString).first
    }
    return coreImage(data)
  }

  static func coreImage(_ data: Data) -> String? {
    guard let image = CIImage(data: data, options: [.applyOrientationProperty: true]),
      let detector = CIDetector(ofType: CIDetectorTypeQRCode, context: nil, options: [CIDetectorAccuracy: CIDetectorAccuracyHigh])
    else { return nil }
    return detector.features(in: image).lazy.compactMap { ($0 as? CIQRCodeFeature)?.messageString }.first
  }
}

/// Arkusz ze skanerem: podgląd z aparatu, ramka i wyjaśnienie, skąd wziąć kod.
struct QRScannerSheet: View {
  let onCode: (String) -> Void
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    NavigationStack {
      QRScanner { code in
        dismiss()
        onCode(code)
      }
      .ignoresSafeArea()
      .overlay(alignment: .bottom) {
        SwiftUI.Text("Skieruj aparat na kod QR ze strony Administracja → Aplikacja mobilna.")
          .font(.subheadline)
          .multilineTextAlignment(.center)
          .padding(.horizontal, 16)
          .padding(.vertical, 12)
          .apGlass(in: .rect(cornerRadius: 16))
          .padding(24)
      }
      .navigationTitle("Kod QR")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Anuluj", systemImage: "xmark") { dismiss() }
        }
      }
    }
  }
}

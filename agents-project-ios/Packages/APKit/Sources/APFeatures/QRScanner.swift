import APDesign
import CoreImage
import SwiftUI
import Vision
import VisionKit

/// Skaner kodów QR z aparatu (VisionKit). Zgłasza każdy nowy rozpoznany kod QR (ten sam tylko raz);
/// o tym, co z nim zrobić, decyduje arkusz skanera. Na urządzeniu bez aparatu (np. symulator)
/// `isAvailable` jest fałszywe: zostaje zdjęcie kodu.
struct QRScanner: UIViewControllerRepresentable {
  let onCode: (String) -> Void

  static var isAvailable: Bool {
    DataScannerViewController.isSupported && DataScannerViewController.isAvailable
  }

  func makeUIViewController(context: Context) -> DataScannerViewController {
    let scanner = DataScannerViewController(
      recognizedDataTypes: [.barcode(symbologies: [.qr])],
      qualityLevel: .balanced,
      isHighlightingEnabled: false)
    scanner.delegate = context.coordinator
    try? scanner.startScanning()
    return scanner
  }

  func updateUIViewController(_ controller: DataScannerViewController, context: Context) {
    context.coordinator.onCode = onCode
  }

  static func dismantleUIViewController(_ controller: DataScannerViewController, coordinator: Coordinator) {
    controller.stopScanning()
  }

  func makeCoordinator() -> Coordinator { Coordinator(onCode: onCode) }

  final class Coordinator: NSObject, DataScannerViewControllerDelegate {
    var onCode: (String) -> Void
    private var seen: Set<String> = []

    init(onCode: @escaping (String) -> Void) { self.onCode = onCode }

    func dataScanner(
      _ dataScanner: DataScannerViewController, didAdd addedItems: [RecognizedItem], allItems: [RecognizedItem]
    ) {
      for case .barcode(let code) in addedItems {
        if let payload = code.payloadStringValue, seen.insert(payload).inserted {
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

  /// Obraz z aplikacji Pliki (adres z `fileImporter`, zwykle poza piaskownicą aplikacji).
  static func read(fileAt url: URL) async throws -> String? {
    let scoped = url.startAccessingSecurityScopedResource()
    defer { if scoped { url.stopAccessingSecurityScopedResource() } }
    return try await read(Data(contentsOf: url))
  }

  static func coreImage(_ data: Data) -> String? {
    guard let image = CIImage(data: data, options: [.applyOrientationProperty: true]),
      let detector = CIDetector(ofType: CIDetectorTypeQRCode, context: nil, options: [CIDetectorAccuracy: CIDetectorAccuracyHigh])
    else { return nil }
    return detector.features(in: image).lazy.compactMap { ($0 as? CIQRCodeFeature)?.messageString }.first
  }
}


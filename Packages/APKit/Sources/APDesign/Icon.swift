import SwiftUI

/// Jeden kształt ikony: obrys o danej grubości albo wypełnienie (na siatce 16×16).
struct IconShape: Sendable {
  enum Style: Sendable {
    case stroke(CGFloat)
    case fill
  }

  let style: Style
  let build: @Sendable (inout Path) -> Void

  init(_ style: Style, build: @escaping @Sendable (inout Path) -> Void) {
    self.style = style
    self.build = build
  }

  var path: Path {
    var p = Path()
    build(&p)
    return p
  }
}

/// Ikona z aplikacji webowej. Rozmiar jak w webie (16 pt); w pasku kart i na liście większa.
/// Kolor bierze z `foregroundStyle`. Ikona jest ozdobą: opis dla VoiceOver daje etykieta obok.
public struct Icon: View {
  let icon: APIcon
  let size: CGFloat
  /// Ikona rośnie razem z tekstem obok (Dynamic Type); w obrazach-szablonach zostaje rozmiar bazowy.
  @ScaledMetric(relativeTo: .body) private var scale: CGFloat = 1

  public init(_ icon: APIcon, size: CGFloat = 16) {
    self.icon = icon
    self.size = size
  }

  public var body: some View {
    Canvas { context, canvas in
      let scale = canvas.width / 16
      context.scaleBy(x: scale, y: scale)
      for shape in icon.shapes {
        switch shape.style {
        case .stroke(let width):
          context.stroke(
            shape.path, with: .foreground,
            style: StrokeStyle(lineWidth: width, lineCap: .butt, lineJoin: .miter))
        case .fill:
          context.fill(shape.path, with: .foreground)
        }
      }
    }
    .frame(width: size * scale, height: size * scale)
    .accessibilityHidden(true)
  }
}

extension APIcon {
  /// Ikona jako obraz-szablon (karty, pasek boczny, menu): system nadaje mu kolor i stan zaznaczenia.
  @MainActor public func templateImage(size: CGFloat = 24) -> Image {
    if let cached = IconImageCache.images[self] { return cached }
    let renderer = ImageRenderer(content: Icon(self, size: size).foregroundStyle(.black))
    renderer.scale = 3
    let image = renderer.uiImage.map { Image(uiImage: $0.withRenderingMode(.alwaysTemplate)) } ?? Image(systemName: "circle")
    IconImageCache.images[self] = image
    return image
  }
}

@MainActor private enum IconImageCache {
  static var images: [APIcon: Image] = [:]
}

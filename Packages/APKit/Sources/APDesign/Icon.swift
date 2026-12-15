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
    .frame(width: size, height: size)
    .accessibilityHidden(true)
  }
}

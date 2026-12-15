import SwiftUI

/// Znak aplikacji jak `LogoMark` w webie: dwie kolumny tablicy i karta w ruchu, na siatce 24×24.
/// Kolory z tokenów (`blue`, `onAccent`), więc działa w jasnym i ciemnym motywie.
public struct LogoMark: View {
  let size: CGFloat

  public init(size: CGFloat = 24) { self.size = size }

  public var body: some View {
    Canvas { context, canvas in
      let s = canvas.width / 24
      context.scaleBy(x: s, y: s)
      context.fill(
        Path(roundedRect: CGRect(x: 0, y: 0, width: 24, height: 24), cornerRadius: 6),
        with: .color(APColor.blue))
      var marks = Path(roundedRect: CGRect(x: 6, y: 6, width: 4.5, height: 12), cornerRadius: 2.25)
      marks.addRoundedRect(
        in: CGRect(x: 13.5, y: 6, width: 4.5, height: 6.5), cornerSize: CGSize(width: 2.25, height: 2.25))
      marks.addEllipse(in: CGRect(x: 13.5, y: 13.75, width: 4.5, height: 4.5))
      context.fill(marks, with: .color(APColor.onAccent))
    }
    .frame(width: size, height: size)
    .accessibilityHidden(true)
  }
}

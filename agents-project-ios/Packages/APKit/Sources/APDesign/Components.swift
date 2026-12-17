import APCore
import SwiftUI

// Podstawowe komponenty aplikacji webowej (apps/web/components/ui.tsx i work.tsx) w SwiftUI.
// Treść jest płaska, w tokenach webu; Liquid Glass tylko w warstwie nawigacji (paski, karty, przyciski pływające).

/// Znacznik: wersaliki, pogrubiony, 11 pt, zaokrąglenie 3 pt (`Lozenge`).
public struct Lozenge: View {
  let text: String
  let tone: Tone
  @ScaledMetric(relativeTo: .caption2) private var fontSize: CGFloat = 11

  public init(_ text: String, tone: Tone = .grey) {
    self.text = text
    self.tone = tone
  }

  public var body: some View {
    let colors = APColor.lozenge(tone)
    SwiftUI.Text(text.uppercased())
      .font(.system(size: fontSize, weight: .bold))
      .lineLimit(1)
      .padding(.horizontal, 6)
      .frame(minHeight: 18 * fontSize / 11)
      .foregroundStyle(colors.foreground)
      .background(colors.background, in: .rect(cornerRadius: 3))
      .accessibilityLabel(text)
  }
}

/// Status zadania jako znacznik (`StatusLozenge`).
public struct StatusLozenge: View {
  let status: TaskStatus

  public init(_ status: TaskStatus) { self.status = status }

  public var body: some View {
    Lozenge(status.label, tone: status.tone)
      .accessibilityLabel(A11yText.status(status))
  }
}

/// Strzałka priorytetu (`PriorityIcon`): w górę wysoki, dwie kreski średni, w dół niski.
public struct PriorityIcon: View {
  let priority: TaskPriority
  let size: CGFloat
  @ScaledMetric(relativeTo: .body) private var scale: CGFloat = 1

  public init(_ priority: TaskPriority, size: CGFloat = 14) {
    self.priority = priority
    self.size = size
  }

  public var body: some View {
    Canvas { context, canvas in
      let s = canvas.width / 16
      var p = Path()
      switch priority {
      case .high:
        p.move(to: CGPoint(x: 3, y: 10))
        p.addLine(to: CGPoint(x: 8, y: 5))
        p.addLine(to: CGPoint(x: 13, y: 10))
      case .medium:
        p.move(to: CGPoint(x: 3, y: 6))
        p.addLine(to: CGPoint(x: 13, y: 6))
        p.move(to: CGPoint(x: 3, y: 10))
        p.addLine(to: CGPoint(x: 13, y: 10))
      case .low:
        p.move(to: CGPoint(x: 3, y: 6))
        p.addLine(to: CGPoint(x: 8, y: 11))
        p.addLine(to: CGPoint(x: 13, y: 6))
      }
      context.scaleBy(x: s, y: s)
      context.stroke(p, with: .color(APColor.priority(priority)), lineWidth: 2)
    }
    .frame(width: size * scale, height: size * scale)
    .accessibilityElement()
    .accessibilityLabel(A11yText.priority(priority))
  }
}

/// Awatar z inicjałami (`Avatar`). Kolor przychodzi z serwera; agenci mają kolor motywu `agent`.
public struct Avatar: View {
  let name: String
  let color: Color
  let size: CGFloat
  /// Rośnie z tekstem, najwyżej dwukrotnie, żeby przy największych rozmiarach nie zabierał wiersza.
  @ScaledMetric(relativeTo: .body) private var scale: CGFloat = 1

  public init(name: String, colorHex: String, size: CGFloat = 28) {
    self.name = name
    self.color = APColor.avatar(hex: colorHex)
    self.size = size
  }

  public init(agentNamed name: String, size: CGFloat = 28) {
    self.name = name
    self.color = APColor.agent
    self.size = size
  }

  public var body: some View {
    let size = size * min(scale, 2)
    Circle()
      .fill(color)
      .frame(width: size, height: size)
      .overlay {
        SwiftUI.Text(APCore.Text.initials(name))
          .font(.system(size: size * 0.4, weight: .semibold))
          .foregroundStyle(color == APColor.agent ? APColor.onAccent : .white)
      }
      .accessibilityElement()
      .accessibilityLabel(name)
  }
}

/// Etykieta zadania w kolorze z palety etykiet.
public struct LabelChip: View {
  let name: String
  let color: LabelColor
  @ScaledMetric(relativeTo: .caption) private var fontSize: CGFloat = 12

  public init(_ name: String, color: LabelColor) {
    self.name = name
    self.color = color
  }

  public var body: some View {
    let colors = APColor.label(color)
    SwiftUI.Text(name)
      .font(.system(size: fontSize, weight: .medium))
      .lineLimit(1)
      .padding(.horizontal, 6)
      .frame(minHeight: 20 * fontSize / 12)
      .foregroundStyle(colors.foreground)
      .background(colors.background, in: .rect(cornerRadius: 3))
      .accessibilityLabel("Etykieta: \(name)")
  }
}

/// Klucz zadania (np. WEB-12) czcionką o stałej szerokości, w kolorze pomocniczym.
public struct TaskKey: View {
  let key: String
  @ScaledMetric(relativeTo: .caption) private var fontSize: CGFloat = 12

  public init(_ key: String) { self.key = key }

  public var body: some View {
    SwiftUI.Text(key)
      .font(.system(size: fontSize, weight: .medium).monospaced())
      .foregroundStyle(APColor.sub)
      .accessibilityLabel(A11yText.key(key))
  }
}

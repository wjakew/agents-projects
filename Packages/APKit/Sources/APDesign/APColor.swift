import APCore
import SwiftUI

/// Kolory z tokenów aplikacji webowej. Stałe generuje scripts/tokens.sh (Tokens.generated.swift);
/// tu są tylko zestawienia, które web składa w komponentach.
public enum APColor {
  /// Tło i tekst znacznika (`TONES` w apps/web/components/ui.tsx).
  public static func lozenge(_ tone: Tone) -> (background: Color, foreground: Color) {
    switch tone {
    case .grey: (soft, sub)
    case .blue: (bluebg, blue)
    case .green: (greenbg, green)
    case .amber: (amberbg, amber)
    case .red: (redbg, red)
    case .agent: (agentbg, agent)
    }
  }

  /// Tło i tekst etykiety zadania (apps/web/components/labels.tsx); szara jak znacznik szary.
  public static func label(_ color: LabelColor) -> (background: Color, foreground: Color) {
    switch color {
    case .blue: (lblBlueBg, lblBlue)
    case .green: (lblGreenBg, lblGreen)
    case .red: (lblRedBg, lblRed)
    case .orange: (lblOrangeBg, lblOrange)
    case .purple: (lblPurpleBg, lblPurple)
    case .teal: (lblTealBg, lblTeal)
    case .magenta: (lblMagentaBg, lblMagenta)
    case .gray: (soft, sub)
    }
  }

  /// Kolor strzałki priorytetu (`PriorityIcon` w apps/web/components/work.tsx); stały w obu motywach.
  public static func priority(_ priority: TaskPriority) -> Color {
    switch priority {
    case .high: Color(hex: 0xC9372C)
    case .medium: Color(hex: 0xB65C02)
    case .low: Color(hex: 0x0C66E4)
    }
  }

  /// Kolory awatarów (`AVATAR_COLORS` w @ap/shared); serwer zwraca już wybrany kolor jako `#rrggbb`.
  public static func avatar(hex: String) -> Color {
    let digits = hex.trimmingCharacters(in: CharacterSet(charactersIn: "#"))
    guard digits.count == 6, let value = UInt32(digits, radix: 16) else { return blue }
    return Color(hex: value)
  }
}

extension Color {
  init(hex: UInt32) {
    self.init(
      .sRGB,
      red: Double((hex >> 16) & 0xFF) / 255,
      green: Double((hex >> 8) & 0xFF) / 255,
      blue: Double(hex & 0xFF) / 255)
  }
}

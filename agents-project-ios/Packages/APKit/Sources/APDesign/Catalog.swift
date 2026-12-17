import APCore
import SwiftUI

/// Katalog komponentów (tylko w wersji Debug): kolory z tokenów, ikony z webu i podstawowe elementy
/// w obu motywach. Służy do porównania z aplikacją webową i do testów zrzutów.
public struct DesignCatalog: View {
  public init() {}

  public var body: some View {
    List {
      Section("Znak") {
        HStack(spacing: 16) {
          LogoMark(size: 24)
          LogoMark(size: 48)
          SwiftUI.Text("Agents Project").font(.headline)
        }
      }
      Section("Statusy") {
        FlowRow { ForEach(TaskStatus.allCases, id: \.self) { StatusLozenge($0) } }
        FlowRow { Lozenge("Agent", tone: .agent) }
      }
      Section("Priorytety") {
        ForEach(TaskPriority.allCases, id: \.self) { p in
          HStack { PriorityIcon(p); SwiftUI.Text(p.label) }
        }
      }
      Section("Osoby") {
        HStack(spacing: 8) {
          Avatar(name: "Anna Nowak", colorHex: "#0c66e4")
          Avatar(name: "Piotr Zieliński", colorHex: "#1f845a")
          Avatar(agentNamed: "Hermes")
          TaskKey("WEB-12")
        }
      }
      Section("Etykiety") {
        FlowRow {
          ForEach(LabelColor.allCases, id: \.self) { LabelChip($0.rawValue, color: $0) }
        }
      }
      Section("Ikony (\(APIcon.allCases.count))") {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 72))], spacing: 12) {
          ForEach(APIcon.allCases, id: \.self) { icon in
            VStack(spacing: 4) {
              Icon(icon, size: 24)
              SwiftUI.Text(icon.rawValue).font(.caption2).foregroundStyle(APColor.sub)
            }
          }
        }
        .padding(.vertical, 4)
      }
    }
    .foregroundStyle(APColor.ink)
    .navigationTitle("Katalog")
  }
}

/// Elementy w wierszu z zawijaniem (znaczniki i etykiety).
struct FlowRow<Content: View>: View {
  @ViewBuilder let content: Content

  var body: some View {
    FlowLayout(spacing: 6) { content }
  }
}

/// Elementy w wierszach zawijanych do szerokości (filtry, etykiety); w wąskiej kolumnie nic nie ucieka za krawędź.
public struct FlowLayout: Layout {
  var spacing: CGFloat

  public init(spacing: CGFloat) {
    self.spacing = spacing
  }

  public func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let rows = arrange(width: proposal.width ?? .infinity, subviews: subviews)
    let width = rows.map(\.width).max() ?? 0
    let height = rows.map(\.height).reduce(0, +) + spacing * CGFloat(max(rows.count - 1, 0))
    return CGSize(width: width, height: height)
  }

  public func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    var y = bounds.minY
    for row in arrange(width: bounds.width, subviews: subviews) {
      var x = bounds.minX
      for index in row.items {
        let size = Self.size(subviews[index], width: bounds.width)
        subviews[index].place(
          at: CGPoint(x: x, y: y + (row.height - size.height) / 2), proposal: ProposedViewSize(size))
        x += size.width + spacing
      }
      y += row.height + spacing
    }
  }

  /// Element szerszy niż wiersz dostaje szerokość wiersza (np. długi tytuł się skraca, zamiast wyjść za krawędź).
  private static func size(_ subview: LayoutSubview, width: CGFloat) -> CGSize {
    let size = subview.sizeThatFits(.unspecified)
    guard width.isFinite, size.width > width else { return size }
    return subview.sizeThatFits(ProposedViewSize(width: width, height: nil))
  }

  private func arrange(width: CGFloat, subviews: Subviews) -> [(items: [Int], width: CGFloat, height: CGFloat)] {
    var rows: [(items: [Int], width: CGFloat, height: CGFloat)] = []
    var current: (items: [Int], width: CGFloat, height: CGFloat) = ([], 0, 0)
    for index in subviews.indices {
      let size = Self.size(subviews[index], width: width)
      let extra = current.items.isEmpty ? size.width : current.width + spacing + size.width
      if extra > width, !current.items.isEmpty {
        rows.append(current)
        current = ([index], size.width, size.height)
      } else {
        current = (current.items + [index], extra, max(current.height, size.height))
      }
    }
    if !current.items.isEmpty { rows.append(current) }
    return rows
  }
}

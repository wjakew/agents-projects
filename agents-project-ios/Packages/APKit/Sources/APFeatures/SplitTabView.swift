import APCore
import APDesign
import SwiftUI

/// Szeroki układ (iPad): lista i otwarty obiekt obok siebie. Obiekt wybrany na liście (przez
/// `router.open` albo `NavigationLink(value:)`) trafia do kolumny szczegółów zamiast na stos listy.
struct SplitTabView: View {
  let tab: AppTab
  @Environment(Router.self) private var router
  @ScaledMetric(relativeTo: .body) private var listWidth: CGFloat = 360

  var body: some View {
    HStack(spacing: 0) {
      if !router.listHidden.contains(tab) {
        NavigationStack(path: listPath) {
          RouteView(route: tab.root)
            .toolbar { ShellToolbar() }
            .navigationDestination(for: Route.self) { RouteView(route: $0) }
        }
        .frame(width: min(listWidth, 480))
        .environment(\.splitSelection, router.details[tab])
        Divider().ignoresSafeArea()
          .transition(.move(edge: .leading))
      }
      NavigationStack {
        Group {
          if let detail = router.details[tab] {
            RouteView(route: detail).id(detail)
              .environment(\.closeObject, CloseObject { router.details[tab] = nil })
          } else {
            ContentUnavailableView(placeholder.title, systemImage: placeholder.icon, description: Text(placeholder.text))
          }
        }
        .toolbar {
          ToolbarItem(placement: .topBarLeading) {
            Button {
              withAnimation(.snappy) {
                if router.listHidden.contains(tab) { router.listHidden.remove(tab) } else { router.listHidden.insert(tab) }
              }
            } label: {
              Label(router.listHidden.contains(tab) ? "Pokaż listę" : "Ukryj listę", systemImage: "sidebar.left")
            }
            // ⌘⇧L obsługuje polecenie „Pokaż lub ukryj listę” w `AppCommands`.
          }
        }
        .navigationDestination(for: Route.self) { RouteView(route: $0) }
      }
      .frame(maxWidth: .infinity)
    }
    // Wejście w obiekt z listy (np. `NavigationLink(value:)`) przechodzi do kolumny szczegółów.
    .onChange(of: router.paths[tab] ?? []) { _, path in
      guard let first = path.first, Router.listTab(for: first) == tab else { return }
      router.details[tab] = first
      router.paths[tab] = []
    }
  }

  /// Stos listy: wejście w obiekt tej karty nie trafia na stos, tylko do kolumny szczegółów
  /// (bez animacji wejścia i powrotu na liście).
  private var listPath: Binding<[Route]> {
    Binding(
      get: { router.paths[tab] ?? [] },
      set: { path in
        if let first = path.first, Router.listTab(for: first) == tab {
          router.details[tab] = first
          router.paths[tab] = []
        } else {
          router.paths[tab] = path
        }
      })
  }

  private var placeholder: (title: String, icon: String, text: String) {
    switch tab {
    case .notes: ("Wybierz notatkę", "doc.text", "Notatka otworzy się tutaj, obok listy.")
    case .diagrams: ("Wybierz diagram", "point.3.connected.trianglepath.dotted", "Diagram otworzy się tutaj, obok listy.")
    case .artifacts: ("Wybierz artefakt", "macwindow", "Artefakt otworzy się tutaj, obok listy.")
    case .chat: ("Wybierz kanał", "bubble.left.and.bubble.right", "Rozmowa otworzy się tutaj, obok listy kanałów.")
    case .agent: ("Wybierz rozmowę", "sparkles", "Rozmowa z agentem otworzy się tutaj. Nową zaczniesz przyciskiem u góry listy.")
    case .admin(.agents): ("Wybierz agenta", "cpu", "Ustawienia, klucze i aktywność agenta pojawią się tutaj.")
    default: ("Wybierz element", "sidebar.left", "")
    }
  }
}

/// Zamknięcie obiektu z kolumny szczegółów (np. po przeniesieniu do kosza); poza nią `dismiss`.
struct CloseObject {
  let action: @MainActor () -> Void
  @MainActor func callAsFunction() { action() }
}

private struct CloseObjectKey: EnvironmentKey {
  static let defaultValue: CloseObject? = nil
}

private struct SplitSelectionKey: EnvironmentKey {
  static let defaultValue: Route? = nil
}

extension EnvironmentValues {
  var closeObject: CloseObject? {
    get { self[CloseObjectKey.self] }
    set { self[CloseObjectKey.self] = newValue }
  }

  /// Obiekt otwarty w kolumnie szczegółów (wyróżnienie wiersza na liście obok).
  var splitSelection: Route? {
    get { self[SplitSelectionKey.self] }
    set { self[SplitSelectionKey.self] = newValue }
  }
}

extension View {
  /// Tło wiersza listy, gdy jego obiekt jest otwarty obok (szeroki układ).
  func splitSelected(_ route: Route) -> some View {
    modifier(SplitSelectedRow(route: route))
  }
}

private struct SplitSelectedRow: ViewModifier {
  let route: Route
  @Environment(\.splitSelection) private var selection

  func body(content: Content) -> some View {
    if selection == route {
      content
        .listRowBackground(APColor.bluebg)
        .accessibilityAddTraits(.isSelected)
    } else {
      content
    }
  }
}

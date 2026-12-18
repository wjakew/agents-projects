import APCore
import APDesign
import SwiftUI

/// Więcej → Ustawienia → Pasek kart: które sekcje są na pasku na iPhonie i w jakiej kolejności.
/// „Więcej” zostaje zawsze ostatnią kartą; pozostałe sekcje otwiera ono. Zapis tylko na tym urządzeniu.
struct TabBarSettingsView: View {
  @Environment(TabBarStore.self) private var store
  @Environment(AppData.self) private var data
  @Environment(AppModel.self) private var model

  var body: some View {
    List {
      Section {
        // Inne identyfikatory niż w sekcji niżej: karta przeniesiona z „W Więcej” byłaby tym samym wierszem
        // i zachowałaby jego `moveDisabled`/`deleteDisabled` (bez usuwania i przeciągania).
        ForEach(items, id: \.barID) { item in
          row(item)
        }
        .onMove { from, to in
          var next = items
          next.move(fromOffsets: from, toOffset: to)
          store.set(next)
        }
        .onDelete { offsets in
          var next = items
          next.remove(atOffsets: offsets)
          if !next.isEmpty { store.set(next) }
        }
        .deleteDisabled(items.count <= 1)
        HStack {
          Label { Text("Więcej") } icon: { Icon(.menu, size: 18).foregroundStyle(APColor.sub) }
          Spacer()
          Text("zawsze ostatnia").font(.footnote).foregroundStyle(APColor.sub)
        }
        .moveDisabled(true)
        .deleteDisabled(true)
        .accessibilityElement(children: .combine)
      } header: {
        Text("Na pasku")
      } footer: {
        Text("Przeciągnij, aby zmienić kolejność. Na pasku mieszczą się cztery karty i „Więcej”; co najmniej jedna musi zostać.")
      }

      Section {
        if rest.isEmpty {
          Text("Wszystkie sekcje są na pasku.").foregroundStyle(APColor.sub)
        }
        ForEach(rest, id: \.restID) { item in
          Button {
            store.set(items + [item])
          } label: {
            HStack(spacing: 12) {
              Image(systemName: "plus.circle.fill")
                .foregroundStyle(full ? APColor.sub : APColor.green)
                .accessibilityHidden(true)
              row(item)
            }
          }
          .tint(APColor.ink)
          .disabled(full)
          .accessibilityLabel("Dodaj: \(item.longTitle)")
        }
        .moveDisabled(true)
        .deleteDisabled(true)
      } header: {
        Text("W „Więcej”")
      } footer: {
        if full, !rest.isEmpty {
          Text("Pasek jest pełny. Usuń kartę, aby dodać inną.")
        }
      }

      if store.isCustom {
        Section {
          Button("Przywróć domyślny układ") { store.reset() }
        }
      }
    }
    .listStyle(.insetGrouped)
    .environment(\.editMode, .constant(.active))
    .navigationTitle("Pasek kart")
    .navigationBarTitleDisplayMode(.inline)
  }

  private var role: Role { data.me?.role ?? model.me?.role ?? .member }
  private var agent: Bool { data.assistantAvailable }

  private var items: [BarItem] { store.items(agent: agent, role: role) }
  private var rest: [BarItem] { TabBarLayout.available(agent: agent, role: role).filter { !items.contains($0) } }
  private var full: Bool { items.count >= TabBarLayout.capacity }

  private func row(_ item: BarItem) -> some View {
    Label { Text(item.longTitle) } icon: { item.rowIcon.foregroundStyle(APColor.sub) }
  }
}

extension BarItem {
  fileprivate var barID: String { "bar.\(rawValue)" }
  fileprivate var restID: String { "rest.\(rawValue)" }
}

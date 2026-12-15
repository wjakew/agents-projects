import APCore
import APDesign
import APSecurity
import APSession
import SwiftUI

/// Korzeń aplikacji. Bez zapamiętanego połączenia pokazuje ekran połączenia; logowanie i główne karty
/// (Mój dzień, Projekty, Szukaj, Powiadomienia) dochodzą w kolejnych fazach planu.
public struct RootView: View {
  private let store: ConnectionStore
  @State private var connection: Connection?

  public init(keychain: Keychain = Keychain()) {
    store = ConnectionStore(keychain: keychain)
    _connection = State(initialValue: store.load())
  }

  public var body: some View {
    NavigationStack {
      ConnectView(connection: $connection)
        .toolbar {
          #if DEBUG
            ToolbarItem(placement: .topBarTrailing) {
              NavigationLink {
                DesignCatalog()
              } label: {
                Label("Katalog", systemImage: "square.grid.2x2")
              }
            }
          #endif
        }
    }
    .tint(APColor.blue)
    .onChange(of: connection) { _, new in
      if let new { try? store.save(new) }
    }
  }
}

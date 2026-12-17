import APCore
import APDesign
import SwiftUI

/// Ekrany błędów, które blokują całą aplikację (docs/aplikacja-ios.md, sekcja 10): stara wersja, odwołany
/// klucz aplikacji, wyłączona aplikacja mobilna, inna instancja pod tym samym adresem.
struct BlockedView: View {
  let model: AppModel
  let issue: AppModel.Issue
  @State private var working = false

  var body: some View {
    VStack(alignment: .leading, spacing: 16) {
      Image(systemName: symbol)
        .font(.system(size: 40))
        .foregroundStyle(APColor.amber)
      SwiftUI.Text(title).font(.title2.bold())
      SwiftUI.Text(message).font(.subheadline).foregroundStyle(APColor.sub)
      action
      if case .instanceChanged = issue {
      } else {
        Button("Połącz z innym serwerem") { Task { await model.disconnect() } }
          .font(.subheadline)
          .foregroundStyle(APColor.blue)
      }
    }
    .formScreen()
  }

  private var symbol: String {
    switch issue {
    case .appOutdated: "arrow.down.app"
    case .appKeyInvalid: "key.slash"
    case .mobileDisabled: "iphone.slash"
    case .instanceChanged: "exclamationmark.shield"
    }
  }

  private var title: String {
    switch issue {
    case .appOutdated: "Zaktualizuj aplikację"
    case .appKeyInvalid: "Klucz aplikacji nie działa"
    case .mobileDisabled: "Aplikacja mobilna jest wyłączona"
    case .instanceChanged: "Pod tym adresem działa inny serwer"
    }
  }

  private var message: String {
    switch issue {
    case .appOutdated(let detail), .mobileDisabled(let detail):
      detail
    case .appKeyInvalid(let detail):
      "\(detail). Poproś administratora o nowy kod QR (Administracja → Aplikacja mobilna) i zeskanuj go. Sesja zostanie zachowana."
    case .instanceChanged:
      "Serwer \(model.connection?.server.host() ?? "") nie jest już tym, z którym aplikacja się łączyła. Ze względów bezpieczeństwa aplikacja nie wysłała do niego danych logowania. Jeśli administrator przeniósł serwer, połącz się od nowa."
    }
  }

  @ViewBuilder private var action: some View {
    switch issue {
    case .appKeyInvalid:
      PrimaryButton("Zeskanuj nowy kod", systemImage: "qrcode.viewfinder", working: false) { model.rescan() }
    case .instanceChanged:
      PrimaryButton("Połącz od nowa", working: false) { model.forget() }
    case .appOutdated, .mobileDisabled:
      PrimaryButton("Spróbuj ponownie", working: working) {
        Task {
          working = true
          await model.retry()
          working = false
        }
      }
    }
  }
}

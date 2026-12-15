import APCore
import APDesign
import APNetworking
import SwiftUI

/// Pierwszy ekran: adres serwera i klucz aplikacji (wpisane albo z linku `agentsproject://connect`).
/// „Połącz” wykonuje powitanie z serwerem i pokazuje jego nazwę albo komunikat błędu z serwera.
struct ConnectView: View {
  @Binding var connection: Connection?
  @State private var server = ""
  @State private var appKey = ""
  @State private var status: Status = .idle

  enum Status: Equatable {
    case idle
    case checking
    case connected(String)
    case failed(String)
  }

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 20) {
        VStack(alignment: .leading, spacing: 12) {
          LogoMark(size: 48)
          SwiftUI.Text("Połącz z serwerem")
            .font(.title2.bold())
          SwiftUI.Text("Wpisz adres serwera Agents Project i klucz aplikacji od administratora albo zeskanuj kod QR ze strony Administracja → Aplikacja mobilna.")
            .font(.subheadline)
            .foregroundStyle(APColor.sub)
        }
        VStack(alignment: .leading, spacing: 6) {
          SwiftUI.Text("Adres serwera").font(.footnote.weight(.semibold))
          TextField("projekty.firma.pl", text: $server)
            .textContentType(.URL)
            .keyboardType(.URL)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .fieldStyle()
          SwiftUI.Text("Klucz aplikacji").font(.footnote.weight(.semibold)).padding(.top, 8)
          TextField("ap_app_…", text: $appKey)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .fontDesign(.monospaced)
            .fieldStyle()
        }
        Button(action: connect) {
          HStack {
            if status == .checking { ProgressView().tint(APColor.onAccent) }
            SwiftUI.Text("Połącz").frame(maxWidth: .infinity)
          }
          .frame(minHeight: 44)
          .foregroundStyle(APColor.onAccent)
        }
        .buttonStyle(.glassProminent)
        .tint(APColor.blue)
        .disabled(status == .checking || server.isEmpty || appKey.isEmpty)

        switch status {
        case .connected(let name):
          Label("Połączono z serwerem „\(name)”", systemImage: "checkmark.circle")
            .foregroundStyle(APColor.green)
        case .failed(let message):
          Label(message, systemImage: "exclamationmark.triangle")
            .foregroundStyle(APColor.red)
        default:
          EmptyView()
        }
      }
      .padding(24)
      .frame(maxWidth: 480)
      .frame(maxWidth: .infinity)
    }
    .background(APColor.bg)
    .foregroundStyle(APColor.ink)
    .onOpenURL { url in
      guard let link = Connection.parse(url.absoluteString) else { return }
      server = link.server.absoluteString
      appKey = link.appKey
      connect()
    }
  }

  private func connect() {
    guard let url = Connection.normalizeServer(server) else {
      status = .failed("Podaj adres https:// serwera, np. projekty.firma.pl.")
      return
    }
    guard appKey.hasPrefix(Connection.appKeyPrefix) else {
      status = .failed("Klucz aplikacji zaczyna się od „\(Connection.appKeyPrefix)”.")
      return
    }
    let candidate = Connection(server: url, appKey: appKey.trimmingCharacters(in: .whitespaces))
    status = .checking
    Task {
      do {
        let hello = try await APIClient(connection: candidate).handshake()
        status = .connected(hello.name)
        connection = candidate
      } catch {
        status = .failed(
          APIProblem.from(error)?.message ?? "Nie udało się połączyć z serwerem. Sprawdź adres i połączenie z internetem.")
      }
    }
  }
}

extension View {
  /// Pole formularza jak w webie: obramowanie `line`, zaokrąglenie 6, wysokość dotykowa 44.
  fileprivate func fieldStyle() -> some View {
    padding(.horizontal, 12)
      .frame(minHeight: 44)
      .background(APColor.bg, in: .rect(cornerRadius: 6))
      .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(APColor.line))
  }
}

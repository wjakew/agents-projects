import APCore
import APDesign
import APNetworking
import OSLog
import PhotosUI
import SwiftUI

private let log = Logger(subsystem: "pl.pakumi.agents-project", category: "connect")

/// Połączenie z serwerem w dwóch krokach:
/// 1. adres serwera: aplikacja sprawdza go publicznym `GET /mobile/server` i pokazuje nazwę instancji;
/// 2. kod QR ze strony Administracja → Aplikacja mobilna: z niego (i tylko z niego) pochodzi klucz aplikacji.
/// Link `agentsproject://connect?…` otwarty aparatem systemowym przechodzi oba kroki od razu.
struct ConnectView: View {
  /// Serwer zapamiętany wcześniej (nowy kod po odwołaniu klucza aplikacji): adres jest już wpisany.
  var server: URL?
  /// Wywoływane po udanym powitaniu z serwerem.
  let onConnected: (Connection, ServerHandshake) -> Void
  @State private var address = ""
  @State private var step: Step = .address
  @State private var status: Status = .idle
  @State private var scanning = false
  @State private var photo: PhotosPickerItem?

  enum Step: Equatable {
    case address
    case code(server: URL, info: ServerInfo)
  }

  enum Status: Equatable {
    case idle
    case working
    case connected(String)
    case failed(String)
  }

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 20) {
        header
        switch step {
        case .address: addressStep
        case .code(let server, let info): codeStep(server: server, info: info)
        }
        statusLine
      }
      .padding(24)
      .frame(maxWidth: 480)
      .frame(maxWidth: .infinity)
    }
    .background(APColor.bg)
    .foregroundStyle(APColor.ink)
    .motionSafeAnimation(.snappy, value: step)
    .sheet(isPresented: $scanning) {
      QRScannerSheet { code in Task { await use(code: code) } }
    }
    .onChange(of: photo) { _, item in
      guard let item else { return }
      photo = nil
      Task { await read(photo: item) }
    }
    .onOpenURL { url in
      Task { await use(code: url.absoluteString) }
    }
    .task {
      #if DEBUG
        if let link = LaunchLink.take() {
          await use(code: link)
          return
        }
      #endif
      guard let server, address.isEmpty else { return }
      address = server.absoluteString
      await checkServer()
    }
  }

  // MARK: Widoki

  private var header: some View {
    VStack(alignment: .leading, spacing: 12) {
      LogoMark(size: 48)
      SwiftUI.Text("Połącz z serwerem")
        .font(.title2.bold())
      SwiftUI.Text(
        step == .address
          ? "Podaj adres serwera Agents Project, z którego korzystasz w przeglądarce."
          : "Zeskanuj kod QR ze strony Administracja → Aplikacja mobilna. Kod zawiera klucz aplikacji; jeśli nie masz dostępu do tej strony, poproś administratora o kod."
      )
      .font(.subheadline)
      .foregroundStyle(APColor.sub)
    }
  }

  private var addressStep: some View {
    VStack(alignment: .leading, spacing: 16) {
      VStack(alignment: .leading, spacing: 6) {
        SwiftUI.Text("Adres serwera").font(.footnote.weight(.semibold))
        TextField("projekty.firma.pl", text: $address)
          .textContentType(.URL)
          .keyboardType(.URL)
          .textInputAutocapitalization(.never)
          .autocorrectionDisabled()
          .submitLabel(.continue)
          .onSubmit { Task { await checkServer() } }
          .fieldStyle()
      }
      PrimaryButton("Dalej", working: status == .working) { Task { await checkServer() } }
        .disabled(status == .working || address.trimmingCharacters(in: .whitespaces).isEmpty)
    }
  }

  private func codeStep(server: URL, info: ServerInfo) -> some View {
    let camera = QRScanner.isAvailable
    return VStack(alignment: .leading, spacing: 16) {
      HStack(spacing: 12) {
        Icon(.check, size: 20).foregroundStyle(APColor.green)
        VStack(alignment: .leading, spacing: 2) {
          SwiftUI.Text(info.name).font(.body.weight(.semibold))
          SwiftUI.Text(server.host() ?? server.absoluteString).font(.footnote).foregroundStyle(APColor.sub)
        }
        Spacer()
        Button("Zmień") {
          step = .address
          status = .idle
        }
        .font(.subheadline)
        .foregroundStyle(APColor.blue)
        .disabled(status == .working)
      }
      .padding(12)
      .background(APColor.side, in: .rect(cornerRadius: 8))
      .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(APColor.line))

      if camera {
        PrimaryButton("Zeskanuj kod QR", systemImage: "qrcode.viewfinder", working: status == .working) {
          status = .idle
          scanning = true
        }
        .disabled(status == .working)
      }
      PhotosPicker(selection: $photo, matching: .images) {
        Label(
          camera ? "Wybierz zdjęcie z kodem" : "Wybierz zdjęcie lub zrzut ekranu z kodem",
          systemImage: "photo"
        )
        .frame(maxWidth: .infinity, minHeight: 44)
      }
      .buttonStyle(.glass)
      .disabled(status == .working)
    }
  }

  @ViewBuilder private var statusLine: some View {
    switch status {
    case .connected(let name):
      Label("Połączono z serwerem „\(name)”", systemImage: "checkmark.circle")
        .foregroundStyle(APColor.green)
    case .failed(let message):
      Label(message, systemImage: "exclamationmark.triangle")
        .foregroundStyle(APColor.red)
    case .idle, .working:
      EmptyView()
    }
  }

  // MARK: Działania

  /// Krok 1: czy pod adresem jest serwer Agents Project z włączoną aplikacją mobilną.
  private func checkServer() async {
    guard let server = Connection.normalizeServer(address) else {
      status = .failed("Podaj adres https:// serwera, np. projekty.firma.pl.")
      return
    }
    status = .working
    do {
      let info = try await APIClient(server: server).serverInfo()
      step = .code(server: server, info: info)
      status = .idle
    } catch {
      status = .failed(Self.message(for: error))
    }
  }

  /// Krok 2: treść kodu QR (ze skanera, zdjęcia albo linku) → klucz aplikacji i powitanie z serwerem.
  private func use(code: String) async {
    guard let link = Connection.parse(code) else {
      status = .failed(
        "To nie jest kod połączenia z Agents Project. Użyj kodu ze strony Administracja → Aplikacja mobilna.")
      return
    }
    if case .code(let server, _) = step, !link.isSameServer(as: server) {
      status = .failed(
        "Kod QR prowadzi do innego serwera (\(link.server.host() ?? link.server.absoluteString)). Zeskanuj kod z serwera \(server.host() ?? server.absoluteString) albo zmień adres."
      )
      return
    }
    status = .working
    do {
      let hello = try await APIClient(connection: link).handshake()
      address = link.server.absoluteString
      status = .connected(hello.name)
      onConnected(link, hello)
    } catch {
      status = .failed(Self.message(for: error))
    }
  }

  private func read(photo item: PhotosPickerItem) async {
    status = .working
    do {
      guard let data = try await item.loadTransferable(type: Data.self),
        let code = try await QRImageReader.read(data)
      else {
        status = .failed("Na zdjęciu nie ma kodu QR. Wybierz wyraźne zdjęcie albo zrzut ekranu z kodem.")
        return
      }
      await use(code: code)
    } catch {
      log.error("Odczyt kodu QR ze zdjęcia: \(String(describing: error), privacy: .public)")
      status = .failed("Nie udało się odczytać zdjęcia. Spróbuj innego.")
    }
  }

  private static func message(for error: any Error) -> String {
    if let check = error as? ServerCheckError { return check.message }
    if let problem = APIProblem.from(error) { return problem.message }
    return "Nie udało się połączyć z serwerem. Sprawdź adres i połączenie z internetem."
  }
}

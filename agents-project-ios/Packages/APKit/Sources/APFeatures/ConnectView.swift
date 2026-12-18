import APCore
import APDesign
import APNetworking
import OSLog
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

private let log = Logger(subsystem: "pl.pakumi.agents-project", category: "connect")

/// Połączenie z serwerem w dwóch krokach:
/// 1. adres serwera: aplikacja sprawdza go publicznym `GET /mobile/server` (nazwa, wersja, zegar);
/// 2. kod QR ze strony Administracja → Aplikacja mobilna: z niego (i tylko z niego) pochodzi klucz aplikacji.
/// Kod QR zeskanowany już na pierwszym ekranie (albo link `agentsproject://connect?…` z aparatu systemowego)
/// zawiera adres i klucz, więc łączy od razu.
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
  /// Obraz z kodem z aplikacji Pliki (np. zrzut zapisany na iCloud Drive albo z AirDropa).
  @State private var importing = false
  @State private var revealed = 0
  @State private var demoCode: String?
  @FocusState private var addressFocused: Bool
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.openURL) private var openURL

  enum Step: Equatable {
    case address
    case verified(server: URL, info: ServerInfo, checklist: ServerChecklist)
  }

  enum Status: Equatable {
    case idle
    case checking
    case connecting
    case failed(ServerFailure)
    /// Kod ze zdjęcia albo linku jest dla innego serwera niż sprawdzony.
    case mismatch(ScannedCode)
    /// Treść kodu nie jest linkiem połączenia albo zdjęcie nie ma kodu.
    case codeError(String)

    var busy: Bool { self == .checking || self == .connecting }
  }

  var body: some View {
    AuthScreen {
      switch step {
      case .address: addressStep
      case .verified(let server, let info, let checklist):
        verifiedStep(server: server, info: info, checklist: checklist)
      }
    }
    .motionSafeAnimation(.snappy, value: step)
    .motionSafeAnimation(.snappy, value: status)
    .fullScreenCover(isPresented: $scanning) {
      QRScannerSheet(verified: verified, onConnect: { link in Task { await connect(link) } }, initialCode: demoCode)
    }
    .onChange(of: photo) { _, item in
      guard let item else { return }
      photo = nil
      Task { await read(photo: item) }
    }
    .fileImporter(isPresented: $importing, allowedContentTypes: [.image]) { result in
      switch result {
      case .success(let url): Task { await read(file: url) }
      case .failure(let error): log.error("Wybór pliku z kodem: \(String(describing: error), privacy: .public)")
      }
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
        if let scenario = DemoScenario.current, applyDemo(scenario) { return }
      #endif
      guard let server, address.isEmpty else { return }
      address = server.absoluteString
      await checkServer()
    }
  }

  private var verified: VerifiedServer? {
    guard case .verified(let server, let info, _) = step else { return nil }
    return VerifiedServer(server: server, name: info.name)
  }

  // MARK: Krok 1: adres serwera

  @ViewBuilder private var addressStep: some View {
    AuthHeader(title: "Agents Project", subtitle: "Połącz aplikację z serwerem swojego zespołu")
    AuthCard {
      VStack(alignment: .leading, spacing: 6) {
        FieldLabel("Adres serwera")
        IconField(systemImage: "globe") {
          TextField("projekty.firma.pl", text: $address)
            .textContentType(.URL)
            .keyboardType(.URL)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .submitLabel(.continue)
            .focused($addressFocused)
            .onSubmit { Task { await checkServer() } }
            .accessibilityLabel("Adres serwera")
        }
      }
      if case .failed(let failure) = status { failureBox(failure) }
      if case .codeError(let message) = status { ErrorLine(message: message) }
      PrimaryButton("Sprawdź serwer", working: status == .checking, height: 50) { Task { await checkServer() } }
        .disabled(status.busy || address.trimmingCharacters(in: .whitespaces).isEmpty)
        .authKeyboardAnchor()
      OrDivider()
      codeButtons(primary: false)
      SwiftUI.Text("Kod z panelu Administracja → Aplikacja mobilna zawiera adres i klucz, więc łączy od razu.")
        .font(.footnote)
        .foregroundStyle(APColor.sub)
        .fixedSize(horizontal: false, vertical: true)
    }
    AuthFooter()
  }

  private func failureBox(_ failure: ServerFailure) -> some View {
    let action: (title: String, run: () -> Void)? = failure.actionTitle.map { title in
      (
        title,
        {
          switch failure.action {
          case .retry: Task { await checkServer() }
          case .appStore: if let url = AppStoreLink.url { openURL(url) }
          case nil: break
          }
        }
      )
    }
    return FailureBox(title: failure.title, message: failure.message, action: action)
  }

  // MARK: Krok 2: serwer zweryfikowany

  @ViewBuilder
  private func verifiedStep(server: URL, info: ServerInfo, checklist: ServerChecklist) -> some View {
    VStack(spacing: 14) {
      BrandLogo(size: 64)
      StepIndicator(current: 2, total: 2)
      SwiftUI.Text(info.name)
        .font(.title.bold())
        .multilineTextAlignment(.center)
        .accessibilityHeading()
      // Przy największym tekście adres i „Zmień” jeden pod drugim zamiast łamania adresu.
      ViewThatFits(in: .horizontal) {
        HStack(spacing: 6) { hostRow(server) }
        VStack(spacing: 4) { hostRow(server) }
      }
    }
    .frame(maxWidth: .infinity)

    AuthCard(spacing: 14) {
      Label("SERWER ZWERYFIKOWANY", systemImage: "checkmark.seal.fill")
        .font(.caption.weight(.bold))
        .foregroundStyle(APColor.green)
        .accessibilityLabel("Serwer zweryfikowany")
        .accessibilityHeading()
      VStack(alignment: .leading, spacing: 12) {
        ForEach(Array(checklist.rows.enumerated()), id: \.element.id) { index, row in
          ChecklistRow(row: row)
            .opacity(index < revealed ? 1 : 0)
            .offset(y: index < revealed || reduceMotion ? 0 : 6)
        }
      }
      Divider()
      SwiftUI.Text("Teraz klucz aplikacji: zeskanuj kod QR z panelu Administracja → Aplikacja mobilna.")
        .font(.subheadline)
        .fixedSize(horizontal: false, vertical: true)
      switch status {
      case .mismatch(let code): mismatchBox(code)
      case .failed(let failure): failureBox(failure)
      case .codeError(let message): ErrorLine(message: message)
      default: EmptyView()
      }
      codeButtons(primary: true)
    }
    .task(id: checklist) { await reveal(count: checklist.rows.count) }
  }

  @ViewBuilder private func hostRow(_ server: URL) -> some View {
    Image(systemName: server.scheme == "https" ? "lock.fill" : "lock.open.fill")
      .font(.footnote)
      .foregroundStyle(server.scheme == "https" ? APColor.green : APColor.amber)
      .accessibilityHidden(true)
    SwiftUI.Text(ScannedCode.display(server))
      .font(.subheadline)
      .foregroundStyle(APColor.sub)
    Button("Zmień") {
      step = .address
      status = .idle
      revealed = 0
    }
    .font(.subheadline.weight(.semibold))
    .foregroundStyle(APColor.blue)
    .frame(minWidth: 44, minHeight: 44)
    .disabled(status.busy)
    .accessibilityLabel("Zmień serwer")
  }

  private func mismatchBox(_ code: ScannedCode) -> some View {
    FailureBox(
      title: "Kod QR z innego serwera", message: code.mismatchMessage ?? "",
      systemImage: "exclamationmark.triangle.fill", tint: APColor.amber, background: APColor.amberbg,
      action: ("Użyj serwera z kodu", { Task { await connect(code.connection) } }))
  }

  /// Skaner (gdy jest aparat) i zdjęcie z kodem. W kroku 2 skaner jest głównym przyciskiem.
  @ViewBuilder private func codeButtons(primary: Bool) -> some View {
    let camera = QRScanner.isAvailable
    if camera {
      if primary {
        PrimaryButton(
          "Zeskanuj kod QR", systemImage: "qrcode.viewfinder", working: status == .connecting, height: 50
        ) { openScanner() }
        .disabled(status.busy)
      } else {
        Button { openScanner() } label: { Label("Zeskanuj kod QR", systemImage: "camera") }
          .buttonStyle(.secondary)
          .disabled(status.busy)
      }
    }
    if primary && !camera {
      let connecting = status == .connecting
      PhotosPicker(selection: $photo, matching: .images) {
        HStack(spacing: 8) {
          if connecting { ProgressView().tint(APColor.onAccent) } else { Image(systemName: "photo") }
          SwiftUI.Text("Wybierz zdjęcie z kodem")
        }
        .font(.body.weight(.semibold))
        .frame(maxWidth: .infinity, minHeight: 50)
        .foregroundStyle(APColor.onAccent)
      }
      .buttonStyle(.glassProminent)
      .tint(APColor.blue)
      .disabled(status.busy)
      fileButton
    } else if primary || !camera {
      PhotosPicker(selection: $photo, matching: .images) {
        Label("Wybierz zdjęcie z kodem", systemImage: "photo")
      }
      .buttonStyle(.secondary)
      .disabled(status.busy)
      fileButton
    }
  }

  private func reveal(count: Int) async {
    if reduceMotion {
      revealed = count
      return
    }
    revealed = 0
    for index in 1...max(count, 1) {
      try? await Task.sleep(for: .milliseconds(110))
      withAnimation(.snappy) { revealed = index }
    }
  }

  // MARK: Działania

  private func openScanner() {
    status = .idle
    scanning = true
  }

  /// Krok 1: czy pod adresem jest serwer Agents Project z włączoną aplikacją mobilną i obsługą tej wersji.
  private func checkServer() async {
    guard !status.busy else { return }
    guard let server = Connection.normalizeServer(address) else {
      status = .failed(.invalidAddress)
      return
    }
    addressFocused = false
    status = .checking
    do {
      let info = try await APIClient(server: server).serverInfo()
      let checklist = try ServerChecklist.make(
        server: server, info: info, app: .current(), clockOffset: info.clockOffset())
      address = server.absoluteString
      step = .verified(server: server, info: info, checklist: checklist)
      status = .idle
    } catch {
      log.info("Sprawdzenie serwera: \(String(describing: error), privacy: .public)")
      status = .failed(ServerFailure.from(error))
    }
  }

  /// Treść kodu QR ze zdjęcia albo linku: na pierwszym ekranie łączy od razu, w kroku 2 sprawdza serwer.
  private func use(code: String) async {
    guard let link = Connection.parse(code) else {
      status = .codeError(
        "To nie jest kod połączenia z Agents Project. Użyj kodu ze strony Administracja → Aplikacja mobilna.")
      return
    }
    let scanned = ScannedCode(link, verified: verified?.server)
    if case .otherServer = scanned {
      status = .mismatch(scanned)
      return
    }
    await connect(link)
  }

  /// Klucz aplikacji i powitanie z serwerem (`POST /mobile/handshake`).
  private func connect(_ link: Connection) async {
    status = .connecting
    do {
      let hello = try await APIClient(connection: link).handshake()
      address = link.server.absoluteString
      status = .idle
      onConnected(link, hello)
    } catch {
      log.info("Powitanie z serwerem: \(String(describing: error), privacy: .public)")
      if step == .address { address = link.server.absoluteString }
      status = .failed(ServerFailure.from(error))
    }
  }

  /// Kod z pliku (Pliki, iCloud Drive, AirDrop), gdy zdjęcia nie ma w Zdjęciach.
  private var fileButton: some View {
    Button { importing = true } label: { Label("Wybierz plik z kodem", systemImage: "folder") }
      .buttonStyle(.secondary)
      .disabled(status.busy)
  }

  private func read(photo item: PhotosPickerItem) async {
    await readCode {
      guard let data = try await item.loadTransferable(type: Data.self) else { return nil }
      return try await QRImageReader.read(data)
    }
  }

  private func read(file url: URL) async {
    await readCode { try await QRImageReader.read(fileAt: url) }
  }

  private func readCode(_ decode: () async throws -> String?) async {
    status = .connecting
    do {
      guard let code = try await decode() else {
        status = .codeError("Na zdjęciu nie ma kodu QR. Wybierz wyraźne zdjęcie albo zrzut ekranu z kodem.")
        return
      }
      status = .idle
      await use(code: code)
    } catch {
      log.error("Odczyt kodu QR ze zdjęcia: \(String(describing: error), privacy: .public)")
      status = .codeError("Nie udało się odczytać zdjęcia. Spróbuj innego.")
    }
  }

  #if DEBUG
    /// Stany ekranu do obejrzenia bez serwera (`AP_DEMO=connect-…`, zob. `DemoScenario`).
    private func applyDemo(_ scenario: DemoScenario) -> Bool {
      let server = URL(string: "https://projekty.firma.pl")!
      let info = ServerInfo(
        instanceId: "demo", name: "Projekty Firma", minAppVersion: "1.0.0", serverTime: Date().addingTimeInterval(2))
      func verify(_ url: URL = server, offset: TimeInterval = 2) {
        address = url.absoluteString
        if let checklist = try? ServerChecklist.make(
          server: url, info: info, app: AppVersion(marketing: "1.0.0", build: "1"), clockOffset: offset)
        {
          step = .verified(server: url, info: info, checklist: checklist)
        }
      }
      switch scenario {
      case .connect: return true
      case .connectVerified: verify()
      case .connectWarnings: verify(URL(string: "http://localhost:3000")!, offset: 74)
      case .connectError:
        address = "projekty.firma.pl"
        status = .failed(.unreachable)
      case .connectOutdated:
        address = "projekty.firma.pl"
        status = .failed(.outdated(minimum: "1.2.0"))
      case .connectScanned:
        verify()
        demoCode = Connection(server: server, appKey: "ap_app_Ab12demo").uri.absoluteString
        scanning = true
      case .connectMismatch:
        verify()
        status = .mismatch(
          ScannedCode(Connection(server: URL(string: "https://inny.firma.pl")!, appKey: "ap_app_Zx98demo"), verified: server))
      default: return false
      }
      return true
    }
  #endif
}

/// Wiersz listy kontrolnej: ikona, tekst, szczegół po prawej, wyjaśnienie pod spodem przy ostrzeżeniu.
private struct ChecklistRow: View {
  let row: ServerChecklist.Row

  var body: some View {
    let tint = row.tone == .ok ? APColor.green : APColor.amber
    HStack(alignment: .firstTextBaseline, spacing: 10) {
      Image(systemName: row.tone == .ok ? "checkmark.circle.fill" : "exclamationmark.triangle.fill")
        .foregroundStyle(tint)
        .accessibilityHidden(true)
      VStack(alignment: .leading, spacing: 2) {
        AdaptiveStack(spacing: 8) {
          SwiftUI.Text(row.title).font(.subheadline.weight(.medium))
          Spacer(minLength: 4)
          if let detail = row.detail {
            SwiftUI.Text(detail)
              .font(.footnote.monospacedDigit())
              .foregroundStyle(row.tone == .ok ? APColor.sub : APColor.amber)
          }
        }
        if let note = row.note {
          SwiftUI.Text(note)
            .font(.footnote)
            .foregroundStyle(APColor.sub)
            .fixedSize(horizontal: false, vertical: true)
        }
      }
    }
    .accessibilityElement(children: .combine)
    .accessibilityLabel(
      [row.tone == .warning ? "Uwaga" : nil, row.title, row.detail, row.note].compactMap { $0 }.joined(separator: ", "))
  }
}

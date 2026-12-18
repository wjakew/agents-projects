import APCore
import APDesign
import APNetworking
import SwiftUI
import UniformTypeIdentifiers

/// Aplikacja mobilna → Powiadomienia: droga wysyłki (tylko do odczytu, zmienia się w webie), klucz APNs (.p8 z Apple
/// Developer) albo przekaźnik push wydawcy, jego stan i próbne powiadomienie.
struct MobileAdminPushView: View {
  @Environment(AppData.self) private var data
  @State private var state: Loadable<MobileAdminPushStatus> = .loading
  @State private var editing = false
  @State private var removing = false
  @State private var testing = false
  @State private var testResult: String?

  init() {}

  /// Z gotowym stanem (podgląd, zrzuty): bez pierwszego pobrania.
  init(status: MobileAdminPushStatus) {
    _state = State(initialValue: .loaded(status))
  }

  var body: some View {
    LoadableView(state: state, reload: load) { push in
      List {
        Section {
          Text(
            "Powiadomienia trafiają do Apple (APNs) kluczem .p8 z konta Apple Developer, na którym jest opublikowana aplikacja: bezpośrednio z tego serwera albo przez przekaźnik push wydawcy aplikacji. Treść na ekranie blokady ustawiasz w zakładce Zasady."
          )
          .font(.subheadline)
          .foregroundStyle(APColor.sub)
        }
        delivery(push)
        if push.viaRelay {
          relay(push)
        } else if push.configured && !editing {
          status(push)
        } else {
          MobileAdminPushCredentialsForm(
            replacing: push.configured,
            onCancel: push.configured ? { editing = false } : nil,
            onSaved: { saved in
              state = .loaded(saved)
              editing = false
              testResult = nil
            })
        }
      }
      .listStyle(.insetGrouped)
      .refreshable { await load() }
    }
    .navigationTitle("Powiadomienia push")
    .navigationBarTitleDisplayMode(.inline)
    .task { if state.value == nil { await load() } }
    .confirmationDialog("Usunąć klucz APNs?", isPresented: $removing, titleVisibility: .visible) {
      Button("Usuń klucz", role: .destructive) { Task { await remove() } }
      Button("Anuluj", role: .cancel) {}
    } message: {
      Text(
        "Telefony przestaną dostawać powiadomienia push. Aplikacja dalej działa, a powiadomienia widać po jej otwarciu.")
    }
  }

  /// Aktywna droga wysyłki. Przełącza się ją w panelu webowym (tam są też dane przekaźnika).
  private func delivery(_ p: MobileAdminPushStatus) -> some View {
    Section {
      VStack(alignment: .leading, spacing: 4) {
        Text("Droga wysyłki")
        HStack(spacing: 8) {
          Text(p.mode.label).foregroundStyle(APColor.sub)
          Lozenge(p.active ? "W użyciu" : "Brak danych", tone: p.active ? .green : .red)
        }
      }
      .accessibilityElement(children: .combine)
    } footer: {
      Text("\(p.mode.detail) Drogę wysyłki zmienisz w panelu webowym.")
    }
  }

  /// Przekaźnik push wydawcy: adres i klient, bez klucza. Zapis i zmiana klucza są w panelu webowym.
  @ViewBuilder private func relay(_ p: MobileAdminPushStatus) -> some View {
    if p.relay.configured {
      Section {
        LabeledContent("Adres") { Text(p.relay.url ?? "—").monospaced().multilineTextAlignment(.trailing) }
        LabeledContent("Klient", value: p.relay.client ?? "—")
        LabeledContent("Zapisano", value: p.relay.updatedAt.map { MobileAdminDay.format($0) } ?? "—")
        lastTest(p)
        if let error = p.lastError {
          VStack(alignment: .leading, spacing: 4) {
            Text("Ostatnia wysyłka nie powiodła się: \(Text(error).monospaced()).")
            if let hint = p.errorHint { Text(hint) }
          }
          .font(.subheadline)
          .foregroundStyle(APColor.red)
        }
      } header: {
        HStack(spacing: 8) {
          Text("Przekaźnik push")
          MobileAdminPushLozenge(push: p)
        }
      }
      Section {
        testButton
      } footer: {
        Text(testResult ?? "Adres i klucz przekaźnika zmienisz w panelu webowym.")
      }
    } else {
      Section {
        NoticeBox(
          message:
            "Przekaźnik nie jest zapisany, więc telefony nie dostają powiadomień push. Adres i klucz przekaźnika od wydawcy aplikacji zapiszesz w panelu webowym.",
          systemImage: "exclamationmark.triangle", tint: APColor.amber)
      }
      .listRowInsets(EdgeInsets())
      .listRowBackground(Color.clear)
    }
  }

  private func lastTest(_ p: MobileAdminPushStatus) -> some View {
    LabeledContent(
      "Ostatni test",
      value: p.lastTestAt.map { "\(AdminDate.relative($0)) · \(p.lastTestOk == true ? "udany" : "nieudany")" } ?? "—")
  }

  private var testButton: some View {
    Button {
      Task { await sendTest() }
    } label: {
      HStack {
        Text("Wyślij test na mój telefon")
        if testing {
          Spacer()
          ProgressView()
        }
      }
    }
    .disabled(testing)
  }

  @ViewBuilder private func status(_ p: MobileAdminPushStatus) -> some View {
    Section {
      LabeledContent("Key ID") { Text(p.keyId ?? "—").monospaced() }
      LabeledContent("Team ID") { Text(p.teamId ?? "—").monospaced() }
      LabeledContent("Bundle ID") { Text(p.bundleId ?? "—").monospaced() }
      LabeledContent("Zapisano", value: p.updatedAt.map { MobileAdminDay.format($0) } ?? "—")
      lastTest(p)
      if let error = p.lastError {
        VStack(alignment: .leading, spacing: 4) {
          Text("Apple odrzuciło ostatnią wysyłkę: \(Text(error).monospaced()).")
          if let hint = p.errorHint { Text(hint) }
        }
        .font(.subheadline)
        .foregroundStyle(APColor.red)
      }
    } header: {
      HStack(spacing: 8) {
        Text("Klucz APNs")
        MobileAdminPushLozenge(push: p)
      }
    }
    Section {
      testButton
      Button("Zmień klucz") { editing = true }
      Button("Usuń", role: .destructive) { removing = true }
    } footer: {
      if let testResult { Text(testResult) }
    }
  }

  private func load() async {
    guard let api = data.admin else {
      state = .failed("Panel administracji wymaga połączenia z serwerem.")
      return
    }
    do { state = .loaded(try await api.mobileAdminSettings().push) } catch {
      if state.value == nil { state = .failed(TaskEditor.message(error)) } else { data.banner = TaskEditor.message(error) }
    }
  }

  private func sendTest() async {
    guard let api = data.admin else { return }
    testing = true
    defer { testing = false }
    do {
      let count = try await api.sendTestPush()
      testResult =
        count > 0
        ? "Wysłano na urządzenia: \(count)." : "Żadne urządzenie nie przyjęło powiadomienia. Włącz push na swoim telefonie."
    } catch {
      testResult = TaskEditor.message(error)
    }
    // Stan klucza (ostatni test, błąd APNs) zmienia się po teście.
    await load()
  }

  private func remove() async {
    guard let api = data.admin else { return }
    await adminRun(data, ok: "Usunięto klucz APNs") {
      state = .loaded(try await api.removeMobileAdminPushCredentials())
      testResult = nil
    }
  }
}

/// Formularz klucza APNs: plik .p8 z Plików (albo wklejona treść), Key ID, Team ID i Bundle ID.
struct MobileAdminPushCredentialsForm: View {
  let replacing: Bool
  let onCancel: (() -> Void)?
  let onSaved: (MobileAdminPushStatus) -> Void
  @Environment(AppData.self) private var data
  @State private var form = MobileAdminPushCredentials()
  @State private var fileName: String?
  @State private var importing = false
  @State private var busy = false
  @State private var errors = MobileAdminFieldErrors()

  private static let p8Types: [UTType] = [UTType(filenameExtension: "p8", conformingTo: .data) ?? .data, .data]

  var body: some View {
    Section {
      Button {
        importing = true
      } label: {
        Label(fileName.map { "Wczytano \($0)" } ?? "Wybierz plik .p8 z Plików", systemImage: "doc.badge.plus")
      }
      TextEditor(text: $form.keyP8)
        .font(.caption.monospaced())
        .frame(minHeight: 110)
        .autocorrectionDisabled()
        .textInputAutocapitalization(.never)
        .privacySensitive()
        .overlay(alignment: .topLeading) {
          if form.keyP8.isEmpty {
            Text("-----BEGIN PRIVATE KEY-----\n…\n-----END PRIVATE KEY-----")
              .font(.caption.monospaced())
              .foregroundStyle(APColor.sub)
              .padding(.top, 8)
              .padding(.leading, 5)
              .allowsHitTesting(false)
          }
        }
      MobileAdminFieldError(message: errors["keyP8"])
    } header: {
      Text(replacing ? "Nowy klucz APNs" : "Połącz z APNs")
    } footer: {
      Text(
        "Apple Developer → Certificates, Identifiers & Profiles → Keys → nowy klucz z usługą Apple Push Notifications service (APNs). Plik .p8 można pobrać tylko raz."
      )
    }
    .fileImporter(isPresented: $importing, allowedContentTypes: Self.p8Types) { result in
      if case .success(let url) = result { read(url) }
    }

    Section {
      field("Key ID", text: $form.keyId, hint: "10 znaków, z nazwy pliku AuthKey_….p8", error: errors["keyId"])
      field("Team ID", text: $form.teamId, hint: "Apple Developer → Membership", error: errors["teamId"])
      field(
        "Bundle ID aplikacji", text: $form.bundleId, hint: "np. pl.firma.agentsproject", error: errors["bundleId"])
    } footer: {
      NoticeBox(
        message:
          "Klucz zostaje na serwerze. Zapisany jest zaszyfrowany i nigdy nie wraca do aplikacji. Przed zapisem serwer sprawdza, czy da się nim podpisać token dla Apple.",
        systemImage: "lock")
        .padding(.top, 8)
    }

    Section {
      if let general = errors.general { ErrorLine(message: general) }
      Button {
        Task { await save() }
      } label: {
        HStack {
          Text("Zapisz klucz").fontWeight(.semibold)
          if busy {
            Spacer()
            ProgressView()
          }
        }
      }
      .disabled(busy)
      if let onCancel { Button("Anuluj", action: onCancel) }
    }
  }

  private func field(_ title: String, text: Binding<String>, hint: String, error: String?) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      FieldLabel(title)
      TextField(title, text: text)
        .font(.body.monospaced())
        .textInputAutocapitalization(title == "Bundle ID aplikacji" ? .never : .characters)
        .autocorrectionDisabled()
      Text(hint).font(.footnote).foregroundStyle(APColor.sub)
      MobileAdminFieldError(message: error)
    }
    .padding(.vertical, 2)
  }

  /// Plik AuthKey_XXXXXXXXXX.p8: treść do pola, Key ID z nazwy pliku (jak w webie). Treści nie logujemy.
  private func read(_ url: URL) {
    let scoped = url.startAccessingSecurityScopedResource()
    defer { if scoped { url.stopAccessingSecurityScopedResource() } }
    guard let data = try? Data(contentsOf: url), data.count <= 8_000, let text = String(data: data, encoding: .utf8)
    else {
      errors.local["keyP8"] = "To nie wygląda na plik .p8"
      return
    }
    form.keyP8 = text.trimmingCharacters(in: .whitespacesAndNewlines)
    fileName = url.lastPathComponent
    if form.keyId.isEmpty, let id = MobileAdminPushCredentials.keyId(fromFileName: url.lastPathComponent) {
      form.keyId = id
    }
    errors.local["keyP8"] = nil
  }

  private func save() async {
    guard let api = data.admin else { return }
    errors.reset()
    errors.local = form.validate()
    guard errors.local.isEmpty else { return }
    busy = true
    defer { busy = false }
    do {
      let status = try await api.saveMobileAdminPushCredentials(form)
      form = MobileAdminPushCredentials()
      fileName = nil
      data.confirm("Zapisano klucz APNs")
      onSaved(status)
    } catch {
      errors.set(error)
    }
  }
}

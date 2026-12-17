import APCore
import APDesign
import APNetworking
import SwiftUI

/// Aplikacja mobilna → Zasady: instancja, sesje, App Attest, treść powiadomień i przypinanie certyfikatu.
/// Zapis wysyła tylko zmienione pola (zdarzenie audytu pokazuje dokładnie zmianę).
struct MobileAdminSettingsView: View {
  @Environment(AppData.self) private var data
  @State private var state: Loadable<MobileAdminSettings> = .loading
  @State private var form: MobileAdminSettingsForm?
  @State private var errors = MobileAdminFieldErrors()
  @State private var busy = false
  @State private var confirmOff = false

  var body: some View {
    LoadableView(state: state, reload: load) { settings in
      if let form = Binding($form) {
        content(settings, form: form)
      }
    }
    .navigationTitle("Zasady aplikacji")
    .navigationBarTitleDisplayMode(.inline)
    .toolbar {
      if let settings = state.value, let form {
        let dirty = !form.diff(from: settings).isEmpty
        ToolbarItem(placement: .cancellationAction) {
          if dirty {
            Button("Odrzuć zmiany") {
              self.form = MobileAdminSettingsForm(settings)
              errors.reset()
            }
            .disabled(busy)
          }
        }
        ToolbarItem(placement: .confirmationAction) {
          if busy {
            ProgressView()
          } else {
            Button("Zapisz zasady") { submit(settings) }.disabled(!dirty)
          }
        }
      }
    }
    .task { await load() }
    .confirmationDialog("Wyłączyć aplikację mobilną?", isPresented: $confirmOff, titleVisibility: .visible) {
      Button("Wyłącz i zapisz", role: .destructive) {
        if let settings = state.value { Task { await save(settings) } }
      }
      Button("Anuluj", role: .cancel) {}
    } message: {
      Text("Wszystkie urządzenia od razu stracą połączenie z serwerem. Możesz ją później włączyć z powrotem.")
    }
  }

  @ViewBuilder
  private func content(_ s: MobileAdminSettings, form: Binding<MobileAdminSettingsForm>) -> some View {
    Form {
      if !s.enabled {
        Section {
          NoticeBox(
            message: "Aplikacja mobilna jest wyłączona: żadne urządzenie nie połączy się z serwerem.",
            systemImage: "exclamationmark.triangle", tint: APColor.amber)
        }
        .listRowInsets(EdgeInsets())
        .listRowBackground(Color.clear)
      }
      if let general = errors.general {
        Section { ErrorLine(message: general) }
      }

      Section {
        labeled("Nazwa pokazywana w aplikacji", hint: "Widać ją przed logowaniem.", error: errors["name"]) {
          TextField("Agents Project", text: form.name)
            .onChange(of: form.wrappedValue.name) { _, new in
              if new.count > 80 { form.wrappedValue.name = String(new.prefix(80)) }
            }
        }
        Toggle(isOn: form.enabled) {
          titled("Aplikacja mobilna włączona", "Wyłączenie działa natychmiast dla wszystkich kluczy i urządzeń.")
        }
        labeled(
          "Minimalna wersja aplikacji", hint: "Starsze wersje dostaną prośbę o aktualizację (odpowiedź 426).",
          error: errors["minAppVersion"]
        ) {
          TextField("1.0.0", text: form.minAppVersion)
            .keyboardType(.decimalPad)
            .font(.body.monospaced())
        }
      } header: {
        Text("Instancja")
      } footer: {
        Text(
          "Identyfikator instancji: \(Text(s.instanceId).monospaced()). Aplikacja ostrzega, gdy pod zapisanym adresem odpowie serwer z innym identyfikatorem."
        )
      }

      Section("Sesje") {
        labeled(
          "Wyloguj po bezczynności (dni)", hint: "Bez otwarcia aplikacji przez tyle dni.", error: errors["idleDays"]
        ) {
          TextField("30", text: form.idleDays).keyboardType(.numberPad)
        }
        labeled("Bezwzględny limit sesji (dni)", hint: "0 = bez limitu.", error: errors["maxDays"]) {
          TextField("180", text: form.maxDays).keyboardType(.numberPad)
        }
        Toggle(isOn: form.requireBiometric) {
          titled(
            "Wymagaj Face ID albo kodu telefonu przy otwarciu", "Chroni dane, gdy ktoś weźmie odblokowany telefon.")
        }
      }

      Section("Oryginalna aplikacja (App Attest)") {
        labeled(
          "Identyfikator aplikacji",
          hint:
            "Team ID i Bundle ID z Apple Developer, np. ABCDE12345.pl.firma.agents. Gdy jest podany, serwer sprawdza poświadczenia Apple przy logowaniu.",
          error: errors["appId"]
        ) {
          TextField("ABCDE12345.pl.firma.agents", text: form.appId)
            .font(.body.monospaced())
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
        }
        Toggle(isOn: form.requireAttest) {
          titled(
            "Wymagaj App Attest przy logowaniu",
            "Blokuje skrypty i zmodyfikowane aplikacje udające oryginał. Nie zaloguje się symulator ani starsze urządzenia bez App Attest; kompilacje z Xcode na telefonie działają."
          )
        }
        MobileAdminFieldError(message: errors["requireAttest"])
      }

      Section {
        ForEach(MobileAdminPushMode.allCases, id: \.self) { mode in
          Button {
            form.wrappedValue.pushContentMode = mode
          } label: {
            HStack {
              titled(mode.label, mode.detail)
              Spacer()
              if form.wrappedValue.pushContentMode == mode {
                Image(systemName: "checkmark").foregroundStyle(APColor.blue).fontWeight(.semibold)
              }
            }
          }
          .accessibilityAddTraits(form.wrappedValue.pushContentMode == mode ? .isSelected : [])
        }
      } header: {
        Text("Powiadomienia push: treść na ekranie blokady")
      }

      Section {
        TextEditor(text: form.pinnedSpki)
          .font(.footnote.monospaced())
          .frame(minHeight: 80)
          .autocorrectionDisabled()
          .textInputAutocapitalization(.never)
        MobileAdminFieldError(message: errors["pinnedSpki"])
      } header: {
        Text("Przypinanie certyfikatu (zaawansowane)")
      } footer: {
        Text(
          "Skróty SPKI (SHA-256, base64), po jednym w linii. Puste = bez przypinania. Przy automatycznie odnawianych certyfikatach (np. Let's Encrypt) klucz może się zmienić i odciąć aplikację."
        )
      }
    }
    .scrollDismissesKeyboard(.interactively)
    .refreshable { await load() }
  }

  private func labeled(
    _ title: String, hint: String, error: String?, @ViewBuilder field: () -> some View
  ) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      FieldLabel(title)
      field()
      Text(hint).font(.footnote).foregroundStyle(APColor.sub)
      MobileAdminFieldError(message: error)
    }
    .padding(.vertical, 2)
  }

  private func titled(_ title: String, _ hint: String) -> some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(title).foregroundStyle(APColor.ink)
      Text(hint).font(.footnote).foregroundStyle(APColor.sub)
    }
  }

  private func load() async {
    guard let api = data.admin else {
      state = .failed("Panel administracji wymaga połączenia z serwerem.")
      return
    }
    do {
      let settings = try await api.mobileAdminSettings()
      state = .loaded(settings)
      // Odświeżenie nie kasuje niezapisanych zmian.
      if form == nil || form?.diff(from: settings).isEmpty == true { form = MobileAdminSettingsForm(settings) }
    } catch {
      if state.value == nil { state = .failed(TaskEditor.message(error)) } else { data.banner = TaskEditor.message(error) }
    }
  }

  private func submit(_ settings: MobileAdminSettings) {
    guard let form else { return }
    errors.reset()
    errors.local = form.validate()
    guard errors.local.isEmpty else { return }
    if form.diff(from: settings).enabled == false {
      confirmOff = true
    } else {
      Task { await save(settings) }
    }
  }

  private func save(_ settings: MobileAdminSettings) async {
    guard let api = data.admin, let form else { return }
    let changes = form.diff(from: settings)
    guard !changes.isEmpty else { return }
    busy = true
    defer { busy = false }
    do {
      let saved = try await api.updateMobileAdminSettings(changes)
      state = .loaded(saved)
      self.form = MobileAdminSettingsForm(saved)
      data.confirm("Zapisano zasady aplikacji mobilnej.")
    } catch {
      errors.set(error)
    }
  }
}

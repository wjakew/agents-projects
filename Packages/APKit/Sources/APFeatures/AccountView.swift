import APCore
import APDesign
import APNetworking
import SwiftUI

/// Konto i bezpieczeństwo (faza I7): to, co web ma w menu konta i oknie „Bezpieczeństwo konta”, plus
/// ustawienia tego telefonu (Face ID, urządzenia).
struct AccountView: View {
  @Environment(AppData.self) private var data
  @Environment(AppModel.self) private var model
  @State private var settings: Loadable<AccountSettings> = .loading
  @State private var devices: [MobileDevice] = []
  @State private var changingPassword = false
  @State private var regenerating = false
  @State private var confirmLogoutAll = false
  @State private var confirmLogout = false
  @State private var removing: MobileDevice?
  @State private var deleting = false

  var body: some View {
    List {
      profile
      emailSection
      Section {
        NavigationLink {
          NotificationSettingsView()
        } label: {
          Label { Text("Powiadomienia push") } icon: { Icon(.bell, size: 18).foregroundStyle(APColor.sub) }
        }
      }
      securitySection
      lockSection
      devicesSection
      sessionsSection
      deleteSection
    }
    .listStyle(.insetGrouped)
    .navigationTitle("Konto")
    .task { await load() }
    .refreshable { await load() }
    .sheet(isPresented: $changingPassword) { ChangePasswordSheet() }
    .sheet(isPresented: $deleting) { DeleteAccountSheet(needsCode: settings.value?.deletionNeedsCode ?? true) }
    .sheet(isPresented: $regenerating, onDismiss: { Task { await load() } }) { RecoveryCodesSheet() }
    .confirmationDialog(
      "Wylogować ze wszystkich urządzeń?", isPresented: $confirmLogoutAll, titleVisibility: .visible
    ) {
      Button("Wyloguj wszędzie", role: .destructive) { Task { await logoutAll() } }
    } message: {
      Text("Na każdym urządzeniu trzeba będzie zalogować się ponownie. Klucze API agentów i webhooki działają bez zmian.")
    }
    .confirmationDialog("Wylogować to urządzenie?", isPresented: $confirmLogout, titleVisibility: .visible) {
      Button("Wyloguj", role: .destructive) { Task { await model.signOut() } }
    }
    .confirmationDialog(
      "Wylogować \(removing?.name ?? "urządzenie")?",
      isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
      titleVisibility: .visible, presenting: removing
    ) { device in
      Button("Wyloguj urządzenie", role: .destructive) { Task { await remove(device) } }
    } message: { _ in
      Text("Urządzenie straci dostęp do konta i trzeba będzie na nim zalogować się ponownie.")
    }
  }

  // MARK: - Sekcje

  @ViewBuilder private var profile: some View {
    if let me = data.me ?? model.me {
      Section {
        HStack(spacing: 12) {
          Avatar(name: me.name, colorHex: me.avatarColor, size: 52)
          VStack(alignment: .leading, spacing: 2) {
            Text(me.name).font(.headline)
            Text(me.email).font(.subheadline).foregroundStyle(APColor.sub)
          }
          Spacer()
          Lozenge(me.role.label, tone: me.role == .admin ? .blue : .grey)
        }
      } footer: {
        Text("Imię, adres e-mail i rolę zmienia administrator.")
      }
    }
  }

  @ViewBuilder private var emailSection: some View {
    Section {
      switch settings {
      case .loading:
        ProgressView()
      case .failed(let message):
        Text(message).foregroundStyle(APColor.red)
      case .loaded(let s):
        Toggle("E-mail zbiorczy", isOn: Binding(get: { s.notifyEmail }, set: { v in Task { await setEmail(v) } }))
        if s.notifyEmail {
          ForEach(s.emailTypes, id: \.type) { pref in
            Toggle(isOn: Binding(get: { pref.enabled }, set: { v in Task { await setType(pref.type, v) } })) {
              VStack(alignment: .leading, spacing: 2) {
                Text(pref.type.settingName)
                if pref.locked {
                  Text("Wymagane przez administratora").font(.caption).foregroundStyle(APColor.sub)
                }
              }
            }
            .disabled(pref.locked)
          }
        }
      }
    } header: {
      Text("Powiadomienia e-mail")
    } footer: {
      Text("Podsumowanie nieprzeczytanych powiadomień wysyłane na Twój adres.")
    }
  }

  @ViewBuilder private var securitySection: some View {
    Section {
      Button {
        changingPassword = true
      } label: {
        Label("Zmień hasło", systemImage: "key")
      }
      LabeledContent("Weryfikacja dwuetapowa", value: settings.value?.totpEnabled == false ? "—" : "włączona")
      LabeledContent("Kody zapasowe") {
        if let s = settings.value {
          Text("\(s.recoveryCodesLeft) z 10").foregroundStyle(s.recoveryCodesLeft <= 3 ? APColor.amber : APColor.sub)
        } else {
          Text("—")
        }
      }
      Button {
        regenerating = true
      } label: {
        Label("Nowe kody zapasowe", systemImage: "arrow.triangle.2.circlepath")
      }
    } header: {
      Text("Bezpieczeństwo")
    } footer: {
      Text("Nowy telefon z aplikacją uwierzytelniającą? Poproś administratora o reset weryfikacji.")
    }
  }

  @ViewBuilder private var deleteSection: some View {
    Section {
      Button(role: .destructive) {
        deleting = true
      } label: {
        Label("Usuń konto", systemImage: "trash")
      }
    } footer: {
      Text("Na stałe usuwa Twoje dane osobowe i dostęp do serwera. Treści w projektach zostają.")
    }
  }

  @ViewBuilder private var lockSection: some View {
    @Bindable var lock = model.lock
    Section {
      if lock.required {
        LabeledContent("Blokada Face ID", value: "wymagana przez serwer")
      } else {
        Toggle("Blokada Face ID", isOn: $lock.preferred)
      }
      if lock.isEnabled {
        Picker("Zablokuj", selection: $lock.delay) {
          ForEach(AppLock.delays, id: \.seconds) { Text($0.label).tag($0.seconds) }
        }
      }
    } header: {
      Text("Ten telefon")
    } footer: {
      Text("Po powrocie do aplikacji trzeba ją odblokować Face ID albo kodem telefonu.")
    }
  }

  @ViewBuilder private var devicesSection: some View {
    if !devices.isEmpty {
      Section("Urządzenia") {
        ForEach(devices) { device in
          DeviceRow(device: device)
            .swipeActions {
              if !device.current {
                Button("Wyloguj", role: .destructive) { removing = device }
              }
            }
            .contextMenu {
              if !device.current {
                Button("Wyloguj urządzenie", systemImage: "rectangle.portrait.and.arrow.right", role: .destructive) {
                  removing = device
                }
              }
            }
        }
      }
    }
  }

  private var sessionsSection: some View {
    Section {
      Button("Wyloguj z tego urządzenia", role: .destructive) { confirmLogout = true }
      Button("Wyloguj wszędzie", role: .destructive) { confirmLogoutAll = true }
    } header: {
      Text("Sesje")
    } footer: {
      Text("Zmiana hasła wylogowuje inne urządzenia. „Wyloguj wszędzie” kończy wszystkie sesje, także tę.")
    }
  }

  // MARK: - Działania

  private func load() async {
    guard let api = data.admin else { return }
    do {
      async let s = api.accountSettings()
      async let d = api.myDevices()
      settings = .loaded(try await s)
      devices = (try? await d) ?? devices
    } catch {
      if settings.value == nil { settings = .failed(TaskEditor.message(error)) }
    }
  }

  private func setEmail(_ on: Bool) async {
    guard let api = data.admin, case .loaded(var s) = settings else { return }
    s.notifyEmail = on
    settings = .loaded(s)
    await adminRun(data) { settings = .loaded(try await api.updateEmailPreferences(notifyEmail: on)) }
    if !on, case .loaded(let now) = settings, now.notifyEmail { await load() }
  }

  private func setType(_ type: NotificationKind, _ on: Bool) async {
    guard let api = data.admin, case .loaded(var s) = settings else { return }
    let before = s
    s.emailTypes = s.emailTypes.map { $0.type == type && !$0.locked ? EmailPreference(type: type, enabled: on) : $0 }
    settings = .loaded(s)
    let chosen = s.emailTypes.filter { $0.enabled && !$0.locked }.map(\.type)
    let ok = await adminRun(data) { settings = .loaded(try await api.updateEmailPreferences(emailTypes: chosen)) }
    if !ok { settings = .loaded(before) }
  }

  private func remove(_ device: MobileDevice) async {
    guard let api = data.admin else { return }
    await adminRun(data, ok: "Urządzenie wylogowane") {
      try await api.removeDevice(id: device.id)
      devices.removeAll { $0.id == device.id }
    }
  }

  private func logoutAll() async {
    guard let api = data.admin else { return }
    if await adminRun(data, { try await api.logoutAll() }) {
      await model.environment?.session.end()
    }
  }
}

/// Urządzenie w Koncie: nazwa, model, wersje, ostatnia aktywność.
struct DeviceRow: View {
  let device: MobileDevice

  var body: some View {
    HStack(spacing: 12) {
      Image(systemName: device.model?.lowercased().contains("ipad") == true ? "ipad" : "iphone")
        .font(.title2)
        .foregroundStyle(APColor.sub)
        .frame(minWidth: 28)
      VStack(alignment: .leading, spacing: 2) {
        HStack(spacing: 6) {
          Text(device.name).font(.body.weight(.medium))
          if device.current { Lozenge("To urządzenie", tone: .blue) }
        }
        Text(details).font(.caption).foregroundStyle(APColor.sub)
      }
    }
    .accessibilityElement(children: .combine)
  }

  private var details: String {
    var parts: [String] = []
    if let model = device.model, !model.isEmpty { parts.append(model) }
    if let os = device.osVersion, !os.isEmpty { parts.append("iOS \(os)") }
    if let app = device.appVersion, !app.isEmpty { parts.append("aplikacja \(app)") }
    if !device.current, let seen = device.lastSeenAt { parts.append("aktywne \(AdminDate.relative(seen))") }
    return parts.joined(separator: " · ")
  }
}

/// Zmiana hasła: obecne, nowe, powtórzone, wskaźnik siły i reguły jak w webie. Wymaga step-up.
struct ChangePasswordSheet: View {
  @Environment(AppData.self) private var data
  @Environment(\.dismiss) private var dismiss
  @State private var current = ""
  @State private var next = ""
  @State private var repeated = ""
  @State private var working = false
  @State private var error: String?
  @State private var done = false

  private var rules: [(String, Bool)] {
    [
      ("Co najmniej \(PasswordRules.minLength) znaków", next.count >= PasswordRules.minLength),
      ("Nie z listy popularnych haseł", !next.isEmpty && !PasswordRules.isWeak(next)),
      ("Inne niż obecne", !next.isEmpty && next != current),
      ("Oba pola są takie same", !repeated.isEmpty && repeated == next),
    ]
  }
  private var ready: Bool { !current.isEmpty && rules.allSatisfy(\.1) }
  private static let levels: [(String, Color)] = [
    ("Za słabe", APColor.red), ("Wystarczające", APColor.amber), ("Dobre", APColor.green),
    ("Bardzo dobre", APColor.green),
  ]

  var body: some View {
    NavigationStack {
      Form {
        if done {
          Section {
            NoticeBox(
              message: "Hasło zostało zmienione. Inne urządzenia zostały wylogowane.",
              systemImage: "checkmark.circle", tint: APColor.green)
          }
          .listRowInsets(EdgeInsets())
          .listRowBackground(Color.clear)
        }
        Section {
          SecureField("Obecne hasło", text: $current).textContentType(.password)
        } footer: {
          Text("Najpierw podaj obecne hasło, żeby potwierdzić, że to Ty.")
        }
        Section {
          SecureField("Nowe hasło", text: $next).textContentType(.newPassword)
          SecureField("Powtórz nowe hasło", text: $repeated).textContentType(.newPassword)
        }
        Section("Siła hasła") {
          let level = PasswordRules.strength(next)
          HStack(spacing: 4) {
            ForEach(0..<3) { n in
              Capsule()
                .fill(!next.isEmpty && n < max(1, level) ? Self.levels[level].1 : APColor.line)
                .frame(height: 6)
            }
            Text(next.isEmpty ? "—" : Self.levels[level].0)
              .font(.caption.weight(.semibold))
              .foregroundStyle(next.isEmpty ? APColor.sub : Self.levels[level].1)
              .frame(minWidth: 90, alignment: .trailing)
          }
          .listRowSeparator(.hidden)
          ForEach(rules, id: \.0) { rule in
            Label(rule.0, systemImage: rule.1 ? "checkmark.circle.fill" : "circle")
              .foregroundStyle(rule.1 ? APColor.green : APColor.sub)
              .font(.subheadline)
          }
        }
        if let error {
          Section { ErrorLine(message: error) }
        }
      }
      .navigationTitle("Zmiana hasła")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Zamknij") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          if working {
            ProgressView()
          } else {
            Button("Zmień", action: submit).disabled(!ready)
          }
        }
      }
    }
  }

  private func submit() {
    guard ready, let api = data.admin else { return }
    working = true
    error = nil
    Task {
      defer { working = false }
      do {
        try await api.changePassword(current: current, new: next)
        current = ""
        next = ""
        repeated = ""
        done = true
      } catch {
        self.error = TaskEditor.message(error)
      }
    }
  }
}

/// Nowe kody zapasowe: kod z aplikacji, potem lista do zapisania (poprzednie przestają działać).
struct RecoveryCodesSheet: View {
  @Environment(AppData.self) private var data
  @Environment(\.dismiss) private var dismiss
  @Environment(\.scenePhase) private var scenePhase
  @State private var code = ""
  @State private var codes: [String] = []
  @State private var working = false
  @State private var error: String?

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 16) {
          if codes.isEmpty {
            Text("Poprzednie kody przestaną działać. Potwierdź kodem z aplikacji uwierzytelniającej.")
              .font(.subheadline)
              .foregroundStyle(APColor.sub)
            CodeField(code: $code) { submit() }
            if let error { ErrorLine(message: error) }
            PrimaryButton("Wygeneruj kody", working: working) { submit() }
              .disabled(working || code.count != CodeField.length)
          } else {
            NoticeBox(
              message: "Zapisz kody w bezpiecznym miejscu: każdy działa raz. Nie da się ich wyświetlić ponownie.",
              systemImage: "checkmark.shield", tint: APColor.green)
            Text(codes.joined(separator: "\n"))
              .font(.callout.monospaced())
              .textSelection(.enabled)
              .frame(maxWidth: .infinity, alignment: .leading)
              .padding(12)
              .background(APColor.side, in: .rect(cornerRadius: 8))
              .privacySensitive()
            ShareLink(item: codes.joined(separator: "\n")) {
              Label("Udostępnij kody", systemImage: "square.and.arrow.up").frame(maxWidth: .infinity, minHeight: 44)
            }
            .buttonStyle(.glass)
            PrimaryButton("Zapisałem, ukryj kody", working: false) { dismiss() }
          }
        }
        .padding(20)
      }
      .overlay { if scenePhase != .active && !codes.isEmpty { PrivacyCover() } }
      .navigationTitle("Kody zapasowe")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        if codes.isEmpty {
          ToolbarItem(placement: .cancellationAction) { Button("Anuluj") { dismiss() } }
        }
      }
    }
    .interactiveDismissDisabled(!codes.isEmpty)
  }

  private func submit() {
    guard code.count == CodeField.length, !working, let api = data.admin else { return }
    working = true
    error = nil
    Task {
      defer { working = false }
      do {
        codes = try await api.regenerateRecoveryCodes(code: code)
      } catch {
        self.error = TaskEditor.message(error)
        code = ""
      }
    }
  }
}

/// Usunięcie konta (ADR-027, wytyczna App Store 5.1.1(v)): co zniknie, hasło, kod, ostatnie potwierdzenie.
/// Po usunięciu sesja się kończy i aplikacja wraca do logowania z komunikatem.
struct DeleteAccountSheet: View {
  let needsCode: Bool
  @Environment(AppData.self) private var data
  @Environment(AppModel.self) private var model
  @Environment(\.dismiss) private var dismiss
  @State private var password = ""
  @State private var code = ""
  @State private var recovery = ""
  @State private var useRecovery = false
  @State private var confirming = false
  @State private var working = false
  @State private var error: String?

  private var ready: Bool {
    guard !password.isEmpty else { return false }
    guard needsCode else { return true }
    return useRecovery ? !recovery.trimmingCharacters(in: .whitespaces).isEmpty : code.count == CodeField.length
  }

  var body: some View {
    NavigationStack {
      Form {
        Section {
          bullet("Znikną Twój e-mail, nazwa, hasło, weryfikacja dwuetapowa, powiadomienia i zapisane filtry.")
          bullet("Zostaniesz wylogowany na wszystkich urządzeniach i w przeglądarkach.")
          bullet("Zadania, komentarze i notatki zostaną w projektach, podpisane „Usunięty użytkownik”.")
          bullet("Tego nie da się cofnąć. Żeby wrócić, administrator musi zaprosić Cię ponownie.")
        } header: {
          Text("Co się stanie")
        }
        Section {
          SecureField("Hasło", text: $password)
            .textContentType(.password)
            .accessibilityLabel("Hasło")
          if needsCode {
            if useRecovery {
              TextField("Kod zapasowy", text: $recovery)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
            } else {
              CodeField(code: $code)
                .accessibilityLabel("Kod z aplikacji uwierzytelniającej")
            }
            Button(useRecovery ? "Użyj kodu z aplikacji" : "Użyj kodu zapasowego") {
              useRecovery.toggle()
              code = ""
              recovery = ""
            }
          }
        } header: {
          Text("Potwierdź, że to Ty")
        }
        if let error {
          Section { ErrorLine(message: error) }
        }
      }
      .navigationTitle("Usuń konto")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Anuluj") { dismiss() } }
        // W pasku, nie w formularzu: klawiatura nie zasłoni przycisku (iPad, arkusz nad klawiaturą).
        ToolbarItem(placement: .confirmationAction) {
          if working {
            ProgressView()
          } else {
            Button("Usuń", role: .destructive) { confirming = true }
              .disabled(!ready)
              .accessibilityLabel("Usuń konto na stałe")
          }
        }
      }
      .alert("Usunąć konto na stałe?", isPresented: $confirming) {
        Button("Anuluj", role: .cancel) {}
        Button("Usuń konto", role: .destructive, action: submit)
      } message: {
        Text("Tego nie da się cofnąć.")
      }
      // Przypadkowe dotknięcie obok arkusza nie zgubi wpisanego hasła ani nie przerwie usuwania.
      .interactiveDismissDisabled(working || !password.isEmpty)
    }
  }

  private func bullet(_ text: String) -> some View {
    Label { Text(text).font(.subheadline) } icon: {
      Image(systemName: "circle.fill").font(.system(size: 5)).foregroundStyle(APColor.sub)
    }
  }

  private func submit() {
    guard ready, let api = data.admin else { return }
    working = true
    error = nil
    Task {
      defer { working = false }
      do {
        try await api.deleteAccount(
          password: password,
          code: needsCode && !useRecovery ? code : nil,
          recoveryCode: needsCode && useRecovery ? recovery.trimmingCharacters(in: .whitespaces) : nil)
        dismiss()
        await model.environment?.session.end(message: "Konto zostało usunięte.")
      } catch {
        self.error = TaskEditor.message(error)
      }
    }
  }
}

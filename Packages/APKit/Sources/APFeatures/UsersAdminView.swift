import APCore
import APDesign
import APNetworking
import SwiftUI

/// Użytkownicy (administracja): lista z rolą, blokadą i resetem TOTP, zaproszenia, konto bez zaproszenia.
struct UsersAdminView: View {
  @Environment(AppData.self) private var data
  @State private var state: Loadable<([AdminUser], [Invitation])> = .loading
  @State private var inviting = false
  @State private var creating = false
  @State private var resetFor: AdminUser?
  @State private var search = ""

  var body: some View {
    LoadableView(state: state, reload: load) { value in
      let (users, invitations) = value
      List {
        Section {
          ForEach(filtered(users)) { user in
            userRow(user)
          }
        } header: {
          Text("Osoby (\(users.count))")
        }
        Section("Oczekujące zaproszenia") {
          if invitations.isEmpty {
            Text("Brak oczekujących zaproszeń.").foregroundStyle(APColor.sub)
          }
          ForEach(invitations) { inv in
            invitationRow(inv)
          }
        }
      }
      .listStyle(.insetGrouped)
      .searchable(text: $search, prompt: "Szukaj osoby")
    }
    .navigationTitle("Użytkownicy")
    .toolbar {
      ToolbarItem(placement: .primaryAction) {
        Menu {
          Button("Zaproś użytkownika", systemImage: "envelope") { inviting = true }
          Button("Utwórz konto", systemImage: "person.badge.plus") { creating = true }
        } label: {
          Label("Dodaj", systemImage: "plus")
        }
      }
    }
    .task { await load() }
    .refreshable { await load() }
    .sheet(isPresented: $inviting, onDismiss: { Task { await load() } }) {
      InviteUserSheet(users: state.value?.0 ?? [], invitations: state.value?.1 ?? [])
    }
    .sheet(isPresented: $creating, onDismiss: { Task { await load() } }) { CreateUserSheet() }
    .confirmationDialog(
      "Zresetować weryfikację dwuetapową: \(resetFor?.name ?? "")?",
      isPresented: Binding(get: { resetFor != nil }, set: { if !$0 { resetFor = nil } }),
      titleVisibility: .visible, presenting: resetFor
    ) { user in
      Button("Resetuj 2FA", role: .destructive) { Task { await resetTotp(user) } }
    } message: { _ in
      Text(
        "Sekret aplikacji i kody zapasowe przestaną działać, a wszystkie sesje tej osoby zostaną zakończone. Upewnij się, że prośba naprawdę pochodzi od tej osoby."
      )
    }
  }

  private var meId: String? { data.me?.id }

  private func filtered(_ users: [AdminUser]) -> [AdminUser] {
    let q = search.trimmingCharacters(in: .whitespaces).lowercased()
    guard !q.isEmpty else { return users }
    return users.filter { $0.name.lowercased().contains(q) || $0.email.lowercased().contains(q) }
  }

  private func userRow(_ user: AdminUser) -> some View {
    let isMe = user.id == meId
    return HStack(spacing: 12) {
      Avatar(name: user.name, colorHex: user.avatarColor, size: 36)
        .opacity(user.status == .disabled ? 0.5 : 1)
      VStack(alignment: .leading, spacing: 3) {
        HStack(spacing: 4) {
          Text(user.name).font(.body.weight(.semibold))
          if isMe { Text("(Ty)").foregroundStyle(APColor.sub) }
        }
        Text(user.email).font(.caption).foregroundStyle(APColor.sub).adaptiveLineLimit(1)
        HStack(spacing: 4) {
          if user.status == .disabled { Lozenge("Zablokowany", tone: .red) }
          twoFactor(user)
        }
        .fixedSize()
        Text(lastLogin(user)).font(.caption2).foregroundStyle(APColor.sub)
      }
      Spacer(minLength: 8)
      Menu {
        Picker("Rola", selection: Binding(get: { user.role }, set: { r in Task { await update(user, role: r) } })) {
          ForEach(Role.allCases, id: \.self) { Text($0.label).tag($0) }
        }
      } label: {
        HStack(spacing: 2) {
          Text(user.role.label)
          Image(systemName: "chevron.up.chevron.down").font(.caption2)
        }
        .font(.subheadline)
      }
      .accessibilityLabel("Rola: \(user.name), \(user.role.label)")
    }
    .swipeActions {
      if !isMe {
        Button(user.status == .active ? "Zablokuj" : "Odblokuj") {
          Task { await update(user, status: user.status == .active ? .disabled : .active) }
        }
        .tint(user.status == .active ? APColor.red : APColor.green)
        if user.totpEnabled {
          Button("Resetuj 2FA") { resetFor = user }.tint(APColor.amber)
        }
      }
    }
    .contextMenu {
      if !isMe {
        Button(
          user.status == .active ? "Zablokuj" : "Odblokuj",
          systemImage: user.status == .active ? "nosign" : "checkmark.circle"
        ) {
          Task { await update(user, status: user.status == .active ? .disabled : .active) }
        }
        if user.totpEnabled {
          Button("Resetuj 2FA", systemImage: "lock.rotation") { resetFor = user }
        }
      }
    }
  }

  @ViewBuilder private func twoFactor(_ user: AdminUser) -> some View {
    if user.mustChangePassword {
      Lozenge("Hasło tymczasowe", tone: .amber)
    } else if user.totpEnabled {
      Lozenge("2FA włączona", tone: .green)
    } else {
      Lozenge("2FA do konfiguracji", tone: .amber)
    }
  }

  private func lastLogin(_ user: AdminUser) -> String {
    user.lastLoginAt.map { "Ostatnie logowanie \(AdminDate.relative($0))" } ?? "Jeszcze się nie logował(a)"
  }

  private func invitationRow(_ inv: Invitation) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      HStack {
        Text(inv.email).font(.body.weight(.medium)).adaptiveLineLimit(1)
        Spacer()
        Lozenge(inv.status == .pending ? "Zaproszony" : "Wygasło", tone: inv.status == .pending ? .amber : .grey)
      }
      Text(
        "\(inv.role.label) · \(inv.invitedBy.map { "zaprosił(a) \($0)" } ?? "—") · ważne do \(AdminDate.full(inv.expiresAt))"
      )
      .font(.caption)
      .foregroundStyle(APColor.sub)
    }
    .swipeActions {
      Button("Odwołaj", role: .destructive) { Task { await invitation(inv, resend: false) } }
      Button("Wyślij ponownie") { Task { await invitation(inv, resend: true) } }.tint(APColor.blue)
    }
    .contextMenu {
      Button("Wyślij ponownie", systemImage: "arrow.clockwise") { Task { await invitation(inv, resend: true) } }
      Button("Odwołaj", systemImage: "xmark.circle", role: .destructive) {
        Task { await invitation(inv, resend: false) }
      }
    }
  }

  // MARK: - Działania

  private func load() async {
    guard let api = data.admin else { return }
    do {
      async let u = api.users()
      async let i = api.invitations()
      state = .loaded((try await u, try await i))
    } catch {
      if state.value == nil { state = .failed(TaskEditor.message(error)) } else { data.banner = TaskEditor.message(error) }
    }
  }

  private func update(_ user: AdminUser, role: Role? = nil, status: AdminUser.Status? = nil) async {
    guard let api = data.admin, role != user.role || status != nil else { return }
    await adminRun(data, ok: "Zapisano zmiany: \(user.name)") {
      _ = try await api.updateUser(id: user.id, role: role, status: status)
    }
    await load()
  }

  private func resetTotp(_ user: AdminUser) async {
    guard let api = data.admin else { return }
    await adminRun(data, ok: "Zresetowano weryfikację dwuetapową: \(user.name)") {
      try await api.resetTotp(userId: user.id)
    }
    await load()
  }

  private func invitation(_ inv: Invitation, resend: Bool) async {
    guard let api = data.admin else { return }
    await adminRun(data, ok: resend ? "Wysłano ponownie do \(inv.email)" : "Odwołano zaproszenie dla \(inv.email)") {
      if resend { try await api.resendInvitation(id: inv.id) } else { try await api.revokeInvitation(id: inv.id) }
    }
    await load()
  }
}

/// Opis ról jak w webie (`ROLE_INFO`).
extension Role {
  var summary: String {
    switch self {
    case .viewer: "Przegląda projekty, zadania i notatki. Nic nie zmienia."
    case .member: "Pracuje w projektach: tworzy i zmienia zadania, notatki i komentarze."
    case .admin: "Pełny dostęp, także do użytkowników, agentów i kluczy API."
    }
  }
}

/// Wybór roli w formularzach zaproszenia i nowego konta.
struct RolePickerSection: View {
  @Binding var role: Role

  var body: some View {
    Section {
      ForEach(Role.allCases, id: \.self) { r in
        Button {
          role = r
        } label: {
          HStack(alignment: .top, spacing: 10) {
            Image(systemName: role == r ? "largecircle.fill.circle" : "circle")
              .foregroundStyle(role == r ? APColor.blue : APColor.sub)
            VStack(alignment: .leading, spacing: 2) {
              HStack(spacing: 6) {
                Text(r.label).font(.body.weight(.semibold))
                if r == .member { Lozenge("Zalecana", tone: .blue) }
              }
              Text(r.summary).font(.caption).foregroundStyle(APColor.sub)
            }
          }
          .foregroundStyle(APColor.ink)
        }
        .accessibilityAddTraits(role == r ? .isSelected : [])
      }
    } header: {
      Text("Rola")
    } footer: {
      Text("Rolę możesz później zmienić na liście użytkowników.")
    }
  }
}

/// Zaproszenie e-mailem; ostrzega przed istniejącym kontem i oczekującym zaproszeniem.
struct InviteUserSheet: View {
  let users: [AdminUser]
  let invitations: [Invitation]
  @Environment(AppData.self) private var data
  @Environment(\.dismiss) private var dismiss
  @State private var email = ""
  @State private var role: Role = .member
  @State private var working = false
  @State private var error: String?

  private var norm: String { email.trimmingCharacters(in: .whitespaces).lowercased() }
  private var existing: AdminUser? { norm.isEmpty ? nil : users.first { $0.email.lowercased() == norm } }
  private var pending: Invitation? {
    norm.isEmpty ? nil : invitations.first { $0.status == .pending && $0.email.lowercased() == norm }
  }

  var body: some View {
    NavigationStack {
      Form {
        Section {
          TextField("imie@firma.pl", text: $email)
            .keyboardType(.emailAddress)
            .textContentType(.emailAddress)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
        } header: {
          Text("E-mail")
        } footer: {
          if let existing {
            Text(
              "\(existing.name) ma już konto (rola: \(existing.role.label)\(existing.status == .disabled ? ", konto zablokowane" : "")). Zmień ją na liście użytkowników."
            )
            .foregroundStyle(APColor.amber)
          } else if let pending {
            Text(
              "Na ten adres czeka już zaproszenie z rolą \(pending.role.label). Nowe zaproszenie unieważni poprzedni link."
            )
          } else {
            Text("Osoba dostanie e-mail z linkiem ważnym 72 h. Po ustawieniu hasła konto będzie od razu aktywne z wybraną rolą.")
          }
        }
        RolePickerSection(role: $role)
        if let error { Section { ErrorLine(message: error) } }
      }
      .navigationTitle("Zaproś użytkownika")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Anuluj") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          if working {
            ProgressView()
          } else {
            Button(pending == nil ? "Wyślij zaproszenie" : "Wyślij nowe zaproszenie", action: submit)
              .disabled(norm.isEmpty || existing != nil)
          }
        }
      }
    }
  }

  private func submit() {
    guard let api = data.admin else { return }
    working = true
    error = nil
    Task {
      defer { working = false }
      do {
        let inv = try await api.invite(email: norm, role: role)
        data.confirm("Zaproszenie wysłane do \(inv.email)")
        dismiss()
      } catch {
        self.error = TaskEditor.message(error)
      }
    }
  }
}

/// Konto bez zaproszenia: hasło tymczasowe do przekazania, pokazane raz.
struct CreateUserSheet: View {
  @Environment(AppData.self) private var data
  @Environment(AppModel.self) private var model
  @Environment(\.dismiss) private var dismiss
  @Environment(\.scenePhase) private var scenePhase
  @State private var name = ""
  @State private var email = ""
  @State private var role: Role = .member
  @State private var working = false
  @State private var error: String?
  @State private var created: CreatedUser?

  var body: some View {
    NavigationStack {
      Form {
        if let created {
          createdSections(created)
        } else {
          Section {
            TextField("Imię i nazwisko", text: $name).textContentType(.name)
            TextField("E-mail", text: $email)
              .keyboardType(.emailAddress)
              .textInputAutocapitalization(.never)
              .autocorrectionDisabled()
          } header: {
            Text("Osoba")
          } footer: {
            Text("Bez e-maila z zaproszeniem. Dostaniesz losowe hasło tymczasowe do przekazania tej osobie.")
          }
          RolePickerSection(role: $role)
          if let error { Section { ErrorLine(message: error) } }
        }
      }
      .overlay { if scenePhase != .active && created != nil { PrivacyCover() } }
      .navigationTitle(created.map { "Konto utworzone: \($0.user.name)" } ?? "Utwórz konto")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        if created == nil {
          ToolbarItem(placement: .cancellationAction) { Button("Anuluj") { dismiss() } }
          ToolbarItem(placement: .confirmationAction) {
            if working {
              ProgressView()
            } else {
              Button("Utwórz", action: submit).disabled(name.isEmpty || email.isEmpty)
            }
          }
        } else {
          ToolbarItem(placement: .confirmationAction) { Button("Gotowe") { dismiss() } }
        }
      }
    }
    .interactiveDismissDisabled(created != nil)
  }

  @ViewBuilder private func createdSections(_ created: CreatedUser) -> some View {
    Section {
      Text(created.password)
        .font(.title3.monospaced())
        .textSelection(.enabled)
        .privacySensitive()
      CopyButton(text: created.password, label: "Kopiuj hasło")
    } header: {
      Text("Hasło tymczasowe")
    } footer: {
      Text(
        "Przekaż je osobiście lub bezpiecznym kanałem. Nie pokażemy go ponownie. Przy pierwszym logowaniu \(created.user.email) ustawi własne hasło i weryfikację dwuetapową."
      )
    }
    Section {
      CopyButton(text: message(created), label: "Kopiuj wiadomość")
    } header: {
      Text("Wiadomość do przekazania")
    } footer: {
      Text("Gotowy tekst z adresem, e-mailem i hasłem.")
    }
  }

  private func message(_ created: CreatedUser) -> String {
    let login = model.connection?.server.appending(path: "login").absoluteString ?? "/login"
    return """
      Konto w Agents Project
      Adres: \(login)
      E-mail: \(created.user.email)
      Hasło tymczasowe: \(created.password)

      Przy pierwszym logowaniu ustawisz własne hasło i włączysz weryfikację dwuetapową (aplikacja uwierzytelniająca w telefonie).
      """
  }

  private func submit() {
    guard let api = data.admin else { return }
    working = true
    error = nil
    Task {
      defer { working = false }
      do {
        created = try await api.createUser(
          email: email.trimmingCharacters(in: .whitespaces), name: name.trimmingCharacters(in: .whitespaces),
          role: role)
      } catch {
        self.error = TaskEditor.message(error)
      }
    }
  }
}

/// Kopiowanie do schowka (lokalnie, z wygaśnięciem po 2 minutach).
struct CopyButton: View {
  let text: String
  let label: String
  @State private var copied = false

  var body: some View {
    Button {
      UIPasteboard.general.setItems(
        [[UIPasteboard.typeAutomatic: text]],
        options: [.localOnly: true, .expirationDate: Date().addingTimeInterval(120)])
      copied = true
    } label: {
      Label(copied ? "Skopiowano" : label, systemImage: copied ? "checkmark" : "doc.on.doc")
    }
  }
}

import APCore
import APDesign
import APNetworking
import SwiftUI

/// Aplikacja mobilna → Klucze: lista kluczy aplikacji, nowy klucz, rotacja i odwołanie.
struct MobileAdminKeysView: View {
  @Environment(AppData.self) private var data
  @State private var state: Loadable<[AppKey]> = .loading
  @State private var creating = false
  @State private var rotating: AppKey?
  @State private var revoking: AppKey?

  var body: some View {
    LoadableView(state: state, reload: load) { keys in
      if keys.isEmpty {
        ContentUnavailableView {
          Label {
            Text("Aplikacja mobilna nie ma jeszcze klucza")
          } icon: {
            Icon(.phone, size: 40).foregroundStyle(APColor.blue)
          }
        } description: {
          Text(
            "Utwórz klucz dla zespołu, który ma korzystać z aplikacji iOS. Możesz mieć kilka kluczy, np. osobny dla kontraktorów, i odwoływać je niezależnie."
          )
        } actions: {
          Button("Utwórz pierwszy klucz") { creating = true }.buttonStyle(.glassProminent)
        }
      } else {
        list(keys)
      }
    }
    .navigationTitle("Klucze aplikacji")
    .navigationBarTitleDisplayMode(.inline)
    .toolbar {
      if state.value?.isEmpty == false {
        ToolbarItem(placement: .primaryAction) {
          Button("Nowy klucz aplikacji", systemImage: "plus") { creating = true }
        }
      }
    }
    .task { await load() }
    .sheet(isPresented: $creating, onDismiss: reloadLater) { MobileAdminNewKeySheet() }
    .sheet(item: $rotating, onDismiss: reloadLater) { MobileAdminRotateKeySheet(appKey: $0) }
    .sheet(item: $revoking, onDismiss: reloadLater) { MobileAdminRevokeKeySheet(appKey: $0) }
  }

  private func list(_ keys: [AppKey]) -> some View {
    List {
      Section {
        ForEach(keys) { key in
          MobileAdminKeyRow(appKey: key, rotate: { rotating = key }, revoke: { revoking = key })
        }
      } header: {
        Text("Aktywne klucze: \(keys.filter { $0.status == .active }.count) z \(keys.count)")
      } footer: {
        Text(
          "Użytkownik podaje klucz w aplikacji po adresie serwera (albo skanuje kod QR). Klucz nie zastępuje logowania: dalej potrzebne są hasło i kod TOTP. Po odwołaniu klucza urządzenia, które go używają, poproszą o nowy klucz."
        )
      }
    }
    .listStyle(.insetGrouped)
    .refreshable { await load() }
  }

  private func reloadLater() { Task { await load() } }

  private func load() async {
    guard let api = data.admin else {
      state = .failed("Panel administracji wymaga połączenia z serwerem.")
      return
    }
    do { state = .loaded(try await api.appKeys()) } catch { state = .failed(TaskEditor.message(error)) }
  }
}

/// Wiersz klucza: nazwa, prefiks, status z dopiskiem, urządzenia, ostatnie użycie, autor; akcje w menu i gestem.
struct MobileAdminKeyRow: View {
  let appKey: AppKey
  let rotate: () -> Void
  let revoke: () -> Void

  var body: some View {
    HStack(alignment: .top, spacing: 8) {
      VStack(alignment: .leading, spacing: 4) {
        HStack(spacing: 8) {
          Text(appKey.name).font(.body.weight(.semibold))
          Lozenge(appKey.status.label, tone: appKey.status.tone)
        }
        Text("\(appKey.prefix)…").font(.footnote.monospaced()).foregroundStyle(APColor.sub)
        if !appKey.statusNote.isEmpty {
          Text(appKey.statusNote).font(.footnote).foregroundStyle(APColor.sub)
        }
        Text(
          "Urządzenia: \(appKey.devices) · Ostatnie użycie: \(appKey.lastUsedAt.map { AdminDate.relative($0) } ?? "nigdy")"
        )
        .font(.footnote)
        .foregroundStyle(APColor.sub)
        Text("Utworzył: \(appKey.createdBy ?? "—") · \(MobileAdminDay.format(appKey.createdAt))")
          .font(.footnote)
          .foregroundStyle(APColor.sub)
      }
      Spacer(minLength: 0)
      if appKey.status == .active || appKey.status == .grace {
        Menu {
          actions
        } label: {
          Image(systemName: "ellipsis.circle").font(.title3)
        }
        .accessibilityLabel("Akcje klucza \(appKey.name)")
      }
    }
    .padding(.vertical, 2)
    .swipeActions(edge: .trailing) { actions }
    .contextMenu { actions }
  }

  @ViewBuilder private var actions: some View {
    switch appKey.status {
    case .active:
      Button("Odwołaj", systemImage: "xmark.circle", role: .destructive, action: revoke)
      Button("Rotuj", systemImage: "arrow.triangle.2.circlepath", action: rotate).tint(APColor.blue)
    case .grace:
      Button("Odwołaj teraz", systemImage: "xmark.circle", role: .destructive, action: revoke)
    case .expired, .revoked:
      EmptyView()
    }
  }
}

/// Sekret i kod QR nowego klucza: pokazane raz, w tym samym arkuszu co formularz.
struct MobileAdminKeyReveal: View {
  let created: AppKeyCreated
  let title: String
  var lead: String?

  var body: some View {
    SecretOnceSheet(
      title: title, secret: created.secret,
      note: [
        lead,
        "Klucz „\(created.key.name)” widać tylko teraz. W bazie zostaje tylko jego skrót. Przekaż go zespołowi bezpiecznym kanałem albo pokaż kod QR do zeskanowania w aplikacji.",
      ].compactMap(\.self).joined(separator: " "),
      extra: AnyView(AppKeyQRSection(created: created)))
  }
}

/// Nowy klucz aplikacji: nazwa i ważność; po utworzeniu sekret z kodem QR.
struct MobileAdminNewKeySheet: View {
  @Environment(AppData.self) private var data
  @Environment(\.dismiss) private var dismiss
  @State private var name = ""
  @State private var expiry: AppKeyExpiry = .never
  @State private var busy = false
  @State private var errors = MobileAdminFieldErrors()
  @State private var created: AppKeyCreated?

  var body: some View {
    if let created {
      MobileAdminKeyReveal(created: created, title: "Klucz aplikacji utworzony")
    } else {
      NavigationStack {
        Form {
          Section {
            TextField("np. Zespół produktowy", text: $name)
              .textInputAutocapitalization(.sentences)
              .onChange(of: name) { _, new in if new.count > 80 { name = String(new.prefix(80)) } }
            MobileAdminFieldError(message: errors["name"])
          } header: {
            Text("Nazwa")
          } footer: {
            Text("Nazwij klucz tak, żeby było wiadomo, kto go używa (np. zespół albo firma zewnętrzna).")
          }
          Section {
            Picker("Ważność", selection: $expiry) {
              ForEach(AppKeyExpiry.allCases) { option in
                Text(option.label).tag(option)
              }
            }
            MobileAdminFieldError(message: errors["expiresAt"])
          } footer: {
            Text("Klucz będzie działać \(expiry.hint()).")
          }
          if let general = errors.general {
            Section { ErrorLine(message: general) }
          }
        }
        .navigationTitle("Nowy klucz aplikacji")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) { Button("Anuluj") { dismiss() } }
          ToolbarItem(placement: .confirmationAction) {
            if busy {
              ProgressView()
            } else {
              Button("Utwórz klucz") { Task { await create() } }
                .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty)
            }
          }
        }
      }
    }
  }

  private func create() async {
    guard let api = data.admin else { return }
    busy = true
    defer { busy = false }
    errors.reset()
    do {
      created = try await api.createAppKey(name: name, expiresAt: expiry.expiresAt())
    } catch {
      errors.set(error)
    }
  }
}

/// Rotacja: okres przejściowy starego klucza; po rotacji sekret nowego klucza z kodem QR.
struct MobileAdminRotateKeySheet: View {
  let appKey: AppKey
  @Environment(AppData.self) private var data
  @Environment(\.dismiss) private var dismiss
  @State private var grace: AppKeyGrace = .week
  @State private var busy = false
  @State private var error: String?
  @State private var created: AppKeyCreated?

  var body: some View {
    if let created {
      MobileAdminKeyReveal(
        created: created, title: "Nowy klucz gotowy",
        lead: grace == .none
          ? "Stary klucz już nie działa. Przekaż zespołowi nowy."
          : "Stary klucz działa jeszcze \(grace.label). Przekaż zespołowi nowy.")
    } else {
      NavigationStack {
        Form {
          Section {
            ForEach(AppKeyGrace.allCases) { option in
              Button {
                grace = option
              } label: {
                HStack {
                  VStack(alignment: .leading, spacing: 2) {
                    Text(option.label).foregroundStyle(APColor.ink)
                    Text(option.detail).font(.footnote).foregroundStyle(APColor.sub)
                  }
                  Spacer()
                  if grace == option {
                    Image(systemName: "checkmark").foregroundStyle(APColor.blue).fontWeight(.semibold)
                  }
                }
              }
              .accessibilityAddTraits(grace == option ? .isSelected : [])
            }
          } header: {
            Text("Jak długo działa stary klucz")
          } footer: {
            Text(
              "Powstanie nowy klucz o tej samej nazwie. Urządzenia ze starym kluczem trzeba przełączyć na nowy.")
          }
          if let error {
            Section { ErrorLine(message: error) }
          }
        }
        .navigationTitle("Rotuj klucz „\(appKey.name)”")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) { Button("Anuluj") { dismiss() } }
          ToolbarItem(placement: .confirmationAction) {
            if busy {
              ProgressView()
            } else {
              Button("Rotuj klucz") { Task { await rotate() } }
            }
          }
        }
      }
    }
  }

  private func rotate() async {
    guard let api = data.admin else { return }
    busy = true
    defer { busy = false }
    error = nil
    do {
      created = try await api.rotateAppKey(appKey.id, graceDays: grace.rawValue)
    } catch {
      self.error = TaskEditor.message(error)
    }
  }
}

/// Odwołanie klucza, opcjonalnie z wylogowaniem urządzeń, które go używają.
struct MobileAdminRevokeKeySheet: View {
  let appKey: AppKey
  @Environment(AppData.self) private var data
  @Environment(\.dismiss) private var dismiss
  @State private var revokeDevices = false
  @State private var busy = false
  @State private var error: String?

  var body: some View {
    NavigationStack {
      Form {
        Section {
          Text(
            "Nowe połączenia tym kluczem przestaną działać od razu. Zalogowane aplikacje poproszą o nowy klucz i po jego podaniu działają dalej bez ponownego logowania."
          )
          .font(.subheadline)
          Text("Tego nie da się cofnąć.").font(.subheadline.weight(.semibold)).foregroundStyle(APColor.red)
        }
        if appKey.devices > 0 {
          Section {
            Toggle(isOn: $revokeDevices) {
              VStack(alignment: .leading, spacing: 2) {
                Text("Wyloguj też \(APCore.Text.plural(appKey.devices, ("urządzenie", "urządzenia", "urządzeń")))")
                Text("Gdy klucz wyciekł albo osoby z tym kluczem nie powinny już mieć dostępu.")
                  .font(.footnote)
                  .foregroundStyle(APColor.sub)
              }
            }
          }
        }
        if let error {
          Section { ErrorLine(message: error) }
        }
        Section {
          Button(role: .destructive) {
            Task { await revoke() }
          } label: {
            HStack {
              Text("Odwołaj klucz")
              if busy {
                Spacer()
                ProgressView()
              }
            }
          }
          .disabled(busy)
        }
      }
      .navigationTitle("Odwołać klucz „\(appKey.name)”?")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Anuluj") { dismiss() } }
      }
    }
    .presentationDetents([.medium, .large])
  }

  private func revoke() async {
    guard let api = data.admin else { return }
    busy = true
    defer { busy = false }
    error = nil
    do {
      try await api.revokeAppKey(appKey.id, revokeDevices: revokeDevices)
      data.confirm("Odwołano klucz „\(appKey.name)”")
      dismiss()
    } catch {
      self.error = TaskEditor.message(error)
    }
  }
}

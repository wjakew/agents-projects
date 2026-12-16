import APCore
import APDesign
import APNetworking
import SwiftUI

/// Aplikacja mobilna → Urządzenia: kto, czym i kiedy ostatnio; zdalne wylogowanie.
struct MobileAdminDevicesView: View {
  @Environment(AppData.self) private var data
  @State private var filter: MobileAdminDeviceFilter = .active
  @State private var state: Loadable<[MobileAdminDevice]> = .loading
  @State private var revoking: MobileAdminDevice?

  var body: some View {
    List {
      Section {
        Picker("Pokaż urządzenia", selection: $filter) {
          ForEach(MobileAdminDeviceFilter.allCases) { Text($0.label).tag($0) }
        }
        .pickerStyle(.segmented)
        .listRowInsets(EdgeInsets())
        .listRowBackground(Color.clear)
      } footer: {
        Text(
          "Każde logowanie w aplikacji to osobne urządzenie. Wylogowanie kończy jego sesję od razu, także otwarty strumień zdarzeń; zmiana hasła, reset TOTP i zablokowanie konta wylogowują wszystkie urządzenia osoby."
        )
      }
      switch state {
      case .loading:
        ProgressView().frame(maxWidth: .infinity).listRowBackground(Color.clear)
      case .failed(let message):
        Section { ErrorLine(message: message) }
      case .loaded(let devices) where devices.isEmpty:
        ContentUnavailableView {
          Label {
            Text(filter == .revoked ? "Brak wylogowanych urządzeń" : "Nikt nie jest jeszcze zalogowany w aplikacji")
          } icon: {
            Icon(.phone, size: 40).foregroundStyle(APColor.blue)
          }
        } description: {
          Text("Urządzenie pojawi się tu po pierwszym logowaniu w aplikacji iOS kluczem z zakładki Klucze.")
        }
        .listRowBackground(Color.clear)
      case .loaded(let devices):
        Section {
          ForEach(devices) { device in
            MobileAdminDeviceRow(device: device)
              .swipeActions(edge: .trailing) {
                if device.revokedAt == nil {
                  Button("Wyloguj", systemImage: "rectangle.portrait.and.arrow.right", role: .destructive) {
                    revoking = device
                  }
                }
              }
              .contextMenu {
                if device.revokedAt == nil {
                  Button("Wyloguj", systemImage: "rectangle.portrait.and.arrow.right", role: .destructive) {
                    revoking = device
                  }
                }
              }
          }
        }
      }
    }
    .listStyle(.insetGrouped)
    .navigationTitle("Urządzenia")
    .navigationBarTitleDisplayMode(.inline)
    .task(id: filter) { await load() }
    .refreshable { await load() }
    .confirmationDialog(
      "Wylogować „\(revoking?.name ?? "")”?", isPresented: revokingShown, titleVisibility: .visible,
      presenting: revoking
    ) { device in
      Button("Wyloguj urządzenie", role: .destructive) { Task { await revoke(device) } }
      Button("Anuluj", role: .cancel) {}
    } message: { device in
      Text(
        "\(device.user.name) zobaczy ekran logowania przy następnym otwarciu aplikacji. Konto i dane zostają bez zmian."
      )
    }
  }

  private var revokingShown: Binding<Bool> {
    Binding(get: { revoking != nil }, set: { if !$0 { revoking = nil } })
  }

  private func load() async {
    guard let api = data.admin else {
      state = .failed("Panel administracji wymaga połączenia z serwerem.")
      return
    }
    if state.value == nil { state = .loading }
    do { state = .loaded(try await api.mobileAdminDevices(filter)) } catch {
      state = .failed(TaskEditor.message(error))
    }
  }

  private func revoke(_ device: MobileAdminDevice) async {
    guard let api = data.admin else { return }
    if await adminRun(data, ok: "Wylogowano „\(device.name)”", { try await api.revokeMobileAdminDevice(device.id) }) {
      await load()
    }
  }
}

/// Urządzenie: nazwa i model, osoba, klucz, wersja aplikacji ze znacznikami, ostatnia aktywność.
struct MobileAdminDeviceRow: View {
  let device: MobileAdminDevice

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      VStack(alignment: .leading, spacing: 2) {
        Text(device.name).font(.body.weight(.semibold))
        Text("\(device.model) · iOS \(device.osVersion)").font(.footnote).foregroundStyle(APColor.sub)
      }
      HStack(spacing: 8) {
        Avatar(name: device.user.name, colorHex: "#0c66e4", size: 22)
        VStack(alignment: .leading, spacing: 0) {
          Text(device.user.name).font(.subheadline)
          Text(device.user.email).font(.footnote).foregroundStyle(APColor.sub)
        }
      }
      Text("Klucz: \(device.appKey.name)").font(.footnote).foregroundStyle(APColor.sub)
      HStack(spacing: 6) {
        Text(device.appVersion).font(.footnote.monospaced())
        if device.push.enabled { Lozenge("Push", tone: .green) }
        if let attest = device.attest {
          Lozenge(attest == .production ? "App Attest" : "App Attest (dev)", tone: attest == .production ? .blue : .grey)
        }
      }
      if let revokedAt = device.revokedAt {
        Lozenge("Wylogowane \(MobileAdminDay.format(revokedAt))", tone: .grey)
      } else {
        HStack(spacing: 6) {
          Text("Ostatnia aktywność: \(AdminDate.relative(device.lastSeenAt))")
          if let ip = device.lastIp { Text(ip).monospaced() }
        }
        .font(.footnote)
        .foregroundStyle(APColor.sub)
      }
    }
    .padding(.vertical, 2)
  }
}

import APCore
import APDesign
import APNetworking
import SwiftUI

// Ustawienia agenta (settings-tab.tsx): profil (nazwa, opis, właściciel), kreator połączenia, strefa ryzyka
// (wstrzymanie, odwołanie wszystkich kluczy) i ostatnie zmiany konfiguracji.

struct AgentAdminSettingsView: View {
  let store: AgentAdminStore
  @Environment(AppData.self) private var data
  @State private var name = ""
  @State private var description = ""
  @State private var owner: Principal?
  @State private var loadedFrom: AgentDetail?
  @State private var saving = false
  @State private var fieldErrors: [String: String] = [:]
  @State private var pickingOwner = false
  @State private var connect: AgentAdminConnectTarget?
  @State private var history: [AgentAuditEntry]?

  var body: some View {
    Group {
      if let agent = store.agent { form(agent) } else { ProgressView() }
    }
    .navigationTitle("Ustawienia")
    .navigationBarTitleDisplayMode(.inline)
    .onChange(of: store.agent, initial: true) { _, agent in
      guard let agent, agent != loadedFrom else { return }
      loadedFrom = agent
      name = agent.name
      description = agent.description
      owner = agent.owner
    }
    .task(id: store.revision) {
      history = (try? await data.admin?.agentAudit(store.id, limit: 10))?.items ?? history ?? []
    }
    .sheet(isPresented: $pickingOwner) {
      AgentAdminUserPicker(title: "Właściciel", selectedId: owner?.id) { owner = $0 }
    }
    .sheet(item: $connect) { target in
      AgentAdminConnectSheet(agent: target.agent, initialSecret: nil) { store.apply($0) }
    }
  }

  private func form(_ a: AgentDetail) -> some View {
    let dirty = name != a.name || description != a.description || owner?.id != a.owner?.id
    return Form {
      Section {
        HStack(spacing: 12) {
          Avatar(agentNamed: name.isEmpty ? a.name : name, size: 40)
          TextField("Nazwa *", text: $name).autocorrectionDisabled()
        }
        if let e = fieldErrors["name"] { ErrorLine(message: e) }
        TextField("Opis", text: $description, axis: .vertical)
        if let e = fieldErrors["description"] { ErrorLine(message: e) }
        Button {
          pickingOwner = true
        } label: {
          LabeledContent("Właściciel") {
            SwiftUI.Text(owner?.name ?? "Brak").foregroundStyle(owner == nil ? APColor.sub : APColor.ink)
          }
        }
        .foregroundStyle(APColor.ink)
        Button {
          Task { await save(a) }
        } label: {
          HStack {
            SwiftUI.Text("Zapisz profil")
            if saving { Spacer(); ProgressView() }
          }
        }
        .disabled(!dirty || saving)
      } header: {
        SwiftUI.Text("Profil")
      } footer: {
        SwiftUI.Text("Opis widać na liście agentów. Właściciel to osoba odpowiedzialna za agenta.")
      }
      Section {
        Button {
          connect = AgentAdminConnectTarget(agent: a)
        } label: {
          Label("Otwórz kreator połączenia", systemImage: "shippingbox")
        }
      } header: {
        SwiftUI.Text("Pakiet startowy")
      } footer: {
        SwiftUI.Text("Klucz, konfiguracja MCP i test połączenia. Po zmianie uprawnień każ agentowi odświeżyć instrukcje z GET /me/skill.")
      }
      Section {
        VStack(alignment: .leading, spacing: 6) {
          SwiftUI.Text(a.suspended ? "Wznów agenta" : "Wstrzymaj agenta").font(.subheadline.weight(.medium))
          SwiftUI.Text(
            a.suspended
              ? "Klucze znów zaczną działać. Uprawnienia i historia zostały bez zmian."
              : "Wszystkie klucze dostaną 401, dopóki nie wznowisz agenta. Nic nie jest usuwane."
          )
          .font(.footnote).foregroundStyle(APColor.sub)
          AgentAdminSuspendButton(store: store)
        }
        AgentAdminRevokeAllButton(store: store)
      } header: {
        SwiftUI.Text("Strefa ryzyka").foregroundStyle(APColor.red)
      } footer: {
        SwiftUI.Text("Agenta nie da się usunąć: wstrzymanie zachowuje historię jego zmian w Aktywności.")
      }
      Section("Ostatnie zmiany konfiguracji") {
        if let history {
          ForEach(history) { AgentAuditRow(entry: $0) }
        } else {
          ProgressView().frame(maxWidth: .infinity)
        }
      }
    }
  }

  private func save(_ a: AgentDetail) async {
    var errors: [String: String] = [:]
    if let e = AgentValidation.name(name) { errors["name"] = e }
    if let e = AgentValidation.description(description) { errors["description"] = e }
    fieldErrors = errors
    guard errors.isEmpty, let client = data.admin else { return }
    saving = true
    defer { saving = false }
    await adminRun(data, ok: "Zapisano zmiany") {
      do {
        store.apply(
          try await client.updateAgent(
            a.id, AgentUpdate(name: name, description: description, ownerId: .some(owner?.id))))
      } catch {
        if let list = APIProblem.from(error)?.errors {
          fieldErrors = Dictionary(list.map { ($0.path, $0.message) }, uniquingKeysWith: { x, _ in x })
        }
        throw error
      }
    }
  }
}

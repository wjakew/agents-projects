import APCore
import APDesign
import APNetworking
import SwiftUI

// Dostęp agenta (access-tab.tsx): zestawy i macierz uprawnień, zakres, tryb zapisu, podgląd „Sprawdź dostęp”
// i narzędzia MCP, z których agent może korzystać na zapisanych ustawieniach.

struct AgentAdminAccessView: View {
  let store: AgentAdminStore
  @Environment(AppData.self) private var data
  @State private var permissions = AgentPermissions()
  @State private var scope = AgentScopeInput()
  @State private var leadName: String?
  @State private var mode = AgentWriteMode.full
  @State private var loadedFrom: AgentDetail?
  @State private var saving = false
  @State private var leadError: String?
  @State private var report: AgentPermissionsReport?
  @State private var confirmDiscard = false

  var body: some View {
    Group {
      if let agent = store.agent { form(agent) } else { ProgressView() }
    }
    .navigationTitle("Dostęp")
    .navigationBarTitleDisplayMode(.inline)
    .onChange(of: store.agent, initial: true) { _, agent in
      // Po zapisie (albo zmianie w innej sekcji) formularz wraca do danych serwera.
      guard let agent, agent != loadedFrom else { return }
      reset(to: agent)
    }
    .task(id: store.revision) {
      report = try? await data.admin?.agentPermissions(store.id)
    }
  }

  private func dirty(_ a: AgentDetail) -> Bool {
    permissions != a.permissions || scope != AgentScopeInput(a.scope) || mode != a.mode
  }

  private func form(_ a: AgentDetail) -> some View {
    let isDirty = dirty(a)
    return Form {
      Section {
        AgentPermissionPresetsBar(value: $permissions)
        AgentPermissionMatrix(value: $permissions)
      } header: {
        SwiftUI.Text("Uprawnienia")
      } footer: {
        SwiftUI.Text("Co agent może robić z każdym rodzajem danych. Zapis zaznacza też odczyt.")
      }
      Section {
        AgentScopeEditor(value: $scope, leadName: $leadName, error: leadError)
      } header: {
        SwiftUI.Text("Zakres")
      } footer: {
        SwiftUI.Text("Obiekty poza zakresem są dla agenta niewidoczne (404).")
      }
      Section("Tryb zapisu") {
        AgentWriteModePicker(value: $mode)
      }
      if a.pendingProposals > 0 {
        Section {
          NavigationLink(value: Route.proposals) {
            Label("Propozycje czekające na decyzję: \(a.pendingProposals)", systemImage: "tray")
          }
        }
      }
      Section {
        AgentAdminCheckAccess(agentId: a.id)
      } header: {
        SwiftUI.Text("Sprawdź dostęp")
      } footer: {
        SwiftUI.Text("Sprawdza zapisane ustawienia, nie zmiany w formularzu.")
      }
      Section {
        if let report {
          let tools = report.capabilities.filter { $0.kind == "mcp" }
          let allowed = tools.filter(\.allowed)
          SwiftUI.Text("Narzędzia MCP: \(allowed.count) z \(tools.count) dostępnych.")
            .font(.footnote).foregroundStyle(APColor.sub)
          if let limits = report.limits {
            LabeledContent("Limity", value: "\(limits.requestsPerMinute) żądań i \(limits.writesPerMinute) zapisów na minutę")
              .font(.footnote)
          }
          ForEach(allowed) { c in
            Label {
              VStack(alignment: .leading, spacing: 1) {
                SwiftUI.Text(c.summary).font(.subheadline)
                SwiftUI.Text(c.call).font(.caption2.monospaced()).foregroundStyle(APColor.sub).adaptiveLineLimit(1)
              }
            } icon: {
              Image(systemName: "checkmark").foregroundStyle(APColor.green)
            }
          }
        } else {
          ProgressView().frame(maxWidth: .infinity)
        }
      } header: {
        SwiftUI.Text("Co agent może teraz")
      } footer: {
        if isDirty { SwiftUI.Text("Lista pokazuje zapisane ustawienia; zmiany z formularza wejdą po zapisie.") }
      }
    }
    .safeAreaInset(edge: .bottom) {
      if isDirty {
        HStack(spacing: 10) {
          SwiftUI.Text("Masz niezapisane zmiany. Agent dostanie je przy następnym wywołaniu.")
            .font(.caption).foregroundStyle(APColor.sub)
          Spacer(minLength: 4)
          Button("Odrzuć") { reset(to: a) }.buttonStyle(.glass)
          Button {
            Task { await save(a) }
          } label: {
            if saving { ProgressView() } else { SwiftUI.Text("Zapisz dostęp") }
          }
          .buttonStyle(.glassProminent)
          .disabled(saving)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .background(.bar)
      }
    }
  }

  private func reset(to agent: AgentDetail) {
    loadedFrom = agent
    permissions = agent.permissions
    scope = AgentScopeInput(agent.scope)
    leadName = agent.scope.lead?.name
    mode = agent.mode
    leadError = nil
  }

  private func save(_ a: AgentDetail) async {
    leadError = scope.validationMessage
    guard leadError == nil, let client = data.admin else { return }
    saving = true
    defer { saving = false }
    await adminRun(data, ok: "Zapisano zmiany dostępu") {
      do {
        store.apply(try await client.updateAgent(a.id, AgentUpdate(permissions: permissions, scope: scope, mode: mode)))
      } catch {
        if let message = APIProblem.from(error)?.message(forField: "scope.leadId") { leadError = message }
        throw error
      }
    }
  }
}

/// Podgląd, czy agent może wykonać akcję (na zapisanych ustawieniach), opcjonalnie na konkretnym obiekcie.
struct AgentAdminCheckAccess: View {
  let agentId: String
  @Environment(AppData.self) private var data
  @State private var resource = AgentResource.tasks
  @State private var action = AgentAction.update
  @State private var object = ""
  @State private var checking = false
  @State private var result: AgentPermissionsReport.Check?
  @State private var error: String?

  var body: some View {
    Picker("Zasób", selection: $resource) {
      ForEach(AgentResource.allCases, id: \.self) { SwiftUI.Text($0.label).tag($0) }
    }
    .onChange(of: resource) { _, r in
      if !r.allowedActions.contains(action) { action = r.allowedActions[0] }
    }
    Picker("Akcja", selection: $action) {
      ForEach(resource.allowedActions, id: \.self) { SwiftUI.Text($0.label).tag($0) }
    }
    TextField("Obiekt (opcjonalnie)", text: $object, prompt: SwiftUI.Text("Obiekt, np. WEB-12 (opcjonalnie)"))
      .textInputAutocapitalization(.characters)
      .autocorrectionDisabled()
    Button {
      Task { await check() }
    } label: {
      HStack {
        SwiftUI.Text("Sprawdź")
        if checking { Spacer(); ProgressView() }
      }
    }
    .disabled(checking)
    if let error { ErrorLine(message: error) }
    if let result {
      VStack(alignment: .leading, spacing: 2) {
        SwiftUI.Text(result.ok ? "Może" : "Nie może")
          .font(.subheadline.weight(.semibold))
          .foregroundStyle(result.ok ? APColor.green : APColor.red)
        SwiftUI.Text(result.reason).font(.subheadline).foregroundStyle(APColor.ink)
      }
      .padding(10)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(result.ok ? APColor.greenbg : APColor.redbg, in: .rect(cornerRadius: 6))
      .accessibilityElement(children: .combine)
    }
  }

  private func check() async {
    guard let client = data.admin else { return }
    checking = true
    defer { checking = false }
    do {
      result = try await client.agentPermissions(agentId, check: (resource, action), object: object).check
      error = nil
    } catch {
      result = nil
      self.error = TaskEditor.message(error)
    }
  }
}

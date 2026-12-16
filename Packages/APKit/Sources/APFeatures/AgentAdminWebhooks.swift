import APCore
import APDesign
import APNetworking
import SwiftUI

// Webhooki agenta (webhooks-tab.tsx): czy agent sam nimi zarządza, lista, nowy i edycja, ping, włączanie,
// nowy sekret, usuwanie i dziennik dostarczeń z ponawianiem.

private let webhookSecretNote =
  "Sekret widać tylko teraz. Zapisz go w konfiguracji odbiorcy webhooka: służy do sprawdzania podpisu każdego żądania (X-AP-Signature: t=<unix>,v1=<hex>, v1 = HMAC-SHA256(sekret, t + \".\" + surowe_body); odrzuć, gdy |teraz − t| > 5 min). Odpowiedz kodem 2xx w ciągu 10 s."

struct AgentAdminWebhooksView: View {
  let store: AgentAdminStore
  @Environment(AppData.self) private var data
  @State private var state: Loadable<[AgentWebhook]> = .loading
  @State private var creating = false
  @State private var secret: RevealedSecret?
  @State private var pendingSecret: RevealedSecret?
  @State private var savingSelf = false

  var body: some View {
    LoadableView(state: state, reload: load) { hooks in list(hooks) }
      .navigationTitle("Webhooki")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .primaryAction) {
          Button("Nowy webhook", systemImage: "plus") { creating = true }
            .disabled((state.value?.count ?? 0) >= AgentWebhookEvents.limit)
        }
      }
      .task { await load() }
      .sheet(isPresented: $creating, onDismiss: {
        secret = pendingSecret
        pendingSecret = nil
      }) {
        AgentAdminWebhookFormSheet(agentId: store.id, hook: nil) { created, _ in
          if let created {
            pendingSecret = RevealedSecret(title: "Webhook dodany", secret: created.secret, note: webhookSecretNote)
          }
          Task {
            await load()
            await store.refresh(data)
          }
        }
      }
      .sheet(item: $secret) { s in SecretOnceSheet(title: s.title, secret: s.secret, note: s.note) }
  }

  private func list(_ hooks: [AgentWebhook]) -> some View {
    List {
      if let agent = store.agent {
        Section {
          Toggle(isOn: Binding(get: { agent.selfWebhooks }, set: { v in Task { await setSelf(v) } })) {
            SwiftUI.Text("Agent sam zarządza webhookami (API i MCP)")
          }
          .disabled(savingSelf)
        } footer: {
          SwiftUI.Text(
            agent.selfWebhooks
              ? "Agent może zakładać do \(AgentWebhookEvents.limit) webhooków na swoje powiadomienia i zmiany, zmieniać je i usuwać. Dostaje tylko to, co może przeczytać."
              : "Agent widzi swoje webhooki i log dostarczeń, ale zakłada je i zmienia tylko administrator (agent dostaje 403).")
        }
      }
      Section {
        if hooks.isEmpty {
          ContentUnavailableView {
            Label("Brak webhooków", systemImage: "arrow.triangle.branch")
          } description: {
            SwiftUI.Text("Agent może odpytywać zmiany przez API lub MCP. Webhook powiadomi go od razu.")
          } actions: {
            Button("Nowy webhook") { creating = true }.buttonStyle(.glassProminent)
          }
        }
        ForEach(hooks) { h in
          NavigationLink {
            AgentAdminWebhookDetail(hook: h) { updated in
              guard case .loaded(var list) = state else { return }
              if let updated, let i = list.firstIndex(where: { $0.id == updated.id }) {
                list[i] = updated
              } else if updated == nil {
                list.removeAll { $0.id == h.id }
                Task { await store.refresh(data) }
              }
              state = .loaded(list)
            }
          } label: {
            VStack(alignment: .leading, spacing: 4) {
              SwiftUI.Text(h.shortURL).font(.subheadline.monospaced()).adaptiveLineLimit(1)
              HStack(spacing: 6) {
                if !h.active { Lozenge("Wyłączony") }
                if let last = h.lastDelivery {
                  Lozenge(last.status.label, tone: last.status.tone)
                  SwiftUI.Text(AdminDate.relative(last.at)).font(.caption).foregroundStyle(APColor.sub)
                } else {
                  SwiftUI.Text("bez dostaw").font(.caption).foregroundStyle(APColor.sub)
                }
              }
            }
          }
        }
      } footer: {
        SwiftUI.Text("Zmiany zrobione przez ludzi i powiadomienia agenta (@wzmianki, przypisania, komentarze) trafiają do agenta w kilka sekund. Nieudane dostawy są ponawiane przez ok. 24 h. Najwyżej \(AgentWebhookEvents.limit) webhooków na agenta.")
      }
    }
    .listStyle(.insetGrouped)
    .refreshable { await load() }
  }

  private func load() async {
    guard let client = data.admin else {
      state = .failed("Panel agentów wymaga połączenia z serwerem.")
      return
    }
    do {
      state = .loaded(try await client.agentWebhooks(store.id))
    } catch where error.isCancellation {
      return
    } catch {
      if state.value == nil { state = .failed(TaskEditor.message(error)) } else { data.banner = TaskEditor.message(error) }
    }
  }

  private func setSelf(_ value: Bool) async {
    guard let client = data.admin else { return }
    savingSelf = true
    defer { savingSelf = false }
    await adminRun(data) { store.apply(try await client.updateAgent(store.id, AgentUpdate(selfWebhooks: value))) }
  }
}

/// Webhook: ustawienia, działania i dostarczenia (odświeżane co 2 s, gdy coś czeka w kolejce).
struct AgentAdminWebhookDetail: View {
  @State var hook: AgentWebhook
  /// Zmieniony webhook; nil po usunięciu.
  let onChange: (AgentWebhook?) -> Void
  @Environment(AppData.self) private var data
  @Environment(\.dismiss) private var dismiss
  @State private var deliveries: [AgentWebhookDelivery]?
  @State private var working: String?
  @State private var editing = false
  @State private var confirmRotate = false
  @State private var confirmDelete = false
  @State private var secret: RevealedSecret?
  @State private var tick = 0

  var body: some View {
    List {
      Section {
        SwiftUI.Text(hook.url).font(.subheadline.monospaced().weight(.semibold)).textSelection(.enabled)
        if !hook.description.isEmpty { SwiftUI.Text(hook.description).font(.subheadline).foregroundStyle(APColor.sub) }
        HStack {
          SwiftUI.Text("Stan")
          Spacer()
          Lozenge(hook.active ? "Włączony" : "Wyłączony", tone: hook.active ? .green : .grey)
        }
        if let reason = hook.disabledReason {
          NoticeBox(message: reason, systemImage: "exclamationmark.triangle", tint: APColor.amber)
        }
        LabeledContent("Zdarzenia", value: hook.eventsSummary)
        LabeledContent(
          "Projekty",
          value: hook.projects.isEmpty ? "wszystkie w zakresie agenta" : hook.projects.map { "\($0.key) \($0.name)" }.joined(separator: ", "))
        LabeledContent("Własne zmiany", value: hook.includeOwn ? "wysyłane" : "pomijane")
        LabeledContent("Podpis", value: "HMAC-SHA256, nagłówek z podpisem w każdym żądaniu")
        LabeledContent("Ostatnia dostawa") {
          if let last = hook.lastDelivery {
            HStack(spacing: 6) {
              Lozenge(last.status.label, tone: last.status.tone)
              SwiftUI.Text(AdminDate.relative(last.at))
            }
          } else {
            SwiftUI.Text("brak")
          }
        }
      }
      .font(.subheadline)
      Section {
        action("Wyślij ping", "paperplane", id: "ping", disabled: !hook.active) {
          try await $0.testAgentWebhook(hook.id)
          data.confirm("Ping w kolejce")
          tick += 1
        }
        action(hook.active ? "Wyłącz" : "Włącz", hook.active ? "pause.circle" : "play.circle", id: "toggle") {
          hook = try await $0.updateAgentWebhook(hook.id, AgentWebhookBody(active: !hook.active))
          onChange(hook)
        }
        Button { editing = true } label: { Label("Edytuj", systemImage: "pencil") }
        Button { confirmRotate = true } label: { Label("Nowy sekret", systemImage: "arrow.triangle.2.circlepath") }
        Button(role: .destructive) { confirmDelete = true } label: { Label("Usuń", systemImage: "trash") }
          .disabled(working != nil)
      }
      Section {
        if let deliveries {
          if deliveries.isEmpty {
            SwiftUI.Text("Jeszcze nic nie wysłano. Użyj „Wyślij ping”.").font(.subheadline).foregroundStyle(APColor.sub)
          }
          ForEach(deliveries) { d in deliveryRow(d) }
        } else {
          ProgressView().frame(maxWidth: .infinity)
        }
      } header: {
        SwiftUI.Text("Dostawy · ostatnie 30")
      }
    }
    .listStyle(.insetGrouped)
    .navigationTitle("Webhook")
    .navigationBarTitleDisplayMode(.inline)
    .refreshable { await loadDeliveries() }
    .task(id: tick) {
      while !Task.isCancelled {
        await loadDeliveries()
        let pending = deliveries?.contains { $0.status == .pending } ?? false
        try? await Task.sleep(for: .seconds(pending ? 2 : 15))
      }
    }
    .sheet(isPresented: $editing) {
      AgentAdminWebhookFormSheet(agentId: hook.agentId, hook: hook) { _, updated in
        if let updated {
          hook = updated
          onChange(updated)
        }
      }
    }
    .sheet(item: $secret) { s in SecretOnceSheet(title: s.title, secret: s.secret, note: s.note) }
    .confirmationDialog("Wygenerować nowy sekret?", isPresented: $confirmRotate, titleVisibility: .visible) {
      Button("Wygeneruj nowy sekret", role: .destructive) { Task { await rotate() } }
    } message: {
      SwiftUI.Text("Stary sekret przestanie działać od razu. Żądania podpisane nowym odbiorca odrzuci, dopóki nie zaktualizujesz jego konfiguracji. Zdarzenia, które nie dojdą w międzyczasie, ponowisz z dziennika dostarczeń.\n\n\(hook.url)")
    }
    .confirmationDialog("Usunąć webhook?", isPresented: $confirmDelete, titleVisibility: .visible) {
      Button("Usuń webhook", role: .destructive) { Task { await remove() } }
    } message: {
      SwiftUI.Text(
        "Agent przestanie dostawać zdarzenia na ten adres. Dziennik dostarczeń zostanie usunięty. Tego nie da się cofnąć.\n\n\(hook.url)\nZdarzenia: \(hook.eventsSummary)"
          + (hook.active ? "\n\nŻeby tylko wstrzymać wysyłkę, użyj „Wyłącz”." : ""))
    }
  }

  private func deliveryRow(_ d: AgentWebhookDelivery) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      HStack(spacing: 6) {
        Lozenge(d.status.label, tone: d.status.tone)
        SwiftUI.Text(AgentWebhookEvents.label(d.eventType)).font(.subheadline).adaptiveLineLimit(1)
        if let key = d.objectKey { SwiftUI.Text(key).font(.caption.monospaced()).foregroundStyle(APColor.sub) }
        Spacer()
        if d.status != .pending {
          Button("Ponów") { Task { await retry(d) } }
            .font(.subheadline)
            .buttonStyle(.borderless)
            .disabled(working != nil)
        }
      }
      SwiftUI.Text(details(d)).font(.caption).foregroundStyle(APColor.sub)
      if let error = d.error { SwiftUI.Text(error).font(.caption).foregroundStyle(APColor.red) }
      if d.status == .pending, let next = d.nextAttemptAt {
        SwiftUI.Text("Następna próba \(AdminDate.full(next))").font(.caption).foregroundStyle(APColor.sub)
      }
    }
  }

  private func details(_ d: AgentWebhookDelivery) -> String {
    var parts = [AdminDate.full(d.createdAt), "próby: \(d.attempts)"]
    if let status = d.responseStatus { parts.append("HTTP \(status)") }
    if let ms = d.durationMs { parts.append("\(ms) ms") }
    return parts.joined(separator: " · ")
  }

  private func action(
    _ title: String, _ symbol: String, id: String, disabled: Bool = false,
    _ work: @escaping (APIClient) async throws -> Void
  ) -> some View {
    Button {
      Task {
        guard let client = data.admin else { return }
        working = id
        defer { working = nil }
        await adminRun(data) { try await work(client) }
      }
    } label: {
      HStack {
        Label(title, systemImage: symbol)
        if working == id { Spacer(); ProgressView() }
      }
    }
    .disabled(disabled || working != nil)
  }

  private func loadDeliveries() async {
    guard let client = data.admin else {
      deliveries = deliveries ?? []
      return
    }
    if let list = try? await client.agentWebhookDeliveries(hook.id, limit: 30) {
      deliveries = list
    } else if deliveries == nil {
      deliveries = []
    }
  }

  private func retry(_ d: AgentWebhookDelivery) async {
    guard let client = data.admin else { return }
    working = "retry"
    defer { working = nil }
    if await adminRun(data, ok: "Dostarczenie ponowione", { try await client.retryAgentWebhookDelivery(hook.id, delivery: d.id) }) {
      tick += 1
    }
  }

  private func rotate() async {
    guard let client = data.admin else { return }
    working = "rotate"
    defer { working = nil }
    await adminRun(data) {
      let created = try await client.rotateAgentWebhookSecret(hook.id)
      hook = created.webhook
      secret = RevealedSecret(title: "Nowy sekret webhooka", secret: created.secret, note: "Stary sekret już nie działa. Zaktualizuj konfigurację odbiorcy. " + webhookSecretNote)
    }
  }

  private func remove() async {
    guard let client = data.admin else { return }
    working = "delete"
    defer { working = nil }
    if await adminRun(data, ok: "Webhook usunięty", { try await client.deleteAgentWebhook(hook.id) }) {
      onChange(nil)
      dismiss()
    }
  }
}

/// Nowy webhook albo edycja: adres, opis, powiadomienia agenta, zmiany (wszystkie, wybrane, bez), projekty,
/// własne zmiany agenta.
struct AgentAdminWebhookFormSheet: View {
  let agentId: String
  let hook: AgentWebhook?
  /// Po utworzeniu: webhook z sekretem; po edycji: zmieniony webhook.
  let onDone: (AgentWebhookCreated?, AgentWebhook?) -> Void
  @Environment(AppData.self) private var data
  @Environment(\.dismiss) private var dismiss
  @State private var form = AgentWebhookForm()
  @State private var working = false
  @State private var error: String?
  @State private var showErrors = false
  @State private var prepared = false

  var body: some View {
    NavigationStack {
      Form {
        Section {
          SwiftUI.Text("Agents Project wyśle POST z JSON na ten adres przy każdej pasującej zmianie, zwykle w ciągu kilku sekund.")
            .font(.footnote).foregroundStyle(APColor.sub)
          if let error { ErrorLine(message: error) }
        }
        Section {
          TextField("Adres URL *", text: $form.url, prompt: SwiftUI.Text("https://hermes.example.com/hooks/agents-project"))
            .font(.callout.monospaced())
            .keyboardType(.URL)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
          if showErrors, let e = AgentValidation.webhookURL(form.url) { ErrorLine(message: e) }
          if form.url.hasPrefix("http://") {
            SwiftUI.Text("Adres bez TLS (http://) zadziała tylko lokalnie, nie na produkcji.")
              .font(.footnote).padding(8).frame(maxWidth: .infinity, alignment: .leading)
              .background(APColor.amberbg, in: .rect(cornerRadius: 6))
          }
          TextField("Opis", text: $form.description, prompt: SwiftUI.Text("Np. który serwer albo proces odbiera zdarzenia"))
          if showErrors, let e = AgentValidation.webhookDescription(form.description) { ErrorLine(message: e) }
        } header: {
          SwiftUI.Text("1. Adres odbiorcy")
        } footer: {
          SwiftUI.Text("Na produkcji tylko https:// w sieci publicznej; adresy prywatne są blokowane.")
        }
        Section {
          ForEach(AgentWebhookEvents.notifications, id: \.0) { item in
            Toggle(item.1, isOn: membership(\.notifications, item.0))
          }
        } header: {
          SwiftUI.Text("2. Powiadomienia agenta")
        } footer: {
          SwiftUI.Text("To samo, co agent widzi w skrzynce: wysyłane od razu, z treścią powiadomienia. Agent dostaje tylko zmiany i powiadomienia w swoim zakresie.")
        }
        Section {
          Picker("Zmiany", selection: $form.feed) {
            ForEach(AgentWebhookFeed.allCases, id: \.self) { SwiftUI.Text($0.label).tag($0) }
          }
          .pickerStyle(.segmented)
          SwiftUI.Text(feedHint).font(.footnote).foregroundStyle(APColor.sub)
          if form.nothing { ErrorLine(message: "Wybierz co najmniej jeden typ zdarzenia albo powiadomienia.") }
          if form.feed == .some {
            ForEach(AgentWebhookEvents.feed, id: \.0) { item in
              Toggle(isOn: membership(\.types, item.0)) {
                VStack(alignment: .leading, spacing: 1) {
                  SwiftUI.Text(item.1)
                  SwiftUI.Text(item.0).font(.caption2.monospaced()).foregroundStyle(APColor.sub)
                }
              }
            }
            SwiftUI.Text("Wybrano \(form.types.count) z \(AgentWebhookEvents.feed.count)").font(.caption).foregroundStyle(APColor.sub)
          }
        } header: {
          SwiftUI.Text("3. Zmiany")
        }
        Section {
          ForEach(data.activeProjects) { p in
            Toggle(isOn: membership(\.projectKeys, p.key)) {
              HStack(spacing: 6) {
                SwiftUI.Text(p.key).font(.caption.monospaced()).foregroundStyle(APColor.sub)
                SwiftUI.Text(p.name)
              }
            }
          }
          Toggle(isOn: $form.includeOwn) {
            VStack(alignment: .leading, spacing: 2) {
              SwiftUI.Text("Wysyłaj też zmiany zrobione przez tego agenta")
              SwiftUI.Text("Zwykle niepotrzebne: agent wie, co sam zmienił. Uwaga na pętle, gdy reaguje na własne zdarzenia.")
                .font(.caption).foregroundStyle(APColor.sub)
            }
          }
        } header: {
          SwiftUI.Text("4. Filtry")
        } footer: {
          SwiftUI.Text("Bez zaznaczonych projektów: cały zakres agenta.")
        }
        if hook == nil {
          Section("Dostarczanie") {
            LabeledContent("Podpis", value: "HMAC-SHA256")
            LabeledContent("Limit czasu", value: "10 s na odpowiedź 2xx")
            LabeledContent("Ponowienia", value: "8 prób przez ok. 24 h")
            LabeledContent("Kolejność", value: "wg numeru zdarzenia")
          }
          .font(.subheadline)
        }
      }
      .navigationTitle(hook == nil ? "Nowy webhook" : "Edycja webhooka")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Anuluj") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button {
            Task { await submit() }
          } label: {
            if working { ProgressView() } else { SwiftUI.Text(hook == nil ? "Dodaj" : "Zapisz") }
          }
          .disabled(working || form.nothing)
          .accessibilityLabel(hook == nil ? "Dodaj webhook" : "Zapisz webhook")
        }
      }
      .onAppear {
        guard !prepared else { return }
        prepared = true
        if let hook { form = AgentWebhookForm(hook) }
      }
    }
    .interactiveDismissDisabled(working)
  }

  private var feedHint: String {
    switch form.feed {
    case .all:
      form.notifications.isEmpty ? "Także typy zdarzeń dodane w przyszłości." : "Każdy obecny typ zmiany w zakresie agenta."
    case .some: "Mniej ruchu, gdy agent reaguje tylko na część zmian."
    case .none: "Tylko powiadomienia agenta."
    }
  }

  private func membership(_ path: WritableKeyPath<AgentWebhookForm, Set<String>>, _ value: String) -> Binding<Bool> {
    Binding(
      get: { form[keyPath: path].contains(value) },
      set: { on in
        if on { form[keyPath: path].insert(value) } else { form[keyPath: path].remove(value) }
      })
  }

  private func submit() async {
    showErrors = true
    if let message = form.validationMessage {
      error = message
      return
    }
    guard let client = data.admin else { return }
    working = true
    defer { working = false }
    do {
      if let hook {
        let updated = try await client.updateAgentWebhook(hook.id, form.body(agentId: nil))
        data.confirm("Zapisano webhook")
        dismiss()
        onDone(nil, updated)
      } else {
        let created = try await client.createAgentWebhook(form.body(agentId: agentId))
        dismiss()
        onDone(created, created.webhook)
      }
    } catch {
      self.error = TaskEditor.message(error)
    }
  }
}

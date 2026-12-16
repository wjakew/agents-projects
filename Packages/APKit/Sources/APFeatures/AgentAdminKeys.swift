import APCore
import APDesign
import APNetworking
import SwiftUI

// Klucze API agenta (keys-tab.tsx, key-dialogs.tsx): aktywne klucze z ważnością, nowy klucz, rotacja z okresem
// przejściowym, dozwolone adresy IP, odwołanie, odwołanie wszystkich i historia zmian kluczy.

struct AgentAdminKeysView: View {
  let store: AgentAdminStore
  @Environment(AppData.self) private var data
  @State private var creating = false
  @State private var rotating: AgentAPIKey?
  @State private var editingIps: AgentAPIKey?
  @State private var revoking: AgentAPIKey?
  @State private var secret: RevealedSecret?
  /// Sekret pokazywany po zamknięciu okna klucza (jeden arkusz naraz).
  @State private var pendingSecret: RevealedSecret?
  @State private var history: [AgentAuditEntry]?

  var body: some View {
    Group {
      if let agent = store.agent { list(agent) } else { ProgressView() }
    }
    .navigationTitle("Klucze")
    .navigationBarTitleDisplayMode(.inline)
    .toolbar {
      ToolbarItem(placement: .primaryAction) {
        Button("Nowy klucz", systemImage: "plus") { creating = true }
      }
    }
    .task(id: store.revision) {
      if let page = try? await data.admin?.agentAudit(store.id, limit: 30) {
        history = page.items.filter(\.isKeyChange)
      } else if history == nil {
        history = []
      }
    }
    .sheet(isPresented: $creating, onDismiss: showPending) {
      if let agent = store.agent {
        AgentAdminNewKeySheet(agent: agent) { created in
          pendingSecret = RevealedSecret(
            title: "Klucz API wygenerowany", secret: created.secret,
            note: "Klucz widać tylko teraz. W bazie zostaje tylko jego skrót. Zapisz go w sekretach agenta (np. jako AGENTS_PROJECT_KEY), nigdy w repozytorium.")
          Task { await store.refresh(data) }
        }
      }
    }
    .sheet(item: $rotating, onDismiss: showPending) { key in
      AgentAdminRotateKeySheet(agentId: store.id, key: key) { created, oldEnds in
        pendingSecret = RevealedSecret(
          title: "Nowy klucz wygenerowany", secret: created.secret,
          note: "Podmień klucz w konfiguracji agenta, zanim stary przestanie działać. Stary klucz \(oldEnds). Klucz widać tylko teraz.")
        Task { await store.refresh(data) }
      }
    }
    .sheet(item: $editingIps) { key in
      AgentAdminIpSheet(agentId: store.id, key: key) { store.apply($0) }
    }
    .sheet(item: $secret) { s in SecretOnceSheet(title: s.title, secret: s.secret, note: s.note) }
    .confirmationDialog(
      "Odwołać klucz \(revoking?.prefix ?? "")…?",
      isPresented: Binding(get: { revoking != nil }, set: { if !$0 { revoking = nil } }),
      titleVisibility: .visible, presenting: revoking
    ) { key in
      Button("Odwołaj klucz", role: .destructive) { Task { await revoke(key) } }
    } message: { key in
      SwiftUI.Text(revokeMessage(key))
    }
  }

  private func list(_ a: AgentDetail) -> some View {
    let active = a.activeKeys
    let inactive = a.keys.filter { $0.status != .active }
    return List {
      Section {
        if active.isEmpty {
          ContentUnavailableView {
            Label("Brak aktywnych kluczy", systemImage: "key")
          } description: {
            SwiftUI.Text("Bez klucza agent nie połączy się z API.")
          } actions: {
            Button("Nowy klucz") { creating = true }.buttonStyle(.glassProminent)
          }
        }
      } header: {
        SwiftUI.Text("Aktywne klucze · \(active.count)")
      }
      ForEach(active) { k in
        Section { keyCard(k) }
      }
      if !inactive.isEmpty {
        Section {
          DisclosureGroup("Nieaktywne klucze · \(inactive.count)") {
            ForEach(inactive) { k in
              HStack(spacing: 8) {
                SwiftUI.Text("\(k.prefix)…").font(.caption.monospaced())
                VStack(alignment: .leading, spacing: 2) {
                  SwiftUI.Text(k.displayName).font(.subheadline).adaptiveLineLimit(1)
                  SwiftUI.Text(k.revokedAt.map { "odwołany \(AgentDay.text($0))" } ?? "wygasł \(AgentDay.text(k.expiresAt))")
                    .font(.caption).foregroundStyle(APColor.sub)
                }
                Spacer()
                AgentKeyStatusLozenge(status: k.status)
              }
            }
          }
        }
      }
      Section {
        if let history {
          if history.isEmpty { SwiftUI.Text("Brak zmian kluczy.").font(.subheadline).foregroundStyle(APColor.sub) }
          ForEach(history.prefix(12)) { e in AgentAuditRow(entry: e) }
        } else {
          ProgressView().frame(maxWidth: .infinity)
        }
      } header: {
        SwiftUI.Text("Historia kluczy")
      } footer: {
        SwiftUI.Text("Klucze zapisujemy tylko jako skrót: pełny klucz widać raz, przy utworzeniu albo rotacji.")
      }
      Section {
        AgentAdminRevokeAllButton(store: store)
      }
    }
    .listStyle(.insetGrouped)
    .refreshable { await store.refresh(data) }
  }

  private func keyCard(_ k: AgentAPIKey) -> some View {
    let soon = k.expiringSoon()
    return VStack(alignment: .leading, spacing: 10) {
      HStack(spacing: 8) {
        SwiftUI.Text("\(k.prefix)…").font(.subheadline.monospaced().weight(.semibold))
        SwiftUI.Text(k.displayName).font(.subheadline.weight(.medium)).adaptiveLineLimit(1)
        Spacer()
        if soon { Lozenge("Wkrótce wygasa", tone: .amber) } else { AgentKeyStatusLozenge(status: k.status) }
      }
      Grid(alignment: .leading, horizontalSpacing: 16, verticalSpacing: 4) {
        GridRow {
          SwiftUI.Text("Utworzony").foregroundStyle(APColor.sub)
          SwiftUI.Text(AgentDay.text(k.createdAt) + (k.rotatedFromId != nil ? " · po rotacji" : ""))
        }
        GridRow {
          SwiftUI.Text("Ostatnie użycie").foregroundStyle(APColor.sub)
          SwiftUI.Text(AdminDate.relative(k.lastUsedAt))
        }
        GridRow {
          SwiftUI.Text("Adresy IP").foregroundStyle(APColor.sub)
          SwiftUI.Text(k.allowedIps.isEmpty ? "dowolne" : k.allowedIps.joined(separator: ", "))
            .font(k.allowedIps.isEmpty ? .footnote : .caption.monospaced())
            .adaptiveLineLimit(2)
        }
      }
      .font(.footnote)
      expiry(k, soon: soon)
      HStack(spacing: 8) {
        if soon {
          Button("Rotacja") { rotating = k }.buttonStyle(.glassProminent)
        } else {
          Button("Rotacja") { rotating = k }.buttonStyle(.glass)
        }
        Button("Adresy IP") { editingIps = k }.buttonStyle(.glass)
        Spacer()
        Button("Odwołaj", role: .destructive) { revoking = k }.buttonStyle(.borderless)
      }
      .font(.subheadline)
    }
    .padding(.vertical, 4)
    .listRowBackground(soon ? APColor.amberbg.opacity(0.35) : nil)
  }

  @ViewBuilder private func expiry(_ k: AgentAPIKey, soon: Bool) -> some View {
    if let expiresAt = k.expiresAt {
      let total = max(expiresAt.timeIntervalSince(k.createdAt), 86_400)
      let used = min(1, max(0, Date().timeIntervalSince(k.createdAt) / total))
      let d = k.daysLeft() ?? 0
      VStack(alignment: .leading, spacing: 4) {
        ProgressView(value: used).tint(soon ? APColor.amber : APColor.viz1)
        SwiftUI.Text("Wygasa \(AgentDay.text(expiresAt)) · \(d <= 0 ? "dziś" : "zostało \(Text.plural(d, ("dzień", "dni", "dni")))")")
          .font(.caption.weight(soon ? .medium : .regular))
          .foregroundStyle(soon ? APColor.amber : APColor.sub)
      }
    } else {
      SwiftUI.Text("Bezterminowy: zalecamy ustawić ważność przy rotacji.").font(.caption).foregroundStyle(APColor.sub)
    }
  }

  private func showPending() {
    secret = pendingSecret
    pendingSecret = nil
  }

  private func revokeMessage(_ k: AgentAPIKey) -> String {
    var text = "Klucz przestanie działać od razu. Agent używający go dostanie 401. Tego nie da się cofnąć.\n\n"
    text += "Nazwa: \(k.displayName)\nUtworzony: \(AgentDay.text(k.createdAt))\nOstatnio użyty: \(AdminDate.relative(k.lastUsedAt))\n"
    text += "Adresy IP: \(k.allowedIps.isEmpty ? "dowolne" : k.allowedIps.joined(separator: ", "))"
    if let used = k.lastUsedAt, Date().timeIntervalSince(used) < 86_400 {
      text += "\n\nKlucz był używany w ciągu ostatniej doby. Jeśli agent nadal działa, rozważ rotację z okresem przejściowym."
    }
    return text
  }

  private func revoke(_ k: AgentAPIKey) async {
    guard let client = data.admin else { return }
    if await adminRun(data, ok: "Klucz odwołany", { try await client.revokeAgentKey(store.id, key: k.id) }) {
      await store.refresh(data)
    }
  }
}

/// Wiersz dziennika zmian konfiguracji: opis, kiedy i kto.
struct AgentAuditRow: View {
  let entry: AgentAuditEntry

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      SwiftUI.Text(entry.summary).font(.subheadline)
      SwiftUI.Text(AdminDate.relative(entry.at) + (entry.actor.map { " · \($0.name)" } ?? ""))
        .font(.caption).foregroundStyle(APColor.sub)
    }
    .accessibilityElement(children: .combine)
  }
}

/// Odwołanie wszystkich aktywnych kluczy (Strefa ryzyka w Ustawieniach, też pod listą kluczy).
struct AgentAdminRevokeAllButton: View {
  let store: AgentAdminStore
  @Environment(AppData.self) private var data
  @State private var confirming = false
  @State private var working = false

  var body: some View {
    let active = store.agent?.activeKeys ?? []
    VStack(alignment: .leading, spacing: 6) {
      SwiftUI.Text("Odwołaj wszystkie klucze").font(.subheadline.weight(.medium))
      SwiftUI.Text(
        active.isEmpty
          ? "Agent nie ma aktywnych kluczy."
          : "Aktywne klucze (\(active.count)) przestaną działać od razu i nie da się ich przywrócić. Agent połączy się dopiero z nowym kluczem."
      )
      .font(.footnote).foregroundStyle(APColor.sub)
      Button(role: .destructive) {
        confirming = true
      } label: {
        HStack {
          if working { ProgressView() }
          SwiftUI.Text("Odwołaj wszystkie")
        }
      }
      .buttonStyle(.glass)
      .disabled(active.isEmpty || working)
    }
    .confirmationDialog(
      "Odwołać wszystkie klucze agenta \(store.agent?.name ?? "")?", isPresented: $confirming, titleVisibility: .visible
    ) {
      Button("Odwołaj \(Text.plural(active.count, ("klucz", "klucze", "kluczy")))", role: .destructive) {
        Task { await revokeAll() }
      }
    } message: {
      SwiftUI.Text(
        "Klucze przestaną działać od razu. Agent nie połączy się, dopóki nie dostanie nowego klucza. Tego nie da się cofnąć.\n\n"
          + active.map { "\($0.prefix)… \($0.name)" }.joined(separator: "\n"))
    }
  }

  private func revokeAll() async {
    guard let client = data.admin else { return }
    working = true
    defer { working = false }
    var revoked = 0
    let ok = await adminRun(data) { revoked = try await client.revokeAllAgentKeys(store.id) }
    if ok {
      data.confirm("Odwołano \(Text.plural(revoked, ("klucz", "klucze", "kluczy")))")
      await store.refresh(data)
    }
  }
}

// MARK: Okna kluczy

/// Dodatkowy klucz agenta, np. dla drugiego serwera albo środowiska testowego.
struct AgentAdminNewKeySheet: View {
  let agent: AgentDetail
  let onCreated: (AgentKeyCreated) -> Void
  @Environment(AppData.self) private var data
  @Environment(\.dismiss) private var dismiss
  @State private var name = ""
  @State private var expiry = AgentKeyExpiry.days90
  @State private var working = false
  @State private var error: String?

  var body: some View {
    NavigationStack {
      Form {
        Section {
          SwiftUI.Text("Dodatkowy klucz agenta \(agent.name), np. dla drugiego serwera albo środowiska testowego.")
            .font(.footnote).foregroundStyle(APColor.sub)
          if let error { ErrorLine(message: error) }
        }
        Section {
          TextField("Nazwa", text: $name, prompt: SwiftUI.Text("np. produkcja")).autocorrectionDisabled()
        } footer: {
          SwiftUI.Text("Żeby odróżnić klucze, np. serwer albo środowisko.")
        }
        Section {
          AgentExpiryPicker(title: "Ważność", value: $expiry)
        } footer: {
          SwiftUI.Text("Na 7 dni przed wygaśnięciem właściciel agenta dostanie e-mail.")
        }
        Section("Klucz dziedziczy z agenta") {
          LabeledContent("Uprawnienia", value: agent.permissions.summary)
          LabeledContent("Zakres", value: agent.scope.summary)
          LabeledContent("Tryb", value: agent.mode == .draft ? "Draft" : "Pełny")
        }
        .font(.subheadline)
      }
      .navigationTitle("Nowy klucz API")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Anuluj") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button {
            Task { await submit() }
          } label: {
            if working { ProgressView() } else { SwiftUI.Text("Wygeneruj") }
          }
          .disabled(working)
          .accessibilityLabel("Wygeneruj klucz")
        }
      }
    }
  }

  private func submit() async {
    if let e = AgentValidation.keyName(name) {
      error = e
      return
    }
    guard let client = data.admin else { return }
    working = true
    defer { working = false }
    do {
      let created = try await client.createAgentKey(agent.id, name: name, expiry: expiry)
      dismiss()
      onCreated(created)
    } catch {
      self.error = TaskEditor.message(error)
    }
  }
}

/// Rotacja: nowy klucz z tą samą nazwą i listą IP; stary działa jeszcze przez okres przejściowy.
struct AgentAdminRotateKeySheet: View {
  let agentId: String
  let key: AgentAPIKey
  /// Nowy klucz i opis, do kiedy działa stary.
  let onRotated: (AgentKeyCreated, String) -> Void
  @Environment(AppData.self) private var data
  @Environment(\.dismiss) private var dismiss
  @State private var grace = 24
  @State private var expiry = AgentKeyExpiry.days90
  @State private var working = false
  @State private var error: String?

  private static let graces: [(Int, String, String)] = [
    (1, "1 godzina", "Gdy podmienisz klucz od razu."),
    (24, "24 godziny", "Zalecane: czas na wdrożenie konfiguracji."),
    (168, "7 dni", "Dla agentów aktualizowanych rzadko."),
    (0, "Od razu", "Stary klucz przestanie działać natychmiast."),
  ]

  var body: some View {
    let oldEnds = grace > 0 ? AdminDate.full(Date().addingTimeInterval(TimeInterval(grace) * 3600)) : "od razu"
    NavigationStack {
      Form {
        Section {
          SwiftUI.Text("Nowy klucz dostanie nazwę „\(key.displayName)” i tę samą listę adresów IP. Przez okres przejściowy działają oba.")
            .font(.footnote).foregroundStyle(APColor.sub)
          if let error { ErrorLine(message: error) }
        }
        Section {
          ForEach(Self.graces, id: \.0) { g in
            Button {
              grace = g.0
            } label: {
              HStack(alignment: .top, spacing: 10) {
                Image(systemName: grace == g.0 ? "largecircle.fill.circle" : "circle")
                  .foregroundStyle(grace == g.0 ? APColor.blue : APColor.sub)
                VStack(alignment: .leading, spacing: 2) {
                  SwiftUI.Text(g.1).font(.subheadline.weight(.semibold)).foregroundStyle(APColor.ink)
                  SwiftUI.Text(g.2).font(.footnote).foregroundStyle(APColor.sub)
                }
              }
              .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(grace == g.0 ? .isSelected : [])
          }
        } header: {
          SwiftUI.Text("Okres przejściowy")
        } footer: {
          SwiftUI.Text("Jak długo stary klucz ma jeszcze działać.")
        }
        Section("Nowy klucz") {
          AgentExpiryPicker(title: "Ważność nowego klucza", value: $expiry)
        }
        Section("Co się stanie") {
          step(APColor.blue, "Teraz:", "powstaje nowy klucz, ważny \(expiry.until()).")
          step(APColor.amber, "Okres przejściowy:", grace > 0 ? "oba klucze działają do \(oldEnds)." : "brak, stary klucz od razu dostaje 401.")
          step(APColor.red, "Potem:", "stary klucz \(key.prefix)… jest odwołany; agent używający go dostaje 401.")
          if let used = key.lastUsedAt {
            SwiftUI.Text("Stary klucz był ostatnio użyty \(AdminDate.relative(used)).").font(.caption).foregroundStyle(APColor.sub)
          }
        }
      }
      .navigationTitle("Rotacja klucza \(key.prefix)…")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Anuluj") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button {
            Task { await submit(oldEnds: oldEnds) }
          } label: {
            if working { ProgressView() } else { SwiftUI.Text("Zrotuj") }
          }
          .disabled(working)
          .accessibilityLabel("Zrotuj klucz")
        }
      }
    }
  }

  private func step(_ color: Color, _ title: String, _ text: String) -> some View {
    HStack(alignment: .firstTextBaseline, spacing: 8) {
      Circle().fill(color).frame(width: 8, height: 8)
      SwiftUI.Text("\(SwiftUI.Text(title).fontWeight(.medium)) \(text)").font(.subheadline)
    }
  }

  private func submit(oldEnds: String) async {
    guard let client = data.admin else { return }
    working = true
    defer { working = false }
    do {
      let created = try await client.rotateAgentKey(agentId, key: key.id, graceHours: grace, expiry: expiry)
      dismiss()
      onRotated(created, grace > 0 ? "działa do \(oldEnds)" : "już nie działa")
    } catch {
      self.error = TaskEditor.message(error)
    }
  }
}

/// Lista dozwolonych adresów: po jednym IP albo zakresie CIDR w wierszu, pusta = dowolny adres.
struct AgentAdminIpSheet: View {
  let agentId: String
  let key: AgentAPIKey
  let onSaved: (AgentDetail) -> Void
  @Environment(AppData.self) private var data
  @Environment(\.dismiss) private var dismiss
  @State private var text = ""
  @State private var working = false
  @State private var error: String?

  var body: some View {
    let entries = AgentValidation.ipEntries(text)
    let invalid = entries.filter { !AgentValidation.isIP($0) }
    NavigationStack {
      Form {
        Section {
          SwiftUI.Text("Klucz zadziała tylko z podanych adresów. Żądania z innych dostaną 403 i trafią do błędów agenta.")
            .font(.footnote).foregroundStyle(APColor.sub)
          if let error { ErrorLine(message: error) }
        }
        Section {
          TextEditor(text: $text)
            .font(.callout.monospaced())
            .frame(minHeight: 140)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .keyboardType(.numbersAndPunctuation)
            .accessibilityLabel("Adresy i zakresy")
        } header: {
          SwiftUI.Text("Adresy i zakresy")
        } footer: {
          SwiftUI.Text("Po jednym w wierszu: pojedynczy adres (203.0.113.7) albo zakres CIDR (10.20.0.0/16). IPv6 też.")
        }
        Section {
          if entries.isEmpty {
            SwiftUI.Text("Pusta lista: klucz działa z każdego adresu.").font(.footnote)
          }
          ForEach(Array(entries.enumerated()), id: \.offset) { _, e in
            let ok = AgentValidation.isIP(e)
            HStack {
              Image(systemName: ok ? "checkmark" : "exclamationmark.triangle")
                .foregroundStyle(ok ? APColor.green : APColor.red)
              SwiftUI.Text(e).font(.caption.monospaced()).foregroundStyle(ok ? APColor.ink : APColor.red)
              Spacer()
              if e.contains("/") { SwiftUI.Text("zakres").font(.caption2).foregroundStyle(APColor.sub) }
            }
          }
          if !invalid.isEmpty { ErrorLine(message: AgentValidation.ipMessage) }
        } header: {
          SwiftUI.Text("Po zapisaniu")
        } footer: {
          SwiftUI.Text(
            (invalid.isEmpty
              ? Text.plural(entries.count, ("wpis", "wpisy", "wpisów"))
              : "Do poprawy: \(Text.plural(invalid.count, ("wpis", "wpisy", "wpisów")))")
              + (key.allowedIps.isEmpty ? "" : ". Obecnie zapisane: \(Text.plural(key.allowedIps.count, ("wpis", "wpisy", "wpisów"))).")
          )
        }
        Section {
          NoticeBox(message: "Za proxy albo NAT agent wychodzi adresem bramy, nie serwera. Sprawdź adres w „Ostatnich błędach” agenta po pierwszym odrzuconym żądaniu.")
        }
        .listRowInsets(EdgeInsets())
        .listRowBackground(Color.clear)
      }
      .navigationTitle("Dozwolone adresy IP: \(key.prefix)…")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Anuluj") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button {
            Task { await save(entries) }
          } label: {
            if working { ProgressView() } else { SwiftUI.Text("Zapisz") }
          }
          .disabled(working || !invalid.isEmpty)
          .accessibilityLabel("Zapisz listę")
        }
      }
      .onAppear { text = key.allowedIps.joined(separator: "\n") }
    }
  }

  private func save(_ entries: [String]) async {
    guard let client = data.admin else { return }
    if entries.count > 50 {
      error = "Najwyżej 50 adresów"
      return
    }
    working = true
    defer { working = false }
    do {
      let agent = try await client.updateAgentKey(agentId, key: key.id, allowedIps: entries)
      onSaved(agent)
      data.confirm("Zapisano adresy IP klucza")
      dismiss()
    } catch {
      self.error = APIProblem.from(error)?.errors?.first { $0.path.hasPrefix("allowedIps") }?.message ?? TaskEditor.message(error)
    }
  }
}

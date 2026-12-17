import APCore
import APDesign
import APNetworking
import SwiftUI

// Agenci i klucze API (faza I7, apps/web/app/(app)/admin/agents): lista z kafelkami, sprawami do uwagi,
// wyszukiwaniem i filtrem, nowy agent z kreatorem połączenia, szczegóły agenta z sekcjami jak zakładki webu.

/// Filtr listy agentów.
enum AgentAdminFilter: String, CaseIterable {
  case all, attention, active, suspended, draft

  var title: String {
    switch self {
    case .all: "Wszyscy"
    case .attention: "Wymaga uwagi"
    case .active: "Aktywni"
    case .suspended: "Wstrzymani"
    case .draft: "Tryb draft"
    }
  }

  func matches(_ a: AgentDetail) -> Bool {
    switch self {
    case .all: true
    case .attention: !a.issues().isEmpty
    case .active: a.status == .active
    case .suspended: a.suspended
    case .draft: a.mode == .draft
    }
  }
}

struct AgentsAdminView: View {
  @Environment(AppData.self) private var data
  @Environment(\.dynamicTypeSize) private var typeSize
  @State private var state: Loadable<[AgentDetail]> = .loading
  @State private var query = ""
  @State private var filter = AgentAdminFilter.all
  @State private var creating = false
  @State private var connect: AgentAdminConnectTarget?
  /// Kreator po utworzeniu agenta: otwierany dopiero po zamknięciu formularza (jeden arkusz naraz).
  @State private var pendingConnect: AgentAdminConnectTarget?

  var body: some View {
    LoadableView(state: state, reload: load) { agents in list(agents) }
      .navigationTitle("Agenci i klucze API")
      .toolbar {
        ToolbarItem(placement: .primaryAction) {
          // Inna ikona niż „+” nowego zadania obok: w kolumnie listy na iPadzie stoją w jednym pasku.
          Button("Nowy agent", systemImage: "person.badge.plus") { creating = true }
        }
      }
      .task {
        // Jak w webie: lista odświeża się co minutę.
        while !Task.isCancelled {
          await load()
          try? await Task.sleep(for: .seconds(60))
        }
      }
      .sheet(isPresented: $creating, onDismiss: {
        connect = pendingConnect
        pendingConnect = nil
      }) {
        AgentAdminCreateSheet { created in
          if case .loaded(var list) = state {
            list.insert(created.agent, at: 0)
            state = .loaded(list)
          }
          pendingConnect = AgentAdminConnectTarget(agent: created.agent, secret: created.secret)
        }
      }
      .sheet(item: $connect) { target in
        AgentAdminConnectSheet(agent: target.agent, initialSecret: target.secret) { updated in
          if case .loaded(var list) = state, let i = list.firstIndex(where: { $0.id == updated.id }) {
            list[i] = updated
            state = .loaded(list)
          }
        }
      }
  }

  @ViewBuilder private func list(_ all: [AgentDetail]) -> some View {
    let needle = query.trimmingCharacters(in: .whitespaces).lowercased()
    let rows = all.filter { a in
      filter.matches(a)
        && (needle.isEmpty || a.name.lowercased().contains(needle) || a.description.lowercased().contains(needle)
          || (a.owner?.name.lowercased().contains(needle) ?? false))
    }
    let attention = all.flatMap { a in a.issues().map { (agent: a, issue: $0) } }
    List {
      if all.isEmpty {
        Section {
          ContentUnavailableView {
            Label { SwiftUI.Text("Nie ma jeszcze agentów") } icon: { Icon(.bot, size: 40).foregroundStyle(APColor.sub) }
          } description: {
            SwiftUI.Text("Utwórz pierwszego, np. Hermesa. Kreator poprowadzi przez klucz API i test połączenia.")
          } actions: {
            Button("Nowy agent") { creating = true }.buttonStyle(.glassProminent)
          }
          SwiftUI.Text("Agent to tożsamość z własnymi uprawnieniami i zakresem projektów. Klucze API dziedziczą uprawnienia agenta; każdą zmianę zrobioną kluczem widać w Aktywności z plakietką agenta.")
            .font(.footnote).foregroundStyle(APColor.sub)
        }
      } else {
        // Przy największym tekście kafelki zajmują kilka ekranów, więc idą pod listę agentów.
        if !typeSize.isAccessibilitySize {
          Section { tiles(all) }
            .listRowInsets(EdgeInsets())
            .listRowBackground(Color.clear)
        }
        if !attention.isEmpty {
          Section {
            ForEach(Array(attention.prefix(6).enumerated()), id: \.offset) { _, item in
              NavigationLink(value: Route.adminAgent(item.agent.id)) {
                Label {
                  VStack(alignment: .leading, spacing: 2) {
                    SwiftUI.Text(item.agent.name).font(.subheadline.weight(.semibold))
                    SwiftUI.Text(item.issue.text).font(.footnote)
                  }
                } icon: {
                  Image(systemName: item.issue.symbol).foregroundStyle(item.issue.tone.agentAdminColor)
                }
              }
            }
          } header: {
            SwiftUI.Text("Wymaga uwagi · \(attention.count)")
          }
          .listRowBackground(APColor.amberbg.opacity(0.5))
        }
        Section {
          // Zawijane, nie przewijane w bok: w wąskiej kolumnie na iPadzie i przy dużym tekście widać wszystkie.
          FlowLayout(spacing: 8) {
              ForEach(AgentAdminFilter.allCases, id: \.self) { f in
                Button {
                  filter = f
                } label: {
                  SwiftUI.Text("\(f.title) \(all.filter(f.matches).count)")
                    .font(.subheadline)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 7)
                    .foregroundStyle(filter == f ? APColor.blue : APColor.ink)
                    .background(filter == f ? APColor.bluebg : APColor.soft, in: .capsule)
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(filter == f ? .isSelected : [])
              }
          }
          .padding(.horizontal, 16)
          .frame(maxWidth: .infinity, alignment: .leading)
          .listRowInsets(EdgeInsets())
          .listRowBackground(Color.clear)
        }
        Section {
          if rows.isEmpty {
            SwiftUI.Text("Brak agentów dla tych filtrów.").foregroundStyle(APColor.sub)
          }
          ForEach(rows) { a in
            NavigationLink(value: Route.adminAgent(a.id)) { AgentAdminRow(agent: a) }
              .splitSelected(.adminAgent(a.id))
          }
        }
        if typeSize.isAccessibilitySize {
          Section { tiles(all) }
            .listRowInsets(EdgeInsets())
            .listRowBackground(Color.clear)
        }
      }
    }
    .listStyle(.insetGrouped)
    .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Szukaj agenta, opisu, właściciela")
    .refreshable { await load() }
  }

  private func tiles(_ all: [AgentDetail]) -> some View {
    let calls = all.reduce(0) { $0 + $1.calls24h }
    let errors = all.reduce(0) { $0 + $1.errors24h }
    let active = all.filter { $0.status == .active }.count
    let connected = all.filter { $0.status == .active && $0.lastSeenAt != nil }.count
    return AgentAdminTiles(tiles: [
      AgentAdminTile(label: "Agenci aktywni", value: "\(active) / \(all.count)", sub: "połączeni: \(connected)"),
      AgentAdminTile(label: "Wywołania · 24 h", value: AgentAdminFormat.n(calls)),
      AgentAdminTile(
        label: "Błędy · 24 h", value: AgentAdminFormat.n(errors),
        sub: calls > 0 ? "\(AgentAdminFormat.pct(errors, calls)) wywołań" : nil),
      AgentAdminTile(label: "Zmiany danych · 24 h", value: AgentAdminFormat.n(all.reduce(0) { $0 + $1.changes24h })),
    ])
  }

  private func load() async {
    guard let client = data.admin else {
      state = .failed("Panel agentów wymaga połączenia z serwerem.")
      return
    }
    do {
      state = .loaded(try await client.agents())
    } catch where error.isCancellation {
      return
    } catch {
      if state.value == nil { state = .failed(TaskEditor.message(error)) } else { data.banner = TaskEditor.message(error) }
    }
  }
}

/// Wiersz agenta: awatar, nazwa, stan, dostęp, wywołania z 7 dni, klucze i ostatnia aktywność.
struct AgentAdminRow: View {
  let agent: AgentDetail

  var body: some View {
    let active = agent.activeKeys.count
    HStack(alignment: .top, spacing: 10) {
      Avatar(agentNamed: agent.name, size: 32)
      VStack(alignment: .leading, spacing: 4) {
        // W wąskiej kolumnie (iPad) stan pod nazwą zamiast ucinania obu.
        ViewThatFits(in: .horizontal) {
          HStack(spacing: 6) {
            SwiftUI.Text(agent.name).font(.subheadline.weight(.semibold)).lineLimit(1)
            Spacer(minLength: 4)
            AgentStateLozenge(agent: agent).fixedSize()
          }
          VStack(alignment: .leading, spacing: 4) {
            SwiftUI.Text(agent.name).font(.subheadline.weight(.semibold)).adaptiveLineLimit(2)
            AgentStateLozenge(agent: agent).fixedSize()
          }
        }
        SwiftUI.Text(agent.description.isEmpty ? (agent.owner.map { "Właściciel: \($0.name)" } ?? "Bez opisu") : agent.description)
          .font(.caption).foregroundStyle(APColor.sub).adaptiveLineLimit(1)
        SwiftUI.Text(agent.permissions.summary).font(.caption).adaptiveLineLimit(2)
        SwiftUI.Text(agent.scope.summary + (agent.mode == .draft ? " · tryb draft" : ""))
          .font(.caption).foregroundStyle(APColor.sub).adaptiveLineLimit(1)
        HStack(spacing: 10) {
          AgentSparkline(data: agent.calls7d)
          if agent.errors24h > 0 {
            SwiftUI.Text("\(agent.errors24h) \(agent.errors24h == 1 ? "błąd" : "błędów") w 24 h")
              .font(.caption).foregroundStyle(APColor.red)
          }
          Spacer(minLength: 0)
        }
        SwiftUI.Text(
          "Zmiany 24 h: \(agent.changes24h) · \(active) \(active == 1 ? "aktywny klucz" : "aktywne klucze") · \(agent.lastSeenAt.map { "aktywny \(AdminDate.relative($0))" } ?? "nigdy aktywny")"
        )
        .font(.caption).foregroundStyle(APColor.sub).adaptiveLineLimit(2)
      }
    }
    .padding(.vertical, 2)
  }
}

// MARK: Szczegóły agenta

/// Agent bieżącego ekranu, wspólny dla sekcji (nagłówek, Dostęp, Klucze, Webhooki, Ustawienia…).
@MainActor @Observable
final class AgentAdminStore {
  let id: String
  var state: Loadable<AgentDetail> = .loading
  /// Rośnie po każdej zmianie konfiguracji (sekcje odświeżają dziennik i podgląd uprawnień).
  private(set) var revision = 0

  init(id: String) { self.id = id }

  var agent: AgentDetail? { state.value }

  func load(_ data: AppData) async {
    guard let client = data.admin else {
      state = .failed("Panel agentów wymaga połączenia z serwerem.")
      return
    }
    do {
      state = .loaded(try await client.agent(id))
    } catch where error.isCancellation {
      return
    } catch {
      if agent == nil { state = .failed(TaskEditor.message(error)) } else { data.banner = TaskEditor.message(error) }
    }
  }

  func apply(_ agent: AgentDetail) {
    state = .loaded(agent)
    revision += 1
  }

  /// Po zmianie bez nowego agenta w odpowiedzi (klucze, webhooki): pobiera go od nowa.
  func refresh(_ data: AppData) async {
    await load(data)
    revision += 1
  }
}

/// Sekcje agenta (zakładki webu).
enum AgentAdminSection: String, Hashable, Identifiable, CaseIterable {
  case activity, usage, access, keys, webhooks, settings

  var id: String { rawValue }
  var title: String {
    switch self {
    case .activity: "Aktywność"
    case .usage: "Użycie API"
    case .access: "Dostęp"
    case .keys: "Klucze"
    case .webhooks: "Webhooki"
    case .settings: "Ustawienia"
    }
  }
  var symbol: String {
    switch self {
    case .activity: "waveform.path.ecg"
    case .usage: "chart.bar"
    case .access: "checkmark.shield"
    case .keys: "key"
    case .webhooks: "arrow.triangle.branch"
    case .settings: "gearshape"
    }
  }
}

/// Wynik utworzenia agenta albo klucza do kreatora połączenia.
struct AgentAdminConnectTarget: Identifiable {
  let id = UUID()
  let agent: AgentDetail
  var secret: String?
}

struct AgentAdminView: View {
  let id: String
  @Environment(AppData.self) private var data
  @State private var store: AgentAdminStore
  @State private var section: AgentAdminSection?
  @State private var connect: AgentAdminConnectTarget?
  @State private var suspending = false
  @State private var usage: AgentUsage?
  @State private var recent: [ChangeEvent]?

  init(id: String) {
    self.id = id
    _store = State(initialValue: AgentAdminStore(id: id))
  }

  var body: some View {
    LoadableView(state: store.state, reload: { await store.load(data) }) { agent in overview(agent) }
      .navigationTitle(store.agent?.name ?? "Agent")
      .navigationBarTitleDisplayMode(.inline)
      .task { await store.load(data) }
      .task(id: store.revision) { await loadExtras() }
      .navigationDestination(item: $section) { s in destination(s) }
      .sheet(item: $connect) { target in
        AgentAdminConnectSheet(agent: target.agent, initialSecret: target.secret) { store.apply($0) }
      }
  }

  @ViewBuilder func destination(_ s: AgentAdminSection) -> some View {
    switch s {
    case .activity: AgentAdminActivityView(store: store)
    case .usage: AgentAdminUsageView(store: store)
    case .access: AgentAdminAccessView(store: store)
    case .keys: AgentAdminKeysView(store: store)
    case .webhooks: AgentAdminWebhooksView(store: store)
    case .settings: AgentAdminSettingsView(store: store)
    }
  }

  private func overview(_ a: AgentDetail) -> some View {
    List {
      Section { header(a) }
      if a.suspended {
        Section {
          NoticeBox(message: "Agent jest wstrzymany: wszystkie jego klucze dostają odpowiedź 401.", systemImage: "lock", tint: APColor.amber)
        }
        .listRowInsets(EdgeInsets())
        .listRowBackground(Color.clear)
      }
      Section {
        AgentAdminTiles(tiles: [
          AgentAdminTile(label: "Wywołania · 24 h", value: AgentAdminFormat.n(a.calls24h)),
          AgentAdminTile(
            label: "Błędy · 24 h", value: AgentAdminFormat.n(a.errors24h),
            sub: a.calls24h > 0 ? "\(AgentAdminFormat.pct(a.errors24h, a.calls24h)) wywołań" : nil),
          AgentAdminTile(label: "Zmiany danych · 24 h", value: AgentAdminFormat.n(a.changes24h)),
          AgentAdminTile(
            label: "Propozycje", value: AgentAdminFormat.n(a.pendingProposals),
            sub: a.pendingProposals > 0 ? "czekają na decyzję" : a.mode == .draft ? "brak oczekujących" : "tryb pełny"),
          AgentAdminTile(label: "Artefakty", value: AgentAdminFormat.n(a.artifacts)),
        ])
      }
      .listRowInsets(EdgeInsets())
      .listRowBackground(Color.clear)
      Section {
        ForEach(AgentAdminSection.allCases) { s in
          Button {
            section = s
          } label: {
            HStack {
              Label(s.title, systemImage: s.symbol).foregroundStyle(APColor.ink)
              Spacer()
              if let n = count(s, a), n > 0 {
                SwiftUI.Text("\(n)").font(.caption.monospacedDigit()).foregroundStyle(APColor.sub)
              }
              Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(APColor.sub)
            }
            .contentShape(.rect)
          }
          .buttonStyle(.plain)
        }
      }
      Section("Stan agenta") {
        let issues = a.issues()
        if issues.isEmpty {
          Label("Wszystko działa: klucze ważne, webhooki dostarczane.", systemImage: "checkmark.circle")
            .font(.subheadline)
            .foregroundStyle(APColor.green)
        }
        ForEach(issues) { issue in
          VStack(alignment: .leading, spacing: 4) {
            Label {
              SwiftUI.Text(issue.text).font(.subheadline).foregroundStyle(APColor.ink)
            } icon: {
              Image(systemName: issue.symbol).foregroundStyle(issue.tone.agentAdminColor)
            }
            issueAction(issue, a)
          }
        }
      }
      Section {
        if let usage {
          AgentUsageChart(series: usage.series, range: .week, compact: true)
        } else {
          ProgressView().frame(maxWidth: .infinity)
        }
      } header: {
        HStack {
          SwiftUI.Text("Ruch API · 7 dni")
          Spacer()
          Button("Szczegóły użycia") { section = .usage }.font(.footnote).textCase(nil)
        }
      }
      Section {
        LabeledContent("Uprawnienia", value: a.permissions.summary)
        LabeledContent("Zakres", value: a.scope.summary)
        LabeledContent("Tryb zapisu", value: a.mode.summary)
      } header: {
        HStack {
          SwiftUI.Text("Dostęp")
          Spacer()
          Button("Edytuj") { section = .access }.font(.footnote).textCase(nil)
        }
      }
      .font(.subheadline)
      Section {
        if a.activeKeys.isEmpty { SwiftUI.Text("Brak aktywnych kluczy.").foregroundStyle(APColor.sub) }
        ForEach(a.activeKeys) { k in
          HStack(spacing: 8) {
            SwiftUI.Text("\(k.prefix)…").font(.caption.monospaced())
            SwiftUI.Text(k.displayName).adaptiveLineLimit(1)
            Spacer()
            if k.expiringSoon() {
              Lozenge(Text.plural(max(k.daysLeft() ?? 0, 0), ("dzień", "dni", "dni")), tone: .amber)
            } else {
              AgentKeyStatusLozenge(status: k.status)
            }
          }
          .font(.subheadline)
        }
      } header: {
        HStack {
          SwiftUI.Text("Klucze")
          Spacer()
          Button("Zarządzaj") { section = .keys }.font(.footnote).textCase(nil)
        }
      }
      Section {
        if let recent {
          if recent.isEmpty {
            SwiftUI.Text("Agent nie wprowadził jeszcze żadnych zmian.").font(.subheadline).foregroundStyle(APColor.sub)
          }
          ForEach(recent, id: \.seq) { e in ActivityRow(event: e) }
        } else {
          ProgressView().frame(maxWidth: .infinity)
        }
      } header: {
        HStack {
          SwiftUI.Text("Ostatnie działania")
          Spacer()
          Button("Cała historia") { section = .activity }.font(.footnote).textCase(nil)
        }
      }
    }
    .listStyle(.insetGrouped)
    .refreshable {
      await store.load(data)
      await loadExtras()
    }
  }

  private func header(_ a: AgentDetail) -> some View {
    VStack(alignment: .leading, spacing: 12) {
      HStack(spacing: 12) {
        Avatar(agentNamed: a.name, size: 48)
        VStack(alignment: .leading, spacing: 4) {
          HStack(spacing: 6) {
            SwiftUI.Text(a.name).font(.title3.weight(.semibold))
            Lozenge(a.suspended ? "Wstrzymany" : "Aktywny", tone: a.suspended ? .red : .green)
            if a.mode == .draft { Lozenge("Tryb draft", tone: .agent) }
          }
          SwiftUI.Text(subtitle(a)).font(.footnote).foregroundStyle(APColor.sub)
        }
      }
      HStack(spacing: 10) {
        Button {
          connect = AgentAdminConnectTarget(agent: a)
        } label: {
          Label("Połącz", systemImage: "terminal").lineLimit(1).frame(maxWidth: .infinity)
        }
        .buttonStyle(.glass)
        AgentAdminSuspendButton(store: store, compact: true)
      }
    }
    .padding(.vertical, 4)
  }

  private func subtitle(_ a: AgentDetail) -> String {
    var parts: [String] = []
    if !a.description.isEmpty { parts.append(a.description) }
    if let owner = a.owner { parts.append("właściciel \(owner.name)") }
    parts.append(a.lastSeenAt.map { "ostatnio aktywny \(AdminDate.relative($0))" } ?? "jeszcze się nie połączył")
    return parts.joined(separator: " · ")
  }

  private func count(_ s: AgentAdminSection, _ a: AgentDetail) -> Int? {
    switch s {
    case .keys: a.activeKeys.count
    case .webhooks: a.webhooks
    default: nil
    }
  }

  @ViewBuilder private func issueAction(_ issue: AgentIssue, _ a: AgentDetail) -> some View {
    switch issue.target {
    case .proposals:
      NavigationLink(value: Route.proposals) { SwiftUI.Text(issue.action) }
        .font(.footnote.weight(.medium))
    case .connect:
      Button(issue.action) { connect = AgentAdminConnectTarget(agent: a) }
        .font(.footnote.weight(.medium)).buttonStyle(.borderless)
    case .keys:
      Button(issue.action) { section = .keys }.font(.footnote.weight(.medium)).buttonStyle(.borderless)
    case .settings:
      Button(issue.action) { section = .settings }.font(.footnote.weight(.medium)).buttonStyle(.borderless)
    case .webhooks:
      Button(issue.action) { section = .webhooks }.font(.footnote.weight(.medium)).buttonStyle(.borderless)
    }
  }

  private func loadExtras() async {
    guard let client = data.admin else { return }
    async let u = try? client.agentUsage(id, range: .week)
    async let r = try? client.agentEvents(id, limit: 6)
    let (usage, recent) = await (u, r)
    if let usage { self.usage = usage }
    self.recent = recent ?? self.recent ?? []
  }
}

/// Wstrzymanie i wznowienie agenta: w nagłówku i w Ustawieniach.
struct AgentAdminSuspendButton: View {
  let store: AgentAdminStore
  var compact = false
  @Environment(AppData.self) private var data
  @State private var working = false

  var body: some View {
    let suspended = store.agent?.suspended ?? false
    Button {
      Task { await toggle() }
    } label: {
      HStack {
        if working { ProgressView() }
        SwiftUI.Text(suspended ? "Wznów" : "Wstrzymaj").lineLimit(1)
      }
      .frame(maxWidth: compact ? .infinity : nil)
    }
    .buttonStyle(.glass)
    .tint(suspended ? APColor.blue : nil)
    .disabled(working || store.agent == nil)
  }

  private func toggle() async {
    guard let agent = store.agent, let client = data.admin else { return }
    working = true
    defer { working = false }
    let next: AgentDetail.Status = agent.suspended ? .active : .suspended
    await adminRun(data, ok: next == .suspended ? "Agent wstrzymany" : "Agent wznowiony") {
      store.apply(try await client.updateAgent(agent.id, AgentUpdate(status: next)))
    }
  }
}

// MARK: Kreator połączenia

/// Uproszczony kreator połączenia (`connect-wizard.tsx`): klucz → konfiguracja → test połączenia.
/// Pakiet startowy w zipie (skill, prompt) powstaje w webie; tu są klucz, konfiguracja MCP i curl.
struct AgentAdminConnectSheet: View {
  let agent: AgentDetail
  var initialSecret: String?
  let onUpdate: (AgentDetail) -> Void
  @Environment(AppData.self) private var data
  @Environment(\.dismiss) private var dismiss
  @Environment(\.scenePhase) private var scenePhase
  @State private var step = 1
  @State private var secret: String?
  @State private var useExisting = false
  @State private var name = ""
  @State private var expiry = AgentKeyExpiry.days90
  @State private var working = false
  @State private var error: String?
  @State private var since = Date()
  @State private var lastSeen: Date?
  @State private var copied: String?

  private static let keyEnv = "AGENTS_PROJECT_KEY"

  var body: some View {
    NavigationStack {
      Form {
        Section {
          HStack(spacing: 8) {
            ForEach([(1, "Klucz API"), (2, "Konfiguracja"), (3, "Test połączenia")], id: \.0) { item in
              let (n, label) = item
              HStack(spacing: 4) {
                Image(systemName: n < step ? "checkmark.circle.fill" : "\(n).circle\(n == step ? ".fill" : "")")
                SwiftUI.Text(label).lineLimit(1).minimumScaleFactor(0.8)
              }
              .font(.caption.weight(.medium))
              .foregroundStyle(n < step ? APColor.green : n == step ? APColor.blue : APColor.sub)
              .frame(maxWidth: .infinity)
            }
          }
          .accessibilityElement(children: .combine)
          .accessibilityLabel("Krok \(step) z 3")
        }
        switch step {
        case 1: keyStep
        case 2: configStep
        default: testStep
        }
      }
      .overlay { if scenePhase != .active && secret != nil { PrivacyCover() } }
      .navigationTitle("Połącz agenta \(agent.name)")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          if step > 1 {
            Button("Wstecz") { step -= 1 }
          } else {
            Button("Anuluj") { dismiss() }
          }
        }
        ToolbarItem(placement: .confirmationAction) {
          Button {
            Task { await next() }
          } label: {
            if working { ProgressView() } else { SwiftUI.Text(step == 3 ? "Gotowe" : "Dalej") }
          }
          .disabled(working)
        }
      }
    }
    .interactiveDismissDisabled(secret != nil)
    .onAppear {
      if let initialSecret, secret == nil {
        secret = initialSecret
        step = 2
      }
      since = Date()
    }
  }

  @ViewBuilder private var keyStep: some View {
    if secret != nil {
      Section {
        NoticeBox(message: "Klucz jest gotowy. Następny krok pokaże go razem z konfiguracją.", systemImage: "checkmark.circle", tint: APColor.green)
      }
    } else {
      if let error { Section { ErrorLine(message: error) } }
      if !agent.activeKeys.isEmpty {
        Section("Klucz dla agenta") {
          Picker("Klucz dla agenta", selection: $useExisting) {
            SwiftUI.Text("Nowy klucz").tag(false)
            SwiftUI.Text("Agent ma już klucz").tag(true)
          }
          .pickerStyle(.segmented)
          SwiftUI.Text(
            useExisting
              ? "Aktywne: \(agent.activeKeys.map { "\($0.prefix)…" }.joined(separator: ", ")). Konfiguracja bez klucza."
              : "Zalecane: konfiguracja dostanie nowy klucz."
          )
          .font(.footnote).foregroundStyle(APColor.sub)
        }
      }
      if !useExisting {
        Section {
          TextField("Nazwa klucza", text: $name, prompt: SwiftUI.Text("Pakiet startowy"))
            .autocorrectionDisabled()
          AgentExpiryPicker(title: "Ważność", value: $expiry)
        } footer: {
          SwiftUI.Text("Pełny klucz zobaczysz tylko w tym oknie.")
        }
      } else {
        Section {
          SwiftUI.Text("Agent przeczyta klucz ze zmiennej \(Self.keyEnv).").font(.footnote)
        }
      }
    }
  }

  @ViewBuilder private var configStep: some View {
    if let secret {
      Section {
        NoticeBox(
          message: "Klucz widać tylko teraz. W bazie zostaje tylko jego skrót. Zapisz go w sekretach agenta (np. jako \(Self.keyEnv)), nigdy w repozytorium.",
          systemImage: "exclamationmark.triangle", tint: APColor.amber)
        SwiftUI.Text(secret)
          .font(.callout.monospaced())
          .textSelection(.enabled)
          .privacySensitive()
        copyButton("Kopiuj klucz", secret, id: "key")
      } header: {
        SwiftUI.Text("Klucz API")
      }
    }
    Section {
      SwiftUI.Text(mcpConfig).font(.caption.monospaced()).textSelection(.enabled)
      copyButton("Kopiuj konfigurację", mcpConfig, id: "mcp")
    } header: {
      SwiftUI.Text("Klient MCP")
    } footer: {
      SwiftUI.Text("Wklej do konfiguracji klienta MCP agenta (format mcpServers). Klucz podaj w zmiennej środowiskowej \(Self.keyEnv).")
    }
    Section {
      if let url = data.webURL(for: .adminAgent(agent.id)) {
        Link(destination: url) { Label("Otwórz w przeglądarce", systemImage: "safari") }
      }
    } footer: {
      SwiftUI.Text("Pełny pakiet startowy (zip ze skillem, prompt startowy, plik .env) pobierzesz w przeglądarce: Połącz agenta → Pakiet startowy.")
    }
  }

  @ViewBuilder private var testStep: some View {
    Section {
      if let lastSeen, lastSeen >= since.addingTimeInterval(-60) {
        NoticeBox(
          message: "Agent połączył się. Ostatnie wywołanie \(AdminDate.relative(lastSeen)). Jego działania zobaczysz w Aktywności, a ruch w Użyciu API.",
          systemImage: "checkmark.circle", tint: APColor.green)
      } else {
        HStack(spacing: 10) {
          ProgressView()
          VStack(alignment: .leading, spacing: 2) {
            SwiftUI.Text("Czekamy na pierwsze wywołanie agenta…").font(.subheadline.weight(.medium))
            SwiftUI.Text(
              lastSeen.map { "Wcześniej był aktywny \(AdminDate.relative($0)). Uruchom go z nową konfiguracją." }
                ?? "Uruchom agenta z nową konfiguracją. Ekran odświeża się sam."
            )
            .font(.caption).foregroundStyle(APColor.sub)
          }
        }
      }
    }
    .task {
      lastSeen = agent.lastSeenAt
      while !Task.isCancelled {
        if let client = data.admin, let fresh = try? await client.agent(agent.id) {
          lastSeen = fresh.lastSeenAt
          onUpdate(fresh)
        }
        try? await Task.sleep(for: .seconds(3))
      }
    }
    Section {
      SwiftUI.Text(curl).font(.caption.monospaced()).textSelection(.enabled)
      copyButton("Kopiuj", curl, id: "curl")
    } header: {
      SwiftUI.Text("Albo sprawdź klucz ręcznie")
    } footer: {
      SwiftUI.Text("Odpowiedź status: ok oznacza, że klucz działa i agent ma dostęp.")
    }
  }

  private var base: String {
    data.server?.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/")) ?? "https://twoja-domena"
  }

  private var mcpConfig: String {
    """
    {
      "mcpServers": {
        "agents-project": {
          "type": "http",
          "url": "\(base)/api/v1/mcp",
          "headers": { "Authorization": "Bearer ${\(Self.keyEnv)}" }
        }
      }
    }
    """
  }

  private var curl: String { "curl -H \"Authorization: Bearer $\(Self.keyEnv)\" \(base)/api/v1/health/agent" }

  private func copyButton(_ title: String, _ text: String, id: String) -> some View {
    Button {
      // Schowek wygasa po 2 minutach i nie przechodzi na inne urządzenia.
      UIPasteboard.general.setItems(
        [[UIPasteboard.typeAutomatic: text]],
        options: [.localOnly: true, .expirationDate: Date().addingTimeInterval(120)])
      copied = id
    } label: {
      Label(copied == id ? "Skopiowano" : title, systemImage: copied == id ? "checkmark" : "doc.on.doc")
    }
  }

  private func next() async {
    switch step {
    case 1:
      if secret != nil || useExisting {
        step = 2
        return
      }
      if let e = AgentValidation.keyName(name) {
        error = e
        return
      }
      guard let client = data.admin else { return }
      working = true
      defer { working = false }
      do {
        let created = try await client.createAgentKey(agent.id, name: name.isEmpty ? "Pakiet startowy" : name, expiry: expiry)
        secret = created.secret
        error = nil
        step = 2
        if let fresh = try? await client.agent(agent.id) { onUpdate(fresh) }
      } catch {
        self.error = TaskEditor.message(error)
      }
    case 2:
      since = Date()
      step = 3
    default:
      dismiss()
    }
  }
}

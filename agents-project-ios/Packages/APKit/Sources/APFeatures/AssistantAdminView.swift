import APCore
import APDesign
import APNetworking
import Charts
import SwiftUI

// Administracja → Agent AI (ADR-029, faza A6.4): dostawca z kluczem, dostęp i limity, zużycie i dziennik
// zapytań. Zapisy idą przez step-up (pośrednik sesji prosi o kod TOTP, gdy ostatni był ponad 10 minut temu).

struct AssistantAdminView: View {
  enum Section: String, CaseIterable, Identifiable {
    case settings = "Ustawienia"
    case usage = "Zużycie"
    case runs = "Zapytania"
    var id: String { rawValue }
  }

  @State private var section: Section = .settings

  var body: some View {
    VStack(spacing: 0) {
      Picker("Sekcja", selection: $section) {
        ForEach(Section.allCases) { Text($0.rawValue).tag($0) }
      }
      .pickerStyle(.segmented)
      .padding(.horizontal, 16)
      .padding(.vertical, 8)
      switch section {
      case .settings: AssistantSettingsForm()
      case .usage: AssistantUsageView()
      case .runs: AssistantRunsView()
      }
    }
    .navigationTitle("Agent AI")
    .navigationBarTitleDisplayMode(.inline)
    .background(Color(uiColor: .systemGroupedBackground))
  }
}

// MARK: Ustawienia

struct AssistantSettingsForm: View {
  @Environment(AppData.self) private var data
  @State private var state: Loadable<AssistantSettings> = .loading
  @State private var form = AssistantSettings()
  @State private var newKey = ""
  @State private var clearKey = false
  @State private var busy = false
  @State private var testing = false
  @State private var test: AssistantTestResult?
  @State private var models: [AssistantModelInfo] = []

  var body: some View {
    LoadableView(state: state, reload: load) { saved in
      content(saved)
    }
    .toolbar {
      if let saved = state.value {
        ToolbarItem(placement: .confirmationAction) {
          if busy {
            ProgressView()
          } else {
            // Dopiero po zmianie: nieaktywny przycisk na szkle ma za niski kontrast (audyt dostępności).
            if dirty(saved) {
              Button("Zapisz") { Task { await save() } }
                .disabled(!valid)
            }
          }
        }
      }
    }
    .task { await load() }
  }

  private func dirty(_ saved: AssistantSettings) -> Bool { form != saved || !newKey.isEmpty || clearKey }

  private var providerChanged: Bool { state.value.map { $0.provider != form.provider } ?? false }

  /// Klucz jest wymagany, gdy agent jest włączony, a zapisanego brak (albo zmienił się dostawca).
  private var needsKey: Bool {
    form.enabled && form.provider != .compatible && newKey.isEmpty && (clearKey || providerChanged || !form.apiKeySet)
  }

  private var valid: Bool {
    !form.model.trimmingCharacters(in: .whitespaces).isEmpty && form.displayName.count >= 2 && !needsKey
  }

  @ViewBuilder private func content(_ saved: AssistantSettings) -> some View {
    Form {
      SwiftUI.Section {
        Toggle(isOn: $form.enabled) {
          VStack(alignment: .leading, spacing: 2) {
            Text("Agent włączony")
            Text("Karta Agent i wzmianki @\(form.displayName) dla wybranych ról.").font(.caption).foregroundStyle(APColor.sub)
          }
        }
        if saved.lastTestOk == false, let error = saved.lastError {
          NoticeBox(message: error, systemImage: "exclamationmark.triangle", tint: APColor.red)
        }
        LabeledContent("Koszt w tym miesiącu", value: AssistantMoney.usd(saved.monthCostUsd))
      }

      SwiftUI.Section {
        Picker("Dostawca", selection: $form.provider) {
          ForEach(AssistantProvider.allCases) { p in Text(p.label).tag(p) }
        }
        .onChange(of: form.provider) { old, new in
          guard old != new else { return }
          form.model = new.defaultModel
          form.baseUrl = nil
          models = []
          test = nil
        }
        HStack(spacing: 14) {
          LabeledContent("Model") {
            TextField("Model", text: $form.model)
              .multilineTextAlignment(.trailing)
              .textInputAutocapitalization(.never)
              .autocorrectionDisabled()
          }
          Menu {
            if models.isEmpty {
              Button("Pobierz listę modeli") { Task { await loadModels() } }
            }
            ForEach(models) { m in Button(m.name) { form.model = m.id } }
          } label: {
            Label("Wybierz model", systemImage: "list.bullet").labelStyle(.iconOnly)
              .frame(width: 44, height: 44)
              .contentShape(.rect)
          }
        }
        if form.provider != .anthropic || !(form.baseUrl ?? "").isEmpty {
          TextField("Adres API (puste: domyślny)", text: Binding(get: { form.baseUrl ?? "" }, set: { form.baseUrl = $0 }))
            .keyboardType(.URL)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
        }
        SecureField(keyPlaceholder(saved), text: $newKey)
          .textInputAutocapitalization(.never)
          .autocorrectionDisabled()
          .privacySensitive()
        if saved.apiKeySet, !providerChanged {
          Toggle("Usuń zapisany klucz", isOn: $clearKey)
        }
        Button {
          Task { await runTest() }
        } label: {
          HStack {
            Text("Sprawdź połączenie")
            Spacer()
            if testing { ProgressView() } else if let test { testLabel(test) }
          }
        }
        .disabled(testing)
      } header: {
        Text("Dostawca")
      } footer: {
        Text(keyFooter(saved))
          .foregroundStyle(needsKey ? APColor.red : APColor.sub)
      }

      SwiftUI.Section("Dostęp") {
        LabeledContent("Nazwa") {
          TextField("Nazwa agenta", text: $form.displayName).multilineTextAlignment(.trailing)
        }
        ForEach(Role.allCases, id: \.self) { role in
          Toggle(role.agentLabel, isOn: Binding(
            get: { form.allowedRoles.contains(role) },
            set: { on in
              form.allowedRoles.removeAll { $0 == role }
              if on { form.allowedRoles.append(role) }
            }))
        }
        Toggle("Wzmianki @\(form.displayName)", isOn: $form.mentionsEnabled)
        Toggle("Odpowiada innym agentom", isOn: $form.answerAgents)
        VStack(alignment: .leading, spacing: 4) {
          Text("Instrukcje dla agenta").font(.caption).foregroundStyle(APColor.sub)
          TextField("Np. odpowiadaj krótko, po polsku", text: $form.instructions, axis: .vertical)
            .lineLimit(3...8)
        }
      }

      SwiftUI.Section {
        number("Zapytań na osobę dziennie", $form.dailyRequestsPerUser, hint: "0 = bez limitu")
        money("Budżet miesięczny", $form.monthlyBudgetUsd, hint: "0 = bez limitu")
        number("Kroki na przebieg", $form.maxSteps)
        number("Zmiany na przebieg", $form.maxWritesPerRun)
        number("Przechowywanie rozmów (dni)", $form.retentionDays)
      } header: {
        Text("Limity")
      }

      SwiftUI.Section {
        money("Wejście", $form.priceInputUsd)
        money("Wyjście", $form.priceOutputUsd)
        money("Odczyt z cache", $form.priceCachedUsd)
      } header: {
        Text("Ceny (USD za milion tokenów)")
      } footer: {
        Text("Do wyliczenia kosztu w zużyciu i pilnowania budżetu.")
      }
    }
  }

  private func keyPlaceholder(_ saved: AssistantSettings) -> String {
    saved.apiKeySet && !providerChanged ? "Nowy klucz API" : "Klucz API"
  }

  private func keyFooter(_ saved: AssistantSettings) -> String {
    if needsKey { return "Podaj klucz API dostawcy." }
    let stored = saved.apiKeySet && !providerChanged ? "Zapisany klucz kończy się na …\(saved.apiKeyHint ?? ""). " : ""
    return stored + "Klucz wysyłamy raz, szyfrowany na serwerze; aplikacja go nie przechowuje."
  }

  private func testLabel(_ test: AssistantTestResult) -> some View {
    Label(
      test.ok ? "działa · \(test.latencyMs) ms" : "błąd",
      systemImage: test.ok ? "checkmark.circle.fill" : "xmark.octagon.fill"
    )
    .font(.footnote)
    .foregroundStyle(test.ok ? APColor.green : APColor.red)
  }

  private func number(_ title: String, _ value: Binding<Int>, hint: String? = nil) -> some View {
    LabeledContent {
      TextField("0", value: value, format: .number)
        .keyboardType(.numberPad)
        .multilineTextAlignment(.trailing)
        .frame(maxWidth: 110)
    } label: {
      VStack(alignment: .leading, spacing: 2) {
        Text(title)
        if let hint { Text(hint).font(.caption).foregroundStyle(APColor.sub) }
      }
    }
  }

  private func money(_ title: String, _ value: Binding<Double>, hint: String? = nil) -> some View {
    LabeledContent {
      TextField("0", value: value, format: .number.precision(.fractionLength(0...2)))
        .keyboardType(.decimalPad)
        .multilineTextAlignment(.trailing)
        .frame(maxWidth: 110)
    } label: {
      VStack(alignment: .leading, spacing: 2) {
        Text(title)
        if let hint { Text(hint).font(.caption).foregroundStyle(APColor.sub) }
      }
    }
  }

  private var connection: AssistantConnection {
    AssistantConnection(
      provider: form.provider, model: form.model, baseUrl: form.baseUrl, apiKey: newKey.isEmpty ? nil : newKey)
  }

  private func load() async {
    guard let client = data.admin else { return }
    do {
      let settings = try await client.assistantSettings()
      state = .loaded(settings)
      form = settings
      newKey = ""
      clearKey = false
    } catch {
      state = .failed(TaskEditor.message(error))
    }
  }

  private func save() async {
    guard let client = data.admin else { return }
    busy = true
    defer { busy = false }
    await adminRun(data, ok: "Zapisano ustawienia Agenta AI.") {
      let saved = try await client.updateAssistantSettings(form, apiKey: newKey, clearApiKey: clearKey)
      state = .loaded(saved)
      form = saved
      newKey = ""
      clearKey = false
      await data.refreshAssistant()
    }
  }

  private func runTest() async {
    guard let client = data.admin else { return }
    testing = true
    defer { testing = false }
    await adminRun(data) { test = try await client.testAssistantConnection(connection) }
    if let test, !test.ok { data.banner = test.message }
  }

  private func loadModels() async {
    guard let client = data.admin else { return }
    await adminRun(data) { models = try await client.assistantModels(connection) }
    if models.isEmpty { data.banner = "Dostawca nie zwrócił listy modeli. Wpisz nazwę modelu ręcznie." }
  }
}

extension Role {
  /// Rola w ustawieniach agenta.
  var agentLabel: String {
    switch self {
    case .admin: "Administratorzy"
    case .member: "Członkowie"
    case .viewer: "Przeglądający (tylko odczyt)"
    }
  }
}

enum AssistantMoney {
  static func usd(_ value: Double) -> String {
    value.formatted(.currency(code: "USD").precision(.fractionLength(value < 10 ? 2 : 0)).locale(Locale(identifier: "pl_PL")))
  }

  static func tokens(_ n: Int) -> String {
    if n >= 1_000_000 { return (Double(n) / 1_000_000).formatted(.number.precision(.fractionLength(1)).locale(Locale(identifier: "pl_PL"))) + " mln" }
    if n >= 1000 { return (Double(n) / 1000).formatted(.number.precision(.fractionLength(1)).locale(Locale(identifier: "pl_PL"))) + " tys." }
    return "\(n)"
  }
}

// MARK: Zużycie

struct AssistantUsageView: View {
  @Environment(AppData.self) private var data
  @State private var days = 30
  @State private var state: Loadable<AssistantAdminUsage> = .loading

  var body: some View {
    LoadableView(state: state, reload: load) { usage in
      List {
        SwiftUI.Section {
          Picker("Okres", selection: $days) {
            Text("7 dni").tag(7)
            Text("30 dni").tag(30)
            Text("90 dni").tag(90)
          }
        }
        SwiftUI.Section {
          LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible()), GridItem(.flexible())], spacing: 8) {
            tile("Zapytania", "\(usage.totals.runs)")
            tile("Tokeny", AssistantMoney.tokens(usage.totals.tokens))
            tile("Koszt", AssistantMoney.usd(usage.totals.costUsd))
          }
          .listRowBackground(Color.clear)
          .listRowInsets(EdgeInsets())
        }
        if usage.monthlyBudgetUsd > 0 {
          SwiftUI.Section {
            Gauge(value: min(usage.monthCostUsd, usage.monthlyBudgetUsd), in: 0...usage.monthlyBudgetUsd) {
              Text("Budżet miesiąca")
            } currentValueLabel: {
              Text("\(AssistantMoney.usd(usage.monthCostUsd)) z \(AssistantMoney.usd(usage.monthlyBudgetUsd))")
            }
            .tint(APColor.agent)
          }
        }
        SwiftUI.Section("Zapytania dziennie") {
          Chart(usage.daily) { day in
            BarMark(x: .value("Dzień", AssistantUsageView.date(day.day) ?? Date(), unit: .day), y: .value("Zapytania", day.runs))
              .foregroundStyle(APColor.agent)
          }
          .frame(height: 160)
          .accessibilityLabel("Wykres zapytań dziennie")
          LabeledContent("Rozmowy", value: "\(usage.totals.chatRuns)")
          LabeledContent("Wzmianki", value: "\(usage.totals.mentionRuns)")
          LabeledContent("Zmiany w danych", value: "\(usage.totals.writes)")
          LabeledContent("Błędy", value: "\(usage.totals.errors)")
          if let p95 = usage.totals.p95Ms { LabeledContent("Czas odpowiedzi (p95)", value: "\(p95 / 1000) s") }
        }
        if !usage.users.isEmpty {
          SwiftUI.Section("Osoby") {
            ForEach(usage.users) { u in
              HStack(spacing: 10) {
                ChatAvatar(principal: u.user, size: 28)
                VStack(alignment: .leading) {
                  Text(u.user.name)
                  Text("\(u.runs) zapytań · dziś \(u.usedToday)").font(.caption).foregroundStyle(APColor.sub)
                }
                Spacer()
                Text(AssistantMoney.usd(u.costUsd)).font(.subheadline.monospacedDigit())
              }
            }
          }
        }
        if !usage.tools.isEmpty {
          SwiftUI.Section("Narzędzia") {
            ForEach(usage.tools.prefix(10)) { t in
              LabeledContent(AssistantTools.label(t.tool), value: t.errors > 0 ? "\(t.calls) · błędy \(t.errors)" : "\(t.calls)")
            }
          }
        }
      }
      .listStyle(.insetGrouped)
      .refreshable { await load() }
    }
    .task(id: days) { await load() }
  }

  private func tile(_ title: String, _ value: String) -> some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(title).font(.caption).foregroundStyle(APColor.sub)
      Text(value).font(.title3.bold()).minimumScaleFactor(0.6).lineLimit(1)
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(12)
    .background(Color(uiColor: .secondarySystemGroupedBackground), in: .rect(cornerRadius: 12))
    .accessibilityElement(children: .combine)
  }

  static func date(_ day: String) -> Date? { DateText.date(String(day.prefix(10))) }

  private func load() async {
    guard let client = data.admin else { return }
    do {
      state = .loaded(try await client.assistantUsage(days: days))
    } catch {
      state = .failed(TaskEditor.message(error))
    }
  }
}

// MARK: Dziennik zapytań

struct AssistantRunsView: View {
  @Environment(AppData.self) private var data
  @State private var filter = AssistantRunFilter()
  @State private var state: Loadable<[AssistantAdminRun]> = .loading
  @State private var selected: AssistantAdminRun?

  var body: some View {
    LoadableView(state: state, reload: load) { runs in
      List {
        if runs.isEmpty {
          ContentUnavailableView("Brak zapytań", systemImage: "tray", description: Text("Nic nie pasuje do filtra."))
        }
        ForEach(runs) { run in
          Button {
            selected = run
          } label: {
            AssistantRunRow(run: run)
          }
          .buttonStyle(.plain)
        }
      }
      .listStyle(.insetGrouped)
      .refreshable { await load() }
    }
    .toolbar {
      ToolbarItem(placement: .primaryAction) {
        Menu {
          Picker("Rodzaj", selection: $filter.trigger) {
            Text("Wszystkie").tag(AssistantRun.Trigger?.none)
            Text("Rozmowy").tag(AssistantRun.Trigger?.some(.chat))
            Text("Wzmianki").tag(AssistantRun.Trigger?.some(.mention))
          }
          Toggle("Tylko błędy", isOn: $filter.errorsOnly)
        } label: {
          Label("Filtr", systemImage: "line.3.horizontal.decrease.circle")
        }
      }
    }
    .task(id: filter) { await load() }
    .sheet(item: $selected) { run in
      NavigationStack { AssistantRunDetailView(id: run.id) }
    }
  }

  private func load() async {
    guard let client = data.admin else { return }
    do {
      state = .loaded(try await client.assistantAdminRuns(filter))
    } catch {
      state = .failed(TaskEditor.message(error))
    }
  }
}

struct AssistantRunRow: View {
  let run: AssistantAdminRun

  var body: some View {
    HStack(alignment: .top, spacing: 10) {
      VStack(alignment: .leading, spacing: 3) {
        Text("\(run.requestedBy?.name ?? "—") · \(run.location)").font(.subheadline.weight(.semibold)).lineLimit(1)
        Text(detail).font(.caption).foregroundStyle(APColor.sub).lineLimit(2)
      }
      Spacer(minLength: 4)
      Lozenge(run.run.status.label, tone: tone)
    }
    .contentShape(.rect)
    .accessibilityElement(children: .combine)
  }

  private var detail: String {
    if let error = run.run.error, run.run.status == .failed { return error }
    let steps = APCore.Text.plural(run.run.steps, ("krok", "kroki", "kroków"))
    return "\(steps) · \(AssistantMoney.tokens(run.run.usage.tokens)) tokenów · \(AdminDate.full(run.run.createdAt))"
  }

  private var tone: Tone {
    switch run.run.status {
    case .succeeded: .green
    case .failed: .red
    case .awaitingConfirmation: .amber
    case .queued, .running: .agent
    case .cancelled: .grey
    }
  }
}

struct AssistantRunDetailView: View {
  let id: String
  @Environment(AppData.self) private var data
  @Environment(\.dismiss) private var dismiss
  @State private var state: Loadable<AssistantAdminRun> = .loading

  var body: some View {
    LoadableView(state: state, reload: load) { run in
      List {
        SwiftUI.Section {
          LabeledContent("Osoba", value: run.requestedBy?.name ?? "—")
          LabeledContent("Gdzie", value: run.location)
          LabeledContent("Stan", value: run.run.status.label)
          LabeledContent("Model", value: run.run.model ?? "—")
          LabeledContent("Tokeny", value: AssistantMoney.tokens(run.run.usage.tokens))
          LabeledContent("Koszt", value: AssistantMoney.usd(run.run.usage.costUsd))
          if let ms = run.run.latencyMs { LabeledContent("Czas", value: "\(ms) ms") }
          if let error = run.run.error { Text(error).foregroundStyle(APColor.red) }
        }
        if !run.toolCalls.isEmpty {
          SwiftUI.Section("Kroki") {
            ForEach(run.toolCalls) { call in
              VStack(alignment: .leading, spacing: 2) {
                HStack {
                  Text(AssistantTools.label(call.tool)).font(.subheadline.weight(.semibold))
                  if call.write { Lozenge("zapis", tone: .agent) }
                  Spacer()
                  Text(call.status).font(.caption).foregroundStyle(call.status == "error" ? APColor.red : APColor.sub)
                }
                if !call.summary.isEmpty { Text(call.summary).font(.caption).foregroundStyle(APColor.sub) }
              }
            }
          }
        }
        if let reply = run.reply, !reply.isEmpty {
          SwiftUI.Section("Odpowiedź") { AgentTextView(text: reply) }
        }
        if run.reply == nil, run.run.trigger == .chat {
          SwiftUI.Section {
            Text("Treść prywatnych rozmów nie jest widoczna dla administratora.").font(.footnote).foregroundStyle(APColor.sub)
          }
        }
      }
    }
    .navigationTitle("Zapytanie")
    .navigationBarTitleDisplayMode(.inline)
    .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Gotowe") { dismiss() } } }
    .task { await load() }
  }

  private func load() async {
    guard let client = data.admin else { return }
    do {
      state = .loaded(try await client.assistantAdminRun(id))
    } catch {
      state = .failed(TaskEditor.message(error))
    }
  }
}

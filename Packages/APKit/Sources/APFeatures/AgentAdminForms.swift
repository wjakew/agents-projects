import APCore
import APDesign
import APNetworking
import SwiftUI

// Wspólne elementy panelu agentów (apps/web/app/(app)/admin/agents/agent-forms.tsx): macierz uprawnień,
// zestawy, zakres, tryb zapisu, ważność klucza, kafelki i nowy agent.

// MARK: Macierz uprawnień

/// Macierz typ obiektu × akcja. Zapis zaznacza odczyt, odznaczenie odczytu czyści wiersz.
struct AgentPermissionMatrix: View {
  @Binding var value: AgentPermissions
  var disabled = false

  var body: some View {
    Grid(alignment: .center, horizontalSpacing: 4, verticalSpacing: 0) {
      GridRow {
        SwiftUI.Text("Obiekt").gridColumnAlignment(.leading)
        ForEach(AgentAction.allCases, id: \.self) { a in SwiftUI.Text(a.label).frame(minWidth: 52) }
      }
      .font(.caption.weight(.semibold))
      .foregroundStyle(APColor.sub)
      .padding(.bottom, 6)
      ForEach(AgentResource.allCases, id: \.self) { r in
        Divider().gridCellUnsizedAxes(.horizontal)
        GridRow {
          SwiftUI.Text(r.label).font(.subheadline.weight(.medium)).foregroundStyle(APColor.ink)
            .frame(maxWidth: .infinity, alignment: .leading)
          ForEach(AgentAction.allCases, id: \.self) { a in cell(r, a) }
        }
        .frame(minHeight: 40)
      }
    }
    .accessibilityElement(children: .contain)
    .accessibilityLabel("Uprawnienia agenta")
  }

  @ViewBuilder private func cell(_ r: AgentResource, _ a: AgentAction) -> some View {
    if r.allowedActions.contains(a) {
      let on = value.allows(r, a)
      Button {
        value.set(r, a, !on)
      } label: {
        Image(systemName: on ? "checkmark.square.fill" : "square")
          .font(.title3)
          .foregroundStyle(on ? APColor.blue : APColor.sub)
          .frame(minWidth: 44, minHeight: 40)
          .contentShape(.rect)
      }
      .buttonStyle(.plain)
      .disabled(disabled)
      .accessibilityLabel("\(r.label): \(a.label)")
      .accessibilityAddTraits(on ? .isSelected : [])
    } else {
      SwiftUI.Text("—").foregroundStyle(APColor.sub).accessibilityLabel("\(r.label): \(a.label) niedostępne")
    }
  }
}

/// Gotowe zestawy uprawnień nad macierzą (Tylko odczyt / Asystent / Pełny dostęp).
struct AgentPermissionPresetsBar: View {
  @Binding var value: AgentPermissions

  var body: some View {
    let current = AgentPermissionPreset.matching(value)
    ScrollView(.horizontal, showsIndicators: false) {
      HStack(spacing: 6) {
        SwiftUI.Text("Zestaw:").font(.caption).foregroundStyle(APColor.sub)
        ForEach(AgentPermissionPreset.allCases) { p in
          let on = current == p
          Button {
            value = p.permissions
          } label: {
            SwiftUI.Text(p.label)
              .font(.caption.weight(.medium))
              .padding(.horizontal, 10)
              .padding(.vertical, 6)
              .foregroundStyle(on ? APColor.blue : APColor.ink)
              .background(on ? APColor.bluebg : APColor.soft, in: .capsule)
          }
          .buttonStyle(.plain)
          .accessibilityHint(p.hint)
          .accessibilityAddTraits(on ? .isSelected : [])
        }
        if current == nil { SwiftUI.Text("własne").font(.caption.italic()).foregroundStyle(APColor.sub) }
      }
    }
  }
}

// MARK: Zakres, tryb, ważność

/// Zakres projektów agenta: wybrane projekty, projekty lidera albo wszystkie; plus obiekty bez projektu.
struct AgentScopeEditor: View {
  @Binding var value: AgentScopeInput
  /// Nazwa wybranego lidera (z agenta albo z wyboru osoby).
  @Binding var leadName: String?
  var error: String?
  @Environment(AppData.self) private var data
  @State private var pickingLead = false

  var body: some View {
    Picker("Tryb zakresu", selection: $value.mode) {
      ForEach(AgentScopeMode.allCases, id: \.self) { m in SwiftUI.Text(m.shortLabel).tag(m) }
    }
    .pickerStyle(.segmented)
    SwiftUI.Text(value.mode.hint).font(.footnote).foregroundStyle(APColor.sub)
    switch value.mode {
    case .projects:
      if data.activeProjects.isEmpty {
        SwiftUI.Text("Brak projektów. Agent będzie widział projekty, które sam założy.")
          .font(.subheadline).foregroundStyle(APColor.sub)
      }
      ForEach(data.activeProjects) { p in
        Toggle(isOn: Binding(
          get: { value.projectKeys.contains(p.key) },
          set: { on in
            // Posortowane: porównanie z zapisanym zakresem nie zależy od kolejności kliknięć.
            if on { value.projectKeys = (value.projectKeys + [p.key]).sorted() } else {
              value.projectKeys.removeAll { $0 == p.key }
            }
          })
        ) {
          HStack(spacing: 6) {
            SwiftUI.Text(p.key).font(.caption.monospaced()).foregroundStyle(APColor.sub)
            SwiftUI.Text(p.name)
          }
        }
      }
    case .lead:
      Button {
        pickingLead = true
      } label: {
        LabeledContent("Lider projektów") {
          SwiftUI.Text(leadName ?? "Wybierz osobę…").foregroundStyle(leadName == nil ? APColor.sub : APColor.ink)
        }
      }
      .foregroundStyle(APColor.ink)
      .sheet(isPresented: $pickingLead) {
        AgentAdminUserPicker(title: "Lider projektów", selectedId: value.leadId, allowsNone: false) { person in
          value.leadId = person?.id
          leadName = person?.name
        }
      }
      if let error { ErrorLine(message: error) }
    case .all:
      EmptyView()
    }
    if value.mode != .all {
      Toggle("Zadania i notatki bez projektu", isOn: $value.standalone)
    }
  }
}

/// Tryb zapisu: pełny albo draft (zmiany jako propozycje do akceptacji).
struct AgentWriteModePicker: View {
  @Binding var value: AgentWriteMode

  var body: some View {
    ForEach(AgentWriteMode.allCases, id: \.self) { m in
      Button {
        value = m
      } label: {
        HStack(alignment: .top, spacing: 10) {
          Image(systemName: value == m ? "largecircle.fill.circle" : "circle")
            .foregroundStyle(value == m ? APColor.blue : APColor.sub)
          VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 6) {
              SwiftUI.Text(m.label).font(.subheadline.weight(.semibold)).foregroundStyle(APColor.ink)
              if m == .draft { Lozenge("Na start", tone: .agent) }
            }
            SwiftUI.Text(m.hint).font(.footnote).foregroundStyle(APColor.sub)
          }
        }
        .contentShape(.rect)
      }
      .buttonStyle(.plain)
      .accessibilityAddTraits(value == m ? .isSelected : [])
    }
  }
}

/// Ważność klucza: 30, 90, 365 dni albo bezterminowo (niezalecane).
struct AgentExpiryPicker: View {
  var title = "Ważność klucza"
  @Binding var value: AgentKeyExpiry

  var body: some View {
    Picker(title, selection: $value) {
      ForEach(AgentKeyExpiry.allCases) { e in
        SwiftUI.Text(e == .never ? "Bezterminowo (niezalecane)" : "\(e.label) · \(e.until())").tag(e)
      }
    }
  }
}

/// Wybór osoby (tylko ludzie) do właściciela agenta i lidera projektów.
struct AgentAdminUserPicker: View {
  let title: String
  let selectedId: String?
  var allowsNone = true
  let onPick: (Principal?) -> Void
  @Environment(AppData.self) private var data
  @Environment(\.dismiss) private var dismiss
  @State private var query = ""
  @State private var people: [Principal] = []
  @State private var failed = false

  var body: some View {
    NavigationStack {
      List {
        if allowsNone && query.isEmpty {
          Button {
            pick(nil)
          } label: {
            HStack {
              SwiftUI.Text("Brak").foregroundStyle(APColor.ink)
              Spacer()
              if selectedId == nil { Image(systemName: "checkmark").foregroundStyle(APColor.blue) }
            }
          }
        }
        ForEach(people.filter { $0.kind == .user }) { person in
          Button {
            pick(person)
          } label: {
            HStack {
              Avatar(name: person.name, colorHex: person.avatarColor, size: 24)
              SwiftUI.Text(person.name).foregroundStyle(APColor.ink)
              Spacer()
              if selectedId == person.id { Image(systemName: "checkmark").foregroundStyle(APColor.blue) }
            }
          }
        }
        if failed {
          Label("Lista osób wymaga połączenia z serwerem.", systemImage: "wifi.slash").foregroundStyle(APColor.sub)
        }
      }
      .navigationTitle(title)
      .navigationBarTitleDisplayMode(.inline)
      .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Szukaj osoby…")
      .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Anuluj") { dismiss() } } }
      .task(id: query) {
        try? await Task.sleep(for: .milliseconds(200))
        guard let client = data.admin, !Task.isCancelled else { return }
        do {
          people = try await client.searchPrincipals(query, limit: 30)
          failed = false
        } catch {
          failed = !error.isCancellation
        }
      }
    }
    .presentationDetents([.medium, .large])
  }

  private func pick(_ person: Principal?) {
    onPick(person)
    dismiss()
  }
}

// MARK: Kafelki i znaczniki

/// Kafelek liczby (`Tile` w webie).
struct AgentAdminTile: View {
  let label: String
  let value: String
  var sub: String?

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      // Dwie linie: w wąskiej kolumnie iPada „Zmiany danych · 24 h” nie mieści się w jednej.
      SwiftUI.Text(label).font(.caption).foregroundStyle(APColor.sub).adaptiveLineLimit(2)
        .fixedSize(horizontal: false, vertical: true)
      SwiftUI.Text(value).font(.title2.weight(.semibold).monospacedDigit()).foregroundStyle(APColor.ink)
      // Wiersz podpisu zawsze zajmuje miejsce: kafelki w rzędzie mają tę samą wysokość.
      SwiftUI.Text(sub ?? " ").font(.caption).foregroundStyle(APColor.sub).adaptiveLineLimit(1)
        .accessibilityHidden(sub == nil)
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(12)
    .background(APColor.bg, in: .rect(cornerRadius: 8))
    .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(APColor.line))
    .accessibilityElement(children: .combine)
  }
}

/// Kafelki w dwóch kolumnach.
struct AgentAdminTiles: View {
  let tiles: [AgentAdminTile]
  @Environment(\.dynamicTypeSize) private var typeSize

  /// Dwie kolumny; przy największym tekście jedna, żeby etykiety nie łamały się w środku słów.
  private var columns: [GridItem] {
    Array(repeating: GridItem(.flexible(), spacing: 10), count: typeSize.isAccessibilitySize ? 1 : 2)
  }

  var body: some View {
    LazyVGrid(columns: columns, spacing: 10) {
      ForEach(Array(tiles.enumerated()), id: \.offset) { $0.element }
    }
  }
}

enum AgentAdminFormat {
  static let number = IntegerFormatStyle<Int>().locale(Locale(identifier: "pl_PL"))

  static func n(_ value: Int) -> String { value.formatted(number) }

  /// Procent jak `pct` w webie: „1,5%”, „—” bez wywołań.
  static func pct(_ part: Int, _ total: Int) -> String {
    guard total > 0 else { return "—" }
    let v = Double(part) / Double(total) * 100
    return v.formatted(.number.precision(.fractionLength(0...1)).locale(Locale(identifier: "pl_PL"))) + "%"
  }
}

/// Stan klucza: aktywny, wygasł, odwołany.
struct AgentKeyStatusLozenge: View {
  let status: AgentAPIKey.Status

  var body: some View {
    switch status {
    case .active: Lozenge("Aktywny", tone: .green)
    case .expired: Lozenge("Wygasł", tone: .amber)
    case .revoked: Lozenge("Odwołany", tone: .red)
    }
  }
}

/// Stan agenta na liście (`State` w webie).
struct AgentStateLozenge: View {
  let agent: AgentDetail

  var body: some View {
    if agent.suspended {
      Lozenge("Wstrzymany", tone: .red)
    } else if agent.lastSeenAt == nil {
      Lozenge("Czeka na połączenie", tone: .blue)
    } else if !agent.issues().isEmpty {
      Lozenge("Wymaga uwagi", tone: .amber)
    } else {
      Lozenge("Działa", tone: .green)
    }
  }
}

/// Słupki wywołań z 7 dni (ostatni = dziś) i suma.
struct AgentSparkline: View {
  let data: [Int]

  var body: some View {
    let maxValue = max(1, data.max() ?? 0)
    HStack(spacing: 6) {
      HStack(alignment: .bottom, spacing: 2) {
        ForEach(Array(data.enumerated()), id: \.offset) { _, n in
          RoundedRectangle(cornerRadius: 1)
            .fill(n > 0 ? APColor.viz1 : APColor.line)
            .frame(width: 5, height: max(2, CGFloat(n) / CGFloat(maxValue) * 20))
        }
      }
      .frame(height: 20, alignment: .bottom)
      SwiftUI.Text(AgentAdminFormat.n(data.reduce(0, +))).font(.caption.monospacedDigit()).foregroundStyle(APColor.sub)
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("Wywołania z 7 dni: \(AgentAdminFormat.n(data.reduce(0, +)))")
  }
}

/// Kolor tonu do ikon spraw do uwagi.
extension Tone {
  var agentAdminColor: Color {
    switch self {
    case .grey: APColor.sub
    case .blue: APColor.blue
    case .green: APColor.green
    case .amber: APColor.amber
    case .red: APColor.red
    case .agent: APColor.agent
    }
  }
}

// MARK: Nowy agent

/// Nowy agent: tożsamość, uprawnienia, zakres, tryb zapisu i ważność pierwszego klucza.
struct AgentAdminCreateSheet: View {
  let onCreated: (AgentCreated) -> Void
  @Environment(AppData.self) private var data
  @Environment(\.dismiss) private var dismiss
  @State private var input = AgentCreateInput()
  @State private var leadName: String?
  @State private var working = false
  @State private var error: String?
  @State private var fieldErrors: [String: String] = [:]

  var body: some View {
    NavigationStack {
      Form {
        Section {
          SwiftUI.Text("Agent to osobna tożsamość z własnymi uprawnieniami i zakresem. Jego zmiany widać w Aktywności z plakietką agenta.")
            .font(.footnote).foregroundStyle(APColor.sub)
          if let error { ErrorLine(message: error) }
        }
        Section {
          TextField("Nazwa *", text: $input.name, prompt: SwiftUI.Text("np. Hermes"))
            .textInputAutocapitalization(.words)
            .autocorrectionDisabled()
          if let e = fieldErrors["name"] { ErrorLine(message: e) }
          TextField("Opis", text: $input.description, prompt: SwiftUI.Text("Do czego służy agent"), axis: .vertical)
          if let e = fieldErrors["description"] { ErrorLine(message: e) }
        } header: {
          SwiftUI.Text("1. Tożsamość")
        } footer: {
          SwiftUI.Text("Nazwa pojawia się przy każdej zmianie agenta.")
        }
        Section {
          AgentPermissionPresetsBar(value: $input.permissions)
          AgentPermissionMatrix(value: $input.permissions)
        } header: {
          SwiftUI.Text("2. Uprawnienia")
        } footer: {
          SwiftUI.Text("Co agent może robić z każdym typem obiektu. Zapis zaznacza też odczyt.")
        }
        Section {
          AgentScopeEditor(value: $input.scope, leadName: $leadName, error: fieldErrors["scope.leadId"])
        } header: {
          SwiftUI.Text("3. Zakres")
        } footer: {
          SwiftUI.Text("Których projektów dotyczą uprawnienia. Obiekty poza zakresem są dla agenta niewidoczne (404).")
        }
        Section("4. Tryb zapisu") {
          AgentWriteModePicker(value: $input.mode)
          if input.permissions.writes && input.mode == .full {
            SwiftUI.Text("Agent zmieni dane bez akceptacji. Na początek rozważ tryb draft.")
              .font(.footnote)
              .padding(8)
              .frame(maxWidth: .infinity, alignment: .leading)
              .background(APColor.amberbg, in: .rect(cornerRadius: 6))
          }
        }
        Section {
          AgentExpiryPicker(value: $input.keyExpiresInDays)
        } header: {
          SwiftUI.Text("5. Klucz API")
        } footer: {
          SwiftUI.Text("Pierwszy klucz powstanie razem z agentem. Na 7 dni przed wygaśnięciem przyjdzie przypomnienie e-mail.")
        }
        Section("Podsumowanie") {
          LabeledContent("Uprawnienia", value: input.permissions.summary)
          LabeledContent("Tryb", value: input.mode == .draft ? "Draft: propozycje do akceptacji" : "Pełny: zmiany od razu")
          LabeledContent("Klucz", value: input.keyExpiresInDays.until())
          LabeledContent("Limity", value: "120 żądań i 30 zapisów na minutę")
        }
        .font(.subheadline)
      }
      .navigationTitle("Nowy agent")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Anuluj") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button {
            Task { await submit() }
          } label: {
            if working { ProgressView() } else { SwiftUI.Text("Utwórz") }
          }
          .disabled(working)
          .accessibilityLabel("Utwórz i wygeneruj klucz")
        }
      }
    }
    .interactiveDismissDisabled(working)
  }

  private func submit() async {
    var errors: [String: String] = [:]
    if let e = AgentValidation.name(input.name) { errors["name"] = e }
    if let e = AgentValidation.description(input.description) { errors["description"] = e }
    if let e = input.scope.validationMessage { errors["scope.leadId"] = e }
    fieldErrors = errors
    guard errors.isEmpty, let client = data.admin else { return }
    working = true
    defer { working = false }
    do {
      let created = try await client.createAgent(input)
      dismiss()
      onCreated(created)
    } catch {
      if let problem = APIProblem.from(error), let list = problem.errors, !list.isEmpty {
        fieldErrors = Dictionary(list.map { ($0.path, $0.message) }, uniquingKeysWith: { a, _ in a })
        self.error = fieldErrors.keys.allSatisfy({ ["name", "description", "scope.leadId"].contains($0) }) ? nil : problem.message
      } else {
        self.error = TaskEditor.message(error)
      }
    }
  }
}

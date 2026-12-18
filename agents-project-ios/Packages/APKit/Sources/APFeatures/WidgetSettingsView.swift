import APCore
import APDesign
import APWidgetData
import APWidgetUI
import SwiftUI
import WidgetKit

/// Więcej → Ustawienia → Widgety (W2): własne konfiguracje widgetów, które edycja widgetu systemu pokazuje
/// na liście. Zapis tylko na tym urządzeniu, w grupie aplikacji (ADR-030).
struct WidgetSettingsView: View {
  @Environment(AppData.self) private var data
  @State private var presets = WidgetStore().presets()
  @State private var creating = false
  @State private var showsGuide = false
  @State private var hideTitles = WidgetStore().settings().hideTitles

  /// Serwer wymaga Face ID: tytuły zawsze ukryte na zablokowanym telefonie, bez przełącznika.
  private var policyHides: Bool { data.bootstrap?.policy.requireBiometric ?? false }

  var body: some View {
    List {
      Section {
        ForEach(presets) { preset in
          NavigationLink {
            WidgetPresetEditor(preset: preset, isNew: false, save: save, delete: delete)
          } label: {
            WidgetPresetRow(preset: preset)
          }
        }
        .onMove { from, to in
          presets.move(fromOffsets: from, toOffset: to)
          WidgetStore().savePresets(presets)
        }
        .onDelete { offsets in
          offsets.map { presets[$0] }.forEach(delete)
        }
        Button {
          creating = true
        } label: {
          Label { Text("Nowy widget") } icon: { Icon(.plusCircle, size: 18) }
        }
      } header: {
        Text("Twoje widgety")
      } footer: {
        Text("Twoje konfiguracje pojawiają się w edycji widgetu Agents Project na ekranie startowym. Bez wybranej konfiguracji widget działa w wersji domyślnej.")
      }

      Section {
        Toggle(isOn: policyHides ? .constant(true) : $hideTitles) {
          Label { Text("Ukryj tytuły, gdy telefon jest zablokowany") } icon: { Image(systemName: "lock") }
        }
        .disabled(policyHides)
        .onChange(of: hideTitles) { _, hide in
          WidgetStore().saveSettings(WidgetSettings(hideTitles: hide))
          data.widgetPrivacyChanged()
        }
      } header: {
        Text("Prywatność")
      } footer: {
        Text(
          policyHides
            ? "Serwer wymaga Face ID, więc na zablokowanym telefonie widgety pokazują tylko liczby."
            : "Na ekranie blokady i w StandBy zostaną same liczby. Po odblokowaniu widać całą treść.")
      }

      Section {
        Button {
          showsGuide = true
        } label: {
          Label { Text("Jak dodać widget na ekran startowy") } icon: { Image(systemName: "square.grid.2x2") }
        }
      } footer: {
        Text("Dane widgetów są tylko na tym urządzeniu i znikają po wylogowaniu.")
      }
    }
    .listStyle(.insetGrouped)
    .navigationTitle("Widgety")
    .navigationBarTitleDisplayMode(.inline)
    .toolbar { if !presets.isEmpty { EditButton() } }
    .sheet(isPresented: $creating) {
      NavigationStack {
        WidgetKindPicker(save: save)
      }
    }
    .sheet(isPresented: $showsGuide) {
      WidgetGuideView()
    }
  }

  private func save(_ preset: WidgetPreset) {
    if let i = presets.firstIndex(where: { $0.id == preset.id }) {
      presets[i] = preset
    } else {
      presets.append(preset)
      creating = false
      showsGuide = true
    }
    WidgetStore().savePresets(presets)
    data.widgetPresetChanged(preset)
  }

  private func delete(_ preset: WidgetPreset) {
    presets.removeAll { $0.id == preset.id }
    WidgetStore().savePresets(presets)
    // Widget z usuniętą konfiguracją wraca do wersji domyślnej.
    data.widgetPresetChanged(.standard(preset.kind))
  }
}

/// Wiersz konfiguracji: ikona rodzaju, nazwa i ustawienia w jednym zdaniu.
struct WidgetPresetRow: View {
  let preset: WidgetPreset

  var body: some View {
    HStack(spacing: 12) {
      WidgetKindIcon(kind: preset.kind)
      VStack(alignment: .leading, spacing: 2) {
        Text(preset.title)
        Text(preset.summary).font(.footnote).foregroundStyle(APColor.sub).lineLimit(2)
      }
    }
    .accessibilityElement(children: .combine)
  }
}

/// Ikona rodzaju na kolorowym kwadracie (jak w Ustawieniach systemu).
struct WidgetKindIcon: View {
  let kind: WidgetPreset.Kind
  var size: CGFloat = 30

  var body: some View {
    kind.icon
      .foregroundStyle(.white)
      .frame(width: size, height: size)
      .background(kind.color, in: .rect(cornerRadius: size * 0.24))
      .accessibilityHidden(true)
  }
}

extension WidgetPreset.Kind {
  @MainActor @ViewBuilder var icon: some View {
    switch self {
    case .myDay: Icon(.home, size: 16)
    case .inbox: Icon(.bell, size: 16)
    case .project: Icon(.folder, size: 16)
    case .projects: Image(systemName: "square.stack.3d.up").font(.system(size: 14, weight: .semibold))
    case .tasks: Icon(.list, size: 16)
    case .activity: Icon(.pulse, size: 16)
    }
  }

  var color: Color {
    switch self {
    case .myDay: APColor.blue
    case .inbox: APColor.agent
    case .project: APColor.green
    case .projects: APColor.lblTeal
    case .tasks: APColor.red
    case .activity: APColor.lblOrange
    }
  }
}

extension WidgetPreset {
  /// Ustawienia jednym zdaniem pod nazwą na liście.
  var summary: String {
    switch kind {
    case .myDay: "Mój dzień · \(range.label.lowercased())"
    case .inbox:
      "Czeka na Ciebie · "
        + (inboxKinds.count == WidgetInboxItem.Kind.allCases.count
          ? "wszystko" : inboxKinds.map { $0.plural }.joined(separator: ", "))
    case .project:
      "Projekt \(project ?? "pierwszy z moich") · lista \(projectList.label.lowercased())" + (onlyMine ? ", tylko moje" : "")
    case .projects: projectKeys.isEmpty ? "Projekty · wszystkie moje" : "Projekty · \(projectKeys.joined(separator: ", "))"
    case .tasks: "Zadania · \(taskSource.label)" + (project.map { " w \($0)" } ?? "")
    case .activity: "Aktywność · \(actors.label.lowercased())" + (project.map { " w \($0)" } ?? "")
    }
  }
}

extension WidgetInboxItem.Kind {
  var plural: String {
    switch self {
    case .proposal: "propozycje"
    case .mention: "wzmianki"
    case .assigned: "przypisania"
    case .comment: "komentarze"
    }
  }
}

// MARK: Kreator

/// Nowy widget, krok 1: rodzaj opisany pytaniem, na które odpowiada.
struct WidgetKindPicker: View {
  let save: (WidgetPreset) -> Void
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 16) {
        Text("Wybierz, na jakie pytanie ma odpowiadać widget.")
          .foregroundStyle(APColor.sub)
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: 12)], spacing: 12) {
          ForEach(WidgetPreset.Kind.allCases) { kind in
            NavigationLink {
              WidgetPresetEditor(preset: WidgetPreset(kind: kind), isNew: true, save: save, delete: nil)
            } label: {
              VStack(alignment: .leading, spacing: 8) {
                WidgetKindIcon(kind: kind, size: 34)
                Text(kind.title).font(.headline).foregroundStyle(APColor.ink)
                Text(kind.subtitle).font(.footnote).foregroundStyle(APColor.sub).multilineTextAlignment(.leading)
                Spacer(minLength: 0)
              }
              .frame(maxWidth: .infinity, minHeight: 120, alignment: .topLeading)
              .padding(14)
              .background(APColor.bg, in: .rect(cornerRadius: 12))
              .overlay(RoundedRectangle(cornerRadius: 12).stroke(APColor.line))
            }
            .accessibilityHint(kind.subtitle)
          }
        }
      }
      .padding()
    }
    .background(APColor.side)
    .navigationTitle("Nowy widget")
    .navigationBarTitleDisplayMode(.inline)
    .toolbar {
      ToolbarItem(placement: .cancellationAction) { Button("Anuluj") { dismiss() } }
    }
  }
}

/// Konfiguracja z podglądem: podgląd w wybranym rozmiarze zmienia się na żywo.
struct WidgetPresetEditor: View {
  @Environment(AppData.self) private var data
  @Environment(\.dismiss) private var dismiss
  @State private var preset: WidgetPreset
  @State private var family: WidgetFamily = .systemMedium
  @State private var content: PresetSnapshot?
  @State private var savedFilters: [SavedFilter] = []
  @State private var confirmDelete = false
  let isNew: Bool
  let save: (WidgetPreset) -> Void
  let delete: ((WidgetPreset) -> Void)?

  init(preset: WidgetPreset, isNew: Bool, save: @escaping (WidgetPreset) -> Void, delete: ((WidgetPreset) -> Void)?) {
    _preset = State(initialValue: preset)
    self.isNew = isNew
    self.save = save
    self.delete = delete
  }

  var body: some View {
    Form {
      Section {
        WidgetPreview(preset: preset, family: family, content: content)
          .listRowInsets(EdgeInsets())
        Picker("Rozmiar", selection: $family) {
          Text("Mały").tag(WidgetFamily.systemSmall)
          Text("Średni").tag(WidgetFamily.systemMedium)
          Text("Duży").tag(WidgetFamily.systemLarge)
        }
        .pickerStyle(.segmented)
      } footer: {
        if preset.kind == .project { Text("Lista zadań pojawia się w dużym rozmiarze.") }
      }

      Section {
        LabeledContent("Nazwa") {
          TextField(preset.defaultName, text: $preset.name).multilineTextAlignment(.trailing)
        }
      }

      options

      if !isNew, let delete {
        Section {
          Button("Usuń widget", role: .destructive) { confirmDelete = true }
        }
        .confirmationDialog("Usunąć „\(preset.title)”?", isPresented: $confirmDelete, titleVisibility: .visible) {
          Button("Usuń", role: .destructive) {
            delete(preset)
            dismiss()
          }
        } message: {
          Text("Widgety z tą konfiguracją wrócą do wersji domyślnej.")
        }
      }
    }
    .navigationTitle(preset.kind.title)
    .navigationBarTitleDisplayMode(.inline)
    .toolbar {
      ToolbarItem(placement: .confirmationAction) {
        Button("Zapisz") {
          save(preset)
          if !isNew { dismiss() }
        }
      }
    }
    .task(id: preset) { await loadPreview() }
    .task {
      // Projekty do wyboru są już w pamięci (`activeProjects`, odświeżane przez synchronizację).
      if preset.kind == .tasks { savedFilters = (try? await data.client?.savedFilters()) ?? [] }
    }
  }

  @ViewBuilder private var options: some View {
    switch preset.kind {
    case .myDay:
      Section {
        Picker("Zakres listy", selection: $preset.range) {
          ForEach(WidgetPreset.DayRange.allCases, id: \.self) { Text($0.label).tag($0) }
        }
      }
    case .inbox:
      Section("Pokaż") {
        ForEach(WidgetInboxItem.Kind.allCases, id: \.self) { kind in
          Toggle(kind.plural.capitalizedFirst, isOn: inboxKind(kind))
        }
      }
    case .project:
      Section {
        Picker("Projekt", selection: $preset.project) {
          Text("Pierwszy z moich").tag(String?.none)
          ForEach(data.activeProjects) { Text("\($0.key) · \($0.name)").tag(Optional($0.key)) }
        }
        Picker("Pokaż listę", selection: $preset.projectList) {
          ForEach(WidgetPreset.ProjectList.allCases, id: \.self) { Text($0.label).tag($0) }
        }
        Toggle("Tylko moje zadania", isOn: $preset.onlyMine)
      }
    case .projects:
      Section {
        ForEach(data.activeProjects) { project in
          Toggle("\(project.key) · \(project.name)", isOn: projectKey(project.key))
        }
      } header: {
        Text("Projekty")
      } footer: {
        Text(preset.projectKeys.isEmpty ? "Bez wyboru widget pokazuje wszystkie Twoje projekty." : "Najpierw projekty z zaległymi.")
      }
    case .tasks:
      Section {
        Picker("Filtr", selection: $preset.taskSource) {
          ForEach(WidgetPreset.TaskSource.presets, id: \.self) { Text($0.label).tag($0) }
          ForEach(savedFilters) { f in
            Text(f.name).tag(WidgetPreset.TaskSource.saved(id: f.id, name: f.name))
          }
        }
        if !isSaved {
          projectPicker
        }
      } footer: {
        Text("Zapisane filtry tworzysz w Zadaniach, w webie albo w aplikacji.")
      }
    case .activity:
      Section {
        Picker("Kto", selection: $preset.actors) {
          ForEach(WidgetPreset.Actors.allCases, id: \.self) { Text($0.label).tag($0) }
        }
        projectPicker
      }
    }
  }

  private var projectPicker: some View {
    Picker("Projekt", selection: $preset.project) {
      Text("Wszystkie").tag(String?.none)
      ForEach(data.activeProjects) { Text("\($0.key) · \($0.name)").tag(Optional($0.key)) }
    }
  }

  private var isSaved: Bool {
    if case .saved = preset.taskSource { return true }
    return false
  }

  private func inboxKind(_ kind: WidgetInboxItem.Kind) -> Binding<Bool> {
    Binding(
      get: { preset.inboxKinds.contains(kind) },
      set: { on in
        var kinds = Set(preset.inboxKinds)
        if on { kinds.insert(kind) } else if kinds.count > 1 { kinds.remove(kind) }
        preset.inboxKinds = WidgetInboxItem.Kind.allCases.filter(kinds.contains)
      })
  }

  private func projectKey(_ key: String) -> Binding<Bool> {
    Binding(
      get: { preset.projectKeys.contains(key) },
      set: { on in
        preset.projectKeys.removeAll { $0 == key }
        if on { preset.projectKeys.append(key) }
      })
  }

  /// Treść podglądu z serwera, chwilę po ostatniej zmianie (wpisywanie nazwy nie pobiera nic nowego).
  private func loadPreview() async {
    guard preset.kind.hasOwnContent else { return }
    try? await Task.sleep(for: .milliseconds(300))
    guard !Task.isCancelled, let client = data.client else { return }
    guard let dashboard = try? await client.dashboard(),
      let fresh = try? await WidgetContentLoader.content(for: preset, dashboard: dashboard, data: data),
      !Task.isCancelled
    else { return }
    content = PresetSnapshot(presetID: preset.id, generatedAt: Date(), content: fresh)
  }
}

/// Widget w wybranym rozmiarze na tle tapety, z danymi z ostatniej migawki albo przykładem.
struct WidgetPreview: View {
  let preset: WidgetPreset
  let family: WidgetFamily
  let content: PresetSnapshot?

  private var size: CGSize {
    switch family {
    case .systemSmall: CGSize(width: 170, height: 170)
    case .systemLarge: CGSize(width: 364, height: 382)
    default: CGSize(width: 364, height: 170)
    }
  }

  var body: some View {
    let now = Date()
    let entry = SnapshotEntry(
      date: now, snapshot: WidgetStore().load() ?? .sample(now: now), preset: preset,
      content: content ?? .sample(preset.kind, presetID: preset.id, now: now))
    ViewThatFits(in: .horizontal) {
      card(entry)
      card(entry).scaleEffect(0.82).frame(width: size.width * 0.82, height: size.height * 0.82)
    }
    .frame(maxWidth: .infinity)
    .padding(.vertical, 24)
    .background(
      LinearGradient(
        colors: [Color(red: 0.8, green: 0.88, blue: 1), Color(red: 0.62, green: 0.74, blue: 0.95)],
        startPoint: .topLeading, endPoint: .bottomTrailing)
    )
    .animation(.snappy, value: family)
    .accessibilityElement(children: .contain)
    .accessibilityLabel("Podgląd widgetu \(preset.title)")
  }

  private func card(_ entry: SnapshotEntry) -> some View {
    Group {
      switch preset.kind {
      case .myDay: MyDayWidgetView(entry: entry, family: family)
      case .inbox: InboxWidgetView(entry: entry, family: family)
      default: ContentWidgetView(entry: entry, kind: preset.kind, family: family)
      }
    }
    .padding(16)
    .frame(width: size.width, height: size.height)
    .background(APColor.bg, in: .rect(cornerRadius: 22))
    .shadow(color: .black.opacity(0.12), radius: 10, y: 4)
    .allowsHitTesting(false)
  }
}

// MARK: Instrukcja

/// Jak dodać widget: iOS nie pozwala aplikacji samej położyć widgetu na ekranie, więc krótka instrukcja
/// z animacją ekranu startowego.
struct WidgetGuideView: View {
  @Environment(\.dismiss) private var dismiss

  private let steps = [
    ("Przytrzymaj puste miejsce na ekranie startowym, aż ikony zaczną drżeć.", "hand.tap"),
    ("Dotknij Edytuj, a potem Dodaj widget.", "plus.circle"),
    ("Wybierz Agents Project i rodzaj widgetu, potem Dodaj widget.", "square.grid.2x2"),
    ("Przytrzymaj widget i wybierz Edytuj widget, aby wskazać swoją konfigurację.", "slider.horizontal.3"),
  ]

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 20) {
          HomeScreenAnimation()
            .frame(maxWidth: .infinity)
          ForEach(Array(steps.enumerated()), id: \.offset) { i, step in
            HStack(alignment: .top, spacing: 12) {
              Text("\(i + 1)")
                .font(.footnote.bold())
                .foregroundStyle(APColor.onAccent)
                .frame(width: 24, height: 24)
                .background(APColor.blue, in: .circle)
                .accessibilityHidden(true)
              VStack(alignment: .leading, spacing: 4) {
                Text(step.0)
              }
              Spacer(minLength: 0)
              Image(systemName: step.1).foregroundStyle(APColor.sub).accessibilityHidden(true)
            }
            .accessibilityElement(children: .combine)
            .accessibilityLabel("Krok \(i + 1): \(step.0)")
          }
          Text("Twoje konfiguracje są od razu na liście w edycji widgetu. Zmiana w aplikacji odświeża widget w ciągu sekundy.")
            .font(.footnote)
            .foregroundStyle(APColor.sub)
        }
        .padding()
      }
      .navigationTitle("Widget na ekranie startowym")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .confirmationAction) { Button("Gotowe") { dismiss() } }
      }
    }
    .presentationDetents([.large])
  }
}

/// Telefon z drżącymi ikonami; widget wjeżdża na ekran, potem pętla od nowa. Bez animacji przy
/// „Ogranicz ruch”: od razu stan końcowy.
struct HomeScreenAnimation: View {
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  enum Phase: CaseIterable { case idle, jiggle, widget, settled }

  var body: some View {
    Group {
      if reduceMotion {
        phone(.settled)
      } else {
        PhaseAnimator(Phase.allCases) { phase in
          phone(phase)
        } animation: { phase in
          switch phase {
          case .idle: .easeInOut(duration: 0.8)
          case .jiggle: .easeInOut(duration: 0.12).repeatCount(9, autoreverses: true)
          case .widget: .spring(duration: 0.6, bounce: 0.3)
          case .settled: .easeInOut(duration: 1.6)
          }
        }
      }
    }
    .accessibilityHidden(true)
  }

  private func phone(_ phase: Phase) -> some View {
    let editing = phase == .jiggle || phase == .widget
    let shows = phase == .widget || phase == .settled
    return ZStack(alignment: .top) {
      RoundedRectangle(cornerRadius: 30)
        .fill(LinearGradient(colors: [Color(red: 0.8, green: 0.88, blue: 1), Color(red: 0.55, green: 0.68, blue: 0.94)], startPoint: .top, endPoint: .bottom))
      RoundedRectangle(cornerRadius: 30).stroke(APColor.ink.opacity(0.8), lineWidth: 5)
      VStack(spacing: 10) {
        Capsule().fill(APColor.ink.opacity(0.8)).frame(width: 50, height: 14).padding(.top, 10)
        RoundedRectangle(cornerRadius: 12)
          .fill(APColor.bg)
          .overlay(alignment: .topLeading) {
            VStack(alignment: .leading, spacing: 4) {
              HStack(spacing: 4) {
                Icon(.home, size: 9)
                Text("Mój dzień").font(.system(size: 8, weight: .bold))
              }
              .foregroundStyle(APColor.sub)
              Text("3").font(.system(size: 18, weight: .bold))
              Capsule().fill(APColor.red).frame(width: 40, height: 4)
              Capsule().fill(APColor.agent).frame(width: 52, height: 4)
            }
            .padding(8)
          }
          .frame(width: 130, height: 62)
          .scaleEffect(shows ? 1 : 0.4)
          .opacity(shows ? 1 : 0)
        LazyVGrid(columns: Array(repeating: GridItem(.fixed(26), spacing: 10), count: 4), spacing: 10) {
          ForEach(0..<8) { i in
            RoundedRectangle(cornerRadius: 7)
              .fill([APColor.blue, APColor.green, APColor.amber, APColor.agent][i % 4].opacity(0.85))
              .frame(width: 26, height: 26)
              .rotationEffect(.degrees(editing ? (i.isMultiple(of: 2) ? 4 : -4) : 0))
          }
        }
        .offset(y: shows ? 0 : -30)
        Spacer()
      }
      if phase == .jiggle {
        Image(systemName: "plus")
          .font(.system(size: 11, weight: .bold))
          .foregroundStyle(APColor.ink)
          .frame(width: 22, height: 22)
          .background(.white, in: .circle)
          .offset(x: -50, y: 30)
      }
    }
    .frame(width: 160, height: 290)
  }
}

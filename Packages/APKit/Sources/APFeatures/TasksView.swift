import APCore
import APDesign
import APNetworking
import SwiftUI

/// Lista zadań z filtrami w chipach (osoba, status, projekt, priorytet, termin, etykieta, tekst) i zapisanymi
/// filtrami. Dane z pamięci podręcznej, więc lista działa bez sieci; filtr liczony na telefonie
/// (`TaskFilter.matches`) tak samo jak na serwerze.
struct TasksView: View {
  @Environment(AppData.self) private var data
  @Environment(Router.self) private var router
  @Environment(\.horizontalSizeClass) private var sizeClass
  @AppStorage("tasks.filter") private var stored = Data()
  @State private var filter = TaskFilter(assignee: "me")
  @State private var tasks: [TaskItem] = []
  @State private var projects: [ProjectItem] = []
  @State private var saved: [SavedFilter] = []
  @State private var labels: [TaskLabel] = []
  @State private var naming = false
  @State private var filterName = ""
  @State private var picking: Chip?
  @State private var loaded = false
  /// Szeroki układ: zadanie wyróżnione klawiaturą (strzałki); spacja albo Enter otwiera je obok.
  @State private var selected: String?
  @FocusState private var searchFocused: Bool

  enum Chip: String, Identifiable {
    case person
    var id: String { rawValue }
  }

  var body: some View {
    // Filtr raz na przebieg `body` (wcześniej sześć przejść po wszystkich zadaniach: po jednym na status
    // i dwa na sprawdzenie pustej listy).
    let groups = Dictionary(grouping: visible, by: \.status)
    List(selection: sizeClass == .compact ? nil : $selected) {
      Section {
        chips
          .listRowInsets(EdgeInsets(top: 4, leading: 0, bottom: 4, trailing: 0))
          .listRowBackground(Color.clear)
      }
      ForEach(TaskStatus.allCases, id: \.self) { status in
        if let items = groups[status], !items.isEmpty {
          Section {
            ForEach(items) { task in
              TaskListRow(task: task, today: data.today)
                .tag(task.key)
            }
          } header: {
            HStack {
              StatusLozenge(status)
              Text("\(items.count)").foregroundStyle(APColor.sub)
            }
            .accessibilityElement(children: .combine)
            .accessibilityHeading()
          }
        }
      }
      if loaded && groups.isEmpty {
        ContentUnavailableView {
          Label(filter.isEmpty ? "Nie ma jeszcze zadań" : "Brak zadań dla tych filtrów", systemImage: "line.3.horizontal.decrease.circle")
        } description: {
          Text(filter.isEmpty ? "W projektach, do których masz dostęp, nie ma zadań." : "Zmień albo wyczyść filtry.")
        } actions: {
          if !filter.isEmpty { Button("Wyczyść filtry") { filter = TaskFilter() } }
        }
      }
    }
    .listStyle(.insetGrouped)
    .navigationTitle("Zadania")
    .searchable(text: Binding(get: { filter.q ?? "" }, set: { filter.q = $0.isEmpty ? nil : $0 }), prompt: "Filtruj zadania")
    .searchFocused($searchFocused)
    .onChange(of: router.filterRequest) { if router.tab == .tasks { searchFocused = true } }
    // Inspektor otwarty: strzałki od razu pokazują w nim wyróżnione zadanie.
    .onChange(of: selected) { _, key in
      if let key, router.taskSheet != nil { router.taskSheet = key }
    }
    .onKeyPress(keys: [.space, .return]) { _ in
      guard let selected else { return .ignored }
      router.open(.task(selected), compact: false)
      return .handled
    }
    .toolbar {
      ToolbarItem(placement: .secondaryAction) { savedMenu }
    }
    .refreshable { await data.engine.startOrRefresh() }
    .task(id: "\(data.revision(of: .task))") { await load() }
    .task { await loadMeta() }
    .onChange(of: filter) { _, new in stored = (try? JSONEncoder().encode(new)) ?? Data() }
    .onAppear {
      if let f = try? JSONDecoder().decode(TaskFilter.self, from: stored) { filter = f }
    }
    .alert("Zapisz filtr", isPresented: $naming) {
      TextField("Nazwa", text: $filterName)
      Button("Anuluj", role: .cancel) {}
      Button("Zapisz") { Task { await saveFilter() } }
    }
    .sheet(item: $picking) { _ in
      PersonPicker(selected: nil) { person in filter.assignee = person?.id ?? "none" }
    }
  }

  private var visible: [TaskItem] {
    tasks.filter { filter.matches($0, me: data.me?.id, today: data.today) }
  }

  // MARK: Chipy

  private var chips: some View {
    ScrollView(.horizontal, showsIndicators: false) {
      HStack(spacing: 8) {
        Menu {
          Button("Moje") { filter.assignee = "me" }
          Button("Wszyscy") { filter.assignee = nil }
          Button("Nieprzypisane") { filter.assignee = "none" }
          Button("Wybierz osobę…") { picking = .person }
        } label: {
          FilterChip(title: "Osoba", value: assigneeText, active: filter.assignee != nil)
        }
        Menu {
          Button("Wszystkie") { filter.status = nil }
          ForEach(TaskStatus.allCases, id: \.self) { s in Button(s.label) { filter.status = s } }
        } label: {
          FilterChip(title: "Status", value: filter.status?.label, active: filter.status != nil)
        }
        Menu {
          Button("Wszystkie") { filter.project = nil }
          Button("Bez projektu") { filter.project = "none" }
          ForEach(projects.filter { $0.status == .active }) { p in Button(p.name) { filter.project = p.key } }
        } label: {
          FilterChip(title: "Projekt", value: projectText, active: filter.project != nil)
        }
        Menu {
          Button("Wszystkie") { filter.priority = nil }
          ForEach(TaskPriority.allCases.reversed(), id: \.self) { p in Button(p.label) { filter.priority = p } }
        } label: {
          FilterChip(title: "Priorytet", value: filter.priority?.label, active: filter.priority != nil)
        }
        Menu {
          Button("Dowolny") { filter.due = nil }
          ForEach(TaskFilter.Due.allCases, id: \.self) { d in Button(d.label) { filter.due = d } }
        } label: {
          FilterChip(title: "Termin", value: filter.due?.label, active: filter.due != nil)
        }
        if !labels.isEmpty {
          Menu {
            Button("Wszystkie") { filter.label = nil }
            ForEach(labels) { l in Button(l.name) { filter.label = l.name } }
          } label: {
            FilterChip(title: "Etykieta", value: filter.label, active: filter.label != nil)
          }
        }
        if !filter.isEmpty {
          Button {
            filter = TaskFilter()
          } label: {
            // Obszar dotyku 44 pt bez podnoszenia paska chipów.
            Text("Wyczyść").padding(.vertical, 13).contentShape(.rect)
          }
          .font(.subheadline)
          .foregroundStyle(APColor.blue)
          .padding(.vertical, -13)
        }
      }
      .padding(.horizontal, 16)
    }
  }

  private var assigneeText: String? {
    switch filter.assignee {
    case nil: nil
    case "me": "Moje"
    case "none": "Nieprzypisane"
    case let id?: tasks.first { $0.assignee?.id == id }?.assignee?.name ?? "Wybrana osoba"
    }
  }

  private var projectText: String? {
    switch filter.project {
    case nil: nil
    case "none": "Bez projektu"
    case let key?: projects.first { $0.key == key }?.name ?? key
    }
  }

  // MARK: Zapisane filtry

  private var savedMenu: some View {
    Menu {
      if !saved.isEmpty {
        Section("Zapisane filtry") {
          ForEach(saved) { f in
            Button(f.name) { filter = f.filter }
          }
        }
      }
      Button("Zapisz bieżący filtr…", systemImage: "bookmark") {
        filterName = ""
        naming = true
      }
      .disabled(filter.query.isEmpty || data.client == nil)
      if !saved.isEmpty {
        Menu("Usuń zapisany filtr", systemImage: "trash") {
          ForEach(saved) { f in
            Button(f.name, role: .destructive) { Task { await deleteFilter(f) } }
          }
        }
      }
    } label: {
      Label("Zapisane filtry", systemImage: "bookmark")
    }
  }

  private func load() async {
    tasks = await data.tasks()
    loaded = true
  }

  private func loadMeta() async {
    projects = await data.projects()
    guard let client = data.client else { return }
    async let s = try? client.savedFilters()
    async let l = try? client.labels()
    saved = await s ?? []
    labels = await l ?? []
  }

  private func saveFilter() async {
    let name = filterName.trimmingCharacters(in: .whitespaces)
    guard !name.isEmpty, let client = data.client else { return }
    do {
      saved.append(try await client.saveFilter(name: String(name.prefix(60)), filter: filter))
    } catch {
      data.banner = TaskEditor.message(error)
    }
  }

  private func deleteFilter(_ f: SavedFilter) async {
    guard let client = data.client else { return }
    do {
      try await client.deleteSavedFilter(f.id)
      saved.removeAll { $0.id == f.id }
    } catch {
      data.banner = TaskEditor.message(error)
    }
  }
}

/// Chip filtra: nazwa, wybrana wartość, aktywny w kolorze akcentu.
struct FilterChip: View {
  let title: String
  let value: String?
  let active: Bool

  var body: some View {
    HStack(spacing: 4) {
      Text(value.map { "\(title): \($0)" } ?? title).lineLimit(1)
      Image(systemName: "chevron.down").font(.caption2.weight(.semibold))
    }
    .font(.subheadline)
    .padding(.horizontal, 12)
    .padding(.vertical, 7)
    .foregroundStyle(active ? APColor.blue : APColor.ink)
    .background(active ? APColor.bluebg : APColor.soft, in: .capsule)
    .accessibilityLabel(value.map { "\(title): \($0)" } ?? "\(title), dowolny")
  }
}

/// Wiersz zadania z gestami: Gotowe (w prawo), Przypisz do mnie (w lewo).
struct TaskListRow: View {
  let task: TaskItem
  let today: String
  var showsAssignee = true
  @Environment(AppData.self) private var data
  @Environment(Router.self) private var router
  @Environment(\.horizontalSizeClass) private var sizeClass

  var body: some View {
    Button {
      router.open(.task(task.key), compact: sizeClass == .compact)
    } label: {
      TaskRow(task: task, today: today, showsAssignee: showsAssignee)
    }
    .buttonStyle(.plain)
    .swipeActions(edge: .leading) {
      if data.canWrite && task.status != .done {
        Button("Gotowe", systemImage: "checkmark") { Task { await data.setStatus(.done, of: task) } }
          .tint(APColor.green)
      }
    }
    .swipeActions(edge: .trailing) {
      if data.canWrite, let me = data.me, task.assignee?.id != me.id {
        Button("Przypisz do mnie", systemImage: "person.crop.circle.badge.plus") {
          var changed = task
          changed.assignee = Principal(id: me.id, name: me.name, avatarColor: me.avatarColor)
          Task { await data.enqueue(.assignTask(task: task.key, assigneeId: me.id), changed: changed) }
        }
        .tint(APColor.blue)
      }
    }
    .hoverEffect(.highlight)
    .draggableLink(data.webURL(for: .task(task.key)), title: "\(task.key) \(task.title)")
    .accessibilityActions { TaskRowAccessibility.actions(task, data: data) }
    .contextMenu {
      OpenInWindowButton(route: .task(task.key))
      if data.canWrite {
        Menu("Status") {
          ForEach(TaskStatus.allCases, id: \.self) { s in
            Button(s.label) { Task { await data.setStatus(s, of: task) } }
          }
        }
      }
      if let url = data.webURL(for: .task(task.key)) {
        ShareLink(item: url) { Label("Udostępnij link", systemImage: "square.and.arrow.up") }
      }
    }
  }
}

/// Wiersz zadania: priorytet, tytuł, klucz, projekt, etykiety, termin, podzadania i osoba.
struct TaskRow: View {
  let task: TaskItem
  var today: String = DateText.today()
  var showsAssignee = true
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    HStack(alignment: .top, spacing: 10) {
      PriorityIcon(task.priority).padding(.top, 3)
      VStack(alignment: .leading, spacing: 4) {
        Text(task.title)
          .font(.body)
          .foregroundStyle(task.status == .done ? APColor.sub : APColor.ink)
          .strikethrough(task.status == .done)
          .adaptiveLineLimit(2)
        // W jednej linii (skraca się nazwa projektu); przy dużym tekście jedno pod drugim zamiast ucinania.
        if typeSize >= .xxLarge {
          VStack(alignment: .leading, spacing: 2) { meta }
        } else {
          HStack(spacing: 8) { meta }
        }
        if let labels = task.labels, !labels.isEmpty {
          AdaptiveStack(spacing: 4) { ForEach(labels.prefix(4)) { LabelChip($0.name, color: $0.color) } }
        }
      }
      Spacer(minLength: 0)
      if showsAssignee, let assignee = task.assignee {
        if assignee.kind == .agent {
          Avatar(agentNamed: assignee.name, size: 24)
        } else {
          Avatar(name: assignee.name, colorHex: assignee.avatarColor, size: 24)
        }
      }
    }
    .padding(.vertical, 2)
    .contentShape(.rect)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(A11yText.task(task, today: today, showsAssignee: showsAssignee))
    .accessibilityValue(A11yText.taskValue(task))
  }

  @ViewBuilder private var meta: some View {
    TaskKey(task.key).fixedSize()
    if let project = task.project {
      Text(project.name).font(.caption).foregroundStyle(APColor.sub).adaptiveLineLimit(1)
    }
    if let due = task.dueDate {
      Label(DateText.dueLabel(due, today: today), systemImage: "calendar")
        .font(.caption)
        .labelStyle(.titleAndIcon)
        .foregroundStyle(due < today && task.status != .done ? APColor.red : APColor.sub)
        .fixedSize()
    }
    if let sub = task.subtasks, sub.total > 0 {
      Label("\(sub.done)/\(sub.total)", systemImage: "checklist").font(.caption).foregroundStyle(APColor.sub)
        .fixedSize()
    }
    if let comments = task.comments, comments > 0 {
      Label("\(comments)", systemImage: "bubble.left").font(.caption).foregroundStyle(APColor.sub).fixedSize()
    }
  }
}

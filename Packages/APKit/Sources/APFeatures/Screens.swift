import APCore
import APDesign
import SwiftUI

/// Ekran dla trasy. Listy czytają pamięć podręczną (działają bez sieci) i odświeżają się, gdy
/// synchronizacja zmieni obiekty danego rodzaju.
struct RouteView: View {
  let route: Route

  var body: some View {
    switch route {
    case .myDay: MyDayView()
    case .tasks: TasksView()
    case .task(let key): TaskDetailView(key: key)
    case .projects: ProjectsView()
    case .project(let key): ProjectView(key: key)
    case .proposals: ProposalsView()
    case .more: MoreView()
    case .notifications: NotificationsView()
    case .search: SearchView()
    case .notes: WebOnlyView(route: route, title: "Notatki", icon: .note)
    case .note(let key): WebOnlyView(route: route, title: key, icon: .note)
    case .diagrams: WebOnlyView(route: route, title: "Diagramy", icon: .diagram)
    case .diagram(let key): WebOnlyView(route: route, title: key, icon: .diagram)
    case .artifacts: WebOnlyView(route: route, title: "Artefakty", icon: .artifact)
    case .artifact(let key): WebOnlyView(route: route, title: key, icon: .artifact)
    case .activity: WebOnlyView(route: route, title: "Aktywność", icon: .pulse)
    case .trash: WebOnlyView(route: route, title: "Kosz", icon: .trash)
    case .admin(let section): WebOnlyView(route: route, title: section.title, icon: section.icon)
    }
  }
}

// MARK: Mój dzień

struct MyDayView: View {
  @Environment(AppData.self) private var data
  @State private var tasks: [TaskItem] = []
  @State private var loaded = false

  var body: some View {
    List {
      if let me = data.me {
        Section {
          VStack(alignment: .leading, spacing: 4) {
            Text("Dzień dobry, \(me.name.split(separator: " ").first.map(String.init) ?? me.name)")
              .font(.title2.bold())
            Text(Date.now.formatted(.dateTime.weekday(.wide).day().month(.wide)))
              .font(.subheadline)
              .foregroundStyle(APColor.sub)
          }
          .listRowBackground(Color.clear)
          .listRowInsets(EdgeInsets(top: 8, leading: 0, bottom: 8, trailing: 0))
        }
      }
      ForEach(groups, id: \.title) { group in
        Section(group.title) {
          ForEach(group.tasks) { task in
            NavigationLink(value: Route.task(task.key)) { TaskRow(task: task, showsAssignee: false) }
          }
        }
      }
      if loaded && tasks.isEmpty {
        ContentUnavailableView(
          "Nic na dziś", systemImage: "checkmark.circle",
          description: Text("Nie masz otwartych zadań przypisanych do siebie."))
      }
    }
    .listStyle(.insetGrouped)
    .navigationTitle("Mój dzień")
    .refreshable { await data.engine.startOrRefresh() }
    .task(id: data.revision(of: .task) &+ (data.me == nil ? 0 : 1)) {
      guard let me = data.me else { return }
      tasks = await data.tasks(assignee: me.id).filter { $0.status != .done }
      loaded = true
    }
  }

  private var groups: [(title: String, tasks: [TaskItem])] {
    let today = Date.now.formatted(.iso8601.year().month().day())
    let overdue = tasks.filter { ($0.dueDate ?? "9999") < today }
    let due = tasks.filter { $0.dueDate == today }
    let rest = tasks.filter { !overdue.contains($0) && !due.contains($0) }
    return [("Po terminie", overdue), ("Na dziś", due), ("Moje zadania", rest)].filter { !$0.tasks.isEmpty }
  }
}

// MARK: Zadania

struct TasksView: View {
  @Environment(AppData.self) private var data
  @State private var tasks: [TaskItem] = []
  @AppStorage("tasks.scope") private var scope = Scope.mine

  enum Scope: String, CaseIterable {
    case mine, all
    var title: String { self == .mine ? "Moje" : "Wszystkie" }
  }

  var body: some View {
    List {
      Picker("Zakres", selection: $scope) {
        ForEach(Scope.allCases, id: \.self) { Text($0.title) }
      }
      .pickerStyle(.segmented)
      .listRowBackground(Color.clear)
      .listRowInsets(EdgeInsets())
      ForEach(TaskStatus.allCases, id: \.self) { status in
        let items = tasks.filter { $0.status == status }
        if !items.isEmpty {
          Section {
            ForEach(items) { task in
              NavigationLink(value: Route.task(task.key)) { TaskRow(task: task, showsAssignee: scope == .all) }
            }
          } header: {
            HStack {
              StatusLozenge(status)
              Text("\(items.count)").foregroundStyle(APColor.sub)
            }
          }
        }
      }
      if tasks.isEmpty {
        ContentUnavailableView("Brak zadań", systemImage: "list.bullet", description: Text(emptyText))
      }
    }
    .listStyle(.insetGrouped)
    .navigationTitle("Zadania")
    .refreshable { await data.engine.startOrRefresh() }
    .task(id: "\(data.revision(of: .task))-\(scope.rawValue)-\(data.me?.id ?? "")") {
      tasks = await data.tasks(assignee: scope == .mine ? data.me?.id : nil)
    }
  }

  private var emptyText: String {
    scope == .mine ? "Nie masz przypisanych zadań." : "W projektach, do których masz dostęp, nie ma zadań."
  }
}

/// Wiersz zadania: klucz, tytuł, priorytet, status, projekt, termin i osoba.
struct TaskRow: View {
  let task: TaskItem
  var showsAssignee = true

  var body: some View {
    HStack(alignment: .top, spacing: 10) {
      PriorityIcon(task.priority).padding(.top, 3)
      VStack(alignment: .leading, spacing: 4) {
        Text(task.title).font(.body).lineLimit(2)
        HStack(spacing: 8) {
          TaskKey(task.key)
          if let project = task.project {
            Text(project.name).font(.caption).foregroundStyle(APColor.sub).lineLimit(1)
          }
          if let due = task.dueDate, let date = try? Date(due, strategy: .iso8601.year().month().day()) {
            Label(date.formatted(.dateTime.day().month(.abbreviated)), systemImage: "calendar")
              .font(.caption)
              .foregroundStyle(due < Date.now.formatted(.iso8601.year().month().day()) ? APColor.red : APColor.sub)
          }
        }
      }
      Spacer(minLength: 0)
      if showsAssignee, let assignee = task.assignee {
        Avatar(name: assignee.name, colorHex: assignee.avatarColor, size: 24)
      }
    }
    .padding(.vertical, 2)
    .accessibilityElement(children: .combine)
  }
}

/// Szczegóły zadania (pełny ekran zadania powstaje w I3). Status można zmienić także bez sieci.
struct TaskDetailView: View {
  let key: String
  @Environment(AppData.self) private var data
  @State private var task: TaskItem?
  @State private var missing = false

  var body: some View {
    Group {
      if let task {
        List {
          Section {
            VStack(alignment: .leading, spacing: 8) {
              TaskKey(task.key)
              Text(task.title).font(.title3.bold())
            }
            .padding(.vertical, 4)
          }
          Section {
            Menu {
              ForEach(TaskStatus.allCases, id: \.self) { status in
                Button(status.label) { Task { await data.setStatus(status, of: task) } }
              }
            } label: {
              LabeledContent("Status") { StatusLozenge(task.status) }
            }
            LabeledContent("Priorytet") {
              HStack(spacing: 6) {
                PriorityIcon(task.priority)
                Text(task.priority.label)
              }
            }
            LabeledContent("Osoba") {
              if let assignee = task.assignee {
                HStack(spacing: 6) {
                  Avatar(name: assignee.name, colorHex: assignee.avatarColor, size: 20)
                  Text(assignee.name)
                }
              } else {
                Text("Nieprzypisane").foregroundStyle(APColor.sub)
              }
            }
            if let project = task.project {
              NavigationLink(value: Route.project(project.key)) { LabeledContent("Projekt", value: project.name) }
            }
            if let due = task.dueDate { LabeledContent("Termin", value: due) }
          }
          if let url = data.webURL(for: .task(task.key)) {
            Section { Link("Otwórz w przeglądarce", destination: url) }
          }
        }
        .listStyle(.insetGrouped)
      } else if missing {
        ContentUnavailableView(
          "Brak zadania", systemImage: "questionmark.square.dashed",
          description: Text("Zadanie \(key) nie istnieje albo nie masz do niego dostępu."))
      } else {
        ProgressView()
      }
    }
    .navigationTitle(key)
    .navigationBarTitleDisplayMode(.inline)
    .task(id: data.revision(of: .task)) {
      task = await data.task(key, refresh: false)
    }
    .task {
      task = await data.task(key, refresh: true)
      missing = task == nil
    }
  }
}

// MARK: Projekty

struct ProjectsView: View {
  @Environment(AppData.self) private var data
  @State private var projects: [ProjectItem] = []
  @State private var showsArchived = false

  var body: some View {
    List {
      ForEach(projects.filter { showsArchived || $0.status == .active }) { project in
        NavigationLink(value: Route.project(project.key)) { ProjectRow(project: project) }
      }
      if projects.isEmpty {
        ContentUnavailableView(
          "Brak projektów", systemImage: "folder", description: Text("Nie należysz jeszcze do żadnego projektu."))
      }
    }
    .listStyle(.insetGrouped)
    .navigationTitle("Projekty")
    .toolbar {
      ToolbarItem(placement: .secondaryAction) {
        Toggle("Pokaż zarchiwizowane", isOn: $showsArchived)
      }
    }
    .refreshable { await data.engine.startOrRefresh() }
    .task(id: data.revision(of: .project)) { projects = await data.projects() }
  }
}

struct ProjectRow: View {
  let project: ProjectItem

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      HStack {
        Text(project.name).font(.body.weight(.semibold))
        TaskKey(project.key)
        if project.status == .archived { Lozenge("Archiwum") }
      }
      ProgressView(value: Double(project.stats.done), total: Double(max(project.stats.tasks, 1)))
        .tint(APColor.green)
      Text("\(project.stats.done) z \(project.stats.tasks) zadań zrobione")
        .font(.caption)
        .foregroundStyle(APColor.sub)
    }
    .padding(.vertical, 2)
  }
}

struct ProjectView: View {
  let key: String
  @Environment(AppData.self) private var data
  @State private var project: ProjectItem?
  @State private var tasks: [TaskItem] = []

  var body: some View {
    List {
      if let project {
        Section {
          ProjectRow(project: project)
          if !project.description.isEmpty {
            Text(project.description).font(.subheadline).foregroundStyle(APColor.sub).lineLimit(4)
          }
        }
      }
      ForEach(TaskStatus.allCases, id: \.self) { status in
        let items = tasks.filter { $0.status == status }
        if !items.isEmpty {
          Section {
            ForEach(items) { task in
              NavigationLink(value: Route.task(task.key)) { TaskRow(task: task) }
            }
          } header: {
            HStack {
              StatusLozenge(status)
              Text("\(items.count)").foregroundStyle(APColor.sub)
            }
          }
        }
      }
    }
    .listStyle(.insetGrouped)
    .navigationTitle(project?.name ?? key)
    .task(id: "\(data.revision(of: .task))-\(data.revision(of: .project))") {
      project = await data.project(key, refresh: false)
      tasks = await data.tasks(project: key)
    }
  }
}

// MARK: Propozycje, Więcej, ekrany z webu

struct ProposalsView: View {
  @Environment(AppData.self) private var data

  var body: some View {
    List {
      Section {
        LabeledContent("Oczekujące propozycje", value: "\(data.pendingProposals)")
      } footer: {
        Text("Propozycje agentów rozpatrzysz na razie w przeglądarce.")
      }
      if let url = data.webURL(for: .proposals) {
        Link("Otwórz propozycje w przeglądarce", destination: url)
      }
    }
    .listStyle(.insetGrouped)
    .navigationTitle("Propozycje")
    .refreshable { await data.engine.refreshCounts() }
  }
}

struct MoreView: View {
  @Environment(AppData.self) private var data
  @Environment(AppModel.self) private var model
  @State private var confirming = false

  var body: some View {
    List {
      if let me = data.me ?? model.me {
        Section {
          HStack(spacing: 12) {
            Avatar(name: me.name, colorHex: me.avatarColor, size: 44)
            VStack(alignment: .leading, spacing: 2) {
              Text(me.name).font(.headline)
              Text(me.email).font(.subheadline).foregroundStyle(APColor.sub)
            }
          }
        }
      }
      Section("Przestrzeń") {
        row("Notatki", .note, .notes)
        row("Diagramy", .diagram, .diagrams)
        row("Artefakty", .artifact, .artifacts)
        row("Aktywność", .pulse, .activity)
        row("Kosz", .trash, .trash)
      }
      if data.me?.role == .admin {
        Section("Administracja") {
          ForEach(Route.AdminSection.allCases, id: \.self) { row($0.title, $0.icon, .admin($0)) }
        }
      }
      Section("Serwer") {
        LabeledContent("Serwer", value: model.profile?.name ?? "")
        LabeledContent("Adres", value: model.connection?.server.host() ?? "")
        LabeledContent("Synchronizacja") { SyncIndicator(state: data.syncState) }
      }
      Section {
        Button("Wyloguj", role: .destructive) { confirming = true }
      }
      #if DEBUG
        Section("Debug") {
          NavigationLink("Katalog komponentów") { DesignCatalog() }
        }
      #endif
    }
    .listStyle(.insetGrouped)
    .navigationTitle("Więcej")
    .confirmationDialog("Wylogować to urządzenie?", isPresented: $confirming, titleVisibility: .visible) {
      Button("Wyloguj", role: .destructive) { Task { await model.signOut() } }
    }
  }

  private func row(_ title: String, _ icon: APIcon, _ route: Route) -> some View {
    NavigationLink(value: route) {
      Label { Text(title) } icon: { Icon(icon, size: 18).foregroundStyle(APColor.sub) }
    }
  }
}

/// Ekran, który w aplikacji jeszcze nie powstał: opis i link do tej samej strony w webie.
struct WebOnlyView: View {
  let route: Route
  let title: String
  let icon: APIcon
  @Environment(AppData.self) private var data

  var body: some View {
    ContentUnavailableView {
      Label { Text(title) } icon: { Icon(icon, size: 40).foregroundStyle(APColor.sub) }
    } description: {
      Text("Ten widok jest na razie dostępny w przeglądarce.")
    } actions: {
      if let url = data.webURL(for: route) {
        Link("Otwórz w przeglądarce", destination: url).buttonStyle(.glassProminent)
      }
    }
    .navigationTitle(title)
    .navigationBarTitleDisplayMode(.inline)
  }
}

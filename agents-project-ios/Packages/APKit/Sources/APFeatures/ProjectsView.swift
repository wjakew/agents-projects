import APCore
import APDesign
import APNetworking
import QuickLook
import SwiftUI

/// Projekty: aktywne i zarchiwizowane.
struct ProjectsView: View {
  @Environment(AppData.self) private var data
  @Environment(Router.self) private var router
  @State private var projects: [ProjectItem] = []
  @State private var scope = ProjectItem.Status.active

  var body: some View {
    List {
      Picker("Projekty", selection: $scope) {
        Text("Aktywne").tag(ProjectItem.Status.active)
        Text("Zarchiwizowane").tag(ProjectItem.Status.archived)
      }
      .pickerStyle(.segmented)
      .listRowBackground(Color.clear)
      .listRowInsets(EdgeInsets())
      ForEach(projects.filter { $0.status == scope }) { project in
        NavigationLink(value: Route.project(project.key)) { ProjectRow(project: project) }
      }
      if projects.filter({ $0.status == scope }).isEmpty {
        ContentUnavailableView {
          Label(scope == .active ? "Nie ma jeszcze projektów" : "Brak zarchiwizowanych projektów", systemImage: "folder")
        } description: {
          Text(scope == .active ? "Nie należysz jeszcze do żadnego aktywnego projektu." : "Zarchiwizowane projekty pojawią się tutaj.")
        } actions: {
          if scope == .active && data.canWrite {
            Button("Utwórz projekt") { router.create = .project }
          }
        }
      }
    }
    .listStyle(.insetGrouped)
    .navigationTitle("Projekty")
    .refreshable { await data.engine.startOrRefresh() }
    .task(id: data.revision(of: .project)) { projects = await data.projects() }
  }
}

struct ProjectRow: View {
  let project: ProjectItem

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack {
        Text(project.name).font(.body.weight(.semibold)).adaptiveLineLimit(1)
        TaskKey(project.key)
        Spacer()
        if let lead = project.lead { Avatar(name: lead.name, colorHex: lead.avatarColor, size: 22) }
      }
      ProgressView(value: Double(project.stats.done), total: Double(max(project.stats.tasks, 1)))
        .tint(APColor.green)
      Text("\(project.stats.done) z \(Text.plural(project.stats.tasks, ("zadania", "zadań", "zadań"))) gotowe")
        .font(.caption)
        .foregroundStyle(APColor.sub)
    }
    .padding(.vertical, 2)
  }
}

/// Projekt z zakładkami: Tablica, Notatki, Pliki, Dyskusja, Szczegóły.
struct ProjectView: View {
  let key: String
  @Environment(AppData.self) private var data
  @Environment(Router.self) private var router
  @Environment(\.horizontalSizeClass) private var sizeClass
  @State private var project: ProjectItem?
  @State private var tab = Tab.board
  @State private var missing = false

  enum Tab: String, CaseIterable {
    case board, notes, files, discussion, details
    var title: String {
      switch self {
      case .board: "Tablica"
      case .notes: "Notatki"
      case .files: "Pliki"
      case .discussion: "Dyskusja"
      case .details: "Szczegóły"
      }
    }
  }

  var body: some View {
    VStack(spacing: 0) {
      Picker("Widok", selection: $tab) {
        ForEach(Tab.allCases, id: \.self) { Text($0.title) }
      }
      .pickerStyle(.segmented)
      .padding(.horizontal, 16)
      .padding(.top, 8)
      if missing {
        ContentUnavailableView(
          "Nie znaleziono projektu", systemImage: "folder.badge.questionmark",
          description: Text("Projekt \(key) nie istnieje albo nie masz do niego dostępu."))
      } else {
        switch tab {
        case .board: BoardView(project: key)
        case .notes: ProjectNotes(key: key)
        case .files: ProjectFiles(key: key)
        case .discussion: ProjectDiscussion(key: key)
        case .details:
          if let project { ProjectDetails(project: project) } else { ProgressView().frame(maxHeight: .infinity) }
        }
      }
    }
    .navigationTitle(project?.name ?? key)
    .navigationBarTitleDisplayMode(.inline)
    .toolbar {
      if data.assistantAvailable && !missing {
        ToolbarItem(placement: .primaryAction) {
          Button("Zapytaj agenta", systemImage: "sparkles") {
            router.open(.agentNew(AssistantContext(type: .project, key: key)), compact: sizeClass == .compact)
          }
        }
      }
      if data.canWrite && !missing {
        ToolbarItem(placement: .primaryAction) {
          Button("Nowe zadanie", systemImage: "plus") {
            router.create = .task(NewTaskDefaults(project: key))
          }
        }
      }
    }
    .task(id: data.revision(of: .project)) {
      project = await data.project(key, refresh: false)
    }
    .task {
      project = await data.project(key, refresh: true)
      missing = project == nil
    }
  }
}

/// Notatki projektu: ta sama lista co w zakładce Notatki, zawężona do projektu.
private struct ProjectNotes: View {
  let key: String

  var body: some View { NotesListView(project: key) }
}

/// Pliki projektu: lista, podgląd, wysyłanie i usuwanie.
private struct ProjectFiles: View {
  let key: String
  @Environment(AppData.self) private var data
  @State private var files: [Attachment] = []
  @State private var error: String?
  @State private var preview: URL?
  @State private var progress: Double?
  @State private var picker: Picker?

  enum Picker: String, Identifiable {
    case photos, files
    var id: String { rawValue }
  }

  var body: some View {
    List {
      ForEach(files) { file in
        Button {
          Task {
            do { preview = try await data.client?.download(file) } catch { self.error = TaskEditor.message(error) }
          }
        } label: {
          AttachmentRow(file: file)
        }
        .buttonStyle(.plain)
        .swipeActions {
          if data.canWrite {
            Button("Usuń", role: .destructive) { Task { await remove(file) } }
          }
        }
      }
      if let progress { ProgressView("Wysyłanie…", value: progress) }
      if let error { Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(APColor.red) }
      if data.canWrite {
        Menu {
          Button("Zdjęcia", systemImage: "photo") { picker = .photos }
          Button("Pliki", systemImage: "folder") { picker = .files }
        } label: {
          Label("Dodaj plik", systemImage: "paperclip")
        }
      }
    }
    .listStyle(.insetGrouped)
    .quickLookPreview($preview)
    .sheet(item: $picker) { kind in
      switch kind {
      case .photos: PhotoUploadPicker { file in Task { await upload(file) } }
      case .files: FileUploadPicker { file in Task { await upload(file) } }
      }
    }
    .task { await load() }
    .refreshable { await load() }
  }

  private func load() async {
    do {
      files = try await data.client?.projectAttachments(key) ?? []
      error = nil
    } catch {
      self.error = TaskEditor.message(error)
    }
  }

  private func upload(_ file: Upload) async {
    guard let client = data.client else { return }
    guard file.data.count <= Upload.maxBytes else {
      error = "Plik „\(file.fileName)” ma więcej niż 25 MB."
      return
    }
    progress = 0
    defer { progress = nil }
    do {
      let saved = try await client.upload(file, ownerType: "project", ownerKey: key) { value in
        Task { @MainActor in progress = value }
      }
      files.insert(saved, at: 0)
    } catch {
      self.error = TaskEditor.message(error)
    }
  }

  private func remove(_ file: Attachment) async {
    do {
      try await data.client?.deleteAttachment(file.id)
      files.removeAll { $0.id == file.id }
    } catch {
      self.error = TaskEditor.message(error)
    }
  }
}

/// Szczegóły: nazwa, opis, lider, archiwizacja, Kosz i historia zmian.
private struct ProjectDetails: View {
  let project: ProjectItem
  @Environment(AppData.self) private var data
  @Environment(Router.self) private var router
  @Environment(\.dismiss) private var dismiss
  @State private var name = ""
  @State private var editingDescription = false
  @State private var history = false
  @State private var confirmDelete = false
  @State private var pickingLead = false
  @FocusState private var nameFocused: Bool

  var body: some View {
    List {
      Section("Nazwa") {
        TextField("Nazwa projektu", text: $name)
          .focused($nameFocused)
          .disabled(!data.canWrite)
          .onSubmit { save(ProjectInput(name: name)) }
          .onChange(of: nameFocused) { _, f in if !f && name != project.name { save(ProjectInput(name: name)) } }
        LabeledContent("Klucz") { TaskKey(project.key) }
      }
      Section("Opis") {
        if project.description.isEmpty {
          Button(data.canWrite ? "Dodaj opis" : "Brak opisu") { editingDescription = true }
            .disabled(!data.canWrite)
            .foregroundStyle(APColor.sub)
        } else {
          MarkdownText(project.description)
            .onTapGesture { if data.canWrite { editingDescription = true } }
        }
      }
      Section {
        Button {
          pickingLead = true
        } label: {
          LabeledContent("Lider") { PersonLabel(person: project.lead) }
        }
        .disabled(!data.canWrite)
        LabeledContent("Zadania", value: "\(project.stats.done) / \(project.stats.tasks) gotowe")
        LabeledContent("Notatki", value: "\(project.stats.notes)")
        LabeledContent("Pliki", value: "\(project.stats.files)")
      }
      Section {
        Button("Historia", systemImage: "clock.arrow.circlepath") { history = true }
        if let url = data.webURL(for: .project(project.key)) {
          Link(destination: url) { Label("Otwórz w przeglądarce", systemImage: "safari") }
        }
      }
      if data.canWrite {
        Section {
          if project.status == .active {
            Button("Archiwizuj projekt", systemImage: "archivebox") { save(ProjectInput(status: .archived)) }
          } else {
            Button("Przywróć z archiwum", systemImage: "arrow.uturn.backward") { save(ProjectInput(status: .active)) }
          }
          Button("Przenieś do kosza", systemImage: "trash", role: .destructive) { confirmDelete = true }
        } footer: {
          Text("Zarchiwizowany projekt znika z list, ale jego zadania zostają. Z kosza można go przywrócić przez 30 dni.")
        }
      }
    }
    .listStyle(.insetGrouped)
    .onAppear { name = project.name }
    .sheet(isPresented: $editingDescription) {
      MarkdownEditor(title: "Opis projektu", text: project.description) { save(ProjectInput(description: $0)) }
    }
    .sheet(isPresented: $history) {
      HistoryView(kind: .project, key: project.key) { Task { _ = await data.project(project.key, refresh: true) } }
    }
    .sheet(isPresented: $pickingLead) {
      PersonPicker(selected: project.lead, allowsNone: false) { person in
        if let person { save(ProjectInput(leadId: person.id)) }
      }
    }
    .confirmationDialog("Przenieść projekt do kosza?", isPresented: $confirmDelete, titleVisibility: .visible) {
      Button("Przenieś do kosza", role: .destructive) { Task { await delete() } }
    } message: {
      Text("Zadania i notatki projektu trafią razem z nim do kosza.")
    }
  }

  private func save(_ input: ProjectInput) {
    guard let client = data.client else { return }
    Task {
      do {
        switch try await client.updateProject(project.key, input) {
        case .saved(let saved): await data.store(saved)
        case .proposed(let message): data.banner = message
        }
      } catch {
        data.banner = TaskEditor.message(error)
        name = project.name
      }
    }
  }

  private func delete() async {
    guard let client = data.client else { return }
    do {
      switch try await client.deleteProject(project.key) {
      case .saved:
        await data.forgetProject(project.key)
        let id = project.id
        let key = project.key
        data.undo = UndoAction(message: "Projekt \(key) przeniesiony do kosza") { [data] in
          try await client.restoreFromTrash(type: "project", id: id)
          try? await data.engine.fullRefresh()
        }
        router.open(.projects)
      case .proposed(let message):
        data.banner = message
      }
    } catch {
      data.banner = TaskEditor.message(error)
    }
  }
}

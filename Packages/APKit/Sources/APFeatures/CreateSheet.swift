import APCore
import APDesign
import APNetworking
import SwiftUI

/// Arkusz z przycisku „+”: nowe zadanie albo nowy projekt.
struct CreateSheet: View {
  let request: CreateRequest

  var body: some View {
    switch request {
    case .task(let defaults): NewTaskSheet(defaults: defaults)
    case .project: NewProjectSheet()
    }
  }
}

/// Nowe zadanie: projekt, tytuł, osoba, priorytet, status, termin (jak `createTaskSchema`).
struct NewTaskSheet: View {
  @Environment(AppData.self) private var data
  @Environment(Router.self) private var router
  @Environment(\.dismiss) private var dismiss
  @Environment(\.horizontalSizeClass) private var sizeClass
  @State private var title = ""
  @State private var project: String?
  @State private var status: TaskStatus
  @State private var priority = TaskPriority.medium
  @State private var assignee: Principal?
  @State private var due: String?
  @State private var projects: [ProjectItem] = []
  @State private var sheet: Pick?
  @State private var saving = false
  @State private var error: String?
  @State private var another = false
  @FocusState private var titleFocused: Bool
  let parent: String?

  enum Pick: String, Identifiable {
    case person, due
    var id: String { rawValue }
  }

  init(defaults: NewTaskDefaults) {
    _project = State(initialValue: defaults.project)
    _status = State(initialValue: defaults.status)
    _assignee = State(initialValue: defaults.assignee)
    parent = defaults.parent
  }

  private var trimmed: String { title.trimmingCharacters(in: .whitespacesAndNewlines) }

  var body: some View {
    NavigationStack {
      Form {
        Section {
          TextField("Co trzeba zrobić?", text: $title, axis: .vertical)
            .font(.title3)
            .focused($titleFocused)
            .lineLimit(1...4)
            .submitLabel(.done)
        }
        Section {
          Picker("Projekt", selection: $project) {
            Text("Bez projektu").tag(String?.none)
            ForEach(projects.filter { $0.status == .active }) { Text($0.name).tag(Optional($0.key)) }
          }
          Picker("Status", selection: $status) {
            ForEach(TaskStatus.allCases, id: \.self) { Text($0.label) }
          }
          Picker("Priorytet", selection: $priority) {
            ForEach(TaskPriority.allCases.reversed(), id: \.self) { Text($0.label) }
          }
          Button {
            sheet = .person
          } label: {
            LabeledContent("Osoba") { PersonLabel(person: assignee) }
          }
          Button {
            sheet = .due
          } label: {
            LabeledContent("Termin") {
              Text(due.map { DateText.dueLabel($0, today: data.today) } ?? "Brak terminu")
                .foregroundStyle(due == nil ? APColor.sub : APColor.ink)
            }
          }
        }
        Section {
          Toggle("Dodaj kolejne po zapisaniu", isOn: $another)
        }
        if let error {
          Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(APColor.red)
        }
      }
      .navigationTitle(parent == nil ? "Nowe zadanie" : "Nowe podzadanie")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Anuluj") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button("Utwórz") { Task { await save() } }
            .disabled(trimmed.isEmpty || saving || data.client == nil)
            .keyboardShortcut(.return, modifiers: .command)
        }
      }
      .sheet(item: $sheet) { pick in
        switch pick {
        case .person: PersonPicker(selected: assignee) { assignee = $0 }
        case .due: DuePicker(due: due) { due = $0 }
        }
      }
      .task { projects = await data.projects() }
      .onAppear { titleFocused = true }
    }
    .presentationDetents([.large])
  }

  private func save() async {
    guard let client = data.client else { return }
    saving = true
    defer { saving = false }
    error = nil
    let input = NewTask(
      title: String(trimmed.prefix(300)), projectKey: project, status: status, priority: priority,
      assigneeId: assignee?.id, dueDate: due, parentKey: parent)
    do {
      switch try await client.createTask(input) {
      case .saved(let detail):
        await data.store(detail.task)
        if another {
          title = ""
          titleFocused = true
          data.banner = "Utworzono \(detail.task.key)"
        } else {
          dismiss()
          router.open(.task(detail.task.key), compact: sizeClass == .compact)
        }
      case .proposed(let message):
        data.banner = message
        dismiss()
      }
    } catch {
      self.error = TaskEditor.message(error)
    }
  }
}

/// Nowy projekt: klucz (2–10 wielkich liter i cyfr), nazwa, opis.
struct NewProjectSheet: View {
  @Environment(AppData.self) private var data
  @Environment(Router.self) private var router
  @Environment(\.dismiss) private var dismiss
  @State private var name = ""
  @State private var key = ""
  @State private var keyEdited = false
  @State private var description = ""
  @State private var saving = false
  @State private var error: String?

  var body: some View {
    NavigationStack {
      Form {
        Section {
          TextField("Nazwa projektu", text: $name)
            .onChange(of: name) { _, new in if !keyEdited { key = ProjectKey.suggest(new) } }
          TextField("Klucz, np. WEB", text: $key)
            .textInputAutocapitalization(.characters)
            .autocorrectionDisabled()
            .font(.body.monospaced())
            .onChange(of: key) { _, new in
              let upper = new.uppercased()
              if upper != new { key = upper }
              // Zmiana z podpowiedzi to nie edycja: nazwa dalej podpowiada klucz.
              if upper != ProjectKey.suggest(name) { keyEdited = true }
            }
        } footer: {
          Text("Klucz poprzedza numery zadań (\(key.isEmpty ? "WEB" : key)-1). 2–10 wielkich liter i cyfr, zaczyna się literą.")
        }
        Section("Opis") {
          TextField("Cel projektu (markdown)", text: $description, axis: .vertical).lineLimit(3...8)
        }
        if let error { Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(APColor.red) }
      }
      .navigationTitle("Nowy projekt")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Anuluj") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button("Utwórz") { Task { await save() } }
            .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty || !ProjectKey.isValid(key) || saving)
        }
      }
    }
  }

  private func save() async {
    guard let client = data.client else { return }
    saving = true
    defer { saving = false }
    do {
      let input = ProjectInput(
        key: key, name: name.trimmingCharacters(in: .whitespaces), description: description, leadId: data.me?.id)
      switch try await client.createProject(input) {
      case .saved(let project):
        await data.store(project)
        dismiss()
        router.open(.project(project.key), compact: true)
      case .proposed(let message):
        data.banner = message
        dismiss()
      }
    } catch {
      self.error = TaskEditor.message(error)
    }
  }
}

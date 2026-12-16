import APCore
import APDesign
import APNetworking
import PhotosUI
import QuickLook
import SwiftUI
import UniformTypeIdentifiers
import VisionKit

/// Pełne zadanie: arkusz na iPhonie, inspektor na iPadzie (jak szuflada `?task=` w webie).
struct TaskDetailView: View {
  let key: String
  @Environment(AppData.self) private var data
  @Environment(Router.self) private var router
  @Environment(\.dismiss) private var dismiss
  @State private var editor: TaskEditor?

  var body: some View {
    Group {
      if let editor {
        TaskDetailContent(editor: editor, close: close)
      } else {
        ProgressView()
      }
    }
    .task(id: key) {
      let editor = TaskEditor(key: key, data: data)
      self.editor = editor
      await editor.load()
    }
    .task(id: data.revision(of: .task)) {
      // Zmiana z innego urządzenia (strumień): pola z pamięci podręcznej, szczegóły z serwera.
      // Seria zdarzeń (np. własny zapis i jego echo ze strumienia) daje jedno wczytanie.
      guard let editor, !editor.loading, (try? await Task.sleep(for: .milliseconds(400))) != nil else { return }
      await editor.load()
    }
  }

  private func close() {
    if router.taskSheet != nil { router.taskSheet = nil } else { dismiss() }
  }
}

private struct TaskDetailContent: View {
  @Bindable var editor: TaskEditor
  let close: () -> Void
  @Environment(AppData.self) private var data
  @Environment(Router.self) private var router
  @Environment(\.horizontalSizeClass) private var sizeClass
  @State private var title = ""
  @State private var sheet: Sheet?
  @State private var confirmDelete = false
  @State private var newSubtask = ""
  @State private var preview: URL?
  @FocusState private var titleFocused: Bool

  enum Sheet: String, Identifiable {
    case assignee, labels, due, description, history, photos, files, scanner
    var id: String { rawValue }
  }

  var body: some View {
    NavigationStack {
      Group {
        if editor.missing {
          ContentUnavailableView(
            "Brak zadania", systemImage: "questionmark.square.dashed",
            description: Text("Zadanie \(editor.key) nie istnieje albo nie masz do niego dostępu."))
        } else if let detail = editor.detail {
          form(detail)
        } else {
          ProgressView()
        }
      }
      .navigationTitle(editor.key)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar { toolbar }
      .alert(
        "Nie udało się", isPresented: Binding(get: { editor.error != nil }, set: { if !$0 { editor.error = nil } })
      ) {
        Button("OK", role: .cancel) {}
      } message: {
        Text(editor.error ?? "")
      }
      .confirmationDialog("Przenieść zadanie do Kosza?", isPresented: $confirmDelete, titleVisibility: .visible) {
        Button("Przenieś do Kosza", role: .destructive) {
          Task { if await editor.delete() { close() } }
        }
      } message: {
        Text("Zadanie można przywrócić z Kosza przez 30 dni.")
      }
      .sheet(item: $sheet) { sheetView($0) }
      .quickLookPreview($preview)
    }
  }

  // MARK: Formularz

  private func form(_ detail: TaskDetail) -> some View {
    let task = detail.task
    let canWrite = data.canWrite
    return List {
      if editor.offline {
        Label("Bez połączenia: widać ostatnią zapisaną wersję.", systemImage: "wifi.slash")
          .font(.footnote)
          .foregroundStyle(APColor.sub)
      }
      if detail.pendingProposals > 0 {
        Label(
          "\(Text.plural(detail.pendingProposals, ("propozycja", "propozycje", "propozycji"))) agentów czeka na decyzję",
          systemImage: "tray"
        )
        .font(.footnote)
        .foregroundStyle(APColor.agent)
      }
      Section {
        VStack(alignment: .leading, spacing: 6) {
          if let parent = task.parent {
            Button {
              router.open(.task(parent.key), compact: sizeClass == .compact)
            } label: {
              Text("\(parent.key) · \(parent.title)").font(.caption).lineLimit(1)
            }
            .buttonStyle(.plain)
            .foregroundStyle(APColor.blue)
          }
          TextField("Tytuł", text: $title, axis: .vertical)
            .font(.title3.weight(.semibold))
            .focused($titleFocused)
            .disabled(!canWrite || editor.offline)
            .submitLabel(.done)
            .onSubmit { Task { await editor.rename(title) } }
            .onChange(of: titleFocused) { _, focused in
              if !focused { Task { await editor.rename(title) } }
            }
        }
        .onAppear { title = task.title }
        .onChange(of: task.title) { _, new in if !titleFocused { title = new } }
      }

      Section {
        Menu {
          ForEach(TaskStatus.allCases, id: \.self) { status in
            Button(status.label) { Task { await editor.setStatus(status) } }
          }
        } label: {
          LabeledContent("Status") { StatusLozenge(task.status) }
        }
        .disabled(!canWrite)

        Button {
          sheet = .assignee
        } label: {
          LabeledContent("Osoba") { PersonLabel(person: task.assignee) }
        }
        .disabled(!canWrite)

        Menu {
          ForEach(TaskPriority.allCases.reversed(), id: \.self) { priority in
            Button {
              Task { await editor.setPriority(priority) }
            } label: {
              Label(priority.label, systemImage: priority == task.priority ? "checkmark" : "")
            }
          }
        } label: {
          LabeledContent("Priorytet") {
            HStack(spacing: 6) {
              PriorityIcon(task.priority)
              Text(task.priority.label)
            }
          }
        }
        .disabled(!canWrite)

        Button {
          sheet = .due
        } label: {
          LabeledContent("Termin") {
            if let due = task.dueDate {
              Text(DateText.dueLabel(due, today: data.today))
                .foregroundStyle(due < data.today && task.status != .done ? APColor.red : APColor.ink)
            } else {
              Text("Brak").foregroundStyle(APColor.sub)
            }
          }
        }
        .disabled(!canWrite || editor.offline)

        Button {
          sheet = .labels
        } label: {
          LabeledContent("Etykiety") {
            if let labels = task.labels, !labels.isEmpty {
              HStack(spacing: 4) {
                ForEach(labels.prefix(3)) { LabelChip($0.name, color: $0.color) }
                if labels.count > 3 { Text("+\(labels.count - 3)").font(.caption).foregroundStyle(APColor.sub) }
              }
            } else {
              Text("Brak").foregroundStyle(APColor.sub)
            }
          }
        }
        .disabled(!canWrite || editor.offline)

        if let project = task.project {
          Button {
            open(.project(project.key))
          } label: {
            LabeledContent("Projekt") {
              HStack(spacing: 4) {
                Text(project.name)
                Image(systemName: "chevron.right").font(.caption).foregroundStyle(APColor.sub)
              }
            }
          }
        } else {
          LabeledContent("Projekt") { Text("Bez projektu").foregroundStyle(APColor.sub) }
        }
      }
      .tint(APColor.ink)

      Section {
        if detail.description.isEmpty {
          Button(canWrite ? "Dodaj opis" : "Brak opisu") { sheet = .description }
            .disabled(!canWrite || editor.offline)
            .foregroundStyle(APColor.sub)
        } else {
          MarkdownText(detail.description)
            .contentShape(.rect)
            .onTapGesture { if canWrite && !editor.offline { sheet = .description } }
        }
      } header: {
        Text("Opis")
      }

      subtasks(detail, canWrite: canWrite)
      attachments(detail, canWrite: canWrite)
      CommentsSection(editor: editor, canWrite: canWrite)

      if let by = detail.updatedBy {
        Section {
          Text("Ostatnia zmiana: \(by.name), \(task.updatedAt.formatted(.relative(presentation: .named)))")
            .font(.caption)
            .foregroundStyle(APColor.sub)
        }
      }
    }
    .listStyle(.insetGrouped)
    .refreshable { await editor.load() }
  }

  private func subtasks(_ detail: TaskDetail, canWrite: Bool) -> some View {
    Section {
      ForEach(detail.subtaskList) { sub in
        HStack(spacing: 10) {
          Button {
            Task { await editor.toggle(sub) }
          } label: {
            Image(systemName: sub.status == .done ? "checkmark.circle.fill" : "circle")
              .foregroundStyle(sub.status == .done ? APColor.green : APColor.sub)
              .font(.title3)
          }
          .buttonStyle(.plain)
          .disabled(!canWrite)
          .accessibilityLabel(sub.status == .done ? "Oznacz jako do zrobienia" : "Oznacz jako gotowe")
          Button {
            open(.task(sub.key))
          } label: {
            VStack(alignment: .leading, spacing: 2) {
              Text(sub.title).strikethrough(sub.status == .done).foregroundStyle(APColor.ink)
              TaskKey(sub.key)
            }
          }
          .buttonStyle(.plain)
          Spacer()
          if let assignee = sub.assignee { Avatar(name: assignee.name, colorHex: assignee.avatarColor, size: 20) }
        }
      }
      if canWrite && detail.task.parent == nil {
        HStack {
          Image(systemName: "plus").foregroundStyle(APColor.sub)
          TextField("Dodaj podzadanie", text: $newSubtask)
            .submitLabel(.done)
            .onSubmit {
              let text = newSubtask
              newSubtask = ""
              Task { await editor.addSubtask(text) }
            }
        }
      }
    } header: {
      if let count = detail.task.subtasks, count.total > 0 {
        Text("Podzadania \(count.done)/\(count.total)")
      } else {
        Text("Podzadania")
      }
    }
  }

  private func attachments(_ detail: TaskDetail, canWrite: Bool) -> some View {
    Section {
      ForEach(detail.attachments) { file in
        Button {
          Task { preview = await editor.open(file) }
        } label: {
          AttachmentRow(file: file)
        }
        .buttonStyle(.plain)
        .swipeActions {
          if canWrite {
            Button("Usuń", role: .destructive) { Task { await editor.remove(file) } }
          }
        }
      }
      if let progress = editor.uploadProgress {
        ProgressView("Wysyłanie…", value: progress)
      }
      if canWrite && !editor.offline {
        Menu {
          Button("Zdjęcia", systemImage: "photo") { sheet = .photos }
          if VNDocumentCameraViewController.isSupported {
            Button("Skanuj dokument", systemImage: "doc.viewfinder") { sheet = .scanner }
          }
          Button("Pliki", systemImage: "folder") { sheet = .files }
        } label: {
          Label("Dodaj plik", systemImage: "paperclip")
        }
      }
    } header: {
      Text("Pliki")
    } footer: {
      if canWrite && !editor.offline { Text("Do 25 MB na plik.") }
    }
  }

  // MARK: Pasek

  @ToolbarContentBuilder private var toolbar: some ToolbarContent {
    ToolbarItem(placement: .cancellationAction) {
      Button("Zamknij", systemImage: "xmark", action: close)
    }
    ToolbarItem(placement: .primaryAction) {
      Menu("Więcej", systemImage: "ellipsis") {
        if let url = data.webURL(for: .task(editor.key)) {
          ShareLink(item: url) { Label("Udostępnij link", systemImage: "square.and.arrow.up") }
          Link(destination: url) { Label("Otwórz w przeglądarce", systemImage: "safari") }
        }
        Button("Historia zmian", systemImage: "clock.arrow.circlepath") { sheet = .history }
          .disabled(editor.offline)
        if data.canWrite {
          Divider()
          Button("Przenieś do Kosza", systemImage: "trash", role: .destructive) { confirmDelete = true }
            .disabled(editor.offline)
        }
      }
    }
  }

  @ViewBuilder private func sheetView(_ sheet: Sheet) -> some View {
    switch sheet {
    case .assignee:
      PersonPicker(selected: editor.task?.assignee) { person in Task { await editor.assign(person) } }
    case .labels:
      LabelPicker(selected: editor.task?.labels?.map(\.name) ?? []) { names in Task { await editor.setLabels(names) } }
    case .due:
      DuePicker(due: editor.task?.dueDate) { date in Task { await editor.setDue(date) } }
    case .description:
      MarkdownEditor(title: "Opis", text: editor.detail?.description ?? "") { text in
        Task { await editor.setDescription(text) }
      }
    case .history:
      HistoryView(kind: .task, key: editor.key) { Task { await editor.load() } }
    case .photos:
      PhotoUploadPicker { file in Task { await editor.upload(file) } }
    case .files:
      FileUploadPicker { file in Task { await editor.upload(file) } }
    case .scanner:
      DocumentScanner { file in Task { await editor.upload(file) } }.ignoresSafeArea()
    }
  }

  private func open(_ route: Route) {
    router.open(route, compact: sizeClass == .compact)
  }
}

// MARK: Elementy

struct PersonLabel: View {
  let person: Principal?

  var body: some View {
    if let person {
      HStack(spacing: 6) {
        if person.kind == .agent {
          Avatar(agentNamed: person.name, size: 20)
        } else {
          Avatar(name: person.name, colorHex: person.avatarColor, size: 20)
        }
        Text(person.name).foregroundStyle(APColor.ink)
      }
    } else {
      Text("Nieprzypisane").foregroundStyle(APColor.sub)
    }
  }
}

struct AttachmentRow: View {
  let file: Attachment

  var body: some View {
    HStack(spacing: 10) {
      Image(systemName: file.isImage ? "photo" : "doc")
        .foregroundStyle(APColor.sub)
        .frame(width: 24)
      VStack(alignment: .leading, spacing: 2) {
        Text(file.fileName).lineLimit(1).foregroundStyle(APColor.ink)
        Text(
          [
            file.size.formatted(.byteCount(style: .file)), file.uploadedBy?.name,
            file.createdAt.formatted(.relative(presentation: .named)),
          ].compactMap { $0 }.joined(separator: " · ")
        )
        .font(.caption)
        .foregroundStyle(APColor.sub)
      }
    }
  }
}

/// Markdown z serwera jako tekst z formatowaniem (pełny edytor w I5).
struct MarkdownText: View {
  let text: String
  init(_ text: String) { self.text = text }

  var body: some View {
    let attributed =
      (try? AttributedString(
        markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace, failurePolicy: .returnPartiallyParsedIfPossible)))
      ?? AttributedString(text)
    Text(attributed).font(.body).textSelection(.enabled)
  }
}

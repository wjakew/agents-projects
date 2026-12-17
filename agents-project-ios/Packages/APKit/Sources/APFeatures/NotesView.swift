import APCore
import APDesign
import APNetworking
import PhotosUI
import SwiftUI

// MARK: Lista

/// Notatki: przypięte na górze, filtr projektu i wyszukiwanie (jak w webie).
struct NotesListView: View {
  var project: String? = nil
  @Environment(AppData.self) private var data
  @Environment(Router.self) private var router
  @Environment(\.horizontalSizeClass) private var sizeClass
  @State private var filter: String?
  @State private var query = ""
  @State private var notes: [NoteListItem] = []
  @State private var loaded = false
  @State private var error: String?
  @State private var creating = false
  @State private var deleting: NoteListItem?
  @FocusState private var searchFocused: Bool

  var body: some View {
    List {
      if let error, notes.isEmpty {
        Label(error, systemImage: "wifi.slash").foregroundStyle(APColor.sub)
      } else if loaded && notes.isEmpty {
        ContentUnavailableView(
          query.isEmpty ? "Nie ma jeszcze notatek" : "Brak wyników", systemImage: "note.text",
          description: Text(query.isEmpty ? "Notatki od ludzi i agentów pojawią się tutaj." : "Zmień wyszukiwanie albo filtr projektu."))
      }
      let pinned = notes.filter(\.pinned)
      if !pinned.isEmpty {
        Section("Przypięte") { ForEach(pinned) { row($0) } }
      }
      let rest = notes.filter { !$0.pinned }
      if !rest.isEmpty {
        Section(pinned.isEmpty ? "" : "Pozostałe") { ForEach(rest) { row($0) } }
      }
    }
    .listStyle(.insetGrouped)
    .navigationTitle(project == nil ? "Notatki" : "")
    .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Szukaj w notatkach")
    .searchFocused($searchFocused)
    .onChange(of: router.filterRequest) { if router.tab == .notes { searchFocused = true } }
    .toolbar {
      if project == nil {
        ToolbarItem(placement: .primaryAction) {
          ProjectFilterMenu(selection: $filter)
        }
      }
      if data.canWrite {
        ToolbarItem(placement: .primaryAction) {
          Button("Nowa notatka", systemImage: "square.and.pencil") { creating = true }
        }
      }
    }
    .overlay { if !loaded && error == nil { ProgressView() } }
    .refreshable { await load() }
    .task(id: "\(filter ?? "")|\(query)|\(data.revision(of: .note))|\(router.refreshRequest)") {
      if !query.isEmpty { try? await Task.sleep(for: .milliseconds(300)) }
      await load()
    }
    .sheet(isPresented: $creating) {
      NewNoteSheet(project: project ?? (filter == "none" ? nil : filter)) { key in
        router.open(.note(key), compact: sizeClass == .compact)
      }
    }
    .confirmationDialog(
      "Przenieść notatkę do kosza?", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
      titleVisibility: .visible, presenting: deleting
    ) { note in
      Button("Przenieś do kosza", role: .destructive) { Task { await delete(note) } }
    } message: { note in
      Text("„\(note.title)” będzie w koszu przez 30 dni.")
    }
  }

  private func row(_ note: NoteListItem) -> some View {
    NavigationLink(value: Route.note(note.key)) {
      NoteRow(note: note, showsProject: project == nil)
    }
    .splitSelected(.note(note.key))
    .draggableLink(data.webURL(for: .note(note.key)), title: "\(note.key) \(note.title)")
    .contextMenu { OpenInWindowButton(route: .note(note.key)) }
    .swipeActions(edge: .leading) {
      if data.canWrite {
        Button(note.pinned ? "Odepnij" : "Przypnij", systemImage: note.pinned ? "pin.slash" : "pin") {
          Task { await setPinned(note, !note.pinned) }
        }
        .tint(APColor.blue)
      }
    }
    .swipeActions(edge: .trailing) {
      if data.canWrite {
        Button("Usuń", systemImage: "trash", role: .destructive) { deleting = note }
      }
    }
  }

  private func load() async {
    guard let client = data.client else {
      loaded = true
      return
    }
    do {
      notes = try await client.noteList(project: project ?? filter, query: query)
      error = nil
    } catch where error.isCancellation {
      return
    } catch {
      self.error = TaskEditor.message(error)
    }
    loaded = true
  }

  private func setPinned(_ note: NoteListItem, _ pinned: Bool) async {
    do {
      _ = try await data.client?.updateNote(note.key, NoteChange(pinned: pinned))
      await load()
    } catch {
      data.banner = TaskEditor.message(error)
    }
  }

  private func delete(_ note: NoteListItem) async {
    do {
      if case .proposed(let message) = try await data.client?.deleteNote(note.key) {
        data.banner = message
      } else {
        notes.removeAll { $0.id == note.id }
        data.confirm("Notatka \(note.key) jest w koszu")
      }
    } catch {
      data.banner = TaskEditor.message(error)
    }
  }
}

struct NoteRow: View {
  let note: NoteListItem
  var showsProject = true

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      HStack(spacing: 6) {
        if note.pinned {
          Image(systemName: "pin.fill").font(.caption).foregroundStyle(APColor.sub).accessibilityLabel("Przypięta")
        }
        Text(note.title).font(.body.weight(.semibold)).foregroundStyle(APColor.ink).adaptiveLineLimit(1)
      }
      if !note.excerpt.isEmpty {
        Text(note.excerpt).font(.subheadline).foregroundStyle(APColor.sub).adaptiveLineLimit(2)
      }
      HStack(spacing: 6) {
        Text(note.key).font(.caption.monospaced())
        if showsProject, let project = note.project { Text("· \(project.name)") }
        Text("· \(note.updatedAt.relativeText)")
      }
      .font(.caption)
      .foregroundStyle(APColor.sub)
    }
    .padding(.vertical, 2)
  }
}

/// Filtr projektu na listach notatek, diagramów i artefaktów.
struct ProjectFilterMenu: View {
  @Binding var selection: String?
  @Environment(AppData.self) private var data

  var body: some View {
    Menu {
      Picker("Projekt", selection: $selection) {
        Text("Wszystkie").tag(String?.none)
        Text("Bez projektu").tag(Optional("none"))
        ForEach(data.activeProjects) { Text($0.name).tag(Optional($0.key)) }
      }
    } label: {
      Label(title, systemImage: selection == nil ? "folder" : "folder.fill")
    }
    .accessibilityLabel("Projekt: \(title)")
  }

  private var title: String {
    switch selection {
    case nil: "Wszystkie"
    case "none": "Bez projektu"
    case let key?: data.activeProjects.first { $0.key == key }?.name ?? key
    }
  }
}

private struct NewNoteSheet: View {
  let project: String?
  let created: (String) -> Void
  @Environment(AppData.self) private var data
  @Environment(\.dismiss) private var dismiss
  @State private var title = ""
  @State private var projectKey: String?
  @State private var saving = false
  @State private var error: String?
  @FocusState private var focused: Bool

  var body: some View {
    NavigationStack {
      Form {
        TextField("Tytuł notatki", text: $title).focused($focused).submitLabel(.done).onSubmit(save)
        Picker("Projekt", selection: $projectKey) {
          Text("Bez projektu").tag(String?.none)
          ForEach(data.activeProjects) { Text($0.name).tag(Optional($0.key)) }
        }
        if let error { ErrorLine(message: error) }
      }
      .navigationTitle("Nowa notatka")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Anuluj") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button("Utwórz", action: save).disabled(title.trimmingCharacters(in: .whitespaces).isEmpty || saving)
        }
      }
      .onAppear {
        projectKey = project
        focused = true
      }
    }
    .presentationDetents([.medium])
  }

  private func save() {
    let name = title.trimmingCharacters(in: .whitespaces)
    guard !name.isEmpty, let client = data.client else { return }
    saving = true
    Task {
      defer { saving = false }
      do {
        switch try await client.createNote(title: String(name.prefix(200)), projectKey: projectKey) {
        case .saved(let note):
          dismiss()
          created(note.key)
        case .proposed(let message):
          data.banner = message
          dismiss()
        }
      } catch {
        self.error = TaskEditor.message(error)
      }
    }
  }
}

// MARK: Notatka

/// Zapis notatki: po sekundzie bez pisania, jedno żądanie naraz (jak web); serwer nie zna wersji,
/// więc równoległą zmianę wykrywamy sami, porównując z ostatnio zapisaną treścią.
@MainActor @Observable
final class NoteDocument {
  enum SaveState: Equatable { case saved, pending, saving, failed(String) }

  let key: String
  var note: Note?
  var title = ""
  var body = ""
  var state = SaveState.saved
  var missing = false
  var loadError: String?
  /// Wersja z serwera, która zmieniła się w czasie naszej edycji.
  var conflict: Note?

  private var saved: (title: String, body: String) = ("", "")
  private var timer: Task<Void, Never>?
  private var saving: Task<Void, Never>?
  private weak var data: AppData?

  init(key: String) { self.key = key }

  var dirty: Bool { title != saved.title || body != saved.body }

  func load(_ data: AppData) async {
    self.data = data
    guard let client = data.client else { return }
    do {
      let fresh = try await client.note(key)
      loadError = nil
      if note == nil || !dirty {
        adopt(fresh)
      } else if fresh.body != saved.body || fresh.title != saved.title {
        conflict = fresh
      } else {
        note = fresh
      }
    } catch where error.isCancellation {
    } catch where APIProblem.from(error)?.isGone == true {
      missing = true
    } catch {
      loadError = TaskEditor.message(error)
    }
  }

  private func adopt(_ fresh: Note) {
    note = fresh
    title = fresh.title
    body = fresh.body
    saved = (fresh.title, fresh.body)
    state = .saved
  }

  /// Wywoływane przy każdej zmianie tytułu albo treści.
  func edited() {
    guard dirty else { return }
    state = .pending
    timer?.cancel()
    timer = Task {
      try? await Task.sleep(for: .seconds(1))
      guard !Task.isCancelled else { return }
      await save()
    }
  }

  func save() async {
    timer?.cancel()
    if let saving { await saving.value }
    guard dirty, let client = data?.client else { return }
    let change = NoteChange(
      title: title != saved.title ? String(title.trimmingCharacters(in: .whitespaces).prefix(200)) : nil,
      body: body != saved.body ? body : nil)
    guard change.title?.isEmpty != true else { return }  // pusty tytuł: serwer odrzuci, czekamy na wpisanie
    let sent = (change.title ?? saved.title, change.body ?? saved.body)
    state = .saving
    let task = Task {
      do {
        switch try await client.updateNote(key, change) {
        case .saved(let fresh):
          saved = sent
          note = fresh
          state = dirty ? .pending : .saved
          if dirty { edited() }
        case .proposed(let message):
          state = .failed(message)
        }
      } catch {
        state = .failed(TaskEditor.message(error))
      }
    }
    saving = task
    await task.value
    saving = nil
  }

  func update(_ change: NoteChange) async {
    guard let client = data?.client else { return }
    do {
      switch try await client.updateNote(key, change) {
      case .saved(let fresh):
        note = fresh
      case .proposed(let message):
        data?.banner = message
      }
    } catch {
      data?.banner = TaskEditor.message(error)
    }
  }

  /// Konflikt: zostaw swoją wersję (zapisze się na serwerze) albo weź tę z serwera.
  func resolve(keepMine: Bool) async {
    guard let theirs = conflict else { return }
    conflict = nil
    if keepMine {
      saved = (theirs.title, theirs.body)
      note = theirs
      await save()
    } else {
      adopt(theirs)
    }
  }
}

struct NoteView: View {
  @Environment(\.closeObject) private var closeObject
  let key: String
  @Environment(AppData.self) private var data
  @Environment(Router.self) private var router
  @Environment(\.dismiss) private var dismiss
  @Environment(\.scenePhase) private var scenePhase
  @State private var doc: NoteDocument
  @State private var editing = false
  @State private var showsComments = false
  @State private var showsHistory = false
  @State private var showsConflict = false
  @State private var deleting = false

  init(key: String) {
    self.key = key
    _doc = State(initialValue: NoteDocument(key: key))
  }

  var body: some View {
    content
      .navigationTitle(editing ? "" : doc.title)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar { toolbar }
      .task(id: data.revision(of: .note)) { await doc.load(data) }
      .onChange(of: doc.title) { doc.edited() }
      .onChange(of: doc.body) { doc.edited() }
      .onChange(of: scenePhase) { _, phase in if phase != .active { Task { await doc.save() } } }
      .onDisappear { Task { await doc.save() } }
      .sheet(isPresented: $showsComments) { CommentsSheet(kind: .note, key: key) }
      .sheet(isPresented: $showsHistory) {
        HistoryView(kind: .note, key: key) { Task { await doc.load(data) } }
      }
      .sheet(isPresented: $showsConflict) { ConflictSheet(doc: doc) }
      .confirmationDialog("Przenieść notatkę do kosza?", isPresented: $deleting, titleVisibility: .visible) {
        Button("Przenieś do kosza", role: .destructive) { Task { await delete() } }
      } message: {
        Text("Notatka będzie w koszu przez 30 dni. Przywrócić może autor, lider projektu albo administrator.")
      }
  }

  @ViewBuilder private var content: some View {
    if doc.missing {
      ContentUnavailableView(
        "Nie znaleziono notatki", systemImage: "note.text",
        description: Text("Mogła zostać usunięta albo nie masz już do niej dostępu."))
    } else if let note = doc.note {
      VStack(spacing: 0) {
        if doc.conflict != nil {
          Button {
            showsConflict = true
          } label: {
            Label("Notatka zmieniła się w innym miejscu. Porównaj wersje.", systemImage: "arrow.triangle.branch")
              .font(.subheadline)
              .frame(maxWidth: .infinity, alignment: .leading)
              .padding(12)
          }
          .buttonStyle(.plain)
          .background(APColor.amberbg)
        }
        if editing {
          NoteSourceEditor(doc: doc)
        } else {
          reader(note)
        }
      }
    } else if let error = doc.loadError {
      ContentUnavailableView("Brak połączenia", systemImage: "wifi.slash", description: Text(error))
    } else {
      ProgressView()
    }
  }

  private func reader(_ note: Note) -> some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 14) {
        Text(doc.title).font(.title.bold()).foregroundStyle(APColor.ink)
        HStack(spacing: 6) {
          Text(note.key).font(.caption.monospaced())
          if let project = note.project { Text("· \(project.name)") }
          if let by = note.updatedBy { Text("· \(by.name), \(note.updatedAt.relativeText)") }
        }
        .font(.caption)
        .foregroundStyle(APColor.sub)
        if doc.body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
          Text(data.canWrite ? "Pusta notatka. Stuknij Edytuj, aby pisać." : "Pusta notatka.")
            .foregroundStyle(APColor.sub)
        } else {
          MarkdownView(doc.body, onToggleTask: data.canWrite ? { line in doc.body = MarkdownEdit.toggleTask(doc.body, line: line) } : nil)
        }
      }
      .padding(20)
      .frame(maxWidth: 760, alignment: .leading)
      .frame(maxWidth: .infinity)
    }
  }

  @ToolbarContentBuilder private var toolbar: some ToolbarContent {
    if data.canWrite && doc.note != nil {
      ToolbarItem(placement: .primaryAction) {
        Button(editing ? "Gotowe" : "Edytuj") {
          if editing { Task { await doc.save() } }
          withMotionSafeAnimation { editing.toggle() }
        }
        .fontWeight(editing ? .semibold : .regular)
      }
    }
    if let note = doc.note {
      ToolbarItem(placement: .primaryAction) {
        Menu("Więcej", systemImage: "ellipsis") {
          OpenInWindowButton(route: .note(key))
          if data.canWrite {
            Button(note.pinned ? "Odepnij" : "Przypnij", systemImage: note.pinned ? "pin.slash" : "pin") {
              Task { await doc.update(NoteChange(pinned: !note.pinned)) }
            }
            Menu("Przenieś do projektu", systemImage: "folder") {
              Button("Bez projektu") { Task { await doc.update(NoteChange(projectKey: .some(nil))) } }
              ForEach(data.activeProjects) { project in
                Button(project.name) { Task { await doc.update(NoteChange(projectKey: .some(project.key))) } }
              }
            }
          }
          Button("Komentarze\(note.comments > 0 ? " (\(note.comments))" : "")", systemImage: "bubble.left") {
            showsComments = true
          }
          Button("Historia", systemImage: "clock.arrow.circlepath") { showsHistory = true }
          AskAgentButton(type: .note, key: key)
          if let url = data.webURL(for: .note(key)) {
            ShareLink(item: url) { Label("Udostępnij link", systemImage: "square.and.arrow.up") }
          }
          if data.canWrite {
            Divider()
            Button("Przenieś do kosza", systemImage: "trash", role: .destructive) { deleting = true }
          }
        }
      }
    }
  }

  private func delete() async {
    do {
      if case .proposed(let message) = try await data.client?.deleteNote(key) {
        data.banner = message
      } else {
        data.confirm("Notatka \(key) jest w koszu")
        if let closeObject { closeObject() } else { dismiss() }
      }
    } catch {
      data.banner = TaskEditor.message(error)
    }
  }
}

private struct SaveStateLabel: View {
  let state: NoteDocument.SaveState

  var body: some View {
    switch state {
    case .saved: Label("Zapisano", systemImage: "checkmark").labelStyle(.titleAndIcon).font(.caption).foregroundStyle(APColor.sub)
    case .pending, .saving: Text("Zapisywanie…").font(.caption).foregroundStyle(APColor.sub)
    case .failed(let message):
      Label(message, systemImage: "exclamationmark.triangle").font(.caption).foregroundStyle(APColor.red).adaptiveLineLimit(1)
    }
  }
}

// MARK: Edytor

/// Edycja źródła markdown: pasek formatowania nad klawiaturą i polecenia „/” jak w webie.
/// Treść zostaje dokładnie taka, jaką zapisał web (także tabele i konstrukcje spoza paska).
private struct NoteSourceEditor: View {
  @Bindable var doc: NoteDocument
  @Environment(AppData.self) private var data
  @State private var selection: TextSelection?
  @State private var picking = false
  @State private var uploading = false
  @FocusState private var focus: Field?

  enum Field { case title, body }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      TextField("Tytuł", text: $doc.title, axis: .vertical)
        .font(.title.bold())
        .lineLimit(1...3)
        .focused($focus, equals: .title)
        .padding(.horizontal, 20)
        .padding(.top, 12)
      SaveStateLabel(state: doc.state)
        .padding(.horizontal, 20)
        .padding(.vertical, 6)
      Divider().padding(.horizontal, 20)
      TextEditor(text: $doc.body, selection: $selection)
        .font(.body)
        .scrollContentBackground(.hidden)
        .scrollEdgeEffectStyle(.soft, for: .top)
        .padding(.horizontal, 15)
        .clipped()
        .focused($focus, equals: .body)
        .accessibilityLabel("Treść notatki (markdown)")
    }
    .frame(maxWidth: 760)
    .frame(maxWidth: .infinity)
    .toolbar {
      ToolbarItemGroup(placement: .keyboard) {
        if focus == .body { keyboardBar }
      }
    }
    .sheet(isPresented: $picking) {
      PhotoUploadPicker { file in Task { await insertImage(file) } }
    }
    .onAppear { focus = .body }
  }

  @ViewBuilder private var keyboardBar: some View {
    if let query = MarkdownEdit.slashQuery(doc.body, cursor: cursor.upperBound) {
      ScrollView(.horizontal, showsIndicators: false) {
        HStack(spacing: 4) {
          ForEach(SlashCommand.matching(query)) { command in
            Button {
              run(command)
            } label: {
              Label(command.title, systemImage: command.symbol).labelStyle(.titleAndIcon).font(.subheadline)
            }
          }
        }
      }
    } else {
      ScrollView(.horizontal, showsIndicators: false) {
        HStack(spacing: 2) {
          Menu {
            ForEach([MarkdownEdit.LineStyle.paragraph, .h1, .h2, .h3], id: \.self) { style in
              Button(style.title) { apply { MarkdownEdit.setLineStyle($0, $1, style) } }
            }
          } label: {
            Image(systemName: "textformat.size")
          }
          .accessibilityLabel("Rodzaj bloku")
          tool("bold", "Pogrubienie") { MarkdownEdit.wrap($0, $1, marker: "**") }
          tool("italic", "Kursywa") { MarkdownEdit.wrap($0, $1, marker: "*") }
          tool("strikethrough", "Przekreślenie") { MarkdownEdit.wrap($0, $1, marker: "~~") }
          tool("chevron.left.forwardslash.chevron.right", "Kod w tekście") { MarkdownEdit.wrap($0, $1, marker: "`") }
          tool("link", "Link") { MarkdownEdit.link($0, $1) }
          tool("list.bullet", "Lista punktowana") { MarkdownEdit.setLineStyle($0, $1, .bullet) }
          tool("list.number", "Lista numerowana") { MarkdownEdit.setLineStyle($0, $1, .numbered) }
          tool("checklist", "Lista zadań") { MarkdownEdit.setLineStyle($0, $1, .task) }
          tool("text.quote", "Cytat") { MarkdownEdit.setLineStyle($0, $1, .quote) }
          Menu {
            Button("Blok kodu", systemImage: "curlybraces") {
              apply { MarkdownEdit.insertBlock($0, at: $1, MarkdownEdit.codeBlock, cursorOffset: 4) }
            }
            Button("Tabela", systemImage: "tablecells") {
              apply { MarkdownEdit.insertBlock($0, at: $1, MarkdownEdit.table, cursorOffset: 2) }
            }
            Button("Separator", systemImage: "minus") { apply { MarkdownEdit.insertBlock($0, at: $1, MarkdownEdit.rule) } }
            Button("Obraz", systemImage: "photo") { picking = true }
          } label: {
            Image(systemName: uploading ? "arrow.up.circle" : "plus")
          }
          .accessibilityLabel("Wstaw")
        }
      }
    }
  }

  private func tool(
    _ symbol: String, _ label: String, _ edit: @escaping (String, Range<Int>) -> MarkdownEdit.Result
  ) -> some View {
    Button {
      apply(edit)
    } label: {
      Image(systemName: symbol).frame(minWidth: 30)
    }
    .accessibilityLabel(label)
  }

  /// Zaznaczenie w przesunięciach znaków (takich samych jak w `MarkdownEdit`).
  private var cursor: Range<Int> {
    let text = doc.body
    guard case .selection(let range) = selection?.indices else { return text.count..<text.count }
    let lower = text.distance(from: text.startIndex, to: range.lowerBound)
    let upper = text.distance(from: text.startIndex, to: range.upperBound)
    return lower..<upper
  }

  private func apply(_ edit: (String, Range<Int>) -> MarkdownEdit.Result) {
    let result = edit(doc.body, cursor)
    doc.body = result.text
    let start = result.text.index(result.text.startIndex, offsetBy: min(result.selection.lowerBound, result.text.count))
    let end = result.text.index(result.text.startIndex, offsetBy: min(result.selection.upperBound, result.text.count))
    selection = TextSelection(range: start..<end)
  }

  private func run(_ command: SlashCommand) {
    let removed = MarkdownEdit.removeSlash(doc.body, cursor: cursor.upperBound)
    doc.body = removed.text
    let at = removed.selection
    switch command.action {
    case .line(let style):
      apply { text, _ in MarkdownEdit.setLineStyle(text, at, style) }
    case .block(let block, let offset):
      apply { text, _ in MarkdownEdit.insertBlock(text, at: at, block, cursorOffset: offset) }
    case .image:
      apply { text, _ in MarkdownEdit.Result(text: text, selection: at) }
      picking = true
    }
  }

  private func insertImage(_ file: Upload) async {
    guard let client = data.client else { return }
    uploading = true
    defer { uploading = false }
    do {
      let attachment = try await client.upload(file, ownerType: "note", ownerKey: doc.key)
      let alt = (file.fileName as NSString).deletingPathExtension
      apply { MarkdownEdit.insertBlock($0, at: $1, "![\(alt)](\(attachment.url))") }
    } catch {
      data.banner = TaskEditor.message(error)
    }
  }
}

extension MarkdownEdit.LineStyle {
  var title: String {
    switch self {
    case .paragraph: "Tekst"
    case .h1: "Nagłówek 1"
    case .h2: "Nagłówek 2"
    case .h3: "Nagłówek 3"
    case .bullet: "Lista punktowana"
    case .numbered: "Lista numerowana"
    case .task: "Lista zadań"
    case .quote: "Cytat"
    }
  }
}

/// Moja wersja i wersja z serwera obok siebie; wybór jednej z nich.
private struct ConflictSheet: View {
  let doc: NoteDocument
  @Environment(\.dismiss) private var dismiss
  @State private var showing = 0

  var body: some View {
    NavigationStack {
      VStack(spacing: 0) {
        Picker("Wersja", selection: $showing) {
          Text("Moja").tag(0)
          Text("Z serwera").tag(1)
        }
        .pickerStyle(.segmented)
        .padding()
        ScrollView {
          VStack(alignment: .leading, spacing: 12) {
            if showing == 1, let theirs = doc.conflict {
              if let by = theirs.updatedBy {
                Text("\(by.name), \(theirs.updatedAt.relativeText)").font(.caption).foregroundStyle(APColor.sub)
              }
              Text(theirs.title).font(.title2.bold())
              MarkdownView(theirs.body)
            } else {
              Text(doc.title).font(.title2.bold())
              MarkdownView(doc.body)
            }
          }
          .padding(20)
          .frame(maxWidth: .infinity, alignment: .leading)
        }
      }
      .navigationTitle("Dwie wersje notatki")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Później") { dismiss() } }
      }
      .safeAreaInset(edge: .bottom) {
        HStack(spacing: 12) {
          Button {
            Task { await doc.resolve(keepMine: false) }
            dismiss()
          } label: {
            Text("Weź z serwera").frame(maxWidth: .infinity)
          }
          .buttonStyle(.glass)
          Button {
            Task { await doc.resolve(keepMine: true) }
            dismiss()
          } label: {
            Text("Zachowaj moją").frame(maxWidth: .infinity)
          }
          .buttonStyle(.glassProminent)
        }
        .controlSize(.large)
        .padding()
      }
    }
  }
}

// MARK: Komentarze

/// Komentarze notatki albo diagramu (wzmianki jako zwykły tekst „@Imię”, jak w webie).
struct CommentsSheet: View {
  let kind: ObjectKind
  let key: String
  @Environment(AppData.self) private var data
  @Environment(\.dismiss) private var dismiss
  @State private var comments: [Comment] = []
  @State private var draft = ""
  @State private var loaded = false
  @State private var sending = false
  @FocusState private var focused: Bool

  var body: some View {
    NavigationStack {
      List {
        if loaded && comments.isEmpty {
          Text("Brak komentarzy.").foregroundStyle(APColor.sub)
        }
        ForEach(comments) { comment in
          CommentRow(comment: comment, today: data.today)
            .swipeActions {
              if comment.author?.id == data.me?.id {
                Button("Usuń", systemImage: "trash", role: .destructive) { Task { await delete(comment) } }
              }
            }
        }
      }
      .listStyle(.plain)
      .navigationTitle("Komentarze")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Zamknij") { dismiss() } } }
      .safeAreaInset(edge: .bottom) {
        if data.canWrite {
          HStack(alignment: .bottom, spacing: 8) {
            TextField("Napisz komentarz", text: $draft, axis: .vertical)
              .lineLimit(1...5)
              .focused($focused)
              .padding(.horizontal, 14)
              .padding(.vertical, 10)
              .apGlass(in: .rect(cornerRadius: 20))
            Button("Wyślij", systemImage: "arrow.up") { Task { await send() } }
              .labelStyle(.iconOnly)
              .buttonStyle(.glassProminent)
              .disabled(draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || sending)
          }
          .padding(12)
        }
      }
      .task { await load() }
    }
  }

  private func load() async {
    comments = (try? await data.client?.comments(kind, key: key)) ?? comments
    loaded = true
  }

  private func send() async {
    let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !text.isEmpty, let client = data.client else { return }
    sending = true
    defer { sending = false }
    do {
      comments.append(try await client.addComment(kind, key: key, body: text))
      draft = ""
      focused = false
    } catch {
      data.banner = TaskEditor.message(error)
    }
  }

  private func delete(_ comment: Comment) async {
    do {
      try await data.client?.deleteComment(comment.id)
      comments.removeAll { $0.id == comment.id }
    } catch {
      data.banner = TaskEditor.message(error)
    }
  }
}

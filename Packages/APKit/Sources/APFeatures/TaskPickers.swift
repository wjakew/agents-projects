import APCore
import APDesign
import APNetworking
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers
import VisionKit

// MARK: Osoba

/// Wybór osoby albo agenta (`/principals/search`); „Nieprzypisane” czyści pole.
struct PersonPicker: View {
  let selected: Principal?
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
        if let me = data.me, query.isEmpty {
          row(Principal(id: me.id, name: me.name, avatarColor: me.avatarColor), note: "Ja")
        }
        if allowsNone && query.isEmpty {
          Button {
            pick(nil)
          } label: {
            HStack {
              Text("Nieprzypisane").foregroundStyle(APColor.ink)
              Spacer()
              if selected == nil { Image(systemName: "checkmark").foregroundStyle(APColor.blue) }
            }
          }
        }
        ForEach(people.filter { $0.id != data.me?.id || !query.isEmpty }) { row($0, note: nil) }
        if failed {
          Label("Lista osób wymaga połączenia z serwerem.", systemImage: "wifi.slash").foregroundStyle(APColor.sub)
        }
      }
      .navigationTitle("Osoba")
      .navigationBarTitleDisplayMode(.inline)
      .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Szukaj osoby")
      .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Anuluj") { dismiss() } } }
      .task(id: query) {
        try? await Task.sleep(for: .milliseconds(200))
        guard let client = data.client, !Task.isCancelled else { return }
        do {
          people = try await client.searchPrincipals(query, limit: 30)
          failed = false
        } catch {
          failed = !(error is CancellationError)
        }
      }
    }
    .presentationDetents([.medium, .large])
  }

  private func row(_ person: Principal, note: String?) -> some View {
    Button {
      pick(person)
    } label: {
      HStack {
        PersonLabel(person: person)
        if let note { Text(note).font(.caption).foregroundStyle(APColor.sub) }
        if person.kind == .agent { Lozenge("Agent", tone: .agent) }
        Spacer()
        if selected?.id == person.id { Image(systemName: "checkmark").foregroundStyle(APColor.blue) }
      }
    }
  }

  private func pick(_ person: Principal?) {
    onPick(person)
    dismiss()
  }
}

// MARK: Etykiety

/// Etykiety zadania: istniejące z `/labels` i nowe wpisane z klawiatury (serwer nadaje kolor).
struct LabelPicker: View {
  @State var selected: [String]
  let onSave: ([String]) -> Void
  @Environment(AppData.self) private var data
  @Environment(\.dismiss) private var dismiss
  @State private var labels: [TaskLabel] = []
  @State private var query = ""

  init(selected: [String], onSave: @escaping ([String]) -> Void) {
    _selected = State(initialValue: selected)
    self.onSave = onSave
  }

  private var trimmed: String { query.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: ",", with: "") }

  var body: some View {
    NavigationStack {
      List {
        if !trimmed.isEmpty && !labels.contains(where: { $0.name.caseInsensitiveCompare(trimmed) == .orderedSame }) {
          Button {
            toggle(String(trimmed.prefix(30)))
            query = ""
          } label: {
            Label("Utwórz etykietę „\(trimmed)”", systemImage: "plus")
          }
          .disabled(selected.count >= 10)
        }
        ForEach(filtered) { label in
          Button {
            toggle(label.name)
          } label: {
            HStack {
              LabelChip(label.name, color: label.color)
              if let n = label.tasks { Text("\(n)").font(.caption).foregroundStyle(APColor.sub) }
              Spacer()
              if selected.contains(label.name) { Image(systemName: "checkmark").foregroundStyle(APColor.blue) }
            }
          }
        }
        ForEach(selected.filter { name in !labels.contains { $0.name == name } }, id: \.self) { name in
          Button {
            toggle(name)
          } label: {
            HStack {
              LabelChip(name, color: .gray)
              Text("nowa").font(.caption).foregroundStyle(APColor.sub)
              Spacer()
              Image(systemName: "checkmark").foregroundStyle(APColor.blue)
            }
          }
        }
      }
      .navigationTitle("Etykiety")
      .navigationBarTitleDisplayMode(.inline)
      .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Szukaj albo utwórz")
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Anuluj") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button("Zapisz") {
            onSave(selected)
            dismiss()
          }
        }
      }
      .task { labels = (try? await data.client?.labels()) ?? [] }
    }
    .presentationDetents([.medium, .large])
  }

  private var filtered: [TaskLabel] {
    trimmed.isEmpty ? labels : labels.filter { $0.name.localizedCaseInsensitiveContains(trimmed) }
  }

  private func toggle(_ name: String) {
    if let i = selected.firstIndex(of: name) { selected.remove(at: i) } else if selected.count < 10 {
      selected.append(name)
    }
  }
}

// MARK: Termin

struct DuePicker: View {
  let due: String?
  let onPick: (String?) -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var date = Date()

  var body: some View {
    NavigationStack {
      VStack(spacing: 16) {
        HStack(spacing: 8) {
          quick("Dziś", days: 0)
          quick("Jutro", days: 1)
          quick("Za tydzień", days: 7)
        }
        DatePicker("Termin", selection: $date, displayedComponents: .date)
          .datePickerStyle(.graphical)
          .environment(\.locale, Locale(identifier: "pl_PL"))
        Spacer(minLength: 0)
      }
      .padding()
      .navigationTitle("Termin")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Anuluj") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) { Button("Zapisz") { pick(DateText.today(date)) } }
        if due != nil {
          ToolbarItem(placement: .bottomBar) {
            Button("Usuń termin", role: .destructive) { pick(nil) }
          }
        }
      }
      .onAppear {
        if let due, let d = DateText.date(due) {
          // Data UTC na kalendarz w strefie telefonu: ten sam dzień.
          let c = DateText.calendar.dateComponents([.year, .month, .day], from: d)
          date = Calendar.current.date(from: c) ?? Date()
        }
      }
    }
    .presentationDetents([.large])
  }

  private func quick(_ title: String, days: Int) -> some View {
    Button(title) {
      pick(DateText.today(Calendar.current.date(byAdding: .day, value: days, to: Date()) ?? Date()))
    }
    .buttonStyle(.bordered)
  }

  private func pick(_ value: String?) {
    onPick(value)
    dismiss()
  }
}

// MARK: Opis

/// Edytor tekstu markdown z podglądem (pełny edytor bloków w I5).
struct MarkdownEditor: View {
  let title: String
  @State var text: String
  let onSave: (String) -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var previewing = false

  init(title: String, text: String, onSave: @escaping (String) -> Void) {
    self.title = title
    _text = State(initialValue: text)
    self.onSave = onSave
  }

  var body: some View {
    NavigationStack {
      Group {
        if previewing {
          ScrollView {
            MarkdownText(text).frame(maxWidth: .infinity, alignment: .leading).padding()
          }
        } else {
          TextEditor(text: $text)
            .font(.body)
            .padding(.horizontal, 12)
            .scrollContentBackground(.hidden)
        }
      }
      .navigationTitle(title)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Anuluj") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button("Zapisz") {
            onSave(text)
            dismiss()
          }
          .keyboardShortcut(.return, modifiers: .command)
        }
        ToolbarItem(placement: .principal) {
          Picker("Widok", selection: $previewing) {
            Text("Edycja").tag(false)
            Text("Podgląd").tag(true)
          }
          .pickerStyle(.segmented)
          .frame(width: 200)
        }
      }
    }
    .interactiveDismissDisabled()
  }
}

// MARK: Komentarze

struct CommentsSection: View {
  let editor: TaskEditor
  let canWrite: Bool
  @Environment(AppData.self) private var data
  @State private var draft = ""
  @State private var editing: Comment?
  @State private var mentions: [Principal] = []
  @State private var sending = false
  @FocusState private var focused: Bool

  var body: some View {
    Section {
      ForEach(editor.comments) { comment in
        CommentRow(comment: comment, today: data.today)
          .contextMenu {
            if comment.author?.id == data.me?.id {
              Button("Edytuj", systemImage: "pencil") {
                editing = comment
                draft = comment.body
                focused = true
              }
              Button("Usuń", systemImage: "trash", role: .destructive) { Task { await editor.delete(comment) } }
            }
            Button("Kopiuj", systemImage: "doc.on.doc") { UIPasteboard.general.string = comment.body }
          }
      }
      if canWrite {
        composer
      }
    } header: {
      Text(editor.comments.isEmpty ? "Komentarze" : "Komentarze (\(editor.comments.count))")
    }
  }

  private var composer: some View {
    VStack(alignment: .leading, spacing: 8) {
      if !mentions.isEmpty {
        ScrollView(.horizontal, showsIndicators: false) {
          HStack(spacing: 6) {
            ForEach(mentions) { person in
              Button {
                insert(person)
              } label: {
                HStack(spacing: 4) {
                  Avatar(name: person.name, colorHex: person.avatarColor, size: 18)
                  Text(person.name).font(.caption)
                }
                .padding(.horizontal, 8)
                .padding(.vertical, 4)
              }
              .buttonStyle(.glass)
            }
          }
        }
      }
      if let editing {
        HStack {
          Text("Edycja komentarza").font(.caption).foregroundStyle(APColor.sub)
          Spacer()
          Button("Anuluj") {
            self.editing = nil
            draft = ""
          }
          .font(.caption)
          .buttonStyle(.plain)
          .foregroundStyle(APColor.blue)
          .accessibilityHint(editing.body)
        }
      }
      HStack(alignment: .bottom, spacing: 8) {
        TextField("Dodaj komentarz… (@ wspomina osobę)", text: $draft, axis: .vertical)
          .lineLimit(1...6)
          .focused($focused)
          .padding(.horizontal, 12)
          .padding(.vertical, 8)
          .glassEffect(.regular, in: .rect(cornerRadius: 18))
        Button {
          send()
        } label: {
          Image(systemName: "arrow.up").font(.body.weight(.semibold)).frame(width: 22, height: 22)
        }
        .buttonStyle(.glassProminent)
        .disabled(draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || sending)
        .keyboardShortcut(.return, modifiers: .command)
        .accessibilityLabel(editing == nil ? "Wyślij komentarz" : "Zapisz komentarz")
      }
    }
    .listRowBackground(Color.clear)
    .listRowInsets(EdgeInsets(top: 8, leading: 0, bottom: 8, trailing: 0))
    .task(id: mentionQuery) { await suggest() }
  }

  /// Tekst po ostatnim „@” na końcu szkicu (bez spacji przed kursorem).
  private var mentionQuery: String? {
    guard let at = draft.lastIndex(of: "@") else { return nil }
    if at > draft.startIndex, !draft[draft.index(before: at)].isWhitespace { return nil }
    let rest = draft[draft.index(after: at)...]
    guard rest.count <= 30, !rest.contains("\n") else { return nil }
    return String(rest)
  }

  private func suggest() async {
    guard let query = mentionQuery, let client = data.client else {
      mentions = []
      return
    }
    try? await Task.sleep(for: .milliseconds(150))
    guard !Task.isCancelled else { return }
    mentions = (try? await client.searchPrincipals(query, limit: 8)) ?? []
  }

  private func insert(_ person: Principal) {
    guard let at = draft.lastIndex(of: "@") else { return }
    draft = String(draft[..<at]) + "@\(person.name) "
    mentions = []
  }

  private func send() {
    let text = draft
    sending = true
    Task {
      defer { sending = false }
      if let editing {
        await editor.edit(editing, body: text)
        self.editing = nil
        draft = ""
        focused = false
      } else if await editor.comment(text) {
        draft = ""
        // Klawiatura chowa się po wysłaniu, żeby nie wracała po zamknięciu innych arkuszy.
        focused = false
      }
    }
  }
}

struct CommentRow: View {
  let comment: Comment
  let today: String

  var body: some View {
    HStack(alignment: .top, spacing: 10) {
      if let author = comment.author {
        if author.kind == .agent {
          Avatar(agentNamed: author.name, size: 28)
        } else {
          Avatar(name: author.name, colorHex: author.avatarColor, size: 28)
        }
      }
      VStack(alignment: .leading, spacing: 4) {
        HStack(spacing: 6) {
          Text(comment.author?.name ?? "Usunięty użytkownik").font(.subheadline.weight(.semibold))
          if comment.author?.kind == .agent { Lozenge("Agent", tone: .agent) }
          Text(comment.createdAt.formatted(.relative(presentation: .named)))
            .font(.caption)
            .foregroundStyle(APColor.sub)
          if comment.editedAt != nil { Text("(edytowany)").font(.caption).foregroundStyle(APColor.sub) }
        }
        MarkdownText(comment.body)
      }
    }
    .padding(.vertical, 4)
  }
}

// MARK: Historia

/// Wersje zadania albo projektu z autorem; przywrócenie tworzy nową wersję.
struct HistoryView: View {
  let kind: ObjectKind
  let key: String
  let onRestore: () -> Void
  @Environment(AppData.self) private var data
  @Environment(\.dismiss) private var dismiss
  @State private var revisions: [Revision] = []
  @State private var loading = true
  @State private var error: String?
  @State private var confirm: Revision?

  var body: some View {
    NavigationStack {
      List {
        ForEach(revisions) { revision in
          VStack(alignment: .leading, spacing: 6) {
            HStack {
              Text(revision.title).font(.subheadline.weight(.semibold)).lineLimit(1)
              if revision.current { Lozenge("Aktualna", tone: .green) }
            }
            Text(
              [revision.actor?.name, revision.createdAt.formatted(date: .abbreviated, time: .shortened)].compactMap {
                $0
              }.joined(separator: " · ")
            )
            .font(.caption)
            .foregroundStyle(APColor.sub)
            if !revision.content.isEmpty {
              Text(revision.content).font(.caption).foregroundStyle(APColor.sub).lineLimit(3)
            }
          }
          .swipeActions {
            if !revision.current && data.canWrite {
              Button("Przywróć") { confirm = revision }.tint(APColor.blue)
            }
          }
          .contextMenu {
            if !revision.current && data.canWrite {
              Button("Przywróć tę wersję", systemImage: "arrow.uturn.backward") { confirm = revision }
            }
          }
        }
        if let error { Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(APColor.red) }
        if !loading && revisions.isEmpty && error == nil {
          ContentUnavailableView("Brak historii", systemImage: "clock")
        }
      }
      .navigationTitle("Historia zmian")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Zamknij") { dismiss() } } }
      .overlay { if loading { ProgressView() } }
      .confirmationDialog(
        "Przywrócić tę wersję?", isPresented: Binding(get: { confirm != nil }, set: { if !$0 { confirm = nil } }),
        titleVisibility: .visible
      ) {
        Button("Przywróć") { if let confirm { Task { await restore(confirm) } } }
      } message: {
        Text("Bieżąca treść zostanie zapisana w historii jako poprzednia wersja.")
      }
      .task { await load() }
    }
  }

  private func load() async {
    defer { loading = false }
    do {
      revisions = try await data.client?.revisions(kind, key: key) ?? []
    } catch {
      self.error = TaskEditor.message(error)
    }
  }

  private func restore(_ revision: Revision) async {
    guard let client = data.client else { return }
    do {
      switch try await client.restoreRevision(kind, key: key, id: revision.id) {
      case .saved:
        onRestore()
        dismiss()
      case .proposed(let message): data.banner = message
      }
    } catch {
      self.error = TaskEditor.message(error)
    }
  }
}

// MARK: Pliki

/// Zdjęcia z biblioteki (JPEG albo oryginalny format).
struct PhotoUploadPicker: View {
  let onPick: (Upload) -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var items: [PhotosPickerItem] = []

  var body: some View {
    PhotosPicker(selection: $items, maxSelectionCount: 10, matching: .any(of: [.images, .screenshots])) {
      Text("Wybierz zdjęcia")
    }
    .photosPickerStyle(.inline)
    .ignoresSafeArea()
    .onChange(of: items) { _, picked in
      Task {
        for (i, item) in picked.enumerated() {
          guard let data = try? await item.loadTransferable(type: Data.self) else { continue }
          let type = item.supportedContentTypes.first ?? .jpeg
          let ext = type.preferredFilenameExtension ?? "jpg"
          let name = "Zdjęcie \(Date().formatted(.iso8601.year().month().day()))\(picked.count > 1 ? "-\(i + 1)" : "").\(ext)"
          onPick(Upload(fileName: name, mime: type.preferredMIMEType ?? "image/jpeg", data: data))
        }
        dismiss()
      }
    }
  }
}

/// Plik z aplikacji Pliki.
struct FileUploadPicker: View {
  let onPick: (Upload) -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var presented = true

  var body: some View {
    Color.clear
      .fileImporter(isPresented: $presented, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
        if case .success(let urls) = result {
          for url in urls {
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            guard let data = try? Data(contentsOf: url) else { continue }
            let mime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
            onPick(Upload(fileName: url.lastPathComponent, mime: mime, data: data))
          }
        }
        dismiss()
      }
      .onChange(of: presented) { _, shown in if !shown { dismiss() } }
  }
}

/// Skaner dokumentów (VisionKit): strony jako jeden PDF.
struct DocumentScanner: UIViewControllerRepresentable {
  let onScan: (Upload) -> Void
  @Environment(\.dismiss) private var dismiss

  func makeUIViewController(context: Context) -> VNDocumentCameraViewController {
    let controller = VNDocumentCameraViewController()
    controller.delegate = context.coordinator
    return controller
  }

  func updateUIViewController(_ controller: VNDocumentCameraViewController, context: Context) {}

  func makeCoordinator() -> Coordinator { Coordinator(self) }

  @MainActor final class Coordinator: NSObject, @MainActor VNDocumentCameraViewControllerDelegate {
    let parent: DocumentScanner
    init(_ parent: DocumentScanner) { self.parent = parent }

    func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFinishWith scan: VNDocumentCameraScan) {
      let pdf = NSMutableData()
      UIGraphicsBeginPDFContextToData(pdf, .zero, nil)
      for i in 0..<scan.pageCount {
        let image = scan.imageOfPage(at: i)
        let bounds = CGRect(origin: .zero, size: image.size)
        UIGraphicsBeginPDFPageWithInfo(bounds, nil)
        image.draw(in: bounds)
      }
      UIGraphicsEndPDFContext()
      let name = "Skan \(Date().formatted(.iso8601.year().month().day())).pdf"
      parent.onScan(Upload(fileName: name, mime: "application/pdf", data: pdf as Data))
      parent.dismiss()
    }

    func documentCameraViewControllerDidCancel(_ controller: VNDocumentCameraViewController) { parent.dismiss() }

    func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFailWithError error: any Error) {
      parent.dismiss()
    }
  }
}

import APCore
import APDesign
import APNetworking
import SwiftUI
import UniformTypeIdentifiers
import WebKit

// MARK: Lista

struct ArtifactsListView: View {
  @Environment(AppData.self) private var data
  @Environment(Router.self) private var router
  @FocusState private var searchFocused: Bool
  @State private var filter: String?
  @State private var query = ""
  @State private var items: [ArtifactListItem] = []
  @State private var loaded = false
  @State private var error: String?
  @State private var importing = false
  @State private var imported: ImportedHTML?

  var body: some View {
    List {
      if let error, items.isEmpty {
        Label(error, systemImage: "wifi.slash").foregroundStyle(APColor.sub)
      } else if loaded && items.isEmpty {
        ContentUnavailableView(
          query.isEmpty ? "Nie ma jeszcze artefaktów" : "Brak wyników", systemImage: "macwindow",
          description: Text(query.isEmpty ? "Strony HTML od agentów i ludzi pojawią się tutaj." : "Zmień wyszukiwanie."))
      }
      ForEach(items) { item in
        NavigationLink(value: Route.artifact(item.key)) { ArtifactRow(item: item) }
          .splitSelected(.artifact(item.key))
          .draggableLink(data.webURL(for: .artifact(item.key)), title: "\(item.key) \(item.title)")
          .contextMenu { OpenInWindowButton(route: .artifact(item.key)) }
      }
    }
    .listStyle(.insetGrouped)
    .navigationTitle("Artefakty")
    .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Szukaj artefaktów")
    .searchFocused($searchFocused)
    .onChange(of: router.filterRequest) { if router.tab == .artifacts { searchFocused = true } }
    .toolbar {
      ToolbarItem(placement: .primaryAction) { ProjectFilterMenu(selection: $filter) }
      if data.canWrite {
        ToolbarItem(placement: .primaryAction) {
          Button("Importuj HTML", systemImage: "square.and.arrow.down") { importing = true }
        }
      }
    }
    .overlay { if !loaded && error == nil { ProgressView() } }
    .refreshable { await load() }
    .task(id: "\(filter ?? "")|\(query)|\(data.revision(of: .artifact))|\(router.refreshRequest)") {
      if !query.isEmpty { try? await Task.sleep(for: .milliseconds(300)) }
      await load()
    }
    .fileImporter(isPresented: $importing, allowedContentTypes: [.html]) { result in
      imported = ImportedHTML.read(result) { data.banner = $0 }
    }
    .sheet(item: $imported) { file in
      NewArtifactSheet(file: file, project: filter == "none" ? nil : filter) { await load() }
    }
  }

  private func load() async {
    guard let client = data.client else {
      loaded = true
      return
    }
    do {
      items = try await client.artifactList(project: filter, query: query)
      error = nil
    } catch where error.isCancellation {
      return
    } catch {
      self.error = TaskEditor.message(error)
    }
    loaded = true
  }
}

struct ArtifactRow: View {
  let item: ArtifactListItem

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(item.title).font(.body.weight(.semibold)).foregroundStyle(APColor.ink).adaptiveLineLimit(2)
      if !item.description.isEmpty {
        Text(item.description).font(.subheadline).foregroundStyle(APColor.sub).adaptiveLineLimit(2)
      }
      HStack(spacing: 6) {
        Text(item.key).font(.caption.monospaced())
        Text("· v\(item.version)")
        if let project = item.project { Text("· \(project.name)") }
        if let by = item.updatedBy { Text("· \(by.name)") }
        Text("· \(item.updatedAt.relativeText)")
      }
      .font(.caption)
      .foregroundStyle(APColor.sub)
      .adaptiveLineLimit(1)
    }
    .padding(.vertical, 2)
  }
}

/// Plik HTML wybrany z aplikacji Pliki.
struct ImportedHTML: Identifiable {
  let id = UUID()
  let name: String
  let html: String

  static let maxBytes = 2 * 1024 * 1024

  static func read(_ result: Result<URL, any Error>, failed: (String) -> Void) -> ImportedHTML? {
    guard case .success(let url) = result else { return nil }
    let access = url.startAccessingSecurityScopedResource()
    defer { if access { url.stopAccessingSecurityScopedResource() } }
    guard let data = try? Data(contentsOf: url) else {
      failed("Nie udało się odczytać pliku.")
      return nil
    }
    guard data.count <= maxBytes else {
      failed("Artefakt może mieć najwyżej 2 MB.")
      return nil
    }
    guard let html = String(data: data, encoding: .utf8), !html.isEmpty else {
      failed("Plik nie jest tekstem HTML w UTF-8.")
      return nil
    }
    return ImportedHTML(name: url.deletingPathExtension().lastPathComponent, html: html)
  }
}

private struct NewArtifactSheet: View {
  let file: ImportedHTML
  let project: String?
  let created: () async -> Void
  @Environment(AppData.self) private var data
  @Environment(Router.self) private var router
  @Environment(\.dismiss) private var dismiss
  @State private var title = ""
  @State private var projectKey: String?
  @State private var saving = false
  @State private var error: String?

  var body: some View {
    NavigationStack {
      Form {
        TextField("Tytuł", text: $title)
        Picker("Projekt", selection: $projectKey) {
          Text("Bez projektu").tag(String?.none)
          ForEach(data.activeProjects) { Text($0.name).tag(Optional($0.key)) }
        }
        Section {
          Text("\(file.name).html · \(file.html.utf8.count.byteText)").foregroundStyle(APColor.sub)
        }
        if let error { ErrorLine(message: error) }
      }
      .navigationTitle("Nowy artefakt")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Anuluj") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button("Utwórz") { Task { await save() } }
            .disabled(title.trimmingCharacters(in: .whitespaces).isEmpty || saving)
        }
      }
      .onAppear {
        title = file.name
        projectKey = project
      }
    }
    .presentationDetents([.medium])
  }

  private func save() async {
    guard let client = data.client else { return }
    saving = true
    defer { saving = false }
    do {
      let artifact = try await client.createArtifact(
        title: String(title.trimmingCharacters(in: .whitespaces).prefix(120)), html: file.html, projectKey: projectKey)
      data.confirm("Utworzono artefakt \(artifact.key)")
      dismiss()
      await created()
      router.open(.artifact(artifact.key))
    } catch {
      self.error = TaskEditor.message(error)
    }
  }
}

// MARK: Artefakt

struct ArtifactView: View {
  @Environment(\.closeObject) private var closeObject
  let key: String
  @Environment(AppData.self) private var data
  @Environment(\.dismiss) private var dismiss
  @State private var artifact: Artifact?
  @State private var version: Int?
  @State private var page: ArtifactPage?
  @State private var error: String?
  @State private var missing = false
  @State private var importing = false
  @State private var deleting = false
  @State private var shareFile: URL?

  var body: some View {
    Group {
      if missing {
        ContentUnavailableView(
          "Nie znaleziono artefaktu", systemImage: "macwindow",
          description: Text("Mógł zostać usunięty albo nie masz do niego dostępu."))
      } else if let page {
        ArtifactWebView(page: page)
          .id(page.url)
          .ignoresSafeArea(edges: .bottom)
          .accessibilityLabel("Podgląd artefaktu \(artifact?.title ?? key)")
      } else if let error {
        ContentUnavailableView("Brak połączenia", systemImage: "wifi.slash", description: Text(error))
      } else {
        ProgressView()
      }
    }
    .navigationTitle(artifact?.title ?? key)
    .navigationBarTitleDisplayMode(.inline)
    .toolbar { toolbar }
    .task(id: "\(data.revision(of: .artifact))") { await loadInfo() }
    .task(id: version) { await loadPage() }
    .fileImporter(isPresented: $importing, allowedContentTypes: [.html]) { result in
      guard let file = ImportedHTML.read(result, failed: { data.banner = $0 }) else { return }
      Task { await upload(file) }
    }
    .confirmationDialog("Przenieść artefakt do kosza?", isPresented: $deleting, titleVisibility: .visible) {
      Button("Przenieś do kosza", role: .destructive) { Task { await delete() } }
    }
  }

  @ToolbarContentBuilder private var toolbar: some ToolbarContent {
    if let artifact, artifact.versions.count > 1 {
      ToolbarItem(placement: .primaryAction) {
        Menu {
          Picker("Wersja", selection: Binding(get: { version ?? artifact.version }, set: { version = $0 })) {
            ForEach(artifact.versions) { v in
              Text("v\(v.version) · \(v.createdAt.formatted(date: .abbreviated, time: .shortened))").tag(v.version)
            }
          }
        } label: {
          Text("v\(version ?? artifact.version)").monospacedDigit()
        }
        .accessibilityLabel("Wersja \(version ?? artifact.version)")
      }
    }
    if let artifact {
      ToolbarItem(placement: .primaryAction) {
        Menu("Więcej", systemImage: "ellipsis") {
          OpenInWindowButton(route: .artifact(key))
          if let shareFile {
            ShareLink(item: shareFile) { Label("Pobierz plik HTML", systemImage: "square.and.arrow.up") }
          }
          if let url = data.webURL(for: .artifact(key)) {
            Link(destination: url) { Label("Otwórz w Safari", systemImage: "safari") }
          }
          if artifact.canEdit {
            Button("Nowa wersja z pliku", systemImage: "square.and.arrow.down") { importing = true }
          }
          if artifact.canDelete {
            Divider()
            Button("Przenieś do kosza", systemImage: "trash", role: .destructive) { deleting = true }
          }
        }
      }
    }
  }

  private func loadInfo() async {
    guard let client = data.client else { return }
    do {
      let fresh = try await client.artifact(key)
      let changed = artifact?.version != fresh.version
      artifact = fresh
      if changed && (version == nil || version == fresh.versions.dropFirst().first?.version) {
        version = nil
        await loadPage()
      }
    } catch where error.isCancellation {
    } catch where APIProblem.from(error)?.isGone == true {
      missing = true
    } catch {
      self.error = TaskEditor.message(error)
    }
  }

  private func loadPage() async {
    guard let client = data.client else { return }
    do {
      let raw = try await client.artifactHTML(key, version: version)
      page = ArtifactPage(key: key, version: version ?? artifact?.version ?? 0, html: raw.html, csp: raw.csp)
      let file = URL.temporaryDirectory.appending(path: "\(key)-v\(page?.version ?? 0).html")
      try? raw.html.write(to: file, options: .atomic)
      shareFile = file
    } catch where error.isCancellation {
    } catch {
      self.error = TaskEditor.message(error)
    }
  }

  private func upload(_ file: ImportedHTML) async {
    guard let client = data.client, let artifact else { return }
    do {
      let fresh = try await client.uploadArtifactVersion(key, html: file.html, baseVersion: artifact.version)
      self.artifact = fresh
      version = nil
      await loadPage()
      data.confirm("Dodano wersję v\(fresh.version)")
    } catch {
      data.banner = TaskEditor.message(error)
    }
  }

  private func delete() async {
    do {
      try await data.client?.deleteArtifact(key)
      data.confirm("Artefakt \(key) jest w koszu")
      if let closeObject { closeObject() } else { dismiss() }
    } catch {
      data.banner = TaskEditor.message(error)
    }
  }
}

// MARK: Izolowany podgląd

/// Strona artefaktu do podglądu: treść i polityka CSP z serwera.
struct ArtifactPage: Equatable, Sendable {
  let key: String
  let version: Int
  let html: Data
  let csp: String?

  /// Polityka, gdy serwer jej nie przysłał (ta sama co na serwerze): żadnych połączeń z siecią.
  static let fallbackCSP =
    "sandbox allow-scripts allow-modals; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'"

  var url: URL { URL(string: "\(ArtifactSchemeHandler.scheme)://artifact/\(key)/v\(version)")! }
}

/// Podaje HTML artefaktu z pamięci pod własnym schematem, z nagłówkiem CSP (bez dostępu do sesji i sieci).
final class ArtifactSchemeHandler: NSObject, WKURLSchemeHandler {
  nonisolated static let scheme = "ap-artifact"
  private let page: ArtifactPage

  init(page: ArtifactPage) { self.page = page }

  func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) {
    guard let url = task.request.url, url.path() == page.url.path() else {
      task.didFailWithError(URLError(.resourceUnavailable))
      return
    }
    let headers = [
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": page.csp ?? ArtifactPage.fallbackCSP,
      "Cache-Control": "no-store",
    ]
    let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers)!
    task.didReceive(response)
    task.didReceive(page.html)
    task.didFinish()
  }

  func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) {}
}

struct ArtifactWebView: UIViewRepresentable {
  let page: ArtifactPage

  /// Reguła WebKitu: każde żądanie http(s) z artefaktu jest blokowane (druga warstwa obok CSP).
  static let blockRules = #"[{"trigger":{"url-filter":"^(https?|wss?|ftp)://"},"action":{"type":"block"}}]"#

  func makeCoordinator() -> Coordinator { Coordinator() }

  func makeUIView(context: Context) -> WKWebView {
    Self.makeWebView(page: page, delegate: context.coordinator)
  }

  /// Nowa wersja dostaje nowy widok (`.id` w ArtifactView): schemat ustawia się tylko przy tworzeniu.
  func updateUIView(_ view: WKWebView, context: Context) {}

  @MainActor static func makeWebView(page: ArtifactPage, delegate: WKNavigationDelegate) -> WKWebView {
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .nonPersistent()
    configuration.setURLSchemeHandler(ArtifactSchemeHandler(page: page), forURLScheme: ArtifactSchemeHandler.scheme)
    configuration.defaultWebpagePreferences.allowsContentJavaScript = true
    configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
    let view = WKWebView(frame: .zero, configuration: configuration)
    view.navigationDelegate = delegate
    view.isInspectable = false
    view.allowsLinkPreview = false
    WKContentRuleListStore.default().compileContentRuleList(forIdentifier: "ap-artifact-block", encodedContentRuleList: blockRules) { list, _ in
      Task { @MainActor in
        if let list { view.configuration.userContentController.add(list) }
        view.load(URLRequest(url: page.url))
      }
    }
    return view
  }

  @MainActor final class Coordinator: NSObject, WKNavigationDelegate {

    /// Tylko strona artefaktu; odnośniki http(s) po dotknięciu otwierają się w Safari.
    func webView(
      _ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
      decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void
    ) {
      guard let url = action.request.url else { return decisionHandler(.cancel) }
      if url.scheme == ArtifactSchemeHandler.scheme || url.scheme == "about" { return decisionHandler(.allow) }
      if action.navigationType == .linkActivated, ["http", "https"].contains(url.scheme) {
        UIApplication.shared.open(url)
      }
      decisionHandler(.cancel)
    }
  }
}

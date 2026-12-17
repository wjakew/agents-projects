import APCore
import APDesign
import APNetworking
import SwiftUI

// MARK: Lista

struct DiagramsListView: View {
  @Environment(AppData.self) private var data
  @Environment(Router.self) private var router
  @Environment(\.horizontalSizeClass) private var sizeClass
  @State private var filter: String?
  @State private var query = ""
  @State private var items: [DiagramListItem] = []
  @FocusState private var searchFocused: Bool
  @State private var loaded = false
  @State private var error: String?
  @State private var creating = false

  var body: some View {
    List {
      if let error, items.isEmpty {
        Label(error, systemImage: "wifi.slash").foregroundStyle(APColor.sub)
      } else if loaded && items.isEmpty {
        ContentUnavailableView(
          query.isEmpty ? "Nie ma jeszcze diagramów" : "Brak wyników", systemImage: "point.3.connected.trianglepath.dotted",
          description: Text(query.isEmpty ? "Utwórz pusty diagram albo wklej tekst Mermaid." : "Zmień wyszukiwanie albo filtr projektu."))
      }
      ForEach(items) { item in
        NavigationLink(value: Route.diagram(item.key)) {
          VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 6) {
              if item.pinned { Image(systemName: "pin.fill").font(.caption).foregroundStyle(APColor.sub) }
              Text(item.title).font(.body.weight(.semibold)).foregroundStyle(APColor.ink).adaptiveLineLimit(2)
            }
            // W wąskiej kolumnie (lista obok diagramu na iPadzie) metadane w dwóch liniach zamiast ucinania.
            ViewThatFits(in: .horizontal) {
              HStack(spacing: 6) { diagramMeta(item) }
              VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                  Text(item.key).font(.caption.monospaced())
                  Text("· \(Text.plural(item.nodeCount, ("węzeł", "węzły", "węzłów")))")
                }
                if let project = item.project { Text(project.name) }
                Text(item.updatedAt.relativeText)
              }
            }
            .font(.caption)
            .foregroundStyle(APColor.sub)
            .adaptiveLineLimit(1)
          }
        }
        .splitSelected(.diagram(item.key))
        .draggableLink(data.webURL(for: .diagram(item.key)), title: "\(item.key) \(item.title)")
        .contextMenu { OpenInWindowButton(route: .diagram(item.key)) }
      }
    }
    .listStyle(.insetGrouped)
    .navigationTitle("Diagramy")
    .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Szukaj diagramów")
    .searchFocused($searchFocused)
    .onChange(of: router.filterRequest) { if router.tab == .diagrams { searchFocused = true } }
    .toolbar {
      ToolbarItem(placement: .primaryAction) { ProjectFilterMenu(selection: $filter) }
      if data.canWrite {
        ToolbarItem(placement: .primaryAction) {
          Button("Nowy diagram", systemImage: "rectangle.badge.plus") { creating = true }
        }
      }
    }
    .overlay { if !loaded && error == nil { ProgressView() } }
    .refreshable { await load() }
    .task(id: "\(filter ?? "")|\(query)|\(data.revision(of: .diagram))|\(router.refreshRequest)") {
      if !query.isEmpty { try? await Task.sleep(for: .milliseconds(300)) }
      await load()
    }
    .sheet(isPresented: $creating) {
      NewDiagramSheet(project: filter == "none" ? nil : filter) { key in
        router.open(.diagram(key), compact: sizeClass == .compact)
      }
    }
  }

  @ViewBuilder private func diagramMeta(_ item: DiagramListItem) -> some View {
    Text(item.key).font(.caption.monospaced())
    Text("· \(Text.plural(item.nodeCount, ("węzeł", "węzły", "węzłów")))")
    if let project = item.project { Text("· \(project.name)") }
    Text("· \(item.updatedAt.relativeText)")
  }

  private func load() async {
    guard let client = data.client else {
      loaded = true
      return
    }
    do {
      items = try await client.diagramList(project: filter, query: query)
      error = nil
    } catch where error.isCancellation {
      return
    } catch {
      self.error = TaskEditor.message(error)
    }
    loaded = true
  }
}

private struct NewDiagramSheet: View {
  let project: String?
  let created: (String) -> Void
  @Environment(AppData.self) private var data
  @Environment(\.dismiss) private var dismiss
  @State private var title = ""
  @State private var projectKey: String?
  @State private var mermaid = ""
  @State private var saving = false
  @State private var error: String?

  var body: some View {
    NavigationStack {
      Form {
        TextField("Tytuł diagramu", text: $title)
        Picker("Projekt", selection: $projectKey) {
          Text("Bez projektu").tag(String?.none)
          ForEach(data.activeProjects) { Text($0.name).tag(Optional($0.key)) }
        }
        Section {
          // TextEditor, bo w polu tekstowym Return kończy edycję zamiast dodać wiersz.
          TextEditor(text: $mermaid)
            .font(.callout.monospaced())
            .frame(minHeight: 140)
            .autocorrectionDisabled()
            .textInputAutocapitalization(.never)
            .overlay(alignment: .topLeading) {
              if mermaid.isEmpty {
                Text("flowchart LR\n  A[Start] --> B{Decyzja}")
                  .font(.callout.monospaced())
                  .foregroundStyle(.tertiary)
                  .padding(.top, 8).padding(.leading, 5)
                  .allowsHitTesting(false)
              }
            }
            .textInputAutocapitalization(.never)
        } header: {
          Text("Z tekstu Mermaid (opcjonalnie)")
        } footer: {
          Text("Obsługiwane: flowchart/graph, kształty, połączenia i subgraph. Resztę serwer opisze w ostrzeżeniach.")
        }
        if let error { ErrorLine(message: error) }
      }
      .navigationTitle("Nowy diagram")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Anuluj") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button("Utwórz") { Task { await save() } }
            .disabled(title.trimmingCharacters(in: .whitespaces).isEmpty || saving)
        }
      }
      .onAppear { projectKey = project }
    }
  }

  private func save() async {
    guard let client = data.client else { return }
    saving = true
    defer { saving = false }
    do {
      switch try await client.createDiagram(
        title: String(title.trimmingCharacters(in: .whitespaces).prefix(200)), projectKey: projectKey, mermaid: MermaidInput.normalized(mermaid))
      {
      case .saved(let diagram):
        if !diagram.warnings.isEmpty {
          data.banner = "Import: \(diagram.warnings.prefix(2).joined(separator: " "))"
        }
        dismiss()
        created(diagram.key)
      case .proposed(let message):
        data.banner = message
        dismiss()
      }
    } catch {
      self.error = TaskEditor.message(error)
    }
  }
}

// MARK: Stan edycji

/// Diagram z kolejką zmian: każda porcja operacji idzie z `baseVersion`; przy konflikcie (409)
/// przeładowanie i ponowienie tych samych operacji na nowej wersji.
@MainActor @Observable
final class DiagramDocument {
  let key: String
  var diagram: Diagram?
  var missing = false
  var loadError: String?
  var busy = false
  private(set) var undoStack: [[DiagramOp]] = []
  private var queue: Task<Void, Never>?
  /// Zmiany jeszcze niewysłane. Póki są, odświeżenie z synchronizacji czeka: odpowiedź na
  /// wysłanie i tak przyniesie aktualny diagram, a wcześniejsze pobranie cofnęłoby je na ekranie.
  private var pending = 0
  private weak var data: AppData?

  init(key: String) { self.key = key }

  var doc: DiagramDoc { diagram?.doc ?? DiagramDoc() }

  func load(_ data: AppData) async {
    self.data = data
    guard pending == 0, let client = data.client else { return }
    do {
      diagram = try await client.diagram(key)
      loadError = nil
    } catch where error.isCancellation {
    } catch where APIProblem.from(error)?.isGone == true {
      missing = true
    } catch {
      loadError = TaskEditor.message(error)
    }
  }

  /// Stosuje operacje od razu na ekranie i wysyła je na serwer (po kolei).
  func perform(_ ops: [DiagramOp], undoable: Bool = true) {
    guard var current = diagram, !ops.isEmpty else { return }
    if undoable { undoStack.append(current.doc.inverse(of: ops)) }
    current.doc = current.doc.applying(ops)
    diagram = current
    let previous = queue
    pending += 1
    queue = Task {
      await previous?.value
      await send(ops)
      pending -= 1
    }
  }

  func undo() {
    guard let ops = undoStack.popLast() else { return }
    perform(ops, undoable: false)
  }

  func layout(direction: DiagramDoc.Direction? = nil) {
    let previous = queue
    pending += 1
    queue = Task {
      await previous?.value
      defer { pending -= 1 }
      guard let client = data?.client, let base = diagram?.version else { return }
      busy = true
      defer { busy = false }
      do {
        if case .saved(let fresh) = try await client.layoutDiagram(key, baseVersion: base, direction: direction) {
          diagram = fresh
          undoStack.removeAll()
        }
      } catch {
        await reportAndReload(error)
      }
    }
  }

  private func send(_ ops: [DiagramOp], retry: Bool = true) async {
    guard let client = data?.client, let base = diagram?.version else { return }
    do {
      switch try await client.applyDiagramOps(key, baseVersion: base, ops: ops) {
      case .saved(let fresh):
        diagram = fresh
      case .proposed(let message):
        data?.banner = message
        await reload()
      }
    } catch is DiagramConflict where retry {
      // Ktoś zmienił diagram w międzyczasie: bierzemy jego wersję i nakładamy nasze operacje jeszcze raz.
      await reload()
      if var fresh = diagram {
        fresh.doc = fresh.doc.applying(ops)
        diagram = fresh
      }
      await send(ops, retry: false)
    } catch {
      await reportAndReload(error)
    }
  }

  private func reportAndReload(_ error: any Error) async {
    data?.banner = (error as? DiagramConflict)?.message ?? TaskEditor.message(error)
    undoStack.removeAll()
    await reload()
  }

  private func reload() async {
    guard let client = data?.client else { return }
    if let fresh = try? await client.diagram(key) { diagram = fresh }
  }

  func finishQueue() async {
    await queue?.value
    queue = nil
  }
}

// MARK: Ekran diagramu

struct DiagramView: View {
  @Environment(\.closeObject) private var closeObject
  let key: String
  @Environment(AppData.self) private var data
  @Environment(Router.self) private var router
  @Environment(\.dismiss) private var dismiss
  @Environment(\.horizontalSizeClass) private var sizeClass
  @State private var doc: DiagramDocument
  @State private var selection: DiagramSelection?
  @State private var connecting = false
  @State private var editingLabel: String?
  @State private var labelDraft = ""
  @State private var showsComments = false
  @State private var showsHistory = false
  @State private var deleting = false
  @State private var fitToken = 0

  init(key: String) {
    self.key = key
    _doc = State(initialValue: DiagramDocument(key: key))
  }

  var body: some View {
    content
      .navigationTitle(doc.diagram?.title ?? key)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar { toolbar }
      .task(id: data.revision(of: .diagram)) { await doc.load(data) }
      .onDisappear { Task { await doc.finishQueue() } }
      .alert("Etykieta", isPresented: Binding(get: { editingLabel != nil }, set: { if !$0 { editingLabel = nil } })) {
        TextField("Etykieta", text: $labelDraft)
        Button("Anuluj", role: .cancel) {}
        Button("Zapisz") { saveLabel() }
      }
      .sheet(isPresented: $showsComments) { CommentsSheet(kind: .diagram, key: key) }
      .sheet(isPresented: $showsHistory) {
        HistoryView(kind: .diagram, key: key) { Task { await doc.load(data) } }
      }
      .confirmationDialog("Przenieść diagram do kosza?", isPresented: $deleting, titleVisibility: .visible) {
        Button("Przenieś do kosza", role: .destructive) { Task { await delete() } }
      }
  }

  @ViewBuilder private var content: some View {
    if doc.missing {
      ContentUnavailableView(
        "Nie znaleziono diagramu", systemImage: "point.3.connected.trianglepath.dotted",
        description: Text("Mógł zostać usunięty albo nie masz do niego dostępu."))
    } else if let diagram = doc.diagram {
      DiagramCanvas(
        doc: diagram.doc, refs: diagram.refs, selection: $selection, editable: data.canWrite, fitToken: fitToken,
        onTapNode: tapped, onMove: moved
      )
      .overlay(alignment: .top) {
        if connecting {
          Text("Stuknij węzeł, z którym połączyć")
            .font(.subheadline)
            .padding(.horizontal, 14)
            .padding(.vertical, 8)
            .apGlass(in: .capsule)
            .padding(.top, 8)
        }
      }
      .safeAreaInset(edge: .bottom) {
        if data.canWrite { inspector(diagram) }
      }
      .accessibilityElement(children: .contain)
      .accessibilityLabel(
        "Diagram \(diagram.title): \(Text.plural(diagram.doc.nodes.count, ("węzeł", "węzły", "węzłów")))")
    } else if let error = doc.loadError {
      ContentUnavailableView("Brak połączenia", systemImage: "wifi.slash", description: Text(error))
    } else {
      ProgressView()
    }
  }

  // Inspektor w szkle: działania na zaznaczeniu.

  @ViewBuilder private func inspector(_ diagram: Diagram) -> some View {
    let content = HStack(spacing: 4) {
      switch selection {
      case .node(let id):
        if let node = diagram.doc.node(id) { nodeActions(node, doc: diagram.doc) }
      case .edge(let id):
        if let edge = diagram.doc.edges.first(where: { $0.id == id }) { edgeActions(edge) }
      case nil:
        Button("Dodaj węzeł", systemImage: "plus.square") { addNode(near: nil) }
        Button("Układ automatyczny", systemImage: "wand.and.stars") { doc.layout() }
        Button("Dopasuj", systemImage: "arrow.up.left.and.arrow.down.right") { fitToken += 1 }
      }
    }
    .labelStyle(.iconOnly)
    .font(.title3)
    .buttonStyle(.borderless)
    .padding(.horizontal, 10)
    .padding(.vertical, 6)
    .apGlass(interactive: true, in: .capsule)
    .padding(.bottom, 8)

    content.frame(maxWidth: .infinity)
  }

  @ViewBuilder private func nodeActions(_ node: DiagramNode, doc diagram: DiagramDoc) -> some View {
    Button("Edytuj etykietę", systemImage: "character.cursor.ibeam") {
      labelDraft = node.label
      editingLabel = node.id
    }
    Menu {
      Picker("Kształt", selection: Binding(get: { node.shape }, set: { shape in
        doc.perform([.updateNode(id: node.id, .init(shape: shape))])
      })) {
        ForEach(DiagramNode.Shape.allCases.filter { $0 != .group || node.shape == .group }, id: \.self) {
          Text($0.title)
        }
      }
    } label: {
      Label("Kształt", systemImage: "square.on.circle")
    }
    Menu {
      Picker("Kolor", selection: Binding(get: { node.resolvedColor }, set: { color in
        doc.perform([.updateNode(id: node.id, .init(color: .set(color)))])
      })) {
        ForEach(DiagramColor.allCases, id: \.self) { color in
          Label(color.title, systemImage: "circle.fill").tint(DiagramPalette.stroke(color))
        }
      }
    } label: {
      Label("Kolor", systemImage: "paintpalette")
    }
    if node.shape != .group {
      Button("Dodaj węzeł obok", systemImage: "plus.square.on.square") { addNode(near: node.id) }
      Button("Połącz z…", systemImage: "arrow.right.circle") { connecting = true }
    }
    if node.shape == .task, case .task(let key)? = node.link {
      Button("Otwórz zadanie", systemImage: "arrow.up.forward.square") { router.open(.task(key), compact: sizeClass == .compact) }
    }
    Button("Usuń", systemImage: "trash", role: .destructive) {
      selection = nil
      doc.perform([.removeNode(node.id)])
    }
  }

  @ViewBuilder private func edgeActions(_ edge: DiagramEdge) -> some View {
    Button("Edytuj etykietę", systemImage: "character.cursor.ibeam") {
      labelDraft = edge.label ?? ""
      editingLabel = edge.id
    }
    Menu {
      Picker("Linia", selection: Binding(get: { edge.style ?? .solid }, set: { style in
        doc.perform([.updateEdge(id: edge.id, .init(style: .set(style)))])
      })) {
        ForEach(DiagramEdge.Style.allCases, id: \.self) { Text($0.title) }
      }
      Picker("Strzałki", selection: Binding(get: { edge.arrow ?? .end }, set: { arrow in
        doc.perform([.updateEdge(id: edge.id, .init(arrow: .set(arrow)))])
      })) {
        ForEach(DiagramEdge.Arrow.allCases, id: \.self) { Text($0.title) }
      }
    } label: {
      Label("Styl połączenia", systemImage: "line.diagonal.arrow")
    }
    Button("Odwróć kierunek", systemImage: "arrow.left.arrow.right") {
      doc.perform([.updateEdge(id: edge.id, .init(from: edge.to, to: edge.from))])
    }
    Button("Usuń", systemImage: "trash", role: .destructive) {
      selection = nil
      doc.perform([.removeEdge(edge.id)])
    }
  }

  @ToolbarContentBuilder private var toolbar: some ToolbarContent {
    if data.canWrite, !doc.undoStack.isEmpty {
      ToolbarItem(placement: .primaryAction) {
        Button("Cofnij", systemImage: "arrow.uturn.backward") { doc.undo() }
      }
    }
    if let diagram = doc.diagram {
      ToolbarItem(placement: .primaryAction) {
        Menu("Więcej", systemImage: "ellipsis") {
          OpenInWindowButton(route: .diagram(key))
          AskAgentButton(type: .diagram, key: key)
          if data.canWrite {
            Button("Układ automatyczny", systemImage: "wand.and.stars") { doc.layout() }
            Menu("Kierunek", systemImage: "arrow.triangle.swap") {
              ForEach(DiagramDoc.Direction.allCases, id: \.self) { d in
                Button(d.title) { doc.layout(direction: d) }
              }
            }
            Button(diagram.pinned ? "Odepnij" : "Przypnij", systemImage: diagram.pinned ? "pin.slash" : "pin") {
              Task {
                _ = try? await data.client?.updateDiagramInfo(key, pinned: !diagram.pinned)
                await doc.load(data)
              }
            }
          }
          Button("Komentarze", systemImage: "bubble.left") { showsComments = true }
          Button("Historia", systemImage: "clock.arrow.circlepath") { showsHistory = true }
          if let url = data.webURL(for: .diagram(key)) {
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

  // Działania

  private func tapped(_ id: String) {
    guard connecting, case .node(let from)? = selection, from != id else { return }
    connecting = false
    let edgeID = doc.doc.freshID("e")
    doc.perform([.addEdge(DiagramEdge(id: edgeID, from: from, to: id))])
    selection = .edge(edgeID)
  }

  private func moved(_ id: String, to origin: CGPoint) {
    doc.perform([.updateNode(id: id, .init(x: origin.x.rounded(), y: origin.y.rounded()))])
  }

  private func addNode(near anchor: String?) {
    let current = doc.doc
    let id = current.freshID("n")
    var node = DiagramNode(id: id, label: "Nowy węzeł")
    if let anchor, let parent = current.node(anchor)?.parent { node.parent = parent }
    var ops: [DiagramOp] = [.addNode(node, near: anchor)]
    if let anchor {
      ops.append(.addEdge(DiagramEdge(id: current.freshID("e"), from: anchor, to: id)))
    } else {
      let bounds = DiagramGeometry(current).bounds
      node.x = bounds.isNull ? 0 : bounds.maxX + 70
      node.y = bounds.isNull ? 0 : bounds.minY
      ops = [.addNode(node)]
    }
    doc.perform(ops)
    selection = .node(id)
    labelDraft = ""
    editingLabel = id
  }

  private func saveLabel() {
    guard let id = editingLabel else { return }
    let text = String(labelDraft.prefix(200))
    if doc.doc.node(id) != nil {
      doc.perform([.updateNode(id: id, .init(label: text))])
    } else {
      doc.perform([.updateEdge(id: id, .init(label: text.isEmpty ? .remove : .set(text)))])
    }
    editingLabel = nil
  }

  private func delete() async {
    do {
      if case .proposed(let message) = try await data.client?.deleteDiagram(key) {
        data.banner = message
      } else {
        data.confirm("Diagram \(key) jest w koszu")
        if let closeObject { closeObject() } else { dismiss() }
      }
    } catch {
      data.banner = TaskEditor.message(error)
    }
  }
}

enum DiagramSelection: Hashable {
  case node(String), edge(String)
}

// MARK: Płótno

/// Rysunek diagramu (jak serwerowy SVG i web): grupy, krawędzie, węzły; przybliżanie, przesuwanie,
/// zaznaczanie stuknięciem i przeciąganie zaznaczonego węzła.
struct DiagramCanvas: View {
  let doc: DiagramDoc
  let refs: [String: DiagramRef]
  @Binding var selection: DiagramSelection?
  var editable = true
  var fitToken = 0
  var onTapNode: (String) -> Void = { _ in }
  var onMove: (String, CGPoint) -> Void = { _, _ in }

  @State private var scale: CGFloat = 1
  @State private var offset: CGSize = .zero
  @State private var pinchBase: CGFloat?
  @State private var panBase: CGSize?
  @State private var dragging: (id: String, delta: CGSize)?
  @State private var fitted = false
  /// Użytkownik przesunął albo przybliżył widok: zmiany dokumentu już go nie dopasowują.
  @State private var moved = false

  var body: some View {
    GeometryReader { proxy in
      let geometry = DiagramGeometry(doc)
      // Canvas czyta stan dopiero przy rysowaniu, więc SwiftUI nie wie, że od niego zależy.
      // Odczyt tutaj sprawia, że zmiana skali, przesunięcia i przeciągania odświeża rysunek.
      let _ = (scale, offset, dragging?.delta, selection)
      Canvas { context, size in
        draw(&context, geometry: geometry)
      }
      .background(APColor.bg)
      .contentShape(.rect)
      .gesture(tap(geometry))
      .gesture(drag(geometry))
      .simultaneousGesture(pinch(in: proxy.size))
      // Po układzie, nie w onAppear: w trakcie przejścia nawigacji zmiana stanu ginęła.
      .task(id: FitKey(bounds: geometry.bounds, size: proxy.size)) {
        if !fitted || !moved { fit(geometry, in: proxy.size) }
      }
      .onChange(of: fitToken) {
        moved = false
        withMotionSafeAnimation(.snappy) { fit(geometry, in: proxy.size) }
      }
      .onChange(of: selection) { moved = true }
    }
  }

  private struct FitKey: Equatable {
    let bounds: CGRect
    let size: CGSize
  }

  private func fit(_ geometry: DiagramGeometry, in size: CGSize) {
    let b = geometry.bounds
    guard !b.isNull, size.width > 0 else { return }
    let s = min((size.width - 48) / max(b.width, 1), (size.height - 120) / max(b.height, 1), 1.2)
    scale = max(0.15, s)
    offset = CGSize(
      width: size.width / 2 - b.midX * scale, height: (size.height - 60) / 2 - b.midY * scale)
    fitted = true
  }

  private func toDoc(_ p: CGPoint) -> CGPoint {
    CGPoint(x: (p.x - offset.width) / scale, y: (p.y - offset.height) / scale)
  }

  // Gesty

  private func tap(_ geometry: DiagramGeometry) -> some Gesture {
    SpatialTapGesture().onEnded { value in
      let p = toDoc(value.location)
      if let id = geometry.hit(p, in: doc) {
        onTapNode(id)
        selection = .node(id)
      } else if let edge = edgeHit(p, geometry: geometry) {
        selection = .edge(edge)
      } else {
        selection = nil
      }
    }
  }

  private func edgeHit(_ p: CGPoint, geometry: DiagramGeometry) -> String? {
    let tolerance = 10 / scale
    return doc.edges.first { edge in
      guard let points = geometry.route(edge) else { return false }
      return zip(points, points.dropFirst()).contains { a, b in
        let minX = min(a.x, b.x) - tolerance
        let maxX = max(a.x, b.x) + tolerance
        let minY = min(a.y, b.y) - tolerance
        let maxY = max(a.y, b.y) + tolerance
        return (minX...maxX).contains(p.x) && (minY...maxY).contains(p.y)
      }
    }?.id
  }

  private func drag(_ geometry: DiagramGeometry) -> some Gesture {
    DragGesture(minimumDistance: 4)
      .onChanged { value in
        if dragging == nil, panBase == nil {
          // Przeciąganie zaczęte na zaznaczonym węźle przesuwa węzeł; w innym miejscu przesuwa widok.
          moved = true
          if editable, case .node(let id)? = selection, geometry.hit(toDoc(value.startLocation), in: doc) == id,
            doc.node(id)?.shape != .group
          {
            dragging = (id, .zero)
          } else {
            panBase = offset
          }
        }
        if let d = dragging {
          dragging = (d.id, CGSize(width: value.translation.width / scale, height: value.translation.height / scale))
        } else if let base = panBase {
          offset = CGSize(width: base.width + value.translation.width, height: base.height + value.translation.height)
          moved = true
        }
      }
      .onEnded { _ in
        if let d = dragging, let frame = geometry.frames[d.id] {
          // Siatka co 8 punktów, jak w webie.
          let x = ((frame.minX + d.delta.width) / 8).rounded() * 8
          let y = ((frame.minY + d.delta.height) / 8).rounded() * 8
          onMove(d.id, CGPoint(x: x, y: y))
        }
        dragging = nil
        panBase = nil
      }
  }

  private func pinch(in size: CGSize) -> some Gesture {
    MagnifyGesture()
      .onChanged { value in
        let base = pinchBase ?? scale
        if pinchBase == nil { pinchBase = scale }
        let new = min(max(base * value.magnification, 0.15), 3)
        let anchor = CGPoint(x: value.startAnchor.x * size.width, y: value.startAnchor.y * size.height)
        let docAnchor = toDoc(anchor)
        scale = new
        offset = CGSize(width: anchor.x - docAnchor.x * new, height: anchor.y - docAnchor.y * new)
        moved = true
      }
      .onEnded { _ in pinchBase = nil }
  }

  // Rysowanie

  private func frame(_ id: String, _ geometry: DiagramGeometry) -> CGRect? {
    guard var f = geometry.frames[id] else { return nil }
    if let d = dragging, d.id == id { f = f.offsetBy(dx: d.delta.width, dy: d.delta.height) }
    return f
  }

  private func draw(_ context: inout GraphicsContext, geometry: DiagramGeometry) {
    context.translateBy(x: offset.width, y: offset.height)
    context.scaleBy(x: scale, y: scale)

    var frames = geometry.frames
    if let d = dragging, let f = frames[d.id] { frames[d.id] = f.offsetBy(dx: d.delta.width, dy: d.delta.height) }
    let live = DiagramGeometry(frames: frames)

    for node in doc.nodes where node.shape == .group {
      if let f = frames[node.id] { drawGroup(&context, node, f) }
    }
    for edge in doc.edges {
      if let points = live.route(edge) { drawEdge(&context, edge, points) }
    }
    for node in doc.nodes where node.shape != .group {
      if let f = frames[node.id] { drawNode(&context, node, f) }
    }
  }

  private func isSelected(_ id: String) -> Bool {
    selection == .node(id) || selection == .edge(id)
  }

  private func drawGroup(_ context: inout GraphicsContext, _ node: DiagramNode, _ f: CGRect) {
    let path = Path(roundedRect: f, cornerRadius: 6)
    context.fill(path, with: .color(APColor.ink.opacity(0.03)))
    context.stroke(
      path, with: .color(isSelected(node.id) ? APColor.blue : APColor.sub),
      style: StrokeStyle(lineWidth: isSelected(node.id) ? 2 : 1.5, dash: [5, 4]))
    let label = Text(node.label).font(.system(size: 12, weight: .semibold)).foregroundStyle(APColor.sub)
    context.draw(label, at: CGPoint(x: f.minX + 10, y: f.minY + 14), anchor: .leading)
  }

  private func drawNode(_ context: inout GraphicsContext, _ node: DiagramNode, _ f: CGRect) {
    let color = node.resolvedColor
    let stroke = isSelected(node.id) ? APColor.blue : DiagramPalette.stroke(color)
    let fill = DiagramPalette.fill(color)
    let width: CGFloat = isSelected(node.id) ? 2.5 : 1.5
    let r = f.insetBy(dx: 1, dy: 1)
    var labelRect = r.insetBy(dx: 10, dy: 6)

    switch node.shape {
    case .task:
      drawTask(&context, node, r, selected: isSelected(node.id))
      return
    case .text:
      if isSelected(node.id) {
        context.stroke(Path(roundedRect: r, cornerRadius: 4), with: .color(APColor.blue), style: StrokeStyle(lineWidth: 1, dash: [4, 3]))
      }
    case .rect, .group:
      let p = Path(roundedRect: r, cornerRadius: 4)
      context.fill(p, with: .color(fill))
      context.stroke(p, with: .color(stroke), lineWidth: width)
    case .rounded:
      let p = Path(roundedRect: r, cornerRadius: min(18, r.height / 2))
      context.fill(p, with: .color(fill))
      context.stroke(p, with: .color(stroke), lineWidth: width)
    case .diamond:
      var p = Path()
      p.move(to: CGPoint(x: r.midX, y: r.minY))
      p.addLine(to: CGPoint(x: r.maxX, y: r.midY))
      p.addLine(to: CGPoint(x: r.midX, y: r.maxY))
      p.addLine(to: CGPoint(x: r.minX, y: r.midY))
      p.closeSubpath()
      context.fill(p, with: .color(fill))
      context.stroke(p, with: .color(stroke), lineWidth: width)
      labelRect = r.insetBy(dx: r.width * 0.18, dy: r.height * 0.18)
    case .ellipse:
      let p = Path(ellipseIn: r)
      context.fill(p, with: .color(fill))
      context.stroke(p, with: .color(stroke), lineWidth: width)
      labelRect = r.insetBy(dx: r.width * 0.12, dy: 6)
    case .cylinder:
      let cap = min(12, r.height / 5)
      var body = Path()
      body.move(to: CGPoint(x: r.minX, y: r.minY + cap))
      body.addLine(to: CGPoint(x: r.minX, y: r.maxY - cap))
      body.addQuadCurve(to: CGPoint(x: r.maxX, y: r.maxY - cap), control: CGPoint(x: r.midX, y: r.maxY + cap))
      body.addLine(to: CGPoint(x: r.maxX, y: r.minY + cap))
      body.addQuadCurve(to: CGPoint(x: r.minX, y: r.minY + cap), control: CGPoint(x: r.midX, y: r.minY - cap))
      context.fill(body, with: .color(fill))
      context.stroke(body, with: .color(stroke), lineWidth: width)
      var top = Path()
      top.move(to: CGPoint(x: r.minX, y: r.minY + cap))
      top.addQuadCurve(to: CGPoint(x: r.maxX, y: r.minY + cap), control: CGPoint(x: r.midX, y: r.minY + 3 * cap))
      context.stroke(top, with: .color(stroke), lineWidth: width)
      labelRect = labelRect.offsetBy(dx: 0, dy: cap / 2)
    case .note:
      let fold: CGFloat = 14
      var p = Path()
      p.move(to: CGPoint(x: r.minX, y: r.minY))
      p.addLine(to: CGPoint(x: r.maxX, y: r.minY))
      p.addLine(to: CGPoint(x: r.maxX, y: r.maxY - fold))
      p.addLine(to: CGPoint(x: r.maxX - fold, y: r.maxY))
      p.addLine(to: CGPoint(x: r.minX, y: r.maxY))
      p.closeSubpath()
      context.fill(p, with: .color(fill))
      context.stroke(p, with: .color(stroke), lineWidth: width)
      var corner = Path()
      corner.move(to: CGPoint(x: r.maxX, y: r.maxY - fold))
      corner.addLine(to: CGPoint(x: r.maxX - fold, y: r.maxY - fold))
      corner.addLine(to: CGPoint(x: r.maxX - fold, y: r.maxY))
      context.stroke(corner, with: .color(stroke), lineWidth: 1.2)
    }

    drawLabel(&context, node.label, in: labelRect, color: node.shape == .text ? APColor.ink : DiagramPalette.text(color))

    if let key = node.link?.key {
      let chip = Text(key).font(.system(size: 10, weight: .semibold)).foregroundStyle(APColor.blue)
      let size = context.resolve(chip).measure(in: CGSize(width: 200, height: 20))
      let rect = CGRect(x: f.maxX - size.width - 10, y: f.minY - 8, width: size.width + 8, height: size.height + 4)
      context.fill(Path(roundedRect: rect, cornerRadius: 3), with: .color(APColor.bluebg))
      context.draw(chip, in: rect.insetBy(dx: 4, dy: 2))
    }
  }

  /// Etykieta wyśrodkowana, zawijana jak na serwerze (ok. 7,2 pt na znak), najwyżej 5 wierszy.
  private func drawLabel(_ context: inout GraphicsContext, _ label: String, in rect: CGRect, color: Color) {
    var lines = DiagramNode.wrap(label, width: max(4, Int(rect.width / 7.2)))
    if lines.count > 5 {
      lines = Array(lines.prefix(5))
      lines[4] += "…"
    }
    let lineHeight: CGFloat = 16
    var y = rect.midY - CGFloat(lines.count - 1) * lineHeight / 2
    for line in lines {
      context.draw(
        SwiftUI.Text(line).font(.system(size: 13)).foregroundStyle(color), at: CGPoint(x: rect.midX, y: y), anchor: .center)
      y += lineHeight
    }
  }

  private func drawTask(_ context: inout GraphicsContext, _ node: DiagramNode, _ r: CGRect, selected: Bool) {
    let card = Path(roundedRect: r, cornerRadius: 4)
    context.fill(card, with: .color(APColor.bg))
    context.stroke(card, with: .color(selected ? APColor.blue : APColor.line), lineWidth: selected ? 2.5 : 1.2)
    context.fill(
      Path(roundedRect: CGRect(x: r.minX, y: r.minY, width: 4, height: r.height), cornerRadius: 2),
      with: .color(APColor.blue))
    let key = node.link?.key
    let ref = key.flatMap { refs[$0] }
    context.draw(
      Text(key ?? "Zadanie").font(.system(size: 11, weight: .semibold)).foregroundStyle(APColor.sub),
      at: CGPoint(x: r.minX + 14, y: r.minY + 17), anchor: .leading)
    if let status = ref?.status {
      let badge = CGRect(x: r.maxX - 92, y: r.minY + 9, width: 82, height: 16)
      context.fill(Path(roundedRect: badge, cornerRadius: 3), with: .color(DiagramPalette.statusFill(status)))
      context.draw(
        Text(status.label.uppercased()).font(.system(size: 9, weight: .bold))
          .foregroundStyle(DiagramPalette.statusText(status)),
        at: CGPoint(x: badge.midX, y: badge.midY))
    }
    let title = node.label.isEmpty ? (ref?.title ?? "") : node.label
    context.draw(
      Text(title).font(.system(size: 13)).foregroundStyle(APColor.ink),
      in: CGRect(x: r.minX + 14, y: r.minY + 32, width: r.width - 24, height: r.height - 38))
  }

  private func drawEdge(_ context: inout GraphicsContext, _ edge: DiagramEdge, _ points: [CGPoint]) {
    let selected = isSelected(edge.id)
    let color = selected ? APColor.blue : APColor.sub
    var path = Path()
    path.addLines(points)
    let dash: [CGFloat] = edge.style == .dashed ? [6, 4] : []
    context.stroke(path, with: .color(color), style: StrokeStyle(lineWidth: selected ? 2.2 : 1.6, lineJoin: .round, dash: dash))
    let arrow = edge.arrow ?? .end
    if arrow != .none, points.count >= 2 {
      arrowHead(&context, from: points[points.count - 2], to: points[points.count - 1], color: color)
      if arrow == .both { arrowHead(&context, from: points[1], to: points[0], color: color) }
    }
    if let label = edge.label, !label.isEmpty {
      let mid = DiagramGeometry.midpoint(points)
      let text = Text(label).font(.system(size: 11.5)).foregroundStyle(APColor.sub)
      let size = context.resolve(text).measure(in: CGSize(width: 220, height: 60))
      let pill = CGRect(x: mid.x - size.width / 2 - 6, y: mid.y - size.height / 2 - 2, width: size.width + 12, height: size.height + 4)
      context.fill(Path(roundedRect: pill, cornerRadius: 3), with: .color(APColor.bg))
      context.draw(text, in: pill.insetBy(dx: 6, dy: 2))
    }
  }

  private func arrowHead(_ context: inout GraphicsContext, from: CGPoint, to: CGPoint, color: Color) {
    let angle = atan2(to.y - from.y, to.x - from.x)
    let length: CGFloat = 8
    let spread: CGFloat = .pi / 7
    var p = Path()
    p.move(to: to)
    p.addLine(to: CGPoint(x: to.x - length * cos(angle - spread), y: to.y - length * sin(angle - spread)))
    p.addLine(to: CGPoint(x: to.x - length * cos(angle + spread), y: to.y - length * sin(angle + spread)))
    p.closeSubpath()
    context.fill(p, with: .color(color))
  }
}

/// Kolory węzłów diagramu: te same tokeny co etykiety w webie (`--lbl-*`).
enum DiagramPalette {
  static func stroke(_ color: DiagramColor) -> Color {
    switch color {
    case .blue: APColor.lblBlue
    case .green: APColor.lblGreen
    case .red: APColor.lblRed
    case .orange: APColor.lblOrange
    case .purple: APColor.lblPurple
    case .teal: APColor.lblTeal
    case .grey: APColor.sub
    case .yellow: APColor.amber
    }
  }

  static func fill(_ color: DiagramColor) -> Color {
    switch color {
    case .blue: APColor.lblBlueBg
    case .green: APColor.lblGreenBg
    case .red: APColor.lblRedBg
    case .orange: APColor.lblOrangeBg
    case .purple: APColor.lblPurpleBg
    case .teal: APColor.lblTealBg
    case .grey: APColor.soft
    case .yellow: APColor.amberbg
    }
  }

  /// Tekst w węźle: kolor obrysu jest za jasny na wypełnieniu w ciemnym motywie, więc zawsze `ink`.
  static func text(_ color: DiagramColor) -> Color { APColor.ink }

  static func statusText(_ status: TaskStatus) -> Color {
    switch status {
    case .todo: APColor.sub
    case .inProgress: APColor.blue
    case .inReview: APColor.amber
    case .done: APColor.green
    }
  }

  static func statusFill(_ status: TaskStatus) -> Color {
    switch status {
    case .todo: APColor.soft
    case .inProgress: APColor.bluebg
    case .inReview: APColor.amberbg
    case .done: APColor.greenbg
    }
  }
}

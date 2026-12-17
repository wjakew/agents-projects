import APCore
import APDesign
import APNetworking
import SwiftUI

/// Aktywność: strumień zmian z filtrem Ludzie/Agenci i projektem, serie zmian jednej osoby w projekcie
/// zwinięte pod pierwszą, mapa aktywności i cofanie zmian agentów.
struct ActivityView: View {
  @Environment(AppData.self) private var data
  @Environment(Router.self) private var router
  @Environment(\.horizontalSizeClass) private var sizeClass
  @State private var actor = APIClient.ActorFilter.all
  @State private var project: String?
  @State private var events: [ChangeEvent] = []
  @State private var heatmap: Heatmap?
  @State private var expanded: Set<Int> = []
  @State private var reverted: [Int: String] = [:]
  @State private var reverting: ChangeEvent?
  @State private var hasMore = false
  @State private var loading = false
  @State private var loaded = false
  @State private var error: String?

  private static let page = 50

  var body: some View {
    List {
      Section {
        Picker("Kto", selection: $actor) {
          ForEach(APIClient.ActorFilter.allCases, id: \.self) { Text($0.title) }
        }
        .pickerStyle(.segmented)
        if let heatmap { HeatmapView(map: heatmap) }
      }
      if let error, events.isEmpty {
        Label(error, systemImage: "wifi.slash").foregroundStyle(APColor.sub)
      } else if loaded && events.isEmpty {
        ContentUnavailableView(
          actor == .agents ? "Agenci nie wprowadzili jeszcze żadnych zmian." : "Brak zdarzeń.",
          systemImage: "waveform.path.ecg")
      }
      ForEach(ActivityFeed.group(events)) { day in
        Section(day.label.capitalizedFirst) {
          ForEach(day.runs) { run in
            row(run.first, more: run.events.count - 1, runID: run.id)
            if expanded.contains(run.id) {
              ForEach(Array(run.rest), id: \.seq) { row($0, more: 0, runID: nil).padding(.leading, 20) }
            }
          }
        }
      }
      if hasMore {
        Button {
          Task { await loadMore() }
        } label: {
          HStack {
            Text("Pokaż starsze")
            if loading { Spacer(); ProgressView() }
          }
        }
        .disabled(loading)
      }
    }
    .listStyle(.insetGrouped)
    .navigationTitle("Aktywność")
    .toolbar {
      ToolbarItem(placement: .primaryAction) {
        Menu {
          Picker("Projekt", selection: $project) {
            Text("Wszystkie projekty").tag(String?.none)
            ForEach(data.activeProjects) { Text($0.name).tag(Optional($0.key)) }
          }
        } label: {
          Label(projectName ?? "Projekt", systemImage: "folder")
            .labelStyle(.titleAndIcon)
        }
        .accessibilityLabel(projectName.map { "Projekt: \($0)" } ?? "Projekt: wszystkie")
      }
    }
    .overlay { if !loaded && error == nil { ProgressView() } }
    .refreshable { await reload() }
    .task(id: "\(actor.rawValue)-\(project ?? "")") { await reload() }
    .task { await data.loadPeople() }
    .confirmationDialog(
      "Cofnąć zmianę agenta?", isPresented: Binding(get: { reverting != nil }, set: { if !$0 { reverting = nil } }),
      titleVisibility: .visible, presenting: reverting
    ) { event in
      Button("Cofnij zmianę", role: .destructive) { revert(event) }
    } message: { event in
      Text("\(event.actor?.name ?? "Agent"): \(event.summary). Cofnięcie zapisze odwrotną zmianę w historii.")
    }
  }

  private var projectName: String? {
    project.flatMap { key in data.activeProjects.first { $0.key == key }?.name ?? key }
  }

  private func row(_ event: ChangeEvent, more: Int, runID: Int?) -> some View {
    ActivityRow(
      event: event, more: more, expanded: runID.map(expanded.contains) ?? false,
      revertedMessage: reverted[event.seq] ?? (revertedSeqs.contains(event.seq) ? "Cofnięto" : nil),
      canRevert: data.canWrite && event.isRevertible,
      open: { route in router.open(route, compact: sizeClass == .compact) },
      toggle: {
        guard let runID else { return }
        if expanded.contains(runID) { expanded.remove(runID) } else { expanded.insert(runID) }
      },
      revert: { reverting = event })
  }

  /// Zdarzenia już cofnięte (na liście jest zdarzenie z `revertOf` wskazującym na nie).
  private var revertedSeqs: Set<Int> { Set(events.compactMap(\.revertOf)) }

  private func reload() async {
    guard let client = data.client else {
      loaded = true
      return
    }
    do {
      let first = try await client.activity(actor: actor, project: project, limit: Self.page)
      events = first
      hasMore = first.count == Self.page
      error = nil
    } catch where error.isCancellation {
      return
    } catch {
      self.error = TaskEditor.message(error)
    }
    loaded = true
    heatmap = try? await client.heatmap(weeks: sizeClass == .compact ? 17 : 26, project: project)
  }

  private func loadMore() async {
    guard let client = data.client, let last = events.last else { return }
    loading = true
    defer { loading = false }
    do {
      let next = try await client.activity(before: last.seq, actor: actor, project: project, limit: Self.page)
      events += next
      hasMore = next.count == Self.page
    } catch {
      data.banner = TaskEditor.message(error)
    }
  }

  private func revert(_ event: ChangeEvent) {
    guard let client = data.client else { return }
    Task {
      do {
        let result = try await client.revertEvent(event.seq)
        reverted[event.seq] = result.message
        data.confirm(result.message)
        if let key = result.objectKey, let kind = ObjectKind(rawValue: result.objectType) {
          await data.reload(kind, key: key)
        }
      } catch {
        data.banner = TaskEditor.message(error)
      }
    }
  }
}

/// Wiersz zmiany: godzina, autor, obiekt i opis; seria pokazuje liczbę pozostałych zmian.
struct ActivityRow: View {
  let event: ChangeEvent
  @Environment(AppData.self) private var data
  var more = 0
  var expanded = false
  var revertedMessage: String?
  var canRevert = false
  var open: (Route) -> Void = { _ in }
  var toggle: () -> Void = {}
  var revert: () -> Void = {}

  var body: some View {
    HStack(alignment: .top, spacing: 10) {
      if let actor = event.actor {
        if actor.kind == .agent { Avatar(agentNamed: actor.name, size: 24).accessibilityHidden(true) } else {
          Avatar(name: actor.name, colorHex: actor.avatarColor, size: 24).accessibilityHidden(true)
        }
      }
      VStack(alignment: .leading, spacing: 3) {
        AdaptiveStack(spacing: 6) {
          Text(event.actor?.name ?? "System").font(.subheadline.weight(.semibold)).adaptiveLineLimit(1)
          if event.actor?.kind == .agent { Lozenge("Agent", tone: .agent) }
          if let onBehalf = data.onBehalfText(event) {
            Text(onBehalf).font(.caption).foregroundStyle(APColor.sub).adaptiveLineLimit(1)
          }
          Spacer(minLength: 4)
          Text(event.at.formatted(date: .omitted, time: .shortened)).font(.caption).foregroundStyle(APColor.sub)
        }
        HStack(alignment: .firstTextBaseline, spacing: 6) {
          if let key = event.objectKey, !event.isDeletion, let route = Route(objectType: event.objectType.rawValue, key: key) {
            Button(key) { open(route) }
              .font(.caption.monospaced())
              .foregroundStyle(APColor.blue)
              .buttonStyle(.borderless)
          }
          Text(event.summary).font(.subheadline).foregroundStyle(APColor.ink).adaptiveLineLimit(3)
        }
        if let project = event.project, event.objectType != .project {
          Text(event.revertOf != nil ? "\(project.name) · cofnięcie zmiany" : project.name)
            .font(.caption)
            .foregroundStyle(APColor.sub)
        }
        HStack(spacing: 12) {
          if more > 0 {
            Button(action: toggle) {
              Label(
                expanded ? "Zwiń" : "\(Text.plural(more, ("kolejna zmiana", "kolejne zmiany", "kolejnych zmian"))) w projekcie",
                systemImage: expanded ? "chevron.up" : "chevron.down")
            }
            .font(.caption)
            .buttonStyle(.borderless)
          }
          if let revertedMessage {
            Text(revertedMessage).font(.caption).foregroundStyle(APColor.sub)
          } else if canRevert {
            Button("Cofnij", systemImage: "arrow.uturn.backward", action: revert)
              .font(.caption)
              .buttonStyle(.borderless)
              .accessibilityLabel("Cofnij zmianę agenta \(event.actor?.name ?? "") \(event.objectKey ?? "")")
          }
        }
      }
    }
    .padding(.vertical, 2)
    .accessibilityElement(children: .combine)
    .listRowBackground(event.actor?.kind == .agent ? APColor.agentbg.opacity(0.4) : nil)
  }
}

/// Kosz: usunięte obiekty według typu, przywracanie i przejście do przywróconego obiektu.
struct TrashView: View {
  @Environment(AppData.self) private var data
  @Environment(Router.self) private var router
  @Environment(\.horizontalSizeClass) private var sizeClass
  @State private var items: [TrashItem] = []
  @State private var restored: Set<String> = []
  @State private var restoring: Set<String> = []
  @State private var loaded = false
  @State private var error: String?

  var body: some View {
    List {
      Section {
        Text("Usunięte projekty, zadania, notatki i pliki są tu przez 30 dni. Przywrócić może autor, lider projektu albo administrator.")
          .font(.subheadline)
          .foregroundStyle(APColor.sub)
          .listRowBackground(Color.clear)
      }
      if let error, items.isEmpty {
        Label(error, systemImage: "wifi.slash").foregroundStyle(APColor.sub)
      } else if loaded && items.isEmpty {
        ContentUnavailableView("Kosz jest pusty", systemImage: "trash", description: Text("Usunięte obiekty pojawią się tutaj."))
      }
      ForEach(TrashItem.grouped(items), id: \.kind) { group in
        Section(group.kind.plural) {
          ForEach(group.items) { item in row(item) }
        }
      }
    }
    .listStyle(.insetGrouped)
    .navigationTitle("Kosz")
    .overlay { if !loaded && error == nil { ProgressView() } }
    .refreshable { await load() }
    .task { await load() }
  }

  private func row(_ item: TrashItem) -> some View {
    let done = restored.contains(item.id)
    return HStack(spacing: 10) {
      VStack(alignment: .leading, spacing: 3) {
        HStack(spacing: 6) {
          if let key = item.key { TaskKey(key) }
          Text(item.title).font(.subheadline.weight(.semibold)).adaptiveLineLimit(2)
        }
        Text(note(item)).font(.caption).foregroundStyle(APColor.sub)
      }
      Spacer(minLength: 8)
      if done {
        if let route = item.route {
          Button("Otwórz") { router.open(route, compact: sizeClass == .compact) }
            .buttonStyle(.glass)
        } else {
          Label("Przywrócono", systemImage: "checkmark").font(.caption).foregroundStyle(APColor.green)
        }
      } else if data.canWrite {
        Button("Przywróć") { restore(item) }
          .buttonStyle(.glass)
          .disabled(restoring.contains(item.id))
      }
    }
    .swipeActions(edge: .trailing) {
      if data.canWrite && !done {
        Button("Przywróć", systemImage: "arrow.uturn.backward") { restore(item) }.tint(APColor.blue)
      }
    }
  }

  private func note(_ item: TrashItem) -> String {
    var parts: [String] = []
    if let by = item.deletedBy { parts.append(by.name) }
    parts.append(item.deletedAt.relativeText)
    parts.append("usunięcie na stałe \(item.purgeAt.formatted(.dateTime.day().month(.abbreviated).locale(Locale(identifier: "pl_PL"))))")
    return parts.joined(separator: " · ")
  }

  private func load() async {
    guard let client = data.client else {
      loaded = true
      return
    }
    do {
      items = try await client.trash()
      restored = []
      error = nil
    } catch where error.isCancellation {
      return
    } catch {
      self.error = TaskEditor.message(error)
    }
    loaded = true
  }

  private func restore(_ item: TrashItem) {
    guard let client = data.client else { return }
    restoring.insert(item.id)
    Task {
      defer { restoring.remove(item.id) }
      do {
        try await client.restoreFromTrash(type: item.type.rawValue, id: item.id)
        restored.insert(item.id)
        data.confirm("Przywrócono: \(item.key ?? item.title)")
        if item.type == .project { try? await data.engine.fullRefresh() }
        if let key = item.key, let kind = ObjectKind(rawValue: item.type.rawValue) {
          await data.reload(kind, key: key)
        }
      } catch {
        data.banner = TaskEditor.message(error)
      }
    }
  }
}

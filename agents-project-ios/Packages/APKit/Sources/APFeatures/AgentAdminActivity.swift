import APCore
import APDesign
import APNetworking
import SwiftUI

// Aktywność agenta (activity-tab.tsx): działania agenta w danych (z filtrem rodzaju i projektu, cofaniem
// zmian i szczegółami) oraz dziennik zmian konfiguracji agenta.

struct AgentAdminActivityView: View {
  let store: AgentAdminStore
  @State private var view = Mode.actions

  enum Mode: Hashable { case actions, config }

  var body: some View {
    Group {
      switch view {
      case .actions: AgentAdminActionsList(agentId: store.id, picker: picker)
      case .config: AgentAdminConfigLog(agentId: store.id, revision: store.revision, picker: picker)
      }
    }
    .navigationTitle("Aktywność")
    .navigationBarTitleDisplayMode(.inline)
  }

  private var picker: AnyView {
    AnyView(
      Picker("Widok", selection: $view) {
        SwiftUI.Text("Działania agenta").tag(Mode.actions)
        SwiftUI.Text("Zmiany konfiguracji").tag(Mode.config)
      }
      .pickerStyle(.segmented))
  }
}

/// Rodzaj działań agenta (filtr typów zdarzeń).
enum AgentAdminActivityKind: String, CaseIterable {
  case all, proposals, artifacts, comments

  var title: String {
    switch self {
    case .all: "Wszystko"
    case .proposals: "Propozycje"
    case .artifacts: "Artefakty"
    case .comments: "Komentarze"
    }
  }

  var types: [String] {
    switch self {
    case .all: []
    case .proposals: ["proposal.created", "proposal.accepted", "proposal.rejected", "proposal.failed"]
    case .artifacts: ["artifact.created", "artifact.updated", "artifact.deleted", "artifact.restored"]
    case .comments: ["comment.created", "comment.updated", "comment.deleted"]
    }
  }
}

struct AgentAdminActionsList: View {
  let agentId: String
  let picker: AnyView
  @Environment(AppData.self) private var data
  @Environment(Router.self) private var router
  @Environment(\.horizontalSizeClass) private var sizeClass
  @State private var kind = AgentAdminActivityKind.all
  @State private var project: String?
  @State private var events: [ChangeEvent] = []
  @State private var hasMore = false
  @State private var loading = false
  @State private var loaded = false
  @State private var error: String?
  @State private var reverted: [Int: String] = [:]
  @State private var reverting: ChangeEvent?
  @State private var selected: ChangeEvent?

  private static let page = 40

  var body: some View {
    List {
      Section {
        picker
        Picker("Rodzaj", selection: $kind) {
          ForEach(AgentAdminActivityKind.allCases, id: \.self) { SwiftUI.Text($0.title).tag($0) }
        }
        Picker("Projekt", selection: $project) {
          SwiftUI.Text("Wszystkie projekty").tag(String?.none)
          ForEach(data.activeProjects) { SwiftUI.Text($0.name).tag(Optional($0.key)) }
        }
      }
      if let error, events.isEmpty {
        Label(error, systemImage: "wifi.slash").foregroundStyle(APColor.sub)
      } else if loaded && events.isEmpty {
        SwiftUI.Text(
          kind != .all || project != nil ? "Brak działań dla tych filtrów." : "Agent nie wprowadził jeszcze żadnych zmian."
        )
        .foregroundStyle(APColor.sub)
      }
      ForEach(ActivityFeed.group(events, minRun: .max)) { day in
        Section(day.label.capitalizedFirst) {
          ForEach(day.runs) { run in
            let e = run.first
            ActivityRow(
              event: e,
              revertedMessage: reverted[e.seq] ?? (revertedSeqs.contains(e.seq) ? "Cofnięte" : nil),
              canRevert: data.canWrite && e.isRevertible,
              open: { router.open($0, compact: sizeClass == .compact) },
              revert: { reverting = e })
            .contentShape(.rect)
            .onTapGesture { selected = e }
          }
        }
      }
      if hasMore {
        Button {
          Task { await loadMore() }
        } label: {
          HStack {
            SwiftUI.Text("Pokaż starsze")
            if loading { Spacer(); ProgressView() }
          }
        }
        .disabled(loading)
      }
    }
    .listStyle(.insetGrouped)
    .overlay { if !loaded && error == nil { ProgressView() } }
    .refreshable { await reload() }
    .task(id: "\(kind.rawValue)-\(project ?? "")") { await reload() }
    .sheet(item: Binding(get: { selected.map(AgentAdminEventBox.init) }, set: { selected = $0?.event })) { box in
      AgentAdminDataSheet(
        title: box.event.summary, at: box.event.at,
        subtitle: [box.event.objectKey, box.event.project?.name].compactMap { $0 }.joined(separator: " · "),
        data: box.event.data ?? [:])
    }
    .confirmationDialog(
      "Cofnąć zmianę agenta?", isPresented: Binding(get: { reverting != nil }, set: { if !$0 { reverting = nil } }),
      titleVisibility: .visible, presenting: reverting
    ) { event in
      Button("Cofnij tę zmianę", role: .destructive) { Task { await revert(event) } }
    } message: { event in
      SwiftUI.Text("\(event.summary). Cofnięcie zapisze odwrotną zmianę w historii.")
    }
  }

  private var revertedSeqs: Set<Int> { Set(events.compactMap(\.revertOf)) }

  private func reload() async {
    guard let client = data.admin else {
      loaded = true
      return
    }
    do {
      let first = try await client.agentEvents(agentId, types: kind.types, project: project, limit: Self.page)
      events = first
      hasMore = first.count == Self.page
      error = nil
    } catch where error.isCancellation {
      return
    } catch {
      self.error = TaskEditor.message(error)
    }
    loaded = true
  }

  private func loadMore() async {
    guard let client = data.admin, let last = events.last else { return }
    loading = true
    defer { loading = false }
    do {
      let next = try await client.agentEvents(agentId, before: last.seq, types: kind.types, project: project, limit: Self.page)
      events += next
      hasMore = next.count == Self.page
    } catch {
      data.banner = TaskEditor.message(error)
    }
  }

  private func revert(_ event: ChangeEvent) async {
    guard let client = data.admin else { return }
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

/// Zdarzenie do `.sheet(item:)`.
struct AgentAdminEventBox: Identifiable {
  let event: ChangeEvent
  var id: Int { event.seq }
}

/// Zmiany konfiguracji agenta (uprawnienia, klucze, webhooki), od najnowszej, ze szczegółami.
struct AgentAdminConfigLog: View {
  let agentId: String
  let revision: Int
  let picker: AnyView
  @Environment(AppData.self) private var data
  @State private var items: [AgentAuditEntry] = []
  @State private var nextBefore: Int?
  @State private var loading = false
  @State private var loaded = false
  @State private var error: String?
  @State private var selected: AgentAuditEntry?

  var body: some View {
    List {
      Section { picker }
      if let error, items.isEmpty {
        Label(error, systemImage: "wifi.slash").foregroundStyle(APColor.sub)
      } else if loaded && items.isEmpty {
        SwiftUI.Text("Brak zmian konfiguracji.").foregroundStyle(APColor.sub)
      }
      ForEach(days, id: \.label) { day in
        Section(day.label.capitalizedFirst) {
          ForEach(day.items) { e in
            Button {
              selected = e
            } label: {
              HStack(alignment: .top, spacing: 10) {
                SwiftUI.Text(e.at.formatted(date: .omitted, time: .shortened))
                  .font(.caption.monospacedDigit()).foregroundStyle(APColor.sub)
                VStack(alignment: .leading, spacing: 2) {
                  SwiftUI.Text(e.summary).font(.subheadline).foregroundStyle(APColor.ink)
                  if let actor = e.actor {
                    SwiftUI.Text(actor.name).font(.caption).foregroundStyle(APColor.sub)
                  }
                }
              }
            }
          }
        }
      }
      if nextBefore != nil {
        Button {
          Task { await load(more: true) }
        } label: {
          HStack {
            SwiftUI.Text("Pokaż starsze")
            if loading { Spacer(); ProgressView() }
          }
        }
        .disabled(loading)
      }
    }
    .listStyle(.insetGrouped)
    .overlay { if !loaded && error == nil { ProgressView() } }
    .refreshable { await load(more: false) }
    .task(id: revision) { await load(more: false) }
    .sheet(item: $selected) { e in
      AgentAdminDataSheet(title: e.summary, at: e.at, subtitle: e.actor?.name ?? "", dataTitle: "Nowe wartości", data: e.data)
    }
  }

  private var days: [(label: String, items: [AgentAuditEntry])] {
    let format = Date.FormatStyle(locale: Locale(identifier: "pl_PL")).weekday(.wide).day().month(.wide)
    var out: [(label: String, items: [AgentAuditEntry])] = []
    for e in items {
      let label = e.at.formatted(format)
      if out.last?.label == label { out[out.count - 1].items.append(e) } else { out.append((label, [e])) }
    }
    return out
  }

  private func load(more: Bool) async {
    guard let client = data.admin else {
      loaded = true
      return
    }
    if more { loading = true }
    defer { loading = false }
    do {
      let page = try await client.agentAudit(agentId, before: more ? nextBefore : nil)
      items = more ? items + page.items : page.items
      nextBefore = page.nextBefore
      error = nil
    } catch where error.isCancellation {
      return
    } catch {
      if more { data.banner = TaskEditor.message(error) } else { self.error = TaskEditor.message(error) }
    }
    loaded = true
  }
}

/// Szczegóły zdarzenia: opis, czas i dane (bez identyfikatorów).
struct AgentAdminDataSheet: View {
  let title: String
  let at: Date
  var subtitle = ""
  var dataTitle = "Dane zdarzenia"
  let data: [String: JSONValue]
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    let rows = data.filter { !$0.key.hasSuffix("Id") && $0.key != "id" || $0.key == "revertOf" }.sorted { $0.key < $1.key }
    NavigationStack {
      List {
        Section {
          SwiftUI.Text(title).font(.headline)
          SwiftUI.Text(at.formatted(.dateTime.weekday(.wide).day().month(.wide).year().hour().minute().second().locale(Locale(identifier: "pl_PL"))).capitalizedFirst)
            .font(.caption).foregroundStyle(APColor.sub)
          if !subtitle.isEmpty { SwiftUI.Text(subtitle).font(.subheadline) }
        }
        Section(dataTitle) {
          if rows.isEmpty { SwiftUI.Text("Zdarzenie nie ma dodatkowych danych.").foregroundStyle(APColor.sub) }
          ForEach(rows, id: \.key) { row in
            VStack(alignment: .leading, spacing: 2) {
              SwiftUI.Text(row.key).font(.caption).foregroundStyle(APColor.sub)
              SwiftUI.Text(row.value.readable).font(.subheadline).textSelection(.enabled)
            }
          }
        }
      }
      .navigationTitle("Szczegóły zdarzenia")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Zamknij") { dismiss() } } }
    }
    .presentationDetents([.medium, .large])
  }
}

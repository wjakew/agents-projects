import APCore
import APDesign
import APNetworking
import SwiftUI

/// Wyszukiwanie jak paleta ⌘K w webie: zakresy, wyniki według typu z `/search`, ostatnio otwierane
/// zapamiętane na telefonie.
struct SearchView: View {
  @Environment(AppData.self) private var data
  @Environment(Router.self) private var router
  @Environment(\.dismiss) private var dismiss
  @Environment(\.horizontalSizeClass) private var sizeClass
  @State private var query = ""
  @State private var scope: Scope = .all
  @State private var results: [SearchHit] = []
  @State private var searching = false
  @State private var error: String?
  @State private var recents = RecentSearches.load()
  @FocusState private var fieldFocused: Bool

  enum Scope: String, CaseIterable, Hashable {
    case all, task, note, project, diagram
    var title: String {
      switch self {
      case .all: "Wszystko"
      case .task: "Zadania"
      case .note: "Notatki"
      case .project: "Projekty"
      case .diagram: "Diagramy"
      }
    }
  }

  var body: some View {
    NavigationStack {
      List {
        if query.trimmingCharacters(in: .whitespaces).isEmpty {
          if !recents.isEmpty {
            Section {
              ForEach(recents) { hit in hitRow(hit) }
            } header: {
              HStack {
                Text("Ostatnio otwierane").accessibilityHeading()
                Spacer()
                Button("Wyczyść") {
                  recents = []
                  RecentSearches.save([])
                }
                .font(.caption)
              }
            }
          }
        } else {
          ForEach(SearchHit.Kind.allCases, id: \.self) { kind in
            let hits = filtered.filter { $0.type == kind }
            if !hits.isEmpty {
              Section(kind.sectionTitle) { ForEach(hits) { hitRow($0) } }
            }
          }
          if let error {
            Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(APColor.red)
          } else if !searching && filtered.isEmpty {
            ContentUnavailableView.search(text: query)
          }
        }
      }
      .listStyle(.insetGrouped)
      .navigationTitle("Szukaj")
      .navigationBarTitleDisplayMode(.inline)
      .searchable(
        text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Zadania, notatki, projekty")
      .searchScopes($scope, activation: .onSearchPresentation) {
        ForEach(Scope.allCases, id: \.self) { Text($0.title).tag($0) }
      }
      .searchFocused($fieldFocused)
      .searchPresentationToolbarBehavior(.avoidHidingContent)
      .onAppear { fieldFocused = true }
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Zamknij") { dismiss() } }
      }
      .overlay { if searching && results.isEmpty { ProgressView() } }
      .task(id: query) { await search() }
    }
  }

  private var filtered: [SearchHit] {
    scope == .all ? results : results.filter { $0.type.rawValue == scope.rawValue }
  }

  private func hitRow(_ hit: SearchHit) -> some View {
    Button {
      recents = RecentSearches.add(hit, to: recents)
      router.open(hit.route, compact: sizeClass == .compact)
    } label: {
      HStack(spacing: 10) {
        Icon(hit.type.icon, size: 16).foregroundStyle(APColor.sub)
        VStack(alignment: .leading, spacing: 2) {
          Text(hit.title).foregroundStyle(APColor.ink).adaptiveLineLimit(1)
          Text([hit.key, hit.subtitle].filter { !$0.isEmpty }.joined(separator: " · "))
            .font(.caption)
            .foregroundStyle(APColor.sub)
            .adaptiveLineLimit(1)
        }
      }
      .accessibilityElement(children: .combine)
      .accessibilityLabel("\(hit.type.singularTitle): \(hit.title)")
      .accessibilityValue([hit.key, hit.subtitle].filter { !$0.isEmpty }.joined(separator: ", "))
    }
  }

  private func search() async {
    let text = query.trimmingCharacters(in: .whitespaces)
    error = nil
    guard text.count >= 2, let api = data.api as? SearchProvider else {
      results = []
      return
    }
    try? await Task.sleep(for: .milliseconds(250))
    guard !Task.isCancelled else { return }
    searching = true
    defer { searching = false }
    do {
      results = try await api.search(text, limit: 30)
    } catch is CancellationError {
    } catch {
      if Task.isCancelled { return }
      self.error = "Wyszukiwanie wymaga połączenia z serwerem."
    }
  }
}

/// Wyszukiwanie po stronie serwera (klient API; w scenariuszach pokazowych atrapa).
protocol SearchProvider: Sendable {
  func search(_ query: String, limit: Int) async throws -> [SearchHit]
}

extension SearchHit.Kind {
  /// Rodzaj wyniku dla VoiceOver (ikona obok tytułu jest ozdobą).
  var singularTitle: String {
    switch self {
    case .task: "Zadanie"
    case .note: "Notatka"
    case .project: "Projekt"
    case .diagram: "Diagram"
    }
  }

  var sectionTitle: String {
    switch self {
    case .task: "Zadania"
    case .note: "Notatki"
    case .project: "Projekty"
    case .diagram: "Diagramy"
    }
  }

  var icon: APIcon {
    switch self {
    case .task: .list
    case .note: .note
    case .project: .folder
    case .diagram: .diagram
    }
  }
}

/// Ostatnio otwierane wyniki (do 10), zapisane lokalnie.
enum RecentSearches {
  static let key = "search.recent"

  static func load() -> [SearchHit] {
    UserDefaults.standard.data(forKey: key).flatMap { try? JSONDecoder().decode([SearchHit].self, from: $0) } ?? []
  }

  static func save(_ hits: [SearchHit]) {
    UserDefaults.standard.set(try? JSONEncoder().encode(hits), forKey: key)
  }

  static func add(_ hit: SearchHit, to hits: [SearchHit]) -> [SearchHit] {
    let updated = Array(([hit] + hits.filter { $0.id != hit.id }).prefix(10))
    save(updated)
    return updated
  }
}

/// Powiadomienia (arkusz z dzwonka): nieprzeczytane albo wszystkie, oznaczanie pojedyncze (gest)
/// i wszystkich naraz, dotknięcie otwiera obiekt i oznacza powiadomienie jako przeczytane.
struct NotificationsView: View {
  @Environment(AppData.self) private var data
  @Environment(Router.self) private var router
  @Environment(\.dismiss) private var dismiss
  @Environment(\.horizontalSizeClass) private var sizeClass
  @AppStorage("notifications.unreadOnly") private var unreadOnly = false
  @State private var items: [NotificationItem] = []
  @State private var loading = true
  @State private var error: String?
  @State private var markingAll = false

  var body: some View {
    NavigationStack {
      List {
        Picker("Pokaż", selection: $unreadOnly) {
          Text("Nieprzeczytane").tag(true)
          Text("Wszystkie").tag(false)
        }
        .pickerStyle(.segmented)
        .listRowSeparator(.hidden)
        ForEach(visible) { item in
          Button {
            read(item)
            if let route = item.route { router.open(route, compact: sizeClass == .compact) } else { dismiss() }
          } label: {
            NotificationRow(item: item)
          }
          .swipeActions(edge: .leading) {
            if item.readAt == nil {
              Button("Przeczytane", systemImage: "envelope.open") { read(item) }.tint(APColor.blue)
            }
          }
          .accessibilityActions {
            if item.readAt == nil { Button("Oznacz jako przeczytane") { read(item) } }
          }
        }
        if let error {
          Label(error, systemImage: "wifi.slash").foregroundStyle(APColor.sub)
        } else if !loading && visible.isEmpty {
          ContentUnavailableView(
            unreadOnly ? "Wszystko przeczytane" : "Brak powiadomień", systemImage: "bell",
            description: Text(unreadOnly ? "Nowe wzmianki i przypisania pojawią się tutaj." : "Nic nowego. Tu pojawią się @wzmianki, przypisania, komentarze i propozycje agentów."))
        }
      }
      .listStyle(.plain)
      .navigationTitle("Powiadomienia")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Zamknij") { dismiss() } }
        ToolbarItem(placement: .primaryAction) {
          Button("Przeczytane wszystkie", systemImage: "checkmark.circle") { markAll() }
            .labelStyle(.iconOnly)
            .disabled(data.unreadNotifications == 0 || markingAll)
            .accessibilityLabel("Oznacz wszystkie jako przeczytane")
        }
      }
      .overlay { if loading && items.isEmpty { ProgressView() } }
      .refreshable { await load() }
      .task(id: unreadOnly) { await load() }
    }
  }

  /// Przeczytane zostają na liście do następnego wczytania, żeby wiersz nie znikał spod palca.
  private var visible: [NotificationItem] { items }

  private func read(_ item: NotificationItem) {
    guard item.readAt == nil else { return }
    data.markRead(item)
    if let index = items.firstIndex(of: item) { items[index].readAt = Date() }
  }

  private func markAll() {
    markingAll = true
    Task {
      defer { markingAll = false }
      do {
        try await data.markAllRead()
        for index in items.indices where items[index].readAt == nil { items[index].readAt = Date() }
      } catch {
        data.banner = TaskEditor.message(error)
      }
    }
  }

  private func load() async {
    guard let api = data.api else { return }
    loading = true
    defer { loading = false }
    do {
      items = try await api.notifications(unreadOnly: unreadOnly, limit: 50).items
      error = nil
    } catch where error.isCancellation {
    } catch {
      self.error = "Powiadomienia wymagają połączenia z serwerem."
    }
  }
}

struct NotificationRow: View {
  let item: NotificationItem

  var body: some View {
    HStack(alignment: .top, spacing: 10) {
      Circle()
        .fill(item.readAt == nil ? APColor.blue : .clear)
        .frame(width: 8, height: 8)
        .padding(.top, 8)
      if let actor = item.actor {
        if actor.kind == .agent { Avatar(agentNamed: actor.name, size: 28) } else {
          Avatar(name: actor.name, colorHex: actor.avatarColor, size: 28)
        }
      }
      VStack(alignment: .leading, spacing: 3) {
        Text(item.title).foregroundStyle(APColor.ink).font(.subheadline.weight(.semibold)).adaptiveLineLimit(2)
        if !item.excerpt.isEmpty {
          Text(item.excerpt).font(.subheadline).foregroundStyle(APColor.sub).adaptiveLineLimit(2)
        }
        Text(item.createdAt.relativeText)
          .font(.caption)
          .foregroundStyle(APColor.sub)
      }
    }
    .padding(.vertical, 4)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(NotificationAccessibility.label(item))
  }
}

extension APIClient: SearchProvider {}

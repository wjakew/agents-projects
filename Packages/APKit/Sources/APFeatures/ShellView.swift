import APCore
import APDesign
import APSync
import SwiftUI

/// Szkielet aplikacji po zalogowaniu. iPhone: pięć kart (Mój dzień, Zadania, Projekty, Propozycje,
/// Więcej). iPad: pasek boczny z grupami jak w webie (przestrzeń, projekty, administracja).
/// W pasku narzędzi: stan synchronizacji, wyszukiwanie i powiadomienia.
struct ShellView: View {
  let model: AppModel
  let data: AppData
  @State private var router = Router()
  @Environment(\.horizontalSizeClass) private var sizeClass

  private var role: Role { data.me?.role ?? model.me?.role ?? .member }

  var body: some View {
    TabView(selection: $router.tab) {
      Tab(value: AppTab.myDay) { stack(.myDay) } label: { label("Mój dzień", .home) }
      Tab(value: AppTab.tasks) { stack(.tasks) } label: { label("Zadania", .list) }
      Tab(value: AppTab.projects) { stack(.projects) } label: { label("Projekty", .folder) }
      if role != .viewer {
        Tab(value: AppTab.proposals) { stack(.proposals) } label: { label("Propozycje", .inbox) }
          .badge(data.pendingProposals)
      }
      Tab(value: AppTab.more) { stack(.more) } label: { label("Więcej", .menu) }
        .defaultVisibility(.hidden, for: .sidebar)

      TabSection("Przestrzeń") {
        Tab(value: AppTab.notes) { stack(.notes) } label: { label("Notatki", .note) }
        Tab(value: AppTab.diagrams) { stack(.diagrams) } label: { label("Diagramy", .diagram) }
        Tab(value: AppTab.artifacts) { stack(.artifacts) } label: { label("Artefakty", .artifact) }
        Tab(value: AppTab.activity) { stack(.activity) } label: { label("Aktywność", .pulse) }
        Tab(value: AppTab.trash) { stack(.trash) } label: { label("Kosz", .trash) }
      }
      .defaultVisibility(.hidden, for: .tabBar)

      if !data.activeProjects.isEmpty {
        TabSection("Projekty") {
          ForEach(data.activeProjects) { project in
            Tab(value: AppTab.project(project.key)) { stack(.project(project.key)) } label: {
              Label(project.name, systemImage: "square.fill")
            }
          }
        }
        .defaultVisibility(.hidden, for: .tabBar)
      }

      if role == .admin {
        TabSection("Administracja") {
          ForEach(Route.AdminSection.allCases, id: \.self) { section in
            Tab(value: AppTab.admin(section)) { stack(.admin(section)) } label: {
              label(section.title, section.icon)
            }
          }
        }
        .defaultVisibility(.hidden, for: .tabBar)
      }
    }
    .tabViewStyle(.sidebarAdaptable)
    .tabBarMinimizeBehavior(.onScrollDown)
    .environment(router)
    .environment(data)
    .environment(model)
    .sheet(isPresented: $router.showsSearch) {
      SearchView().environment(router).environment(data)
    }
    .sheet(isPresented: $router.showsNotifications) {
      NotificationsView().environment(router).environment(data)
    }
    .overlay(alignment: .top) { BannerView(data: data) }
    .onOpenURL { url in router.open(url: url, server: data.server, compact: sizeClass == .compact) }
  }

  private func label(_ title: String, _ icon: APIcon) -> some View {
    Label { Text(title) } icon: { icon.templateImage() }
  }

  private func stack(_ tab: AppTab) -> some View {
    NavigationStack(path: router.path(for: tab)) {
      RouteView(route: tab.root)
        .toolbar { ShellToolbar() }
        .navigationDestination(for: Route.self) { RouteView(route: $0) }
    }
  }
}

/// Przyciski paska narzędzi na ekranach głównych kart.
struct ShellToolbar: ToolbarContent {
  @Environment(Router.self) private var router
  @Environment(AppData.self) private var data

  var body: some ToolbarContent {
    ToolbarItem(placement: .topBarLeading) {
      SyncIndicator(state: data.syncState)
    }
    ToolbarItemGroup(placement: .topBarTrailing) {
      Button {
        router.showsSearch = true
      } label: {
        Label { Text("Szukaj") } icon: { APIcon.search.templateImage(size: 20) }
      }
      .keyboardShortcut("k", modifiers: .command)
      Button {
        router.showsNotifications = true
      } label: {
        Label { Text("Powiadomienia") } icon: { APIcon.bell.templateImage(size: 20) }
      }
      .badge(data.unreadNotifications)
      .accessibilityValue(data.unreadNotifications > 0 ? "\(data.unreadNotifications) nieprzeczytane" : "")
    }
  }
}

/// Kropka stanu jak w webie: zielona na żywo, bursztynowa przy łączeniu, szara bez sieci (z kolejką).
struct SyncIndicator: View {
  let state: SyncState

  var body: some View {
    HStack(spacing: 6) {
      Circle().fill(color).frame(width: 8, height: 8)
      if let text { Text(text).font(.caption).foregroundStyle(APColor.sub) }
    }
    .padding(.horizontal, 4)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(accessibility)
  }

  private var color: Color {
    switch state {
    case .live: APColor.green
    case .connecting: APColor.amber
    case .offline: APColor.sub
    }
  }

  private var text: String? {
    switch state {
    case .live: nil
    case .connecting: nil
    case .offline(let pending): pending > 0 ? "Offline · \(pending) w kolejce" : "Offline"
    }
  }

  private var accessibility: String {
    switch state {
    case .live: "Zmiany na żywo"
    case .connecting: "Łączenie z serwerem"
    case .offline(let pending): pending > 0 ? "Brak połączenia, \(pending) zmian czeka na wysłanie" : "Brak połączenia"
    }
  }
}

/// Komunikat o odrzuconym zapisie z kolejki; znika po kilku sekundach.
struct BannerView: View {
  let data: AppData

  var body: some View {
    if let message = data.banner {
      Label(message, systemImage: "exclamationmark.triangle")
        .font(.subheadline)
        .foregroundStyle(APColor.ink)
        .padding(12)
        .glassEffect(.regular, in: .rect(cornerRadius: 12))
        .padding(.horizontal, 16)
        .onTapGesture { data.banner = nil }
        .task(id: message) {
          try? await Task.sleep(for: .seconds(6))
          data.banner = nil
        }
        .transition(.move(edge: .top).combined(with: .opacity))
    }
  }
}

extension Route.AdminSection {
  var title: String {
    switch self {
    case .users: "Użytkownicy"
    case .agents: "Agenci i klucze API"
    case .app: "Aplikacja mobilna"
    case .mail: "Poczta i powiadomienia"
    }
  }

  var icon: APIcon {
    switch self {
    case .users: .users
    case .agents: .bot
    case .app: .phone
    case .mail: .mail
    }
  }
}

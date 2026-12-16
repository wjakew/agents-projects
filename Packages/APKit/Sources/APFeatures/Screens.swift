import APCore
import APDesign
import SwiftUI

/// Ekran dla trasy. Listy czytają pamięć podręczną (działają bez sieci) i odświeżają się, gdy
/// synchronizacja zmieni obiekty danego rodzaju.
struct RouteView: View {
  let route: Route

  var body: some View {
    switch route {
    case .myDay: MyDayView()
    case .tasks: TasksView()
    case .task(let key): TaskDetailView(key: key)
    case .projects: ProjectsView()
    case .project(let key): ProjectView(key: key)
    case .proposals: ProposalsView()
    case .more: MoreView()
    case .notifications: NotificationsView()
    case .search: SearchView()
    case .notes: WebOnlyView(route: route, title: "Notatki", icon: .note)
    case .note(let key): WebOnlyView(route: route, title: key, icon: .note)
    case .diagrams: WebOnlyView(route: route, title: "Diagramy", icon: .diagram)
    case .diagram(let key): WebOnlyView(route: route, title: key, icon: .diagram)
    case .artifacts: WebOnlyView(route: route, title: "Artefakty", icon: .artifact)
    case .artifact(let key): WebOnlyView(route: route, title: key, icon: .artifact)
    case .activity: WebOnlyView(route: route, title: "Aktywność", icon: .pulse)
    case .trash: WebOnlyView(route: route, title: "Kosz", icon: .trash)
    case .admin(let section): WebOnlyView(route: route, title: section.title, icon: section.icon)
    }
  }
}

// MARK: Propozycje, Więcej, ekrany z webu

struct ProposalsView: View {
  @Environment(AppData.self) private var data

  var body: some View {
    List {
      Section {
        LabeledContent("Oczekujące propozycje", value: "\(data.pendingProposals)")
      } footer: {
        Text("Propozycje agentów rozpatrzysz na razie w przeglądarce.")
      }
      if let url = data.webURL(for: .proposals) {
        Link("Otwórz propozycje w przeglądarce", destination: url)
      }
    }
    .listStyle(.insetGrouped)
    .navigationTitle("Propozycje")
    .refreshable { await data.engine.refreshCounts() }
  }
}

struct MoreView: View {
  @Environment(AppData.self) private var data
  @Environment(AppModel.self) private var model
  @State private var confirming = false

  var body: some View {
    List {
      if let me = data.me ?? model.me {
        Section {
          HStack(spacing: 12) {
            Avatar(name: me.name, colorHex: me.avatarColor, size: 44)
            VStack(alignment: .leading, spacing: 2) {
              Text(me.name).font(.headline)
              Text(me.email).font(.subheadline).foregroundStyle(APColor.sub)
            }
          }
        }
      }
      Section("Przestrzeń") {
        row("Notatki", .note, .notes)
        row("Diagramy", .diagram, .diagrams)
        row("Artefakty", .artifact, .artifacts)
        row("Aktywność", .pulse, .activity)
        row("Kosz", .trash, .trash)
      }
      if data.me?.role == .admin {
        Section("Administracja") {
          ForEach(Route.AdminSection.allCases, id: \.self) { row($0.title, $0.icon, .admin($0)) }
        }
      }
      Section("Serwer") {
        LabeledContent("Serwer", value: model.profile?.name ?? "")
        LabeledContent("Adres", value: model.connection?.server.host() ?? "")
        LabeledContent("Synchronizacja") { SyncIndicator(state: data.syncState) }
      }
      Section {
        Button("Wyloguj", role: .destructive) { confirming = true }
      }
      #if DEBUG
        Section("Debug") {
          NavigationLink("Katalog komponentów") { DesignCatalog() }
        }
      #endif
    }
    .listStyle(.insetGrouped)
    .navigationTitle("Więcej")
    .confirmationDialog("Wylogować to urządzenie?", isPresented: $confirming, titleVisibility: .visible) {
      Button("Wyloguj", role: .destructive) { Task { await model.signOut() } }
    }
  }

  private func row(_ title: String, _ icon: APIcon, _ route: Route) -> some View {
    NavigationLink(value: route) {
      Label { Text(title) } icon: { Icon(icon, size: 18).foregroundStyle(APColor.sub) }
    }
  }
}

/// Ekran, który w aplikacji jeszcze nie powstał: opis i link do tej samej strony w webie.
struct WebOnlyView: View {
  let route: Route
  let title: String
  let icon: APIcon
  @Environment(AppData.self) private var data

  var body: some View {
    ContentUnavailableView {
      Label { Text(title) } icon: { Icon(icon, size: 40).foregroundStyle(APColor.sub) }
    } description: {
      Text("Ten widok jest na razie dostępny w przeglądarce.")
    } actions: {
      if let url = data.webURL(for: route) {
        Link("Otwórz w przeglądarce", destination: url).buttonStyle(.glassProminent)
      }
    }
    .navigationTitle(title)
    .navigationBarTitleDisplayMode(.inline)
  }
}

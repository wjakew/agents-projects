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
    case .chat: ChatListView()
    case .chatChannel(let slug, let message):
      // Inny kanał z linku albo powiadomienia: nowy ekran (stan rozmowy jest per kanał), nie ten sam
      // ekran stosu z poprzednim kanałem.
      if slug == ChatLimits.wallSlug {
        ChatWallView(focus: message)
      } else {
        ChatChannelView(slug: slug, focus: message).id(slug)
      }
    case .more: MoreView()
    case .notifications: NotificationsView()
    case .search: SearchView()
    case .notes: NotesListView()
    case .note(let key): NoteView(key: key)
    case .diagrams: DiagramsListView()
    case .diagram(let key): DiagramView(key: key)
    case .artifacts: ArtifactsListView()
    case .artifact(let key): ArtifactView(key: key)
    case .agent: AgentListView()
    case .agentConversation(let id): AgentConversationView(id: id).id(id)
    case .agentNew(let context): AgentConversationView(id: nil, context: context)
    case .activity: ActivityView()
    case .trash: TrashView()
    case .admin(.users): UsersAdminView()
    case .admin(.agents): AgentsAdminView()
    case .admin(.app): MobileAdminView()
    case .admin(.mail): MailAdminView()
    case .admin(.assistant): AssistantAdminView()
    case .adminAgent(let id): AgentAdminView(id: id)
    case .account: AccountView()
    }
  }
}

// MARK: Więcej, ekrany z webu

struct MoreView: View {
  @Environment(AppData.self) private var data
  @Environment(Router.self) private var router
  @Environment(AppModel.self) private var model
  @Environment(\.horizontalSizeClass) private var sizeClass
  @State private var confirming = false

  var body: some View {
    List {
      if let me = data.me ?? model.me {
        Section {
          NavigationLink(value: Route.account) {
            HStack(spacing: 12) {
              Avatar(name: me.name, colorHex: me.avatarColor, size: 44)
              VStack(alignment: .leading, spacing: 2) {
                Text(me.name).font(.headline)
                Text("Konto i bezpieczeństwo").font(.subheadline).foregroundStyle(APColor.sub)
              }
            }
          }
        }
      }
      // Na iPadzie te ekrany są w pasku bocznym.
      if sizeClass == .compact {
        Section("Praca") {
          // Sekcje, których nie ma na pasku kart (ustawienia → Pasek kart).
          ForEach(offBar) { item in
            NavigationLink(value: item.route) {
              HStack {
                Label { Text(item.longTitle) } icon: { item.rowIcon.foregroundStyle(APColor.sub) }
                Spacer()
                // Liczba w etykiecie, nie `.badge`: przy NavigationLink system stawia ją za strzałką.
                if let count = count(item) {
                  Text("\(count)")
                    .font(.footnote.weight(.semibold).monospacedDigit())
                    .foregroundStyle(APColor.onAccent)
                    .padding(.horizontal, 7)
                    .padding(.vertical, 2)
                    .background(item == .proposals ? APColor.red : APColor.blue, in: .capsule)
                }
              }
            }
            .accessibilityValue(count(item).map { item == .proposals ? "\($0) do decyzji" : "\($0) nieprzeczytane" } ?? "")
          }
        }
        if data.me?.role == .admin {
          Section("Administracja") {
            ForEach(Route.AdminSection.allCases, id: \.self) { section in
              NavigationLink(value: Route.admin(section)) {
                Label { Text(section.title) } icon: { section.iconView.foregroundStyle(APColor.sub) }
              }
            }
          }
        }
      }
      Section("Ustawienia") {
        // Pasek kart jest tylko na iPhonie (iPad ma pasek boczny).
        if sizeClass == .compact {
          NavigationLink {
            TabBarSettingsView()
          } label: {
            Label { Text("Pasek kart") } icon: { Image(systemName: "dock.rectangle").foregroundStyle(APColor.sub) }
          }
        }
        NavigationLink {
          WidgetSettingsView()
        } label: {
          Label { Text("Widgety") } icon: { Image(systemName: "square.grid.2x2").foregroundStyle(APColor.sub) }
        }
        NavigationLink {
          NotificationSettingsView()
        } label: {
          Label { Text("Powiadomienia") } icon: { Icon(.bell, size: 18).foregroundStyle(APColor.sub) }
        }
        NavigationLink {
          AboutView()
        } label: {
          Label { Text("Informacje") } icon: { Image(systemName: "info.circle").foregroundStyle(APColor.sub) }
        }
      }
      Section("Serwer") {
        LabeledContent("Serwer", value: model.profile?.name ?? "")
        LabeledContent("Adres", value: model.connection?.server.host() ?? "")
        LabeledContent("Synchronizacja") { SyncIndicator(state: data.syncState) }
      }
      Section {
        Button("Wyloguj się", role: .destructive) { confirming = true }
      }
      #if DEBUG
        Section("Debug") {
          NavigationLink("Katalog komponentów") { DesignCatalog() }
        }
      #endif
    }
    .listStyle(.insetGrouped)
    .navigationTitle(sizeClass == .compact ? "Więcej" : "Ustawienia")
    .confirmationDialog("Wylogować to urządzenie?", isPresented: $confirming, titleVisibility: .visible) {
      Button("Wyloguj się", role: .destructive) { Task { await model.signOut() } }
    }
  }

  private var role: Role { data.me?.role ?? model.me?.role ?? .member }

  /// Sekcje dostępne dla tej osoby, których nie ma na pasku kart.
  private var offBar: [BarItem] {
    TabBarLayout.available(agent: data.assistantAvailable, role: role).filter { !router.onBar($0.tab) }
  }

  private func count(_ item: BarItem) -> Int? {
    let n =
      switch item {
      case .proposals: data.pendingProposals
      case .chat: data.chatUnread.unread
      default: 0
      }
    return n > 0 ? n : nil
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

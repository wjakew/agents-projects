import APCore
import APDesign
import APSync
import SwiftUI

/// Szkielet aplikacji po zalogowaniu. iPhone: pięć kart (Mój dzień, Zadania, Czat, Propozycje,
/// Więcej; Projekty są w Więcej); z Agentem AI: Mój dzień, Zadania, Agent, Czat, Więcej (Propozycje w Więcej). iPad: pasek boczny z grupami jak w webie (przestrzeń, projekty, administracja).
/// W pasku narzędzi: stan synchronizacji, wyszukiwanie i powiadomienia.
struct ShellView: View {
  let model: AppModel
  let data: AppData
  @State private var router = Router()
  @Environment(\.horizontalSizeClass) private var sizeClass
  @State private var taskDetent = PresentationDetent.large

  private var role: Role { data.me?.role ?? model.me?.role ?? .member }

  var body: some View {
    TabView(selection: $router.tab) {
      Tab(value: AppTab.myDay) {
        stack(.myDay)
      } label: {
        label("Mój dzień", .home)
      }
      Tab(value: AppTab.tasks) {
        stack(.tasks)
      } label: {
        label("Zadania", .list)
      }
      // Agent AI: karta tylko, gdy serwer go ma i rola ma dostęp (iPhone: w miejscu Propozycji).
      if showsAgent {
        Tab(value: AppTab.agent) {
          stack(.agent)
        } label: {
          Label("Agent", systemImage: "sparkles")
        }
      }
      // iPhone: Projekty w karcie Więcej (miejsce na Czat); iPad: pozycja w pasku bocznym jak dotąd.
      if sizeClass != .compact {
        Tab(value: AppTab.projects) {
          stack(.projects)
        } label: {
          label("Projekty", .folder)
        }
      }
      Tab(value: AppTab.chat) {
        stack(.chat)
      } label: {
        Label(sizeClass == .compact ? "Czat" : "Czat i Tablica", systemImage: "bubble.left.and.bubble.right")
      }
      .badge(data.chatUnread.unread)
      if role != .viewer, !(showsAgent && sizeClass == .compact) {
        Tab(value: AppTab.proposals) {
          stack(.proposals)
        } label: {
          label("Propozycje", .inbox)
        }
        .badge(data.pendingProposals)
      }
      Tab(value: AppTab.more) {
        stack(.more)
      } label: {
        label("Więcej", .menu)
      }
      .badge(router.proposalsInMore ? data.pendingProposals : 0)
      .defaultVisibility(.hidden, for: .sidebar)

      // Na iPhonie ekrany z paska bocznego otwiera karta Więcej. Gdyby te karty były w TabView,
      // system dodałby własną listę „Więcej” z drugim paskiem nawigacji.
      if sizeClass != .compact {
        TabSection("Praca") {
          Tab(value: AppTab.notes) {
            stack(.notes)
          } label: {
            label("Notatki", .note)
          }
          Tab(value: AppTab.diagrams) {
            stack(.diagrams)
          } label: {
            label("Diagramy", .diagram)
          }
          Tab(value: AppTab.artifacts) {
            stack(.artifacts)
          } label: {
            label("Artefakty", .artifact)
          }
          Tab(value: AppTab.activity) {
            stack(.activity)
          } label: {
            label("Aktywność", .pulse)
          }
          Tab(value: AppTab.trash) {
            stack(.trash)
          } label: {
            label("Kosz", .trash)
          }
        }
        .defaultVisibility(.hidden, for: .tabBar)

        if !data.activeProjects.isEmpty {
          TabSection("Projekty") {
            ForEach(data.activeProjects) { project in
              Tab(value: AppTab.project(project.key)) {
                stack(.project(project.key))
              } label: {
                Label(project.name, systemImage: "square.fill")
              }
            }
          }
          .defaultVisibility(.hidden, for: .tabBar)
        }

        if role == .admin {
          TabSection("Administracja") {
            ForEach(Route.AdminSection.allCases, id: \.self) { section in
              Tab(value: AppTab.admin(section)) {
                stack(.admin(section))
              } label: {
                Label { Text(section.title) } icon: { section.iconView }
              }
            }
          }
          .defaultVisibility(.hidden, for: .tabBar)
        }

        // Bez tego pasek boczny nie prowadzi do konta, ustawień ani wylogowania (karta Więcej jest w nim ukryta).
        TabSection("Konto") {
          Tab(value: AppTab.settings) {
            stack(.settings)
          } label: {
            Label("Ustawienia", systemImage: "gearshape")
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
    .sheet(item: compactTask) { item in
      TaskDetailView(key: item.key)
        .environment(router)
        .environment(data)
        .presentationDetents([.medium, .large], selection: $taskDetent)
        .presentationDragIndicator(.visible)
    }
    .inspector(isPresented: regularTask) {
      if let key = router.taskSheet {
        TaskDetailView(key: key)
          .id(key)
          .environment(router)
          .environment(data)
          .inspectorColumnWidth(min: 360, ideal: 420, max: 560)
      }
    }
    .sheet(item: $router.create) { request in
      CreateSheet(request: request)
        .environment(router)
        .environment(data)
    }
    .overlay(alignment: .top) { BannerView(data: data) }
    .onChange(of: sizeClass) { _, size in
      // Okno iPada zwężone do układu iPhone'a: ekran z paska bocznego przechodzi do karty Więcej.
      let tab = router.tab
      if size == .compact, Router.tab(showing: tab.root, compact: true) == nil {
        let route = tab.root
        router.tab = .more
        router.paths[.more] = route.isProject ? [.projects, route] : [route]
      } else if size == .compact, let detail = router.details[tab] {
        // Obiekt z kolumny szczegółów (np. kanał czatu) zostaje otwarty na stosie karty.
        router.paths[tab] = [detail]
        router.details[tab] = nil
      } else if size != .compact, Router.splits(tab), let first = router.paths[tab]?.first,
        Router.listTab(for: first) == tab
      {
        router.details[tab] = first
        router.paths[tab] = []
      }
    }
    .focusedSceneValue(\.shellActions, ShellActions(router: router, data: data, compact: sizeClass == .compact))
    .onOpenURL { url in router.open(url: url, server: data.server, compact: sizeClass == .compact) }
    .sheet(isPresented: consent) {
      PushConsentView(
        push: push, serverName: model.profile?.name ?? "Agents Project",
        privateContent: (model.profile?.policy.pushContentMode ?? "private") == "private")
    }
    .onChange(of: push.pendingRoute, initial: true) { _, route in
      guard let route else { return }
      push.pendingRoute = nil
      if route == .notifications {
        router.showsNotifications = true
      } else {
        router.open(route, compact: sizeClass == .compact)
      }
    }
    .onChange(of: push.actionRevision) { Task { await data.refreshAfterPushAction() } }
    .onChange(of: proposalsInMore, initial: true) { _, inMore in
      router.proposalsInMore = inMore
      // Karta Propozycje znika z paska: otwarta lista przechodzi do karty Więcej.
      if inMore, router.tab == .proposals {
        router.tab = .more
        router.paths[.more] = [.proposals]
      }
      leaveAgentIfUnavailable()
    }
    .onChange(of: data.assistantChecked) { leaveAgentIfUnavailable() }
  }

  /// Karta Agent otwarta (link, ostatnia karta), a serwer agenta nie ma: wracamy do Mojego dnia. Dopiero po
  /// sprawdzeniu statusu, bo przy starcie przychodzi po chwili.
  private func leaveAgentIfUnavailable() {
    if data.assistantChecked, !showsAgent, router.tab == .agent { router.tab = .myDay }
  }

  private var showsAgent: Bool { data.assistantAvailable }
  private var proposalsInMore: Bool { showsAgent && sizeClass == .compact && role != .viewer }

  private var push: PushCenter { .shared }

  /// Ekran zgody po pierwszym logowaniu (raz; potem tylko przełącznik w ustawieniach).
  private var consent: Binding<Bool> {
    Binding(get: { push.offersConsent }, set: { if !$0 { push.declineConsent() } })
  }

  /// Zadanie jako arkusz tylko w wąskim układzie; w szerokim jako inspektor obok listy.
  private var compactTask: Binding<TaskSheetItem?> {
    Binding(
      get: { sizeClass == .compact ? router.taskSheet.map(TaskSheetItem.init) : nil },
      set: { router.taskSheet = $0?.key })
  }

  private var regularTask: Binding<Bool> {
    Binding(
      get: { sizeClass != .compact && router.taskSheet != nil },
      set: { if !$0 { router.taskSheet = nil } })
  }

  private func label(_ title: String, _ icon: APIcon) -> some View {
    Label {
      Text(title)
    } icon: {
      icon.templateImage()
    }
  }

  @ViewBuilder private func stack(_ tab: AppTab) -> some View {
    if sizeClass != .compact, Router.splits(tab) {
      SplitTabView(tab: tab)
    } else {
      NavigationStack(path: router.path(for: tab)) {
        RouteView(route: tab.root)
          .toolbar { ShellToolbar(title: sizeClass == .compact ? tab.title : nil) }
          .modifier(CompactRootTitle(enabled: sizeClass == .compact))
          .navigationDestination(for: Route.self) { RouteView(route: $0) }
      }
    }
  }
}

struct TaskSheetItem: Identifiable {
  let key: String
  var id: String { key }
}

/// Przyciski paska narzędzi na ekranach głównych kart.
struct ShellToolbar: ToolbarContent {
  /// iPhone: nazwa karty obok logo zamiast dużego tytułu na ekranie. `nil` (iPad): sama kropka stanu.
  var title: String? = nil
  @Environment(Router.self) private var router
  @Environment(AppData.self) private var data

  var body: some ToolbarContent {
    if let title {
      ToolbarItem(placement: .topBarLeading) {
        ScreenHeader(title: title, state: data.syncState)
      }
      .sharedBackgroundVisibility(.hidden)
    } else {
      ToolbarItem(placement: .topBarLeading) {
        SyncIndicator(state: data.syncState)
      }
    }
    ToolbarItemGroup(placement: .topBarTrailing) {
      if data.canWrite {
        Menu {
          Button("Nowe zadanie", systemImage: "checklist") {
            router.create = .task(NewTaskDefaults())
          }
          Button("Nowy projekt", systemImage: "folder.badge.plus") { router.create = .project }
        } label: {
          Label("Utwórz", systemImage: "plus")
        } primaryAction: {
          router.create = .task(NewTaskDefaults())
        }
      }
      Button {
        router.showsSearch = true
      } label: {
        Label {
          Text("Szukaj")
        } icon: {
          APIcon.search.templateImage(size: 20)
        }
      }
      Button {
        router.showsNotifications = true
      } label: {
        Label {
          Text("Powiadomienia")
        } icon: {
          APIcon.bell.templateImage(size: 20)
        }
      }
      .badge(data.unreadNotifications)
      .accessibilityValue(
        data.unreadNotifications > 0 ? "\(data.unreadNotifications) nieprzeczytane" : "")
    }
  }
}

/// iPhone: ekran główny karty ma tytuł w pasku (obok logo), nie duży nagłówek nad treścią.
/// Tytuł nawigacji zostaje dla przycisku Wstecz i VoiceOver, ale pasek go nie pokazuje drugi raz.
struct CompactRootTitle: ViewModifier {
  let enabled: Bool

  func body(content: Content) -> some View {
    if enabled {
      content
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(removing: .title)
    } else {
      content
    }
  }
}

/// Logo aplikacji i nazwa ekranu w lewym rogu paska na iPhonie. Stan synchronizacji to kropka na logo,
/// widoczna tylko przy łączeniu albo bez sieci (na żywo nic nie rozprasza).
struct ScreenHeader: View {
  let title: String
  let state: SyncState

  var body: some View {
    HStack(spacing: 8) {
      LogoMark(size: 28)
        .overlay(alignment: .bottomTrailing) {
          if let color = dot {
            Circle().fill(color)
              .frame(width: 10, height: 10)
              .overlay(Circle().stroke(APColor.bg, lineWidth: 2))
              .offset(x: 3, y: 3)
          }
        }
      Text(title)
        .font(.headline)
        .foregroundStyle(APColor.ink)
        .lineLimit(1)
        .fixedSize()
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(title)
    .accessibilityValue(status)
    .accessibilityAddTraits(.isHeader)
  }

  private var dot: Color? {
    switch state {
    case .live: nil
    case .connecting: APColor.amber
    case .offline: APColor.sub
    }
  }

  private var status: String {
    switch state {
    case .live: ""
    case .connecting: "łączenie z serwerem"
    case .offline(let pending):
      pending > 0 ? "brak połączenia, w kolejce \(Text.plural(pending, ("zmiana", "zmiany", "zmian")))" : "brak połączenia"
    }
  }
}

extension AppTab {
  /// Nazwa karty w pasku na iPhonie (taka jak na pasku kart).
  var title: String {
    switch self {
    case .myDay: "Mój dzień"
    case .tasks: "Zadania"
    case .chat: "Czat"
    case .agent: "Agent"
    case .projects: "Projekty"
    case .proposals: "Propozycje"
    case .more: "Więcej"
    case .notes: "Notatki"
    case .diagrams: "Diagramy"
    case .artifacts: "Artefakty"
    case .activity: "Aktywność"
    case .trash: "Kosz"
    case .project: "Projekt"
    case .admin(let section): section.title
    case .settings: "Ustawienia"
    }
  }
}

/// Kropka stanu jak w webie: zielona na żywo, bursztynowa przy łączeniu, szara bez sieci (z kolejką).
struct SyncIndicator: View {
  let state: SyncState
  /// „Rozróżnianie bez koloru”: stan także słowem, nie tylko kolorem kropki.
  @Environment(\.accessibilityDifferentiateWithoutColor) private var withoutColor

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
    case .live: withoutColor ? "Na żywo" : nil
    case .connecting: withoutColor ? "Łączenie…" : nil
    case .offline(let pending): pending > 0 ? "Brak połączenia · \(pending) w kolejce" : "Brak połączenia"
    }
  }

  private var accessibility: String {
    switch state {
    case .live: "Synchronizacja: na żywo"
    case .connecting: "Synchronizacja: łączenie z serwerem"
    case .offline(let pending):
      pending > 0
        ? "Synchronizacja: brak połączenia, w kolejce \(Text.plural(pending, ("zmiana", "zmiany", "zmian")))"
        : "Synchronizacja: brak połączenia"
    }
  }
}

/// Komunikat o odrzuconym zapisie z kolejki; znika po kilku sekundach.
struct BannerView: View {
  let data: AppData
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    if let undo = data.undo {
      HStack(spacing: 12) {
        Text(undo.message).font(.subheadline).foregroundStyle(APColor.ink)
        Button("Cofnij") {
          data.undo = nil
          Task {
            do { try await undo.perform() } catch { data.banner = TaskEditor.message(error) }
          }
        }
        .font(.subheadline.weight(.semibold))
      }
      .padding(12)
      .apGlass(in: .rect(cornerRadius: 12))
      .padding(.horizontal, 16)
      .task(id: undo.id) {
        AccessibilityNotification.Announcement(undo.message).post()
        try? await Task.sleep(for: .seconds(8))
        if data.undo?.id == undo.id { data.undo = nil }
      }
    } else if let message = data.banner {
      Label(
        message, systemImage: data.bannerIsSuccess ? "checkmark.circle" : "exclamationmark.triangle"
      )
      .font(.subheadline)
      .foregroundStyle(APColor.ink)
      .padding(12)
      .apGlass(in: .rect(cornerRadius: 12))
      .padding(.horizontal, 16)
      .onTapGesture { data.banner = nil }
      .task(id: message) {
        AccessibilityNotification.Announcement(message).post()
        try? await Task.sleep(for: .seconds(6))
        data.banner = nil
      }
      .transition(reduceMotion ? .opacity : .move(edge: .top).combined(with: .opacity))
    }
  }
}

extension Route.AdminSection {
  /// Ikona w pasku bocznym i na liście (Agent AI ma iskry jak karta Agent).
  @MainActor @ViewBuilder var iconView: some View {
    if self == .assistant { Image(systemName: "sparkles") } else { icon.templateImage() }
  }

  var title: String {
    switch self {
    case .assistant: "Agent AI"
    case .users: "Użytkownicy"
    case .agents: "Agenci i klucze API"
    case .app: "Aplikacja mobilna"
    case .mail: "Poczta i powiadomienia"
    }
  }

  var icon: APIcon {
    switch self {
    case .assistant: .bot
    case .users: .users
    case .agents: .bot
    case .app: .phone
    case .mail: .mail
    }
  }
}

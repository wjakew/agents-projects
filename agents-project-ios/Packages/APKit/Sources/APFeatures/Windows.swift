import APCore
import APDesign
import SwiftUI
import UIKit
import UniformTypeIdentifiers

// iPad (faza I8): obiekt w osobnym oknie, polecenia w pasku menu, przeciąganie jako odnośnik do webu.

/// Identyfikator grupy okien z jednym obiektem (zadanie, notatka, diagram…).
public let objectWindowID = "object"

/// Grupa okien z pojedynczymi obiektami (otwierana z menu kontekstowego „Otwórz w nowym oknie”).
public struct ObjectWindows: Scene {
  public init() {}

  public var body: some Scene {
    WindowGroup(id: objectWindowID, for: Route.self) { $route in
      ObjectWindowView(route: route)
    }
  }
}

/// Okno z jednym obiektem. Korzysta ze wspólnego modelu aplikacji (ta sama sesja i synchronizacja
/// co w głównym oknie); bez zalogowania prosi o zalogowanie w głównym oknie.
struct ObjectWindowView: View {
  let route: Route?
  @State private var router = Router()
  @State private var sceneID = UUID()
  @Environment(\.scenePhase) private var scenePhase

  init(route: Route?) {
    self.route = route
  }

  var body: some View {
    Group {
      if let model = AppModel.shared, model.phase == .ready, let data = model.data, let route {
        NavigationStack(path: router.path(for: router.tab)) {
          RouteView(route: route)
            .navigationDestination(for: Route.self) { RouteView(route: $0) }
        }
        .sheet(item: Binding(get: { router.taskSheet.map(TaskSheetItem.init) }, set: { router.taskSheet = $0?.key })) {
          item in
          TaskDetailView(key: item.key)
            .environment(router)
            .environment(data)
            .environment(model)
        }
        .environment(router)
        .environment(data)
        .environment(model)
        .overlay(alignment: .top) { BannerView(data: data) }
        .overlay {
          if model.lock.locked {
            LockView(lock: model.lock)
          } else if scenePhase != .active, model.lock.isEnabled {
            PrivacyCover()
          }
        }
        .onChange(of: scenePhase) { _, phase in
          if phase != .inactive { model.scene(sceneID, active: phase == .active) }
        }
        .navigationTitle(route.windowTitle)
      } else {
        ContentUnavailableView(
          "Zaloguj się w głównym oknie", systemImage: "rectangle.on.rectangle",
          description: Text("To okno pokaże obiekt, gdy aplikacja będzie połączona z serwerem."))
      }
    }
    .tint(APColor.blue)
  }
}

extension Route {
  /// Tytuł okna w przełączniku i w Stage Managerze.
  var windowTitle: String {
    switch self {
    case .task(let key), .note(let key), .diagram(let key), .artifact(let key), .project(let key): key
    default: "Agents Project"
    }
  }

  /// Trasę da się otworzyć w osobnym oknie.
  var opensInWindow: Bool {
    switch self {
    case .task, .note, .diagram, .artifact, .project: true
    default: false
    }
  }
}

/// Przycisk menu kontekstowego „Otwórz w nowym oknie” (tylko gdy system obsługuje wiele okien).
struct OpenInWindowButton: View {
  let route: Route
  @Environment(\.openWindow) private var openWindow
  @Environment(\.supportsMultipleWindows) private var supportsMultipleWindows

  var body: some View {
    if supportsMultipleWindows, route.opensInWindow {
      Button("Otwórz w nowym oknie", systemImage: "macwindow.badge.plus") {
        openWindow(id: objectWindowID, value: route)
      }
    }
  }
}

// MARK: - Przeciąganie

/// Adres obiektu w webie: przeciągnięty do innej aplikacji jest zwykłym odnośnikiem, upuszczony
/// w tej aplikacji (tablica, inne okno) wskazuje obiekt.
struct ObjectLink: Transferable {
  let url: URL

  init(url: URL) {
    self.url = url
  }

  /// Trasa z upuszczonego adresu (ten sam serwer).
  func route(server: URL?) -> Route? {
    guard let server, url.host() == server.host() else { return nil }
    return Route(path: url.path() + (url.query().map { "?\($0)" } ?? ""))
  }

  static var transferRepresentation: some TransferRepresentation {
    ProxyRepresentation(exporting: \.url, importing: { ObjectLink(url: $0) })
  }
}

extension View {
  /// Wiersz albo karta do przeciągnięcia jako odnośnik do webu (z podglądem tytułu).
  func draggableLink(_ url: URL?, title: String) -> some View {
    modifier(DraggableLink(url: url, title: title))
  }
}

private struct DraggableLink: ViewModifier {
  let url: URL?
  let title: String

  func body(content: Content) -> some View {
    if let url {
      content.draggable(ObjectLink(url: url)) {
        Label(title, systemImage: "link")
          .padding(.horizontal, 12)
          .padding(.vertical, 8)
          .background(.regularMaterial, in: .capsule)
      }
    } else {
      content
    }
  }
}

// MARK: - Polecenia (pasek menu iPadOS, skróty klawiszowe)

/// Działania głównego okna dostępne z menu i klawiatury.
@MainActor
struct ShellActions {
  let router: Router
  let data: AppData
  /// Wąski układ (iPhone, wąskie okno): ekrany spoza kart otwierają się na stosie bieżącej karty.
  let compact: Bool

  func newTask() { router.create = .task(NewTaskDefaults()) }
  func newProject() { router.create = .project }
  func search() { router.showsSearch = true }
  func notifications() { router.showsNotifications = true }
  func filter() { router.filterRequest += 1 }
  func refresh() {
    router.refreshRequest += 1
    Task { await data.engine.startOrRefresh() }
  }
  func go(_ tab: AppTab) {
    router.open(tab.root, compact: compact)
  }
  func toggleList() {
    let tab = router.tab
    guard Router.splits(tab) else { return }
    if router.listHidden.contains(tab) { router.listHidden.remove(tab) } else { router.listHidden.insert(tab) }
  }
}

private struct ShellActionsKey: FocusedValueKey {
  typealias Value = ShellActions
}

extension FocusedValues {
  var shellActions: ShellActions? {
    get { self[ShellActionsKey.self] }
    set { self[ShellActionsKey.self] = newValue }
  }
}

/// Menu „Plik”, „Widok” i „Idź” w pasku menu iPadOS; skróty działają też z klawiatury przy iPhonie.
public struct AppCommands: Commands {
  @FocusedValue(\.shellActions) private var actions

  public init() {}

  public var body: some Commands {
    CommandGroup(replacing: .newItem) {
      Button("Nowe zadanie") { actions?.newTask() }
        .keyboardShortcut("n", modifiers: .command)
        .disabled(actions?.data.canWrite != true)
      Button("Nowy projekt") { actions?.newProject() }
        .keyboardShortcut("n", modifiers: [.command, .shift])
        .disabled(actions?.data.canWrite != true)
    }
    CommandGroup(after: .textEditing) {
      Button("Szukaj") { actions?.search() }
        .keyboardShortcut("k", modifiers: .command)
        .disabled(actions == nil)
      // ⇧⌘F, bo ⌘F i ⌥⌘F zajmuje systemowe menu „Znajdź”, którego SwiftUI nie pozwala usunąć.
      Button("Filtruj") { actions?.filter() }
        .keyboardShortcut("f", modifiers: [.command, .shift])
        .disabled(actions == nil)
    }
    // Do systemowego menu „Widok”; własne `CommandMenu("Widok")` dublowało je w pasku menu.
    CommandGroup(after: .sidebar) {
      Button("Odśwież") { actions?.refresh() }
        .keyboardShortcut("r", modifiers: .command)
        .disabled(actions == nil)
      Button("Powiadomienia") { actions?.notifications() }
        .keyboardShortcut("u", modifiers: [.command, .shift])
        .disabled(actions == nil)
      Button("Pokaż lub ukryj listę") { actions?.toggleList() }
        .keyboardShortcut("l", modifiers: [.command, .shift])
        .disabled(actions.map { !Router.splits($0.router.tab) } ?? true)
    }
    CommandMenu("Idź") {
      Group {
        Button("Mój dzień") { actions?.go(.myDay) }.keyboardShortcut("1", modifiers: .command)
        Button("Zadania") { actions?.go(.tasks) }.keyboardShortcut("2", modifiers: .command)
        Button("Projekty") { actions?.go(.projects) }.keyboardShortcut("3", modifiers: .command)
        Button("Propozycje") { actions?.go(.proposals) }.keyboardShortcut("4", modifiers: .command)
          .disabled(actions?.data.canWrite != true)
        Button("Notatki") { actions?.go(.notes) }.keyboardShortcut("5", modifiers: .command)
        Button("Diagramy") { actions?.go(.diagrams) }.keyboardShortcut("6", modifiers: .command)
        Button("Artefakty") { actions?.go(.artifacts) }.keyboardShortcut("7", modifiers: .command)
        Button("Czat i Tablica") { actions?.go(.chat) }.keyboardShortcut("8", modifiers: .command)
      }
      .disabled(actions == nil)
    }
  }
}

import APCore
import APDesign
import APNetworking
import APSecurity
import APSession
import SwiftUI

/// Korzeń aplikacji: połączenie z serwerem, logowanie, konfiguracja konta, ekrany blokujące, blokada
/// Face ID i arkusz step-up. Główne karty (Mój dzień, Projekty, Szukaj, Powiadomienia) dochodzą w I2.
public struct RootView: View {
  @State private var model: AppModel
  @Environment(\.scenePhase) private var scenePhase

  public init(keychain: Keychain = Keychain()) {
    #if DEBUG
      if let demo = DemoScenario.current {
        _model = State(initialValue: demo.model())
        return
      }
    #endif
    _model = State(initialValue: AppModel(keychain: keychain))
  }

  public var body: some View {
    content
      .overlay {
        if model.lock.locked, model.phase == .ready {
          LockView(lock: model.lock)
        } else if scenePhase != .active, model.lock.isEnabled, model.phase == .ready {
          PrivacyCover()
        }
      }
      .sheet(isPresented: Bindable(model.stepUp).isPresented) {
        StepUpSheet(coordinator: model.stepUp)
      }
      .tint(APColor.blue)
      .task { await model.checkServer() }
      .onChange(of: scenePhase) { _, phase in
        model.lock.sceneChanged(to: phase)
      }
  }

  @ViewBuilder private var content: some View {
    if let issue = model.issue {
      BlockedView(model: model, issue: issue)
    } else {
      switch model.phase {
      case .connect:
        NavigationStack {
          ConnectView(server: model.connection?.server) { connection, hello in
            model.connected(connection, hello: hello)
          }
          .toolbar { catalogLink }
        }
      case .login:
        NavigationStack {
          LoginView(model: model).toolbar { catalogLink }
        }
      case .setup(let step):
        NavigationStack { AccountSetupView(model: model, step: step) }
      case .ready:
        NavigationStack {
          SignedInView(model: model).toolbar { catalogLink }
        }
      }
    }
  }

  @ToolbarContentBuilder private var catalogLink: some ToolbarContent {
    #if DEBUG
      ToolbarItem(placement: .topBarTrailing) {
        NavigationLink {
          DesignCatalog()
        } label: {
          Label("Katalog", systemImage: "square.grid.2x2")
        }
      }
    #endif
  }
}

/// Ekran po zalogowaniu do czasu szkieletu aplikacji z I2: kto jest zalogowany, na jakim serwerze,
/// do kiedy trwa sesja, wylogowanie.
struct SignedInView: View {
  let model: AppModel
  @State private var session: SessionTokens?
  @State private var confirming = false

  var body: some View {
    VStack(alignment: .leading, spacing: 20) {
      HStack(spacing: 12) {
        Avatar(name: model.me?.name ?? "?", colorHex: model.me?.avatarColor ?? "#6b778c", size: 48)
        VStack(alignment: .leading, spacing: 2) {
          SwiftUI.Text(model.me?.name ?? "Zalogowano").font(.title3.bold())
          SwiftUI.Text(model.me?.email ?? "").font(.subheadline).foregroundStyle(APColor.sub)
        }
      }
      ServerCard(model: model)
      if let session {
        NoticeBox(
          message:
            "Urządzenie „\(session.deviceName)” jest zalogowane do \(session.refreshExpiresAt.formatted(date: .abbreviated, time: .shortened)). Każde otwarcie aplikacji przedłuża sesję.",
          systemImage: "iphone")
      }
      Button("Wyloguj", role: .destructive) { confirming = true }
        .buttonStyle(.glass)
        .frame(maxWidth: .infinity)
    }
    .formScreen()
    .navigationTitle("Agents Project")
    .navigationBarTitleDisplayMode(.inline)
    .task(id: model.me) { session = await model.environment?.session.current }
    .confirmationDialog("Wylogować to urządzenie?", isPresented: $confirming, titleVisibility: .visible) {
      Button("Wyloguj", role: .destructive) { Task { await model.signOut() } }
    }
  }
}

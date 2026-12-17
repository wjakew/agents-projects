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
  @State private var sceneID = UUID()
  @Environment(\.scenePhase) private var scenePhase

  public init(keychain: Keychain = Keychain()) {
    if let shared = AppModel.shared {
      _model = State(initialValue: shared)
      return
    }
    let model: AppModel
    #if DEBUG
      if let demo = DemoScenario.current {
        model = demo.model()
      } else {
        LaunchLink.resetIfNeeded(keychain: keychain)
        model = AppModel(keychain: keychain)
      }
    #else
      model = AppModel(keychain: keychain)
    #endif
    AppModel.shared = model
    _model = State(initialValue: model)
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
        if phase != .inactive { model.scene(sceneID, active: phase == .active) }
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
        if let data = model.data {
          ShellView(model: model, data: data)
        } else {
          ProgressView()
        }
      }
    }
  }

  /// Katalog komponentów tylko w Debug; w Release pusty element (pusty `#if` nie kompiluje się w builderze).
  @ToolbarContentBuilder private var catalogLink: some ToolbarContent {
    ToolbarItem(placement: .topBarTrailing) {
      #if DEBUG
        NavigationLink {
          DesignCatalog()
        } label: {
          Label("Katalog", systemImage: "square.grid.2x2")
        }
      #endif
    }
  }
}

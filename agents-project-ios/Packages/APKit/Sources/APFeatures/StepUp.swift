import APCore
import APDesign
import APNetworking
import APSession
import LocalAuthentication
import Observation
import SwiftUI

/// Step-up (docs/aplikacja-ios.md, sekcja 6): gdy serwer odpowie `step-up-required`, pośrednik sesji czeka
/// tu na kod TOTP. Arkusz jest jeden, nawet gdy kod jest potrzebny kilku żądaniom naraz.
@MainActor @Observable
final class StepUpCoordinator {
  var isPresented = false {
    didSet { if oldValue, !isPresented { finish(false) } }
  }
  /// Do kiedy serwer przyjmie operacje wrażliwe bez kolejnego kodu.
  private(set) var validUntil: Date?
  @ObservationIgnored var environment: ServerEnvironment?
  @ObservationIgnored private var waiters: [CheckedContinuation<Bool, Never>] = []

  /// Wywoływane przez sesję: true, gdy użytkownik potwierdził kod.
  func request() async -> Bool {
    await withCheckedContinuation { continuation in
      waiters.append(continuation)
      isPresented = true
    }
  }

  /// Wysyła kod; błąd (np. zły kod) zostaje w arkuszu.
  func submit(code: String) async throws {
    guard let environment else { return }
    validUntil = try await environment.api.stepUp(code: code)
    finish(true)
  }

  private func finish(_ confirmed: Bool) {
    let pending = waiters
    waiters = []
    if isPresented { isPresented = false }
    for waiter in pending { waiter.resume(returning: confirmed) }
  }
}

/// Arkusz z kodem dla operacji wrażliwej.
struct StepUpSheet: View {
  let coordinator: StepUpCoordinator
  @State private var code = ""
  @State private var working = false
  @State private var error: String?

  var body: some View {
    NavigationStack {
      VStack(alignment: .leading, spacing: 16) {
        SwiftUI.Text("Ta operacja wymaga potwierdzenia kodem z aplikacji uwierzytelniającej.")
          .font(.subheadline)
          .foregroundStyle(APColor.sub)
        CodeField(code: $code) { Task { await submit() } }
        if let error { ErrorLine(message: error) }
        PrimaryButton("Potwierdź", working: working) { Task { await submit() } }
          .disabled(working || code.count != CodeField.length)
        Spacer()
      }
      .padding(24)
      .navigationTitle("Potwierdź kodem")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Anuluj", role: .cancel) { coordinator.isPresented = false }
        }
      }
    }
    .presentationDetents([.medium])
    .interactiveDismissDisabled(working)
  }

  private func submit() async {
    guard code.count == CodeField.length, !working else { return }
    working = true
    defer { working = false }
    do {
      try await coordinator.submit(code: code)
    } catch {
      code = ""
      self.error = APIProblem.from(error)?.message ?? "Nie udało się potwierdzić kodu. Spróbuj ponownie."
    }
  }
}

/// Blokada Face ID / kodem telefonu przy otwarciu i zasłona treści w przełączniku aplikacji, gdy wymagają
/// tego zasady serwera (`policy.requireBiometric`) albo użytkownik.
@MainActor @Observable
final class AppLock {
  /// Wymóg z zasad serwera.
  var required = false
  /// Wybór użytkownika (ustawienia konta w I7).
  var preferred = UserDefaults.standard.bool(forKey: "biometricLock") {
    didSet { UserDefaults.standard.set(preferred, forKey: "biometricLock") }
  }
  /// Czas w tle, po którym aplikacja się blokuje (sekundy; 0 = od razu).
  var delay = UserDefaults.standard.integer(forKey: "biometricLockDelay") {
    didSet { UserDefaults.standard.set(delay, forKey: "biometricLockDelay") }
  }
  static let delays: [(seconds: Int, label: String)] = [
    (0, "Od razu"), (60, "Po 1 minucie"), (300, "Po 5 minutach"), (900, "Po 15 minutach"), (3600, "Po godzinie"),
  ]
  private(set) var locked = false
  private(set) var failure: String?
  @ObservationIgnored private var backgroundedAt: Date?
  @ObservationIgnored private var evaluating = false
  /// Prośba bez dotknięcia tylko raz na zablokowanie (po anulowaniu użytkownik klika „Odblokuj”).
  @ObservationIgnored private var prompted = false

  var isEnabled: Bool { required || preferred }

  /// Przy starcie z zapamiętaną sesją i po powrocie z tła.
  func lockIfNeeded() {
    guard isEnabled else { return }
    locked = true
    prompted = false
  }

  /// Automatyczna prośba po otwarciu aplikacji.
  func promptOnce() async {
    guard !prompted else { return }
    prompted = true
    await unlock()
  }

  func sceneChanged(to phase: ScenePhase, now: Date = .now) {
    switch phase {
    case .background:
      if delay <= 0 { lockIfNeeded() } else if backgroundedAt == nil { backgroundedAt = now }
    case .active:
      if let since = backgroundedAt, now.timeIntervalSince(since) >= Double(delay) { lockIfNeeded() }
      backgroundedAt = nil
    default:
      break
    }
  }

  /// Po zalogowaniu hasłem nie pytamy od razu o Face ID.
  func unlocked() {
    locked = false
  }

  func unlock() async {
    guard locked, !evaluating else { return }
    evaluating = true
    defer { evaluating = false }
    let context = LAContext()
    var error: NSError?
    guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error) else {
      // Telefon bez kodu blokady: zasady wymagają zabezpieczenia, którego nie ma.
      failure = "Ustaw kod blokady telefonu, aby otworzyć aplikację. Wymaga tego administrator serwera."
      return
    }
    do {
      if try await context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: "Odblokuj Agents Project") {
        locked = false
        failure = nil
      }
    } catch {
      failure = nil
    }
  }
}

/// Ekran blokady z przyciskiem Face ID.
struct LockView: View {
  let lock: AppLock
  @Environment(\.scenePhase) private var scenePhase

  var body: some View {
    VStack(spacing: 16) {
      Spacer()
      LogoMark(size: 56)
      SwiftUI.Text("Aplikacja jest zablokowana").font(.title3.bold())
      if let failure = lock.failure {
        SwiftUI.Text(failure).font(.subheadline).foregroundStyle(APColor.sub).multilineTextAlignment(.center)
      }
      Spacer()
      PrimaryButton("Odblokuj", systemImage: "faceid", working: false) { Task { await lock.unlock() } }
        .frame(maxWidth: 320)
    }
    .padding(24)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background(APColor.bg)
    .foregroundStyle(APColor.ink)
    // Prośba systemu działa dopiero w aktywnej aplikacji (przy starcie i po powrocie z tła).
    .task(id: scenePhase) {
      if scenePhase == .active { await lock.promptOnce() }
    }
  }
}

/// Zasłona treści w przełączniku aplikacji.
struct PrivacyCover: View {
  var body: some View {
    LogoMark(size: 56)
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .background(APColor.bg)
  }
}

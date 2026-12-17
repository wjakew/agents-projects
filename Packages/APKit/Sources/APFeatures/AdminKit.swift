import APCore
import APDesign
import APNetworking
import SwiftUI
import UIKit

// Wspólne elementy konta i paneli administracji (faza I7). Zmiany administracyjne wymagają step-up:
// prosi o niego pośrednik sesji (`step-up-required` → arkusz z kodem), ekrany nie robią nic więcej.

/// Klient REST zalogowanej osoby dla ekranów administracji; nil w scenariuszach pokazowych bez sieci.
extension AppData {
  var admin: APIClient? { client }
}

/// Stan jednego ekranu ładowanego z serwera: dane, błąd, ładowanie.
enum Loadable<Value> {
  case loading
  case loaded(Value)
  case failed(String)

  var value: Value? {
    if case .loaded(let v) = self { return v }
    return nil
  }
}

/// Lista albo formularz z danymi z serwera: ładowanie, błąd z ponowieniem, odświeżanie gestem.
struct LoadableView<Value, Content: View>: View {
  let state: Loadable<Value>
  let reload: () async -> Void
  @ViewBuilder let content: (Value) -> Content

  var body: some View {
    switch state {
    case .loading:
      ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
    case .failed(let message):
      ContentUnavailableView {
        Label("Nie udało się wczytać", systemImage: "exclamationmark.triangle")
      } description: {
        Text(message)
      } actions: {
        Button("Spróbuj ponownie") { Task { await reload() } }
      }
    case .loaded(let value):
      content(value)
    }
  }
}

/// Działanie z serwerem z komunikatem w banerze: `ok` po sukcesie, treść błędu po porażce.
/// Zwraca true po sukcesie.
@MainActor @discardableResult
func adminRun(_ data: AppData, ok: String? = nil, _ work: () async throws -> Void) async -> Bool {
  do {
    try await work()
    if let ok { data.confirm(ok) }
    return true
  } catch {
    data.banner = TaskEditor.message(error)
    return false
  }
}

/// Sekret pokazany raz (klucz API, sekret webhooka, klucz aplikacji): kopiowanie, ostrzeżenie,
/// zasłonięcie w przełączniku aplikacji. Sekret nie trafia do logów ani do pamięci podręcznej.
struct SecretOnceSheet: View {
  let title: String
  let secret: String
  var note: String = "Skopiuj teraz: później nie da się go już wyświetlić."
  /// Dodatkowa treść pod sekretem (np. kod QR klucza aplikacji).
  var extra: AnyView?
  @Environment(\.dismiss) private var dismiss
  @Environment(\.scenePhase) private var scenePhase
  @State private var copied = false

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 16) {
          NoticeBox(message: note, systemImage: "exclamationmark.triangle", tint: APColor.amber)
          Text(secret)
            .font(.body.monospaced())
            .textSelection(.enabled)
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(APColor.side, in: .rect(cornerRadius: 10))
            .privacySensitive()
          Button {
            // Schowek wygasa po 2 minutach i nie przechodzi na inne urządzenia.
            UIPasteboard.general.setItems(
              [[UIPasteboard.typeAutomatic: secret]],
              options: [.localOnly: true, .expirationDate: Date().addingTimeInterval(120)])
            copied = true
          } label: {
            Label(copied ? "Skopiowano" : "Kopiuj", systemImage: copied ? "checkmark" : "doc.on.doc")
              .frame(maxWidth: .infinity)
          }
          .buttonStyle(.glassProminent)
          .controlSize(.large)
          if let extra { extra }
        }
        .padding(20)
      }
      .overlay {
        if scenePhase != .active { PrivacyCover() }
      }
      .navigationTitle(title)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .confirmationAction) { Button("Gotowe") { dismiss() } }
      }
    }
    .interactiveDismissDisabled()
  }
}

/// Sekret do pokazania w arkuszu (`.sheet(item:)`).
struct RevealedSecret: Identifiable {
  let id = UUID()
  let title: String
  let secret: String
  var note: String = "Skopiuj teraz: później nie da się go już wyświetlić."
}

/// Daty w panelach: „16 gru 2026, 12:56” i „5 min temu”.
enum AdminDate {
  static func full(_ date: Date?) -> String {
    guard let date else { return "—" }
    return date.formatted(.dateTime.day().month(.abbreviated).year().hour().minute())
  }

  static func relative(_ date: Date?) -> String {
    guard let date else { return "nigdy" }
    return date.formatted(.relative(presentation: .named))
  }
}

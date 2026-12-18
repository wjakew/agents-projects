import APCore
import APDesign
import APNetworking
import SwiftUI

/// Administracja → Aplikacja mobilna: klucze, urządzenia, powiadomienia push i zasady (zakładki webu jako
/// podstrony listy).
struct MobileAdminView: View {
  @Environment(AppData.self) private var data
  @State private var keys: [AppKey]?
  @State private var settings: MobileAdminSettings?

  var body: some View {
    List {
      Section {
        Text(
          "Klucze, którymi aplikacja iOS łączy się z tym serwerem, zalogowane urządzenia, powiadomienia push i zasady sesji."
        )
        .font(.subheadline)
        .foregroundStyle(APColor.sub)
      }
      if settings?.enabled == false {
        Section {
          NoticeBox(
            message: "Aplikacja mobilna jest wyłączona: żadne urządzenie nie połączy się z serwerem.",
            systemImage: "exclamationmark.triangle", tint: APColor.amber)
        }
        .listRowInsets(EdgeInsets())
        .listRowBackground(Color.clear)
      }
      Section {
        NavigationLink {
          MobileAdminKeysView()
        } label: {
          MobileAdminLinkRow(icon: .key, title: "Klucze", detail: keysDetail)
        }
        NavigationLink {
          MobileAdminDevicesView()
        } label: {
          MobileAdminLinkRow(icon: .phone, title: "Urządzenia", detail: "Zalogowane telefony i zdalne wylogowanie")
        }
        NavigationLink {
          MobileAdminPushView()
        } label: {
          MobileAdminLinkRow(
            icon: .bell, title: "Powiadomienia",
            detail: settings?.push.viaRelay == true
              ? "Przekaźnik push i próbne powiadomienie" : "Klucz APNs i próbne powiadomienie"
          ) {
            if let push = settings?.push { MobileAdminPushLozenge(push: push) }
          }
        }
        NavigationLink {
          MobileAdminSettingsView()
        } label: {
          MobileAdminLinkRow(icon: .lock, title: "Zasady", detail: "Sesje, App Attest, treść powiadomień")
        }
      }
    }
    .listStyle(.insetGrouped)
    .navigationTitle("Aplikacja mobilna")
    .navigationBarTitleDisplayMode(.inline)
    // Po powrocie z podstrony liczniki i stan APNs są aktualne.
    .onAppear { Task { await load() } }
    .refreshable { await load() }
  }

  private var keysDetail: String {
    guard let keys else { return "Klucze aplikacji, rotacja i kody QR" }
    if keys.isEmpty { return "Brak kluczy: utwórz pierwszy" }
    return "Aktywne klucze: \(keys.filter { $0.status == .active }.count) z \(keys.count)"
  }

  private func load() async {
    guard let api = data.admin else { return }
    async let k = try? api.appKeys()
    async let s = try? api.mobileAdminSettings()
    let (loadedKeys, loadedSettings) = await (k, s)
    if let loadedKeys { keys = loadedKeys }
    if let loadedSettings { settings = loadedSettings }
  }
}

/// Wiersz podstrony panelu: ikona, tytuł, opis i opcjonalny znacznik.
struct MobileAdminLinkRow<Accessory: View>: View {
  let icon: APIcon
  let title: String
  let detail: String
  @ViewBuilder var accessory: () -> Accessory

  init(icon: APIcon, title: String, detail: String, @ViewBuilder accessory: @escaping () -> Accessory) {
    self.icon = icon
    self.title = title
    self.detail = detail
    self.accessory = accessory
  }

  var body: some View {
    HStack(spacing: 12) {
      Icon(icon, size: 20).foregroundStyle(APColor.blue).frame(minWidth: 28)
      VStack(alignment: .leading, spacing: 2) {
        Text(title).font(.body.weight(.medium))
        Text(detail).font(.footnote).foregroundStyle(APColor.sub)
      }
      Spacer(minLength: 8)
      accessory()
    }
    .padding(.vertical, 2)
  }
}

extension MobileAdminLinkRow where Accessory == EmptyView {
  init(icon: APIcon, title: String, detail: String) {
    self.init(icon: icon, title: title, detail: detail) { EmptyView() }
  }
}

/// Stan wysyłki push aktywną drogą: brak danych, Błąd, Działa albo Nie testowano (jak w webie). O braku
/// decyduje `active`, nie `configured`: przy przekaźniku klucza .p8 na serwerze nie ma.
struct MobileAdminPushLozenge: View {
  let push: MobileAdminPushStatus

  var body: some View {
    if !push.active {
      Lozenge(push.viaRelay ? "Brak przekaźnika" : "Brak klucza", tone: .grey)
    } else if push.lastError != nil {
      Lozenge("Błąd", tone: .red)
    } else if push.lastTestOk == true {
      Lozenge("Działa", tone: .green)
    } else {
      Lozenge("Nie testowano", tone: .grey)
    }
  }
}

/// Data dnia jak `fmtDay` w webie: „16 gru 2026”.
enum MobileAdminDay {
  static func format(_ date: Date?) -> String {
    guard let date else { return "bezterminowo" }
    return date.formatted(.dateTime.day().month(.abbreviated).year())
  }
}

/// Pierwszy błąd pola z odpowiedzi serwera albo z walidacji przed wysłaniem.
@MainActor
struct MobileAdminFieldErrors {
  var local: [String: String] = [:]
  var problem: APIProblem?

  subscript(_ field: String) -> String? {
    local[field] ?? problem?.message(forField: field)
      ?? problem?.errors?.first { $0.path.hasPrefix(field + ".") }?.message
  }

  /// Błąd bez pola (np. konflikt albo brak połączenia).
  var general: String?

  mutating func reset() {
    local = [:]
    problem = nil
    general = nil
  }

  mutating func set(_ error: any Error) {
    let p = APIProblem.from(error)
    problem = p
    general = p?.errors?.isEmpty == false ? nil : TaskEditor.message(error)
  }
}

/// Komunikat błędu pod polem formularza.
struct MobileAdminFieldError: View {
  let message: String?

  var body: some View {
    if let message {
      Text(message).font(.footnote).foregroundStyle(APColor.red)
    }
  }
}

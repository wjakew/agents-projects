import APCore
import APDesign
import SwiftUI
import UIKit

/// Wyjaśnienie przed systemowym pytaniem o zgodę: co przychodzi i dlaczego (po pierwszym logowaniu).
struct PushConsentView: View {
  let push: PushCenter
  let serverName: String
  let privateContent: Bool
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    VStack(alignment: .leading, spacing: 24) {
      Icon(.bell, size: 40)
        .foregroundStyle(APColor.blue)
        .frame(maxWidth: .infinity)
        .padding(.top, 32)
      VStack(alignment: .leading, spacing: 8) {
        Text("Powiadomienia").font(.title2.bold())
        Text("Damy znać tylko o tym, co dotyczy Ciebie:")
          .foregroundStyle(APColor.sub)
      }
      VStack(alignment: .leading, spacing: 16) {
        point(.mail, "Wzmianki i komentarze", "Odpowiesz prosto z ekranu blokady.")
        point(.check, "Zadania przypisane do Ciebie", "Dotknięcie otwiera zadanie.")
        point(.bot, "Propozycje agentów", "Zaakceptujesz albo odrzucisz po odblokowaniu telefonu.")
        if privateContent {
          point(.lock, "Treść zostaje na serwerze", "Apple widzi tylko „\(serverName): Nowe powiadomienie”.")
        }
      }
      Spacer(minLength: 0)
      VStack(spacing: 8) {
        Button {
          Task {
            await push.enable()
            dismiss()
          }
        } label: {
          Text("Włącz powiadomienia").frame(maxWidth: .infinity)
        }
        .buttonStyle(.glassProminent)
        .controlSize(.large)
        Button("Nie teraz") {
          push.declineConsent()
          dismiss()
        }
        .frame(maxWidth: .infinity)
        .controlSize(.large)
      }
      Text("Rodzaje powiadomień i godziny ciszy zmienisz w Więcej → Powiadomienia.")
        .font(.footnote)
        .foregroundStyle(APColor.sub)
        .frame(maxWidth: .infinity)
        .multilineTextAlignment(.center)
    }
    .padding(24)
    .interactiveDismissDisabled()
  }

  private func point(_ icon: APIcon, _ title: String, _ detail: String) -> some View {
    HStack(alignment: .top, spacing: 14) {
      Icon(icon, size: 20).foregroundStyle(APColor.blue).frame(minWidth: 28)
      VStack(alignment: .leading, spacing: 2) {
        Text(title).font(.headline)
        Text(detail).font(.subheadline).foregroundStyle(APColor.sub)
      }
    }
  }
}

/// Więcej → Powiadomienia: przełącznik dla tego telefonu, rodzaje powiadomień i godziny ciszy.
struct NotificationSettingsView: View {
  @Environment(AppData.self) private var data
  @Environment(\.scenePhase) private var scenePhase
  private var push: PushCenter { .shared }

  @State private var busy = false
  @State private var quietStart = Self.time(22, 0)
  @State private var quietEnd = Self.time(7, 0)
  @State private var loaded = false
  @State private var testResult: String?

  var body: some View {
    List {
      Section {
        if !push.available {
          Label("Serwer nie ma skonfigurowanych powiadomień push.", systemImage: "bell.slash")
            .foregroundStyle(APColor.sub)
        } else if push.status == .denied {
          VStack(alignment: .leading, spacing: 8) {
            Text("Powiadomienia są wyłączone w ustawieniach systemu.")
            Button("Otwórz Ustawienia") {
              if let url = URL(string: UIApplication.openNotificationSettingsURLString) {
                UIApplication.shared.open(url)
              }
            }
          }
        } else {
          Toggle("Powiadomienia na tym telefonie", isOn: enabled).disabled(busy)
        }
      } footer: {
        if push.isOn, push.device?.push.enabled == false {
          Text("Czekam na token z APNs…")
        }
      }

      if push.isOn, let device = push.device {
        Section {
          ForEach(NotificationKind.allCases, id: \.self) { kind in
            Toggle(kind.settingName, isOn: type(kind, in: device))
          }
        } header: {
          Text("Rodzaje")
        } footer: {
          Text("Dotyczy tylko tego telefonu. Powiadomienia w aplikacji i e-mail ustawisz w przeglądarce.")
        }

        Section {
          Toggle("Godziny ciszy", isOn: quiet(device))
          if device.push.quietHours != nil {
            DatePicker("Od", selection: $quietStart, displayedComponents: .hourAndMinute)
            DatePicker("Do", selection: $quietEnd, displayedComponents: .hourAndMinute)
          }
        } footer: {
          Text("W tych godzinach powiadomienia przychodzą bez dźwięku. Strefa: \(TimeZone.current.identifier).")
        }
      }

      if data.me?.role == .admin, push.isOn {
        Section {
          Button("Wyślij próbne powiadomienie") { Task { await sendTest() } }.disabled(busy)
        } footer: {
          if let testResult { Text(testResult) }
        }
      }
    }
    .listStyle(.insetGrouped)
    .navigationTitle("Powiadomienia")
    .navigationBarTitleDisplayMode(.inline)
    .task {
      await push.refreshStatus()
      await push.loadDevice()
      syncTimes()
    }
    .onChange(of: scenePhase) { _, phase in
      // Powrót z ustawień systemu po zmianie zgody.
      if phase == .active { Task { await push.refreshStatus() } }
    }
    .onChange(of: quietStart) { saveQuietTimes() }
    .onChange(of: quietEnd) { saveQuietTimes() }
  }

  private var enabled: Binding<Bool> {
    Binding(
      get: { push.isOn },
      set: { on in
        Task {
          busy = true
          defer { busy = false }
          if on {
            await push.enable()
          } else {
            do { try await push.disable() } catch { data.banner = TaskEditor.message(error) }
          }
        }
      })
  }

  private func type(_ kind: NotificationKind, in device: MobileDevice) -> Binding<Bool> {
    Binding(
      get: { device.push.pushTypes.contains(kind) },
      set: { on in
        var types = Set(device.push.pushTypes)
        if on { types.insert(kind) } else { types.remove(kind) }
        save { try await push.setTypes(Array(types)) }
      })
  }

  private func quiet(_ device: MobileDevice) -> Binding<Bool> {
    Binding(
      get: { device.push.quietHours != nil },
      set: { on in
        save { try await push.setQuietHours(on ? currentHours : nil) }
      })
  }

  private var currentHours: QuietHours {
    QuietHours(start: Self.hhmm(quietStart), end: Self.hhmm(quietEnd))
  }

  /// Zmiana godziny zapisuje się, gdy różni się od stanu z serwera (ładowanie nie zapisuje).
  private func saveQuietTimes() {
    guard loaded, let saved = push.device?.push.quietHours, saved != currentHours else { return }
    guard currentHours.start != currentHours.end else {
      data.banner = "Początek i koniec ciszy muszą się różnić"
      return
    }
    save { try await push.setQuietHours(currentHours) }
  }

  private func syncTimes() {
    if let hours = push.device?.push.quietHours,
      let start = QuietHours.parts(hours.start), let end = QuietHours.parts(hours.end)
    {
      quietStart = Self.time(start.hour, start.minute)
      quietEnd = Self.time(end.hour, end.minute)
    }
    loaded = true
  }

  private func save(_ work: @escaping () async throws -> Void) {
    Task {
      do { try await work() } catch { data.banner = TaskEditor.message(error) }
    }
  }

  private func sendTest() async {
    busy = true
    defer { busy = false }
    do {
      let count = try await push.sendTest()
      testResult = count > 0 ? "Wysłano na urządzenia: \(count)." : "Żadne urządzenie nie przyjęło powiadomienia."
    } catch {
      testResult = TaskEditor.message(error)
    }
  }

  private static func time(_ hour: Int, _ minute: Int) -> Date {
    Calendar.current.date(bySettingHour: hour, minute: minute, second: 0, of: Date()) ?? Date()
  }

  private static func hhmm(_ date: Date) -> String {
    let c = Calendar.current.dateComponents([.hour, .minute], from: date)
    return QuietHours.hhmm(hour: c.hour ?? 0, minute: c.minute ?? 0)
  }
}

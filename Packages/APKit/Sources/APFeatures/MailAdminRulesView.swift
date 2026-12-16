import APCore
import APDesign
import APNetworking
import SwiftUI

/// Poczta → Zasady powiadomień organizacji: kanały dla typów, e-mail zbiorczy i godziny ciszy dla e-maili.
struct MailAdminRulesView: View {
  @Environment(AppData.self) private var data
  @State private var state: Loadable<MailAdminPolicy> = .loading
  @State private var form: MailAdminRulesForm?
  @State private var errors = MobileAdminFieldErrors()
  @State private var busy = false
  @State private var saved = false

  var body: some View {
    LoadableView(state: state, reload: load) { policy in
      if let form = Binding($form) {
        content(policy, form: form)
      }
    }
    .navigationTitle("Zasady powiadomień")
    .navigationBarTitleDisplayMode(.inline)
    .toolbar {
      if let policy = state.value, let form {
        ToolbarItem(placement: .confirmationAction) {
          if busy {
            ProgressView()
          } else {
            Button("Zapisz zasady") { Task { await save(form) } }
              .disabled(form == MailAdminRulesForm(policy))
          }
        }
      }
    }
    .task { await load() }
  }

  @ViewBuilder
  private func content(_ policy: MailAdminPolicy, form: Binding<MailAdminRulesForm>) -> some View {
    let dirty = form.wrappedValue != MailAdminRulesForm(policy)
    Form {
      Section {
        Text(
          "Ustawienia domyślne dla osób, które nie zmieniły własnych. W aplikacji powiadomienia są zawsze. Typ obowiązkowy przychodzi według tych ustawień, nawet gdy ktoś wyłączył e-maile."
        )
        .font(.subheadline)
        .foregroundStyle(APColor.sub)
      } header: {
        Text("Kanały dla typów powiadomień")
      }
      ForEach(NotificationKind.allCases, id: \.self) { kind in
        Section(kind.settingName) {
          Toggle("E-mail", isOn: rule(form, kind, \.email))
          Toggle("Push (iOS)", isOn: rule(form, kind, \.push))
          Toggle("Obowiązkowe", isOn: rule(form, kind, \.locked))
        }
      }

      Section {
        Picker("Wyślij nieprzeczytane po", selection: edit(form, \.digestDelayMin)) {
          ForEach(MailAdminPolicy.digestDelays, id: \.self) { Text(MailAdminPolicy.delayLabel($0)).tag($0) }
        }
        .pickerStyle(.segmented)
      } header: {
        Text("E-mail zbiorczy: wyślij nieprzeczytane po")
      } footer: {
        Text("Dłuższe opóźnienie to mniej wiadomości i mniejsze zużycie limitu.")
      }

      Section {
        Toggle("Wstrzymuj e-maile zbiorcze (\(policy.timeZone))", isOn: edit(form, \.quiet))
        if form.wrappedValue.quiet {
          DatePicker("Od", selection: time(form, \.start), displayedComponents: .hourAndMinute)
          DatePicker("Do", selection: time(form, \.end), displayedComponents: .hourAndMinute)
          MobileAdminFieldError(message: errors["quietHours"])
        }
      } header: {
        Text("Godziny ciszy dla e-maili")
      } footer: {
        Text("Zbiorczy e-mail z tego czasu przychodzi po ciszy. Zaproszenia i resety haseł wychodzą od razu.")
      }

      Section {
        if let general = errors.general { ErrorLine(message: general) }
        if saved && !dirty {
          Text("Zapisano.").foregroundStyle(APColor.green)
        } else {
          Text("Zmiana obejmie osoby, które nie zmieniły własnych ustawień.")
            .font(.footnote)
            .foregroundStyle(APColor.sub)
        }
      }
    }
  }

  private func edit<T>(_ form: Binding<MailAdminRulesForm>, _ path: WritableKeyPath<MailAdminRulesForm, T>)
    -> Binding<T>
  {
    Binding(
      get: { form.wrappedValue[keyPath: path] },
      set: {
        saved = false
        form.wrappedValue[keyPath: path] = $0
      })
  }

  private func rule(
    _ form: Binding<MailAdminRulesForm>, _ kind: NotificationKind, _ path: WritableKeyPath<MailAdminChannelRule, Bool>
  ) -> Binding<Bool> {
    Binding(
      get: { form.wrappedValue.rule(kind)[keyPath: path] },
      set: {
        saved = false
        var r = form.wrappedValue.rule(kind)
        r[keyPath: path] = $0
        form.wrappedValue.channels[kind.rawValue] = r
      })
  }

  /// Godzina `GG:MM` jako data dzisiejsza dla `DatePicker` (strefa telefonu tylko do wyświetlenia).
  private func time(_ form: Binding<MailAdminRulesForm>, _ path: WritableKeyPath<MailAdminRulesForm, String>)
    -> Binding<Date>
  {
    Binding(
      get: {
        let parts = QuietHours.parts(form.wrappedValue[keyPath: path]) ?? (0, 0)
        return Calendar.current.date(bySettingHour: parts.hour, minute: parts.minute, second: 0, of: Date()) ?? Date()
      },
      set: {
        saved = false
        let c = Calendar.current.dateComponents([.hour, .minute], from: $0)
        form.wrappedValue[keyPath: path] = QuietHours.hhmm(hour: c.hour ?? 0, minute: c.minute ?? 0)
      })
  }

  private func load() async {
    guard let api = data.admin else {
      state = .failed("Panel administracji wymaga połączenia z serwerem.")
      return
    }
    do {
      let policy = try await api.mailAdminPolicy()
      state = .loaded(policy)
      if form == nil { form = MailAdminRulesForm(policy) }
    } catch {
      if state.value == nil { state = .failed(TaskEditor.message(error)) } else { data.banner = TaskEditor.message(error) }
    }
  }

  private func save(_ f: MailAdminRulesForm) async {
    guard let api = data.admin else { return }
    errors.reset()
    if f.quiet && f.start == f.end {
      errors.local["quietHours"] = "Początek i koniec ciszy muszą się różnić"
      return
    }
    busy = true
    defer { busy = false }
    do {
      let policy = try await api.updateMailAdminPolicy(f.update)
      state = .loaded(policy)
      form = MailAdminRulesForm(policy)
      saved = true
    } catch {
      errors.set(error)
    }
  }
}

/// Formularz zasad (`toForm` w webie): kanały wszystkich typów, opóźnienie, cisza z domyślnymi 20:00–07:00.
struct MailAdminRulesForm: Equatable {
  var channels: [String: MailAdminChannelRule]
  var digestDelayMin: Int
  var quiet: Bool
  var start: String
  var end: String

  init(_ p: MailAdminPolicy) {
    channels = Dictionary(uniqueKeysWithValues: NotificationKind.allCases.map { ($0.rawValue, p.rule($0)) })
    digestDelayMin = p.digestDelayMin
    quiet = p.quietHours != nil
    start = p.quietHours?.start ?? "20:00"
    end = p.quietHours?.end ?? "07:00"
  }

  func rule(_ kind: NotificationKind) -> MailAdminChannelRule {
    channels[kind.rawValue] ?? MailAdminChannelRule()
  }

  var update: MailAdminPolicyUpdate {
    MailAdminPolicyUpdate(
      channels: channels, digestDelayMin: digestDelayMin,
      quietHours: .some(quiet ? MailAdminPolicy.Quiet(start: start, end: end) : nil))
  }
}

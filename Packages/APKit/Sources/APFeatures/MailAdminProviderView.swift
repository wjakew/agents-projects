import APCore
import APDesign
import APNetworking
import SwiftUI
import UIKit

/// Poczta → Dostawca: gotowe ustawienia, dane SMTP, nadawca, limit dzienny, test i adres webhooka zwrotów.
/// Hasło SMTP jest wysyłane tylko po zmianie i nigdy nie wraca z serwera.
struct MailAdminProviderView: View {
  @Environment(AppData.self) private var data
  @State private var state: Loadable<MailAdminSettings> = .loading
  @State private var form: MailAdminProviderForm?
  @State private var errors = MobileAdminFieldErrors()
  @State private var busy = false
  @State private var testing = false
  @State private var saved = false
  @State private var test: MailAdminTestResult?
  @State private var testError: String?
  @State private var copied = false

  var body: some View {
    LoadableView(state: state, reload: load) { settings in
      if let form = Binding($form) {
        content(settings, form: form)
      }
    }
    .navigationTitle("Dostawca poczty")
    .navigationBarTitleDisplayMode(.inline)
    .task { await load() }
  }

  @ViewBuilder
  private func content(_ s: MailAdminSettings, form: Binding<MailAdminProviderForm>) -> some View {
    let f = form.wrappedValue
    let dirty = f != MailAdminProviderForm(s)
    Form {
      Section("Dostawca") {
        ForEach(MailAdminPreset.allCases) { preset in
          Button {
            saved = false
            form.wrappedValue.pick(preset)
          } label: {
            HStack {
              VStack(alignment: .leading, spacing: 2) {
                Text(preset.label).foregroundStyle(APColor.ink)
                Text(preset.hint).font(.footnote).foregroundStyle(APColor.sub)
              }
              Spacer()
              if f.preset == preset {
                Image(systemName: "checkmark").foregroundStyle(APColor.blue).fontWeight(.semibold)
              }
            }
          }
          .accessibilityAddTraits(f.preset == preset ? .isSelected : [])
        }
      }

      if let general = errors.general {
        Section { ErrorLine(message: general) }
      }

      if f.preset == .env {
        Section {
          NoticeBox(
            message:
              "Serwer z pliku .env. Wiadomości idą przez SMTP_URL. W środowisku programisty to Mailpit (podgląd na localhost:8025).")
        }
        .listRowInsets(EdgeInsets())
        .listRowBackground(Color.clear)
      } else {
        Section("Serwer SMTP") {
          labeled("Serwer SMTP", error: errors["host"]) {
            TextField("smtp.example.com", text: edit(form, \.host))
              .keyboardType(.URL)
              .textInputAutocapitalization(.never)
              .autocorrectionDisabled()
          }
          labeled("Port", error: errors["port"]) {
            TextField("587", text: edit(form, \.port)).keyboardType(.numberPad)
          }
          Picker("Szyfrowanie", selection: edit(form, \.security)) {
            ForEach(MailAdminSecurity.allCases) { Text($0.label).tag($0) }
          }
          labeled(
            "Login",
            hint: f.preset == .brevo ? "Brevo → SMTP & API → SMTP: login w postaci …@smtp-brevo.com" : nil,
            error: errors["username"]
          ) {
            TextField("Login", text: edit(form, \.username))
              .textInputAutocapitalization(.never)
              .autocorrectionDisabled()
              .textContentType(.username)
          }
          labeled(
            "Hasło lub klucz SMTP",
            hint: s.hasPassword
              ? "Zapisane zaszyfrowane. Zostaw puste, żeby nie zmieniać."
              : "Zapisane zaszyfrowane; nie wraca do aplikacji.",
            error: errors["password"]
          ) {
            SecureField(s.hasPassword ? "••••••••••" : "Hasło", text: edit(form, \.password))
              .textContentType(.newPassword)
              .privacySensitive()
          }
        }
      }

      Section("Nadawca") {
        labeled("Nazwa nadawcy", error: errors["fromName"]) {
          TextField("Agents Project", text: edit(form, \.fromName))
        }
        labeled(
          "Adres nadawcy", hint: "Domena musi być zweryfikowana u dostawcy (SPF i DKIM).",
          error: errors["fromAddress"]
        ) {
          TextField("powiadomienia@firma.pl", text: edit(form, \.fromAddress))
            .keyboardType(.emailAddress)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
        }
        labeled("Odpowiedzi na adres (opcjonalnie)", error: errors["replyTo"]) {
          TextField("kontakt@firma.pl", text: edit(form, \.replyTo))
            .keyboardType(.emailAddress)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
        }
        labeled(
          "Dzienny limit wysyłki", hint: "0 = bez limitu. Licznik zeruje się o północy (Europe/Warsaw).",
          error: errors["dailyLimit"]
        ) {
          TextField("0", text: edit(form, \.dailyLimit)).keyboardType(.numberPad)
        }
      }

      if let webhook = s.webhookUrl, s.preset == f.preset {
        Section {
          Text(webhook)
            .font(.footnote.monospaced())
            .textSelection(.enabled)
            .privacySensitive()
          Button(copied ? "Skopiowano" : "Kopiuj adres", systemImage: copied ? "checkmark" : "doc.on.doc") {
            // Adres zawiera sekret webhooka: schowek lokalny, wygasa po 2 minutach.
            UIPasteboard.general.setItems(
              [[UIPasteboard.typeAutomatic: webhook]],
              options: [.localOnly: true, .expirationDate: Date().addingTimeInterval(120)])
            copied = true
          }
        } header: {
          Text("Zwroty i zgłoszenia spamu")
        } footer: {
          Text(
            "Wklej adres w Brevo → Transactional → Settings → Webhook i zaznacz zdarzenia: Hard bounce, Invalid email, Blocked, Spam, Unsubscribed. Adresy, które odbiją wiadomość, trafią do blokad."
          )
        }
      }

      Section {
        Button {
          Task { await save(form.wrappedValue) }
        } label: {
          HStack {
            Text("Zapisz ustawienia").fontWeight(.semibold)
            if busy {
              Spacer()
              ProgressView()
            }
          }
        }
        .disabled(!dirty || busy)
        Button {
          Task { await sendTest() }
        } label: {
          HStack {
            Text("Wyślij test na mój adres")
            if testing {
              Spacer()
              ProgressView()
            }
          }
        }
        .disabled(dirty || testing)
      } footer: {
        VStack(alignment: .leading, spacing: 6) {
          if saved && !dirty {
            Text("Zapisano.").foregroundStyle(APColor.green)
          } else if dirty {
            Text("Zapisz, zanim wyślesz test.")
          }
          if let testError { Text(testError).foregroundStyle(APColor.red) }
          if let test {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
              if test.ok {
                Lozenge("Wysłano", tone: .green)
                Text("Dostawca przyjął wiadomość w \(Int(test.ms.rounded())) ms. Sprawdź skrzynkę.")
              } else {
                Lozenge("Błąd", tone: .red)
                Text(test.error ?? "").foregroundStyle(APColor.red)
              }
            }
          }
        }
      }
    }
    .scrollDismissesKeyboard(.interactively)
  }

  /// Zmiana pola kasuje komunikat „Zapisano.”.
  private func edit<T>(_ form: Binding<MailAdminProviderForm>, _ path: WritableKeyPath<MailAdminProviderForm, T>)
    -> Binding<T>
  {
    Binding(
      get: { form.wrappedValue[keyPath: path] },
      set: {
        saved = false
        form.wrappedValue[keyPath: path] = $0
      })
  }

  private func labeled(
    _ title: String, hint: String? = nil, error: String?, @ViewBuilder field: () -> some View
  ) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      FieldLabel(title)
      field()
      if let hint { Text(hint).font(.footnote).foregroundStyle(APColor.sub) }
      MobileAdminFieldError(message: error)
    }
    .padding(.vertical, 2)
  }

  private func load() async {
    guard let api = data.admin else {
      state = .failed("Panel administracji wymaga połączenia z serwerem.")
      return
    }
    do {
      let settings = try await api.mailAdminSettings()
      state = .loaded(settings)
      if form == nil { form = MailAdminProviderForm(settings) }
    } catch {
      if state.value == nil { state = .failed(TaskEditor.message(error)) } else { data.banner = TaskEditor.message(error) }
    }
  }

  private func save(_ f: MailAdminProviderForm) async {
    guard let api = data.admin else { return }
    errors.reset()
    busy = true
    defer { busy = false }
    do {
      let settings = try await api.updateMailAdminSettings(f.update)
      state = .loaded(settings)
      form = MailAdminProviderForm(settings)
      saved = true
      test = nil
      testError = nil
    } catch {
      errors.set(error)
    }
  }

  private func sendTest() async {
    guard let api = data.admin else { return }
    testing = true
    defer { testing = false }
    test = nil
    testError = nil
    do {
      let result = try await api.testMailAdmin()
      test = result
      state = .loaded(result.settings)
    } catch {
      testError = TaskEditor.message(error)
    }
  }
}

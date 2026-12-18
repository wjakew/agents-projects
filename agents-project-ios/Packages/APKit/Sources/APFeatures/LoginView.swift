import APCore
import APDesign
import APNetworking
import APSecurity
import APSession
import SwiftUI

/// Logowanie (docs/aplikacja-ios.md, sekcja 4): e-mail i hasło, potem kod z aplikacji uwierzytelniającej
/// albo kod zapasowy. Na górze serwer, z którym aplikacja jest połączona.
struct LoginView: View {
  let model: AppModel
  @State private var email = ""
  @State private var password = ""
  @State private var ticket: Ticket?
  @State private var working = false
  @State private var error: String?
  @State private var resetting = false
  @State private var showPassword = false
  @FocusState private var field: Field?

  struct Ticket: Hashable {
    let value: String
    let email: String
  }

  enum Field { case email, password }

  var body: some View {
    AuthScreen {
      AuthHeader(title: "Zaloguj się")
      ServerChip(model: model)
      if let skew = model.clockSkew {
        NoticeBox(
          message:
            "Zegar telefonu różni się od serwera o \(abs(skew)) s. Kody z aplikacji uwierzytelniającej mogą nie działać: włącz w Ustawieniach automatyczny czas.",
          systemImage: "clock.badge.exclamationmark", tint: APColor.amber)
      }
      if let notice = model.notice { NoticeBox(message: notice) }

      AuthCard {
        VStack(alignment: .leading, spacing: 6) {
          FieldLabel("E-mail")
          IconField(systemImage: "envelope") {
            TextField("anna@firma.pl", text: $email)
              .textContentType(.username)
              .keyboardType(.emailAddress)
              .textInputAutocapitalization(.never)
              .autocorrectionDisabled()
              .submitLabel(.next)
              .focused($field, equals: .email)
              .onSubmit { field = .password }
          }
        }
        VStack(alignment: .leading, spacing: 6) {
          FieldLabel("Hasło")
          IconField(systemImage: "lock") {
            Group {
              if showPassword {
                TextField("Hasło", text: $password)
                  .textInputAutocapitalization(.never)
                  .autocorrectionDisabled()
              } else {
                SecureField("Hasło", text: $password)
              }
            }
            .textContentType(.password)
            .submitLabel(.go)
            .focused($field, equals: .password)
            .onSubmit { Task { await signIn() } }
          } trailing: {
            Button {
              showPassword.toggle()
              field = .password
            } label: {
              Image(systemName: showPassword ? "eye.slash" : "eye")
                .foregroundStyle(APColor.sub)
                .frame(width: 44, height: 44)
            }
            .accessibilityLabel(showPassword ? "Ukryj hasło" : "Pokaż hasło")
          }
        }
        if let error { ErrorLine(message: error) }
        PrimaryButton("Zaloguj się", working: working, height: 50) { Task { await signIn() } }
          .disabled(working || email.isEmpty || password.isEmpty)
        Button("Nie pamiętasz hasła?") { resetting = true }
          .font(.subheadline.weight(.medium))
          .foregroundStyle(APColor.blue)
          .frame(maxWidth: .infinity, minHeight: 44)
      }
      .authKeyboardAnchor()
      SwiftUI.Text("Hasło podpowie pęk kluczy iCloud. Klucz urządzenia powstaje w Secure Enclave.")
        .font(.footnote)
        .foregroundStyle(APColor.sub)
        .multilineTextAlignment(.center)
      AuthFooter()
    }
    .navigationDestination(item: $ticket) { ticket in
      TotpView(model: model, ticket: ticket)
    }
    .sheet(isPresented: $resetting) {
      PasswordResetSheet(model: model, email: email)
    }
    .onAppear {
      if email.isEmpty { email = model.lastEmail }
      field = email.isEmpty ? .email : .password
      #if DEBUG
        if let demo = model.demoTicket {
          model.demoTicket = nil
          ticket = Ticket(value: demo, email: model.lastEmail)
        }
      #endif
    }
  }

  private func signIn() async {
    guard !working, !email.isEmpty, !password.isEmpty, let auth = model.authenticator() else { return }
    working = true
    error = nil
    defer { working = false }
    let address = email.trimmingCharacters(in: .whitespaces)
    do {
      let result = try await auth.login(email: address, password: password)
      if case .totpRequired(let value, _) = result {
        ticket = Ticket(value: value, email: address)
      } else {
        password = ""
        await model.signedIn(result, email: address)
      }
    } catch {
      if let problem = APIProblem.from(error), model.block(problem) { return }
      self.error = LoginErrors.message(for: error)
    }
  }
}

/// Drugi krok logowania: kod TOTP (sześć cyfr, autouzupełnianie) albo kod zapasowy.
struct TotpView: View {
  let model: AppModel
  let ticket: LoginView.Ticket
  @State private var code = ""
  @State private var recovery = ""
  @State private var useRecovery = false
  @State private var working = false
  @State private var error: String?
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    AuthScreen {
      AuthHeader(
        title: "Kod weryfikacyjny",
        subtitle: useRecovery
          ? "Wpisz jeden z kodów zapasowych dla \(ticket.email). Każdy działa tylko raz."
          : "Wpisz 6 cyfr z aplikacji uwierzytelniającej dla \(ticket.email)")
      AuthCard {
        if useRecovery {
          VStack(alignment: .leading, spacing: 6) {
            FieldLabel("Kod zapasowy")
            IconField(systemImage: "key") {
              TextField("abcde-fgh23", text: $recovery)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.go)
                .onSubmit { Task { await verify() } }
            }
          }
        } else {
          CodeField(code: $code) { Task { await verify() } }
        }
        if let error { ErrorLine(message: error) }
        PrimaryButton("Zweryfikuj", working: working, height: 50) { Task { await verify() } }
          .disabled(working || (useRecovery ? recovery.isEmpty : code.count != CodeField.length))
        Button(useRecovery ? "Użyj kodu z aplikacji" : "Użyj kodu zapasowego") {
          useRecovery.toggle()
          error = nil
        }
        .font(.subheadline.weight(.medium))
        .foregroundStyle(APColor.blue)
        .frame(maxWidth: .infinity, minHeight: 44)
      }
      .authKeyboardAnchor()
    }
    .navigationBarTitleDisplayMode(.inline)
  }

  private func verify() async {
    guard !working, let auth = model.authenticator() else { return }
    working = true
    error = nil
    defer { working = false }
    do {
      let result =
        useRecovery
        ? try await auth.verify(ticket: ticket.value, recoveryCode: recovery.trimmingCharacters(in: .whitespaces))
        : try await auth.verify(ticket: ticket.value, code: code)
      await model.signedIn(result, email: ticket.email)
    } catch {
      code = ""
      let problem = APIProblem.from(error)
      // Bilet wygasł (5 minut): wracamy do hasła.
      if problem?.kind == .sessionExpired {
        model.notice = problem?.message
        dismiss()
      } else if let problem, model.block(problem) {
        return
      } else {
        self.error = LoginErrors.message(for: error)
      }
    }
  }
}

/// Link do ustawienia nowego hasła na e-mail (`POST /auth/password-reset`).
struct PasswordResetSheet: View {
  let model: AppModel
  @State var email: String
  @State private var working = false
  @State private var sent = false
  @State private var error: String?
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    NavigationStack {
      VStack(alignment: .leading, spacing: 16) {
        if sent {
          NoticeBox(
            message: "Jeśli konto \(email) istnieje, wysłaliśmy na ten adres link do ustawienia nowego hasła. Link jest ważny 1 godzinę.",
            systemImage: "envelope", tint: APColor.green)
        } else {
          SwiftUI.Text("Podaj e-mail konta. Wyślemy link do ustawienia nowego hasła.")
            .font(.subheadline)
            .foregroundStyle(APColor.sub)
          TextField("anna@firma.pl", text: $email)
            .textContentType(.username)
            .keyboardType(.emailAddress)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .fieldStyle()
          if let error { ErrorLine(message: error) }
          PrimaryButton("Wyślij link", working: working) { Task { await send() } }
            .disabled(working || email.isEmpty)
        }
        Spacer()
      }
      .padding(24)
      .background(APColor.bg)
      .navigationTitle("Nowe hasło")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(sent ? "Gotowe" : "Anuluj") { dismiss() }
        }
      }
    }
    .presentationDetents([.medium])
  }

  private func send() async {
    guard let environment = model.environment else { return }
    working = true
    defer { working = false }
    do {
      try await environment.auth.requestPasswordReset(email: email.trimmingCharacters(in: .whitespaces))
      sent = true
    } catch {
      self.error = LoginErrors.message(for: error)
    }
  }
}

/// Serwer, z którym aplikacja jest połączona (kapsuła z zieloną kropką), z możliwością zmiany.
struct ServerChip: View {
  let model: AppModel
  @State private var confirming = false

  var body: some View {
    HStack(spacing: 8) {
      Circle()
        .fill(APColor.green)
        .frame(width: 8, height: 8)
        .accessibilityHidden(true)
      SwiftUI.Text(model.profile?.name ?? model.connection?.server.host() ?? "Serwer")
        .font(.subheadline.weight(.medium))
        .lineLimit(1)
        .accessibilityLabel("Serwer \(model.profile?.name ?? model.connection?.server.host() ?? "")")
      Button("Zmień") { confirming = true }
        .font(.subheadline.weight(.semibold))
        .foregroundStyle(APColor.blue)
        .frame(minHeight: 44)
        .contentShape(.rect)
        .accessibilityLabel("Zmień serwer")
    }
    .padding(.horizontal, 16)
    .background(.regularMaterial, in: .capsule)
    .overlay(Capsule().strokeBorder(APColor.line.opacity(0.7)))
    .confirmationDialog("Połączyć z innym serwerem?", isPresented: $confirming, titleVisibility: .visible) {
      Button("Zmień serwer", role: .destructive) { Task { await model.disconnect() } }
    } message: {
      SwiftUI.Text("Aplikacja zapomni ten serwer i klucz aplikacji. Do połączenia potrzebny będzie nowy kod QR.")
    }
  }
}

/// Komunikaty błędów logowania.
enum LoginErrors {
  static func message(for error: any Error) -> String {
    if let problem = APIProblem.from(error) { return problem.message }
    if error is DeviceKey.Failure {
      return "To urządzenie nie ma bezpiecznego modułu na klucze (Secure Enclave). Logowanie nie jest możliwe."
    }
    return "Nie udało się połączyć z serwerem. Sprawdź połączenie z internetem i spróbuj ponownie."
  }
}

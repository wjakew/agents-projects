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
  @FocusState private var field: Field?

  struct Ticket: Hashable {
    let value: String
    let email: String
  }

  enum Field { case email, password }

  var body: some View {
    VStack(alignment: .leading, spacing: 20) {
      VStack(alignment: .leading, spacing: 12) {
        LogoMark(size: 48)
        SwiftUI.Text("Zaloguj się").font(.title2.bold())
      }
      ServerCard(model: model)
      if let skew = model.clockSkew {
        NoticeBox(
          message:
            "Zegar telefonu różni się od serwera o \(abs(skew)) s. Kody z aplikacji uwierzytelniającej mogą nie działać: włącz w Ustawieniach automatyczny czas.",
          systemImage: "clock.badge.exclamationmark", tint: APColor.amber)
      }
      if let notice = model.notice { NoticeBox(message: notice) }

      VStack(alignment: .leading, spacing: 6) {
        FieldLabel("E-mail")
        TextField("anna@firma.pl", text: $email)
          .textContentType(.username)
          .keyboardType(.emailAddress)
          .textInputAutocapitalization(.never)
          .autocorrectionDisabled()
          .submitLabel(.next)
          .focused($field, equals: .email)
          .onSubmit { field = .password }
          .fieldStyle()
      }
      VStack(alignment: .leading, spacing: 6) {
        HStack {
          FieldLabel("Hasło")
          Spacer()
          Button("Nie pamiętasz hasła?") { resetting = true }
            .font(.footnote)
            .foregroundStyle(APColor.blue)
        }
        SecureField("", text: $password)
          .textContentType(.password)
          .submitLabel(.go)
          .focused($field, equals: .password)
          .onSubmit { Task { await signIn() } }
          .fieldStyle()
      }
      if let error { ErrorLine(message: error) }
      PrimaryButton("Zaloguj się", working: working) { Task { await signIn() } }
        .disabled(working || email.isEmpty || password.isEmpty)
    }
    .formScreen()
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
    VStack(alignment: .leading, spacing: 20) {
      SwiftUI.Text(
        useRecovery
          ? "Wpisz jeden z kodów zapasowych, które zapisałeś przy włączaniu weryfikacji dwuetapowej."
          : "Wpisz sześciocyfrowy kod z aplikacji uwierzytelniającej dla konta \(ticket.email)."
      )
      .font(.subheadline)
      .foregroundStyle(APColor.sub)
      if useRecovery {
        VStack(alignment: .leading, spacing: 6) {
          FieldLabel("Kod zapasowy")
          TextField("xxxx-xxxx", text: $recovery)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .submitLabel(.go)
            .onSubmit { Task { await verify() } }
            .fieldStyle()
        }
      } else {
        CodeField(code: $code) { Task { await verify() } }
      }
      if let error { ErrorLine(message: error) }
      PrimaryButton("Potwierdź", working: working) { Task { await verify() } }
        .disabled(working || (useRecovery ? recovery.isEmpty : code.count != CodeField.length))
      Button(useRecovery ? "Użyj kodu z aplikacji" : "Użyj kodu zapasowego") {
        useRecovery.toggle()
        error = nil
      }
      .font(.subheadline)
      .foregroundStyle(APColor.blue)
    }
    .formScreen()
    .navigationTitle("Weryfikacja dwuetapowa")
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
            message: "Jeśli konto \(email) istnieje, wysłaliśmy na ten adres link do ustawienia nowego hasła.",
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

/// Serwer, z którym aplikacja jest połączona, z możliwością zmiany.
struct ServerCard: View {
  let model: AppModel
  @State private var confirming = false

  var body: some View {
    HStack(spacing: 12) {
      Image(systemName: "server.rack").foregroundStyle(APColor.sub)
      VStack(alignment: .leading, spacing: 2) {
        SwiftUI.Text(model.profile?.name ?? "Serwer").font(.body.weight(.semibold))
        SwiftUI.Text(model.connection?.server.host() ?? "").font(.footnote).foregroundStyle(APColor.sub)
      }
      Spacer()
      Button("Zmień") { confirming = true }
        .font(.subheadline)
        .foregroundStyle(APColor.blue)
    }
    .padding(12)
    .background(APColor.side, in: .rect(cornerRadius: 8))
    .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(APColor.line))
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

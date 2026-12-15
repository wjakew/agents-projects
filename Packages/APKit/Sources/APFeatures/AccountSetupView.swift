import APCore
import APDesign
import APNetworking
import SwiftUI

/// Konfiguracja konta wymagana przez serwer (`setup_required`): własne hasło zamiast tymczasowego,
/// potem weryfikacja dwuetapowa. Sekret TOTP trafia do aplikacji Hasła przez link `otpauth://`.
struct AccountSetupView: View {
  let model: AppModel
  let step: AccountSetup

  var body: some View {
    VStack(alignment: .leading, spacing: 20) {
      VStack(alignment: .leading, spacing: 8) {
        SwiftUI.Text("Dokończ konfigurację konta").font(.title2.bold())
        SwiftUI.Text(
          step == .password
            ? "Konto ma hasło tymczasowe. Ustaw własne, aby korzystać z aplikacji."
            : "Serwer wymaga weryfikacji dwuetapowej. Dodaj kod do aplikacji uwierzytelniającej."
        )
        .font(.subheadline)
        .foregroundStyle(APColor.sub)
      }
      switch step {
      case .password: PasswordStep(model: model)
      case .totp: TotpStep(model: model)
      }
      Button("Wyloguj") { Task { await model.signOut() } }
        .font(.subheadline)
        .foregroundStyle(APColor.blue)
    }
    .formScreen()
  }
}

private struct PasswordStep: View {
  let model: AppModel
  @State private var password = ""
  @State private var repeated = ""
  @State private var working = false
  @State private var error: String?

  var body: some View {
    VStack(alignment: .leading, spacing: 16) {
      VStack(alignment: .leading, spacing: 6) {
        FieldLabel("Nowe hasło")
        SecureField("Co najmniej 12 znaków", text: $password)
          .textContentType(.newPassword)
          .fieldStyle()
      }
      VStack(alignment: .leading, spacing: 6) {
        FieldLabel("Powtórz hasło")
        SecureField("", text: $repeated)
          .textContentType(.newPassword)
          .fieldStyle()
      }
      if let error { ErrorLine(message: error) }
      PrimaryButton("Ustaw hasło", working: working) { Task { await save() } }
        .disabled(working || password.isEmpty)
    }
  }

  private func save() async {
    guard password.count >= 12 else {
      error = "Hasło musi mieć co najmniej 12 znaków."
      return
    }
    guard password == repeated else {
      error = "Hasła się różnią."
      return
    }
    guard let environment = model.environment else { return }
    working = true
    defer { working = false }
    do {
      try await environment.api.setupPassword(password)
      await model.loadMe()
    } catch {
      self.error = APIProblem.from(error).map { $0.message(forField: "newPassword") ?? $0.message }
        ?? LoginErrors.message(for: error)
    }
  }
}

private struct TotpStep: View {
  let model: AppModel
  @State private var secret: TotpSecret?
  @State private var code = ""
  @State private var codes: [String] = []
  @State private var working = false
  @State private var error: String?

  var body: some View {
    VStack(alignment: .leading, spacing: 16) {
      if !codes.isEmpty {
        recoveryCodes
      } else if let secret {
        if let uri = secret.uri {
          Link(destination: uri) {
            Label("Dodaj do aplikacji Hasła", systemImage: "key")
              .frame(maxWidth: .infinity, minHeight: 44)
          }
          .buttonStyle(.glass)
        }
        VStack(alignment: .leading, spacing: 6) {
          FieldLabel("Albo przepisz klucz")
          HStack {
            SwiftUI.Text(secret.secret)
              .font(.callout.monospaced())
              .textSelection(.enabled)
            Spacer()
            Button {
              UIPasteboard.general.string = secret.secret
            } label: {
              Image(systemName: "doc.on.doc")
            }
            .accessibilityLabel("Kopiuj klucz")
          }
          .fieldStyle()
        }
        FieldLabel("Kod z aplikacji")
        CodeField(code: $code) { Task { await enable() } }
        if let error { ErrorLine(message: error) }
        PrimaryButton("Włącz weryfikację", working: working) { Task { await enable() } }
          .disabled(working || code.count != CodeField.length)
      } else if let error {
        ErrorLine(message: error)
        Button("Spróbuj ponownie") { Task { await load() } }
      } else {
        ProgressView().frame(maxWidth: .infinity)
      }
    }
    .task { await load() }
  }

  private var recoveryCodes: some View {
    VStack(alignment: .leading, spacing: 12) {
      NoticeBox(
        message:
          "Weryfikacja dwuetapowa jest włączona. Zapisz kody zapasowe w bezpiecznym miejscu: każdy działa raz, gdy nie masz dostępu do aplikacji uwierzytelniającej.",
        systemImage: "checkmark.shield", tint: APColor.green)
      SwiftUI.Text(codes.joined(separator: "\n"))
        .font(.callout.monospaced())
        .textSelection(.enabled)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12)
        .background(APColor.side, in: .rect(cornerRadius: 8))
      ShareLink(item: codes.joined(separator: "\n")) {
        Label("Udostępnij kody", systemImage: "square.and.arrow.up")
          .frame(maxWidth: .infinity, minHeight: 44)
      }
      .buttonStyle(.glass)
      PrimaryButton("Gotowe", working: false) { Task { await model.loadMe() } }
    }
  }

  private func load() async {
    guard secret == nil, codes.isEmpty, let environment = model.environment else { return }
    error = nil
    do {
      secret = try await environment.api.totpSetup()
    } catch {
      self.error = LoginErrors.message(for: error)
    }
  }

  private func enable() async {
    guard !working, code.count == CodeField.length, let environment = model.environment else { return }
    working = true
    error = nil
    defer { working = false }
    do {
      codes = try await environment.api.totpEnable(code: code)
    } catch {
      code = ""
      self.error = LoginErrors.message(for: error)
    }
  }
}

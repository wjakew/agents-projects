import APCore
import APDesign
import APNetworking
import SwiftUI

/// Poczta → Blokady: adresy, na które nie wysyłamy (twardy zwrot, zgłoszenie spamu albo ręcznie).
struct MailAdminBlocksView: View {
  @Environment(AppData.self) private var data
  @State private var state: Loadable<[MailAdminSuppression]> = .loading
  @State private var email = ""
  @State private var adding = false
  @State private var errors = MobileAdminFieldErrors()
  @State private var removing: MailAdminSuppression?

  var body: some View {
    LoadableView(state: state, reload: load) { list in
      List {
        Section {
          Text(
            "Na te adresy nie wysyłamy żadnych wiadomości. Wyjątek: reset hasła po zgłoszeniu spamu, bo osoba sama o niego prosi. Adres trafia tu sam, gdy dostawca zgłosi twardy zwrot albo skargę."
          )
          .font(.subheadline)
          .foregroundStyle(APColor.sub)
        }
        Section {
          if list.isEmpty {
            VStack(alignment: .leading, spacing: 4) {
              Text("Brak zablokowanych adresów").font(.headline)
              Text("Wszystkie adresy przyjmują wiadomości. Możesz zablokować adres ręcznie poniżej.")
                .font(.subheadline)
                .foregroundStyle(APColor.sub)
            }
            .padding(.vertical, 4)
          }
          ForEach(list) { item in
            MailAdminSuppressionRow(item: item)
              .swipeActions(edge: .trailing) {
                Button("Zdejmij blokadę", systemImage: "lock.open") { removing = item }.tint(APColor.amber)
              }
              .contextMenu {
                Button("Zdejmij blokadę", systemImage: "lock.open") { removing = item }
              }
          }
        }
        Section {
          TextField("adres@domena.pl", text: $email)
            .keyboardType(.emailAddress)
            .textContentType(.emailAddress)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .accessibilityLabel("Adres do zablokowania")
            .onSubmit { Task { await add() } }
          MobileAdminFieldError(message: errors["email"] ?? errors.general)
          Button {
            Task { await add() }
          } label: {
            HStack {
              Text("Zablokuj adres")
              if adding {
                Spacer()
                ProgressView()
              }
            }
          }
          .disabled(email.trimmingCharacters(in: .whitespaces).isEmpty || adding)
        } header: {
          Text("Zablokuj adres")
        }
      }
      .listStyle(.insetGrouped)
      .refreshable { await load() }
    }
    .navigationTitle("Blokady adresów")
    .navigationBarTitleDisplayMode(.inline)
    .task { await load() }
    .confirmationDialog(
      "Zdjąć blokadę adresu?", isPresented: removingShown, titleVisibility: .visible, presenting: removing
    ) { item in
      Button("Zdejmij blokadę") { Task { await remove(item) } }
      Button("Anuluj", role: .cancel) {}
    } message: { item in
      Text(
        "Na \(item.email) znowu będą wychodzić wiadomości. Jeśli adres nadal nie istnieje, dostawca zgłosi kolejny zwrot i obniży reputację nadawcy."
      )
    }
  }

  private var removingShown: Binding<Bool> {
    Binding(get: { removing != nil }, set: { if !$0 { removing = nil } })
  }

  private func load() async {
    guard let api = data.admin else {
      state = .failed("Panel administracji wymaga połączenia z serwerem.")
      return
    }
    do { state = .loaded(try await api.mailAdminSuppressions()) } catch {
      if state.value == nil { state = .failed(TaskEditor.message(error)) } else { data.banner = TaskEditor.message(error) }
    }
  }

  private func add() async {
    guard let api = data.admin, !email.trimmingCharacters(in: .whitespaces).isEmpty else { return }
    errors.reset()
    adding = true
    defer { adding = false }
    do {
      state = .loaded(try await api.addMailAdminSuppression(email))
      email = ""
    } catch {
      errors.set(error)
    }
  }

  private func remove(_ item: MailAdminSuppression) async {
    guard let api = data.admin else { return }
    await adminRun(data, ok: "Zdjęto blokadę \(item.email)") {
      state = .loaded(try await api.removeMailAdminSuppression(item.email))
    }
  }
}

/// Zablokowany adres: powód, szczegół od dostawcy i data.
struct MailAdminSuppressionRow: View {
  let item: MailAdminSuppression

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(item.email).font(.body).textSelection(.enabled)
      HStack(spacing: 6) {
        Lozenge(item.reason.label, tone: item.reason.tone)
        if let detail = item.detail { Text(detail).font(.footnote).foregroundStyle(APColor.sub).adaptiveLineLimit(2) }
      }
      Text("Od \(MailAdminDate.when(item.createdAt))").font(.footnote).foregroundStyle(APColor.sub)
    }
    .padding(.vertical, 2)
  }
}

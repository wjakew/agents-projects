import APCore
import APDesign
import APNetworking
import SwiftUI

/// Poczta → Szablony: temat i tekst nad przyciskiem każdej wiadomości, wspólna stopka, podgląd na żywo
/// i przywracanie treści domyślnej.
struct MailAdminTemplatesView: View {
  @Environment(AppData.self) private var data
  @State private var state: Loadable<MailAdminTemplates> = .loading
  @State private var kind: MailAdminTemplateKind = .invite
  @State private var subject = ""
  @State private var body_ = ""
  @State private var footer: String?
  @State private var errors = MobileAdminFieldErrors()
  @State private var busy = false
  @State private var resetting = false
  @State private var saved = false

  var body: some View {
    LoadableView(state: state, reload: load) { templates in
      if let current = templates.template(kind), let footer {
        content(templates, current: current, footer: footer)
      } else {
        ContentUnavailableView("Brak szablonu", systemImage: "envelope")
      }
    }
    .navigationTitle("Szablony wiadomości")
    .navigationBarTitleDisplayMode(.inline)
    .toolbar {
      if let templates = state.value, let current = templates.template(kind) {
        ToolbarItem(placement: .confirmationAction) {
          if busy {
            ProgressView()
          } else {
            Button("Zapisz") { Task { await save(templates) } }
              .disabled(!dirty(templates, current))
          }
        }
      }
    }
    .task { await load() }
    .onChange(of: kind) { _, _ in
      saved = false
      errors.reset()
      fillFields()
    }
  }

  private func dirty(_ templates: MailAdminTemplates, _ current: MailAdminTemplate) -> Bool {
    subject != current.subject || body_ != current.body || (footer ?? "") != (templates.footer ?? "")
  }

  @ViewBuilder
  private func content(_ templates: MailAdminTemplates, current: MailAdminTemplate, footer: String) -> some View {
    let isDirty = dirty(templates, current)
    Form {
      Section {
        Picker("Wiadomość", selection: $kind) {
          ForEach(MailAdminTemplateKind.allCases) { k in
            Text(k.label + (templates.template(k)?.custom == true ? " (zmieniony)" : "")).tag(k)
          }
        }
      }

      Section {
        VStack(alignment: .leading, spacing: 4) {
          FieldLabel("Temat")
          TextField("Temat", text: binding($subject, max: MailAdminLimits.subjectMax))
          MobileAdminFieldError(message: errors["subject"])
        }
        VStack(alignment: .leading, spacing: 4) {
          FieldLabel("Treść nad przyciskiem")
          TextEditor(text: binding($body_, max: MailAdminLimits.bodyMax)).frame(minHeight: 100)
          MobileAdminFieldError(message: errors["body"])
        }
        VStack(alignment: .leading, spacing: 4) {
          FieldLabel("Stopka wszystkich wiadomości")
          TextEditor(text: footerBinding).frame(minHeight: 60)
          Text("Np. nazwa i adres firmy. Pusta = bez stopki.").font(.footnote).foregroundStyle(APColor.sub)
          MobileAdminFieldError(message: errors["footer"])
        }
      } footer: {
        Text(
          "Zmienne: \(kind.vars.map { "{{\($0.key)}}" }.joined(separator: " ")). Tytuł, przycisk i link dodaje system; HTML w treści jest wyświetlany jako tekst."
        )
      }

      Section {
        MailAdminTemplatePreview(kind: kind, subject: subject, text: body_, footer: footer)
          .listRowInsets(EdgeInsets(top: 8, leading: 8, bottom: 8, trailing: 8))
      } header: {
        HStack(spacing: 8) {
          Text("Podgląd")
          current.custom ? Lozenge("Zmieniony", tone: .blue) : Lozenge("Domyślny", tone: .grey)
        }
      } footer: {
        Text("Przykładowe dane w podglądzie.")
      }

      Section {
        if let general = errors.general { ErrorLine(message: general) }
        if saved && !isDirty { Text("Zapisano.").foregroundStyle(APColor.green) }
        if current.custom {
          Button {
            Task { await reset() }
          } label: {
            HStack {
              Text("Przywróć domyślne")
              if resetting {
                Spacer()
                ProgressView()
              }
            }
          }
          .disabled(resetting)
        }
      }
    }
    .scrollDismissesKeyboard(.interactively)
  }

  private func binding(_ value: Binding<String>, max: Int) -> Binding<String> {
    Binding(
      get: { value.wrappedValue },
      set: {
        saved = false
        value.wrappedValue = String($0.prefix(max))
      })
  }

  private var footerBinding: Binding<String> {
    Binding(
      get: { footer ?? "" },
      set: {
        saved = false
        footer = String($0.prefix(MailAdminLimits.footerMax))
      })
  }

  /// Pola z serwera po zmianie wiadomości, zapisie albo przywróceniu.
  private func fillFields() {
    guard let current = state.value?.template(kind) else { return }
    subject = current.subject
    body_ = current.body
  }

  private func load() async {
    guard let api = data.admin else {
      state = .failed("Panel administracji wymaga połączenia z serwerem.")
      return
    }
    do {
      let templates = try await api.mailAdminTemplates()
      let first = state.value == nil
      state = .loaded(templates)
      if first {
        fillFields()
        footer = templates.footer ?? ""
      }
    } catch {
      if state.value == nil { state = .failed(TaskEditor.message(error)) } else { data.banner = TaskEditor.message(error) }
    }
  }

  private func save(_ templates: MailAdminTemplates) async {
    guard let api = data.admin else { return }
    errors.reset()
    busy = true
    defer { busy = false }
    do {
      let newFooter = footer ?? ""
      if newFooter != (templates.footer ?? "") {
        var update = MailAdminSettingsUpdate()
        update.footer = .some(newFooter.isEmpty ? nil : newFooter)
        _ = try await api.updateMailAdminSettings(update)
      }
      let result = try await api.updateMailAdminTemplate(kind, subject: subject, body: body_)
      state = .loaded(result)
      footer = result.footer ?? ""
      fillFields()
      saved = true
    } catch {
      errors.set(error)
    }
  }

  private func reset() async {
    guard let api = data.admin else { return }
    resetting = true
    defer { resetting = false }
    do {
      let result = try await api.resetMailAdminTemplate(kind)
      state = .loaded(result)
      fillFields()
      data.confirm("Przywrócono treść domyślną")
    } catch {
      errors.set(error)
    }
  }
}

/// Podgląd wiadomości z przykładowymi danymi, zawsze na białym tle jak w skrzynce odbiorcy.
struct MailAdminTemplatePreview: View {
  let kind: MailAdminTemplateKind
  let subject: String
  let text: String
  let footer: String

  private static let ink = Color(red: 0x17 / 255, green: 0x2B / 255, blue: 0x4D / 255)
  private static let sub = Color(red: 0x62 / 255, green: 0x6F / 255, blue: 0x86 / 255)
  private static let line = Color(red: 0xDF / 255, green: 0xE1 / 255, blue: 0xE6 / 255)
  private static let blue = Color(red: 0x0C / 255, green: 0x66 / 255, blue: 0xE4 / 255)

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      let filledSubject = kind.fill(subject)
      Text("Temat: \(filledSubject.isEmpty ? "—" : filledSubject)")
        .font(.caption)
        .foregroundStyle(Self.sub)
      Self.line.frame(height: 1)
      Text(kind.fill(kind.title)).font(.title3.weight(.semibold))
      Text(kind.fill(text)).font(.subheadline)
      if kind == .digest {
        Text("Anna Nowak przypisał(a) Ci zadanie: T-12 Przygotuj raport")
          .font(.subheadline)
          .foregroundStyle(Self.blue)
      }
      Text(kind.fill(kind.cta))
        .font(.subheadline)
        .foregroundStyle(.white)
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
        .background(Self.blue, in: .rect(cornerRadius: 3))
      if !footer.isEmpty {
        Self.line.frame(height: 1)
        Text(footer).font(.caption).foregroundStyle(Self.sub)
      }
    }
    .foregroundStyle(Self.ink)
    .padding(16)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(.white, in: .rect(cornerRadius: 8))
    .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Self.line))
    .environment(\.colorScheme, .light)
  }
}

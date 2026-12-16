import APCore
import APDesign
import APNetworking
import SwiftUI

/// Poczta → Dziennik wysyłek: filtr, wyszukiwanie, szczegóły wiadomości i ponowienie nieudanej.
struct MailAdminLogView: View {
  var initialFilter: MailAdminDeliveryFilter = .all
  @Environment(AppData.self) private var data
  @State private var filter: MailAdminDeliveryFilter?
  @State private var search = ""
  @State private var items: [MailAdminDelivery] = []
  @State private var nextBefore: String?
  @State private var loaded = false
  @State private var error: String?
  @State private var loadingMore = false
  @State private var open: String?
  @State private var retrying: String?
  @State private var retryError: (id: String, message: String)?

  private var current: MailAdminDeliveryFilter { filter ?? initialFilter }

  var body: some View {
    List {
      Section {
        Picker("Status", selection: Binding(get: { current }, set: { filter = $0 })) {
          ForEach(MailAdminDeliveryFilter.allCases) { Text($0.label).tag($0) }
        }
        .pickerStyle(.segmented)
        .listRowInsets(EdgeInsets())
        .listRowBackground(Color.clear)
      } footer: {
        Text("Historia z 90 dni")
      }
      if let error {
        Section { ErrorLine(message: error) }
      }
      if !loaded {
        ProgressView().frame(maxWidth: .infinity).listRowBackground(Color.clear)
      } else if items.isEmpty {
        let pristine = current == .all && search.trimmingCharacters(in: .whitespaces).isEmpty
        ContentUnavailableView(
          pristine ? "Jeszcze nic nie wysłano" : "Brak wiadomości", systemImage: "envelope",
          description: Text(
            pristine
              ? "Tu pojawi się każda wiadomość: zaproszenia, resety haseł, e-maile zbiorcze i przypomnienia."
              : "Zmień filtr albo wyszukiwanie."))
        .listRowBackground(Color.clear)
      } else {
        Section {
          ForEach(items) { delivery in
            MailAdminDeliveryRow(
              delivery: delivery, open: open == delivery.id,
              retrying: retrying == delivery.id,
              retryError: retryError?.id == delivery.id ? retryError?.message : nil,
              toggle: { open = open == delivery.id ? nil : delivery.id },
              retry: { Task { await retry(delivery) } })
          }
          if nextBefore != nil {
            Button {
              Task { await more() }
            } label: {
              HStack {
                Text("Pokaż starsze")
                if loadingMore {
                  Spacer()
                  ProgressView()
                }
              }
            }
            .disabled(loadingMore)
          }
        }
      }
    }
    .listStyle(.insetGrouped)
    .navigationTitle("Dziennik wysyłek")
    .navigationBarTitleDisplayMode(.inline)
    .searchable(text: $search, prompt: "Szukaj adresu lub tematu")
    .task(id: "\(current.rawValue)|\(search)") {
      // Wyszukiwanie po krótkiej przerwie w pisaniu.
      if !search.isEmpty { try? await Task.sleep(for: .milliseconds(350)) }
      guard !Task.isCancelled else { return }
      await load()
    }
    .refreshable { await load() }
  }

  private func load() async {
    guard let api = data.admin else {
      error = "Panel administracji wymaga połączenia z serwerem."
      loaded = true
      return
    }
    do {
      let page = try await api.mailAdminDeliveries(filter: current, search: search)
      items = page.items
      nextBefore = page.nextBefore
      error = nil
    } catch {
      if !(error is CancellationError) { self.error = TaskEditor.message(error) }
    }
    loaded = true
  }

  private func more() async {
    guard let api = data.admin, let before = nextBefore else { return }
    loadingMore = true
    defer { loadingMore = false }
    do {
      let page = try await api.mailAdminDeliveries(filter: current, search: search, before: before)
      items += page.items
      nextBefore = page.nextBefore
    } catch {
      data.banner = TaskEditor.message(error)
    }
  }

  private func retry(_ delivery: MailAdminDelivery) async {
    guard let api = data.admin else { return }
    retrying = delivery.id
    retryError = nil
    defer { retrying = nil }
    do {
      let updated = try await api.retryMailAdminDelivery(delivery.id)
      if let index = items.firstIndex(where: { $0.id == updated.id }) { items[index] = updated }
      data.confirm("Wiadomość wysłana ponownie")
    } catch {
      retryError = (delivery.id, TaskEditor.message(error))
    }
  }
}

/// Wpis dziennika: kiedy, do kogo, temat, rodzaj i status; po dotknięciu szczegóły i ponowienie.
struct MailAdminDeliveryRow: View {
  let delivery: MailAdminDelivery
  let open: Bool
  let retrying: Bool
  let retryError: String?
  let toggle: () -> Void
  let retry: () -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      Button(action: toggle) {
        HStack(alignment: .top, spacing: 8) {
          VStack(alignment: .leading, spacing: 3) {
            Text(delivery.to).font(.subheadline.weight(.medium)).foregroundStyle(APColor.ink).adaptiveLineLimit(1)
            Text(delivery.subject).font(.footnote).foregroundStyle(APColor.ink).lineLimit(open ? nil : 1)
            Text("\(MailAdminDate.when(delivery.createdAt)) · \(delivery.kind.label)")
              .font(.footnote)
              .foregroundStyle(APColor.sub)
          }
          Spacer(minLength: 4)
          Lozenge(delivery.statusLabel, tone: delivery.status.tone)
        }
        .contentShape(.rect)
      }
      .buttonStyle(.plain)
      .accessibilityHint(open ? "Zwiń szczegóły" : "Pokaż szczegóły")

      if open {
        VStack(alignment: .leading, spacing: 3) {
          Text("Utworzono: \(MailAdminDate.when(delivery.createdAt))")
          Text("Próby: \(delivery.attempts)")
          if let sentAt = delivery.sentAt { Text("Przyjęte przez dostawcę: \(MailAdminDate.when(sentAt))") }
          if let providerId = delivery.providerId {
            Text("Message-ID: \(Text(providerId).monospaced())").textSelection(.enabled)
          }
          if let eventAt = delivery.eventAt { Text("Zdarzenie od dostawcy: \(MailAdminDate.when(eventAt))") }
          if let error = delivery.error { Text("Błąd: \(error)").foregroundStyle(APColor.red) }
        }
        .font(.footnote)
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(APColor.side, in: .rect(cornerRadius: 6))
        if delivery.canRetry {
          Button(action: retry) {
            HStack {
              Text("Wyślij ponownie")
              if retrying { ProgressView() }
            }
          }
          .buttonStyle(.bordered)
          .disabled(retrying)
          if let retryError { Text(retryError).font(.footnote).foregroundStyle(APColor.red) }
        } else if delivery.status == .failed {
          Text("Treść usunięto po 3 dniach, więc tej wiadomości nie da się ponowić.")
            .font(.footnote)
            .foregroundStyle(APColor.sub)
        }
      }
    }
    .padding(.vertical, 2)
  }
}

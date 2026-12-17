import APCore
import APDesign
import APNetworking
import SwiftUI
import WebKit

/// Propozycje agentów w trybie draft: zakładki według statusu, decyzja na karcie albo w szczegółach.
struct ProposalsView: View {
  @Environment(AppData.self) private var data
  @Environment(Router.self) private var router
  @Environment(\.horizontalSizeClass) private var sizeClass
  @State private var filter = ChangeRequest.Filter.pending
  @State private var items: [ChangeRequest] = []
  @State private var loaded = false
  @State private var error: String?
  @State private var selected: ChangeRequest?
  @State private var rejecting: ChangeRequest?
  @State private var deciding: Set<String> = []

  var body: some View {
    List {
      Section {
        ScrollView(.horizontal, showsIndicators: false) {
          HStack(spacing: 8) {
            ForEach(ChangeRequest.Filter.allCases, id: \.self) { f in
              Button {
                filter = f
              } label: {
                Text(f == .pending && data.pendingProposals > 0 ? "\(f.title) \(data.pendingProposals)" : f.title)
                  .font(.subheadline)
                  .padding(.horizontal, 12)
                  .padding(.vertical, 7)
                  .foregroundStyle(filter == f ? APColor.blue : APColor.ink)
                  .background(filter == f ? APColor.bluebg : APColor.soft, in: .capsule)
              }
              .buttonStyle(.plain)
              .accessibilityAddTraits(filter == f ? .isSelected : [])
            }
          }
          .padding(.horizontal, 16)
        }
        .listRowInsets(EdgeInsets())
        .listRowBackground(Color.clear)
      }
      if let error, items.isEmpty {
        Label(error, systemImage: "wifi.slash").foregroundStyle(APColor.sub)
      } else if loaded && items.isEmpty {
        ContentUnavailableView {
          Label(filter == .pending ? "Nic nie czeka na decyzję" : "Brak propozycji", systemImage: "tray")
        } description: {
          Text("Tryb draft włączysz w ustawieniach agenta (Administracja → Agenci i klucze API).")
        }
      }
      ForEach(items) { item in
        Section {
          ProposalCard(
            proposal: item, canDecide: data.canWrite, busy: deciding.contains(item.id),
            open: { open(item) }, accept: { accept(item) }, reject: { rejecting = item })
          .contentShape(.rect)
          .onTapGesture { selected = item }
          .accessibilityAction(named: "Pokaż szczegóły") { selected = item }
        }
      }
    }
    .listStyle(.insetGrouped)
    .listSectionSpacing(12)
    .navigationTitle("Propozycje agentów")
    // Mały tytuł: w stosie Więcej (karta Agent na iPhonie) duży nachodził na filtry.
    .navigationBarTitleDisplayMode(.inline)
    .overlay { if !loaded && error == nil { ProgressView() } }
    .refreshable { await load() }
    .onChange(of: router.refreshRequest) { Task { await load() } }
    .task(id: "\(filter.rawValue)-\(data.proposalRevision)") { await load() }
    .sheet(item: $selected) { item in
      ProposalDetailView(proposal: item) { updated in replace(updated) }
    }
    .sheet(item: $rejecting) { item in
      RejectSheet(proposal: item) { reason in await reject(item, reason: reason) }
    }
  }

  private func load() async {
    guard let client = data.client else {
      loaded = true
      return
    }
    do {
      items = try await client.proposals(filter)
      error = nil
    } catch where error.isCancellation {
      return
    } catch {
      self.error = TaskEditor.message(error)
    }
    loaded = true
  }

  private func open(_ item: ChangeRequest) {
    guard let route = Route(objectType: item.objectType, key: item.targetKey) else { return }
    router.open(route, compact: sizeClass == .compact)
  }

  private func accept(_ item: ChangeRequest) {
    guard let client = data.client else { return }
    deciding.insert(item.id)
    Task {
      defer { deciding.remove(item.id) }
      do {
        replace(try await client.acceptProposal(item.id))
        data.confirm("Propozycja zaakceptowana")
      } catch {
        data.banner = TaskEditor.message(error)
      }
    }
  }

  private func reject(_ item: ChangeRequest, reason: String) async -> Bool {
    guard let client = data.client else { return false }
    do {
      replace(try await client.rejectProposal(item.id, reason: reason))
      data.confirm("Propozycja odrzucona")
      return true
    } catch {
      data.banner = TaskEditor.message(error)
      return false
    }
  }

  /// Rozpatrzona znika z „Oczekujących”, w innych zakładkach zmienia status na miejscu.
  private func replace(_ updated: ChangeRequest) {
    if filter == .pending && updated.status != .pending {
      items.removeAll { $0.id == updated.id }
    } else if let index = items.firstIndex(where: { $0.id == updated.id }) {
      items[index] = updated
    }
    if updated.status != .pending { data.proposalDecided() }
  }
}

/// Karta propozycji: agent, czas, status, podsumowanie, obiekt i (dla oczekujących) decyzja.
struct ProposalCard: View {
  let proposal: ChangeRequest
  var canDecide = true
  var busy = false
  var open: () -> Void = {}
  var accept: () -> Void = {}
  var reject: () -> Void = {}

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      AdaptiveStack(spacing: 8) {
        Avatar(agentNamed: proposal.agent.name, size: 22).accessibilityHidden(true)
        Text(proposal.agent.name).font(.subheadline.weight(.semibold)).adaptiveLineLimit(1)
        Text(proposal.createdAt.relativeText)
          .font(.caption)
          .foregroundStyle(APColor.sub)
        Spacer(minLength: 4)
        Lozenge(proposal.status.label, tone: proposal.status.tone).fixedSize().layoutPriority(1)
      }
      Text("\(proposal.actionLabel): \(proposal.summary)")
        .font(.subheadline.weight(.semibold))
        .foregroundStyle(APColor.ink)
      AdaptiveStack(spacing: 6) {
        if let key = proposal.targetKey {
          KeyLink(key, action: open)
        } else {
          Text("Nowy obiekt").font(.caption).foregroundStyle(APColor.sub)
        }
        if let project = proposal.project {
          Text("· \(project.name)").font(.caption).foregroundStyle(APColor.sub)
        }
        if !proposal.changes.isEmpty {
          Text("· \(Text.plural(proposal.changes.count, ("pole", "pola", "pól")))")
            .font(.caption)
            .foregroundStyle(APColor.sub)
        }
      }
      if proposal.stale && proposal.status == .pending {
        Label("Obiekt zmienił się od czasu propozycji", systemImage: "exclamationmark.triangle")
          .font(.caption)
          .foregroundStyle(APColor.amber)
      }
      if proposal.status != .pending, let decided = decisionNote {
        Text(decided).font(.caption).foregroundStyle(APColor.sub)
      }
      if proposal.status == .pending && canDecide {
        HStack {
          Button("Akceptuj", action: accept).buttonStyle(.glassProminent)
          Button("Odrzuć", action: reject).buttonStyle(.glass)
          if busy { ProgressView().padding(.leading, 4) }
        }
        .disabled(busy)
        .padding(.top, 2)
      }
    }
    .padding(.vertical, 4)
    .accessibilityElement(children: .combine)
  }

  private var decisionNote: String? {
    var parts: [String] = []
    if let by = proposal.decidedBy { parts.append(by.name) }
    if let at = proposal.decidedAt { parts.append(at.relativeText) }
    if let reason = proposal.reason, !reason.isEmpty { parts.append(reason) }
    return parts.isEmpty ? nil : parts.joined(separator: " · ")
  }
}

/// Szczegóły propozycji: różnice pole po polu, podgląd diagramu i decyzja.
struct ProposalDetailView: View {
  @State var proposal: ChangeRequest
  let changed: (ChangeRequest) -> Void
  @Environment(AppData.self) private var data
  @Environment(Router.self) private var router
  @Environment(\.dismiss) private var dismiss
  @Environment(\.horizontalSizeClass) private var sizeClass
  @Environment(\.colorScheme) private var scheme
  @State private var preview: DiagramPreview?
  @State private var previewError: String?
  @State private var rejecting = false
  @State private var busy = false

  var body: some View {
    NavigationStack {
      List {
        Section {
          ProposalCard(proposal: proposal, canDecide: false, open: open)
        }
        if proposal.stale && proposal.status == .pending {
          Section {
            Label(
              "Obiekt zmienił się od czasu propozycji. Sprawdź wartości „przed”: akceptacja nadpisze nowsze zmiany.",
              systemImage: "exclamationmark.triangle"
            )
            .font(.subheadline)
            .foregroundStyle(APColor.ink)
            .listRowBackground(APColor.amberbg)
          }
        }
        if proposal.isDiagram && proposal.status == .pending {
          Section("Podgląd zmian") { diagramPreview }
        }
        if !proposal.changes.isEmpty {
          Section("Zmiany") {
            ForEach(proposal.changes, id: \.field) { FieldDiffRow(field: $0, showsBefore: proposal.action != "create") }
          }
        }
      }
      .listStyle(.insetGrouped)
      .navigationTitle(proposal.actionLabel)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Zamknij") { dismiss() } }
      }
      .safeAreaInset(edge: .bottom) {
        if proposal.status == .pending && data.canWrite {
          HStack(spacing: 12) {
            Button {
              accept()
            } label: {
              Text("Akceptuj").frame(maxWidth: .infinity)
            }
            .buttonStyle(.glassProminent)
            Button {
              rejecting = true
            } label: {
              Text("Odrzuć").frame(maxWidth: .infinity)
            }
            .buttonStyle(.glass)
          }
          .controlSize(.large)
          .disabled(busy)
          .padding(.horizontal, 16)
          .padding(.bottom, 8)
        }
      }
      .task(id: scheme) { await loadPreview() }
      .sheet(isPresented: $rejecting) {
        RejectSheet(proposal: proposal) { reason in await reject(reason) }
      }
    }
  }

  @ViewBuilder private var diagramPreview: some View {
    if let preview {
      VStack(alignment: .leading, spacing: 8) {
        SVGView(svg: preview.svg)
          .frame(height: 260)
          .clipShape(.rect(cornerRadius: 8))
          .accessibilityLabel("Podgląd zmian: \(preview.summary)")
        Text(preview.summary).font(.subheadline.weight(.semibold))
        HStack(spacing: 12) {
          legend(APColor.green, "dodane")
          legend(APColor.amber, "zmienione")
          legend(APColor.red, "usunięte")
        }
        if let note = preview.versionNote { Text(note).font(.caption).foregroundStyle(APColor.sub) }
        if let error = preview.error {
          Label("Na bieżącej wersji tej zmiany nie da się zastosować: \(error)", systemImage: "xmark.octagon")
            .font(.caption)
            .foregroundStyle(APColor.red)
        }
      }
    } else if let previewError {
      Text("Podgląd niedostępny: \(previewError)").font(.subheadline).foregroundStyle(APColor.sub)
    } else {
      HStack(spacing: 8) {
        ProgressView()
        Text("Przygotowuję podgląd…").font(.subheadline).foregroundStyle(APColor.sub)
      }
    }
  }

  private func legend(_ color: Color, _ text: String) -> some View {
    HStack(spacing: 4) {
      RoundedRectangle(cornerRadius: 2).fill(color).frame(width: 10, height: 10)
      Text(text).font(.caption).foregroundStyle(APColor.sub)
    }
  }

  private func loadPreview() async {
    guard proposal.isDiagram, proposal.status == .pending, let client = data.client else { return }
    do {
      preview = try await client.proposalPreview(proposal.id, dark: scheme == .dark)
    } catch where error.isCancellation {
    } catch {
      previewError = TaskEditor.message(error)
    }
  }

  private func open() {
    guard let route = Route(objectType: proposal.objectType, key: proposal.targetKey) else { return }
    dismiss()
    router.open(route, compact: sizeClass == .compact)
  }

  private func accept() {
    guard let client = data.client else { return }
    busy = true
    Task {
      defer { busy = false }
      do {
        let updated = try await client.acceptProposal(proposal.id)
        finish(updated, message: "Propozycja zaakceptowana")
      } catch {
        data.banner = TaskEditor.message(error)
      }
    }
  }

  private func reject(_ reason: String) async -> Bool {
    guard let client = data.client else { return false }
    do {
      finish(try await client.rejectProposal(proposal.id, reason: reason), message: "Propozycja odrzucona")
      return true
    } catch {
      data.banner = TaskEditor.message(error)
      return false
    }
  }

  private func finish(_ updated: ChangeRequest, message: String) {
    proposal = updated
    changed(updated)
    data.confirm(message)
    dismiss()
  }
}

/// Pole przed i po zmianie; długie wartości skrócone jak w webie (400 znaków).
struct FieldDiffRow: View {
  let field: ChangeRequest.Field
  /// Przy utworzeniu nie ma wartości „przed”.
  var showsBefore = true

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(field.label).font(.caption.weight(.semibold)).foregroundStyle(APColor.sub)
      if showsBefore { value("Przed", field.before, removed: true) }
      value("Po", field.after, removed: false)
    }
    .padding(.vertical, 2)
    .accessibilityElement(children: .combine)
  }

  private func value(_ title: String, _ text: String?, removed: Bool) -> some View {
    HStack(alignment: .firstTextBaseline, spacing: 8) {
      Text(title).font(.caption).foregroundStyle(APColor.sub).frame(minWidth: 36, alignment: .leading)
      if let text, !text.isEmpty {
        Text(text.count > 400 ? "\(text.prefix(400))…" : text)
          .font(.subheadline)
          .strikethrough(removed, color: APColor.red.opacity(0.6))
          .foregroundStyle(removed ? APColor.sub : APColor.ink)
          .fontWeight(removed ? .regular : .semibold)
          .textSelection(.enabled)
      } else {
        Text("brak").font(.subheadline).italic().foregroundStyle(APColor.sub)
      }
    }
  }
}

/// Odrzucenie z opcjonalnym uzasadnieniem dla agenta.
struct RejectSheet: View {
  let proposal: ChangeRequest
  let reject: (String) async -> Bool
  @Environment(\.dismiss) private var dismiss
  @State private var reason = ""
  @State private var sending = false
  @FocusState private var focused: Bool

  var body: some View {
    NavigationStack {
      Form {
        Section {
          TextField("Np. zła kolumna, popraw i zgłoś ponownie", text: $reason, axis: .vertical)
            .lineLimit(3...6)
            .focused($focused)
            .onChange(of: reason) { _, new in if new.count > 500 { reason = String(new.prefix(500)) } }
        } header: {
          Text("Uzasadnienie dla agenta (opcjonalne)")
        } footer: {
          Text("\(reason.count)/500 · Agent dostanie powiadomienie z uzasadnieniem.")
        }
      }
      .navigationTitle("Odrzuć propozycję")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Anuluj") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button("Odrzuć", role: .destructive) {
            sending = true
            Task {
              if await reject(reason) { dismiss() }
              sending = false
            }
          }
          .disabled(sending)
        }
      }
      .onAppear { focused = true }
    }
    .presentationDetents([.medium])
  }
}

/// SVG z serwera w WKWebView bez sieci i bez JavaScriptu (SwiftUI nie rysuje SVG).
struct SVGView: UIViewRepresentable {
  let svg: String

  func makeUIView(context: Context) -> WKWebView {
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .nonPersistent()
    configuration.defaultWebpagePreferences.allowsContentJavaScript = false
    let view = WKWebView(frame: .zero, configuration: configuration)
    view.isOpaque = false
    view.backgroundColor = .clear
    view.scrollView.isScrollEnabled = false
    view.navigationDelegate = context.coordinator
    return view
  }

  func updateUIView(_ view: WKWebView, context: Context) {
    guard context.coordinator.loaded != svg else { return }
    context.coordinator.loaded = svg
    view.loadHTMLString(Self.page(svg), baseURL: nil)
  }

  func makeCoordinator() -> Coordinator { Coordinator() }

  /// Strona z polityką bez żadnych zasobów z zewnątrz; SVG dopasowane do ramki.
  static func page(_ svg: String) -> String {
    """
    <!doctype html><html><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <style>html,body{margin:0;height:100%;background:transparent}body{display:grid;place-items:center}
    svg{max-width:100%;max-height:100%;width:auto;height:auto}</style></head><body>\(svg)</body></html>
    """
  }

  @MainActor final class Coordinator: NSObject, WKNavigationDelegate {
    var loaded: String?

    /// Tylko strona z treścią; linki wewnątrz SVG nie otwierają niczego.
    func webView(
      _ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
      decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void
    ) {
      decisionHandler(action.request.url?.absoluteString == "about:blank" ? .allow : .cancel)
    }
  }
}

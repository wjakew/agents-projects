import APCore
import APDesign
import APNetworking
import SwiftUI

// Karta Agent (ADR-029, faza A6): lista rozmów, rozmowa z krokami na żywo, potwierdzenia i zgoda.

// MARK: Lista rozmów

struct AgentListView: View {
  @Environment(AppData.self) private var data
  @Environment(Router.self) private var router
  @Environment(\.horizontalSizeClass) private var sizeClass
  @State private var model = AgentListModel()
  @State private var deleting: AssistantConversation?

  var body: some View {
    Group {
      if let status = data.assistant, status.available {
        list(status)
      } else if data.assistant == nil, !model.loaded {
        ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
      } else {
        AgentUnavailableView(status: data.assistant)
      }
    }
    .navigationTitle("Agent")
    .task {
      await data.refreshAssistant()
      await model.load(data)
    }
    .onChange(of: data.assistantRevision) {
      if let conversation = data.lastAssistantConversation { model.upsert(conversation) }
    }
    .onChange(of: router.refreshRequest) { Task { await model.load(data) } }
  }

  @ViewBuilder private func list(_ status: AssistantStatus) -> some View {
    List {
      Section {
        AgentStatusLine(status: status)
          .listRowSeparator(.hidden)
      }
      if model.loaded, model.items.isEmpty {
        Section {
          AgentEmptyList(search: !model.query.isEmpty) { router.open(.agentNew(nil), compact: sizeClass == .compact) }
            .listRowSeparator(.hidden)
        }
      }
      ForEach(model.sections(), id: \.title) { section in
        Section(section.title) {
          ForEach(section.items) { conversation in
            NavigationLink(value: Route.agentConversation(conversation.id)) {
              AgentConversationRow(conversation: conversation)
            }
            .splitSelected(.agentConversation(conversation.id))
            .swipeActions(edge: .trailing) {
              Button("Usuń", systemImage: "trash", role: .destructive) { deleting = conversation }
              Button("Archiwizuj", systemImage: "archivebox") {
                Task { await model.archive(conversation, data: data) }
              }
              .tint(APColor.sub)
            }
            .onAppear {
              if conversation.id == model.items.last?.id { Task { await model.loadMore(data) } }
            }
          }
        }
      }
      if let error = model.error {
        Section { Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(APColor.red) }
      }
    }
    .listStyle(.insetGrouped)
    .searchable(text: $model.query, prompt: "Szukaj w rozmowach")
    .onSubmit(of: .search) { Task { await model.load(data) } }
    .onChange(of: model.query) { _, query in
      if query.isEmpty { Task { await model.load(data) } }
    }
    .refreshable {
      await data.refreshAssistant()
      await model.load(data)
    }
    .toolbar {
      ToolbarItem(placement: .primaryAction) {
        Button {
          router.open(.agentNew(nil), compact: sizeClass == .compact)
        } label: {
          Label("Nowa rozmowa", systemImage: "square.and.pencil")
        }
        .keyboardShortcut("n", modifiers: [.command, .shift])
      }
    }
    .confirmationDialog(
      "Usunąć rozmowę?", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
      titleVisibility: .visible, presenting: deleting
    ) { conversation in
      Button("Usuń rozmowę", role: .destructive) { Task { await model.delete(conversation, data: data) } }
    } message: { _ in
      Text("Rozmowa zniknie z listy. Zmiany, które agent już zrobił, zostają.")
    }
  }
}

/// Nazwa agenta, dostawca i dzisiejszy limit.
struct AgentStatusLine: View {
  let status: AssistantStatus

  var body: some View {
    HStack(spacing: 8) {
      AgentBadge(name: status.name)
      Text(detail).font(.footnote).foregroundStyle(APColor.sub)
      Spacer(minLength: 0)
    }
    .accessibilityElement(children: .combine)
  }

  private var detail: String {
    var parts = [status.provider.label]
    if status.limit.daily > 0 { parts.append("\(status.limit.usedToday) z \(status.limit.daily) zapytań dziś") }
    if status.readOnly { parts.append("tylko odczyt") }
    return parts.joined(separator: " · ")
  }
}

/// Fioletowy znacznik agenta z iskrą.
struct AgentBadge: View {
  var name = "Agent AI"

  var body: some View {
    Label {
      Text(name)
    } icon: {
      Image(systemName: "sparkle")
    }
    .labelStyle(.titleAndIcon)
    .font(.footnote.weight(.semibold))
    .foregroundStyle(APColor.agent)
    .padding(.horizontal, 8)
    .padding(.vertical, 3)
    .background(APColor.agentbg, in: .capsule)
  }
}

struct AgentConversationRow: View {
  let conversation: AssistantConversation

  var body: some View {
    VStack(alignment: .leading, spacing: 3) {
      HStack(spacing: 8) {
        Text(conversation.title).font(.headline).adaptiveLineLimit(2)
        Spacer(minLength: 4)
        Text(AgentTime.short(conversation.updatedAt)).font(.footnote).foregroundStyle(APColor.sub)
      }
      HStack(spacing: 6) {
        if let context = conversation.context {
          Text(context.key).font(.caption.monospaced().weight(.semibold)).foregroundStyle(APColor.sub)
        }
        switch conversation.lastRunStatus {
        case .queued?, .running?: Lozenge("pracuje", tone: .agent)
        case .awaitingConfirmation?: Lozenge("czeka na Ciebie", tone: .amber)
        case .failed?: Lozenge("błąd", tone: .red)
        default: EmptyView()
        }
      }
    }
    .padding(.vertical, 2)
  }
}

struct AgentEmptyList: View {
  let search: Bool
  let start: () -> Void

  var body: some View {
    VStack(spacing: 12) {
      Image(systemName: "sparkles").font(.largeTitle).foregroundStyle(APColor.agent)
      Text(search ? "Brak rozmów" : "Zacznij rozmowę z agentem").font(.headline)
      Text(
        search
          ? "Żadna rozmowa nie pasuje do wyszukiwania."
          : "Agent szuka, podsumowuje, zakłada i zmienia zadania, notatki i projekty w Twoim imieniu."
      )
      .font(.subheadline).foregroundStyle(APColor.sub).multilineTextAlignment(.center)
      if !search {
        Button("Nowa rozmowa", systemImage: "square.and.pencil", action: start)
          .buttonStyle(.borderedProminent)
          .tint(APColor.agent)
      }
    }
    .frame(maxWidth: .infinity)
    .padding(.vertical, 24)
  }
}

/// Agent wyłączony, rola bez dostępu albo budżet wyczerpany (powód z serwera).
struct AgentUnavailableView: View {
  let status: AssistantStatus?

  var body: some View {
    ContentUnavailableView {
      Label("Agent AI niedostępny", systemImage: "sparkles")
    } description: {
      Text(
        status?.reason
          ?? (status == nil
            ? "Ten serwer nie ma jeszcze Agenta AI albo nie udało się sprawdzić jego stanu."
            : "Administrator nie włączył Agenta AI."))
    }
  }
}

// MARK: Rozmowa

struct AgentConversationView: View {
  let id: String?
  var context: AssistantContext?
  @Environment(AppData.self) private var data
  @Environment(Router.self) private var router
  @Environment(\.horizontalSizeClass) private var sizeClass
  @Environment(\.scenePhase) private var scenePhase
  @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
  @State private var model: AgentConversationModel
  @State private var text = ""
  @State private var renaming = false
  @State private var newTitle = ""
  @State private var consent = false
  @FocusState private var focused: Bool

  init(id: String?, context: AssistantContext? = nil) {
    self.id = id
    self.context = context
    _model = State(initialValue: AgentConversationModel(id: id, context: context))
  }

  var body: some View {
    ScrollViewReader { proxy in
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 18) {
          if model.messages.isEmpty, model.draft.isEmpty, model.loaded {
            AgentWelcome(context: context, name: data.assistant?.name ?? "Agent AI") { prompt in
              text = prompt
              focused = true
            }
          }
          ForEach(model.messages) { message in
            AgentMessageView(message: message, run: model.run, deciding: model.deciding, onDecide: decide, onOpen: open)
              .id(message.id)
          }
          if !model.draft.isEmpty || model.isWorking {
            AgentReplyView(
              blocks: model.draft.blocks, working: model.isWorking, deciding: model.deciding,
              awaiting: model.run?.status == .awaitingConfirmation, onDecide: decide, onOpen: open)
            .id("draft")
          }
          if let error = model.error {
            Label(error, systemImage: "exclamationmark.triangle")
              .font(.subheadline)
              .foregroundStyle(APColor.red)
              .onTapGesture { model.clearError() }
          }
          Color.clear.frame(height: 1).id("bottom")
        }
        .padding(16)
        .frame(maxWidth: 760, alignment: .leading)
        .frame(maxWidth: .infinity)
      }
      .defaultScrollAnchor(.bottom)
      .scrollDismissesKeyboard(.interactively)
      .onChange(of: model.revision) {
        withAnimation(.snappy) { proxy.scrollTo("bottom", anchor: .bottom) }
      }
      .safeAreaInset(edge: .bottom, spacing: 0) { composer }
      .overlay {
        if !model.loaded { ProgressView() }
        if model.missing {
          ContentUnavailableView("Rozmowa niedostępna", systemImage: "bubble.left", description: Text("Rozmowa została usunięta."))
            .background(APColor.bg)
        }
      }
    }
    .navigationTitle(model.title)
    .navigationBarTitleDisplayMode(.inline)
    .toolbar(sizeClass == .compact ? .hidden : .automatic, for: .tabBar)
    .toolbar {
      ToolbarItem(placement: .principal) {
        VStack(spacing: 0) {
          Text(model.title).font(.headline).lineLimit(1)
          if let state = stateText {
            Text(state).font(.caption.weight(.semibold)).foregroundStyle(stateColor)
          }
        }
        .accessibilityElement(children: .combine)
      }
      if model.id != nil {
        ToolbarItem(placement: .primaryAction) {
          Menu {
            Button("Zmień nazwę", systemImage: "pencil") {
              newTitle = model.title
              renaming = true
            }
            Button("Nowa rozmowa", systemImage: "square.and.pencil") {
              router.open(.agentNew(nil), compact: sizeClass == .compact)
            }
          } label: {
            Label("Więcej", systemImage: "ellipsis")
          }
        }
      }
    }
    .alert("Nazwa rozmowy", isPresented: $renaming) {
      TextField("Nazwa", text: $newTitle)
      Button("Zapisz") { Task { await model.rename(newTitle, data: data) } }
      Button("Anuluj", role: .cancel) {}
    }
    .sheet(isPresented: $consent) {
      AgentConsentView(status: data.assistant) {
        AgentConsent.give(server: data.server)
        consent = false
        Task { await submit() }
      }
    }
    .task {
      model.onChange = { [data] in data.assistantChanged($0) }
      await model.load(data)
    }
    .onChange(of: scenePhase) { _, phase in
      if phase == .active { Task { await model.load(data) } }
      if phase == .background { model.stopStream() }
    }
    .onDisappear { model.stopStream() }
    .onChange(of: model.announcement) { _, message in
      if let message, voiceOver { AccessibilityNotification.Announcement(message).post() }
    }
    .sensoryFeedback(.warning, trigger: model.pendingConfirmation?.callId) { _, new in new != nil }
    .sensoryFeedback(.success, trigger: model.run == nil) { old, new in !old && new }
  }

  private var stateText: String? {
    switch model.run?.status {
    case .queued?: "W kolejce…"
    case .running?: "Agent pracuje…"
    case .awaitingConfirmation?: "Czeka na Twoją decyzję"
    default: data.assistant?.readOnly == true ? "Tylko odczyt" : nil
    }
  }

  private var stateColor: Color { model.run?.status == .awaitingConfirmation ? APColor.amber : APColor.agent }

  // MARK: Kompozytor

  private var composer: some View {
    HStack(alignment: .bottom, spacing: 8) {
      TextField(placeholder, text: $text, axis: .vertical)
        .lineLimit(1...6)
        .focused($focused)
        .padding(.horizontal, 14)
        .padding(.vertical, 11)
        .background(APColor.soft, in: .rect(cornerRadius: 22))
        .disabled(!model.canSend && !model.isWorking)
        .onSubmit { Task { await submit() } }
        .accessibilityLabel("Wiadomość do agenta")
      if model.isWorking {
        Button {
          Task { await model.cancel(data: data) }
        } label: {
          Image(systemName: "stop.fill")
            .font(.body.weight(.bold))
            .frame(width: 44, height: 44)
            .foregroundStyle(APColor.onAccent)
            .background(APColor.ink, in: .circle)
        }
        .accessibilityLabel("Zatrzymaj agenta")
      } else {
        Button {
          Task { await submit() }
        } label: {
          Image(systemName: "arrow.up")
            .font(.body.weight(.bold))
            .frame(width: 44, height: 44)
            .foregroundStyle(APColor.onAccent)
            .background(canSubmit ? APColor.blue : APColor.line, in: .circle)
        }
        .disabled(!canSubmit)
        .keyboardShortcut(.return, modifiers: .command)
        .accessibilityLabel("Wyślij")
      }
    }
    .padding(.horizontal, 12)
    .padding(.top, 8)
    .padding(.bottom, 8)
    .background(.bar)
  }

  private var placeholder: String {
    if model.isWorking { return "Agent pracuje: poczekaj albo zatrzymaj" }
    if model.run?.status == .awaitingConfirmation { return "Najpierw zdecyduj powyżej" }
    if let context { return "Zapytaj o \(context.key)…" }
    return "Napisz do agenta…"
  }

  private var canSubmit: Bool {
    model.canSend && !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
      && text.count <= AssistantLimits.message
  }

  private func submit() async {
    guard canSubmit else { return }
    guard AgentConsent.given(server: data.server) else {
      consent = true
      return
    }
    let sent = text
    text = ""
    // Odrzucona wiadomość wraca do pola (o ile nikt w nim w międzyczasie nie pisał).
    if await !model.send(sent, data: data), text.isEmpty { text = sent }
  }

  private func decide(_ approve: Bool) {
    Task { await model.decide(approve, data: data) }
  }

  private func open(_ ref: AssistantObjectRef) {
    if let route = ref.route { router.open(route, compact: sizeClass == .compact) }
  }
}

/// Puste okno nowej rozmowy: co agent potrafi i gotowe pytania.
struct AgentWelcome: View {
  let context: AssistantContext?
  let name: String
  let pick: (String) -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 14) {
      HStack(spacing: 10) {
        Avatar(agentNamed: name, size: 36)
        VStack(alignment: .leading, spacing: 2) {
          Text(name).font(.headline)
          Text("Działa w Twoim imieniu i z Twoimi uprawnieniami.").font(.footnote).foregroundStyle(APColor.sub)
        }
      }
      if let context {
        Label {
          Text("Rozmowa o \(context.type.label.lowercased()) \(context.key)")
        } icon: {
          Icon(context.type.icon, size: 14)
        }
        .font(.subheadline.weight(.semibold))
        .foregroundStyle(APColor.agent)
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .background(APColor.agentbg, in: .capsule)
      }
      ForEach(prompts, id: \.self) { prompt in
        Button {
          pick(prompt)
        } label: {
          Text(prompt)
            .font(.subheadline)
            .multilineTextAlignment(.leading)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(12)
            .background(APColor.soft, in: .rect(cornerRadius: 12))
        }
        .buttonStyle(.plain)
      }
    }
    .padding(.top, 8)
  }

  private var prompts: [String] {
    if let context {
      switch context.type {
      case .task: return ["Podsumuj to zadanie i komentarze", "Rozbij to zadanie na podzadania", "Co blokuje to zadanie?"]
      case .project: return ["Podsumuj stan projektu", "Które zadania są po terminie?", "Co zmieniło się w tym tygodniu?"]
      default: return ["Podsumuj to w trzech punktach", "Jakie zadania z tego wynikają?"]
      }
    }
    return [
      "Które moje zadania są po terminie?", "Podsumuj, co zmieniło się dziś w moich projektach",
      "Załóż zadanie: przygotować notatkę z planowania",
    ]
  }
}

// MARK: Wiadomości i bloki

struct AgentMessageView: View {
  let message: AssistantMessage
  let run: AssistantRun?
  let deciding: Bool
  let onDecide: (Bool) -> Void
  let onOpen: (AssistantObjectRef) -> Void

  var body: some View {
    if message.role == .user {
      HStack {
        Spacer(minLength: 48)
        Text(message.text)
          .textSelection(.enabled)
          .padding(.horizontal, 14)
          .padding(.vertical, 10)
          .foregroundStyle(APColor.onAccent)
          .background(APColor.blue, in: UnevenRoundedRectangle(cornerRadii: .init(topLeading: 18, bottomLeading: 18, bottomTrailing: 4, topTrailing: 18)))
          .accessibilityLabel("Ty: \(message.text)")
      }
    } else {
      AgentReplyView(
        blocks: message.content, working: false, deciding: deciding,
        awaiting: run?.status == .awaitingConfirmation && run?.id == message.runId, onDecide: onDecide, onOpen: onOpen)
    }
  }
}

/// Odpowiedź agenta: awatar, kroki zgrupowane w kartę, tekst, potwierdzenia i błędy.
struct AgentReplyView: View {
  let blocks: [AssistantBlock]
  let working: Bool
  let deciding: Bool
  /// Przebieg tej odpowiedzi czeka na decyzję (przyciski aktywne).
  let awaiting: Bool
  let onDecide: (Bool) -> Void
  let onOpen: (AssistantObjectRef) -> Void
  @Environment(AppData.self) private var data

  var body: some View {
    HStack(alignment: .top, spacing: 10) {
      Avatar(agentNamed: data.assistant?.name ?? "Agent AI", size: 30)
      VStack(alignment: .leading, spacing: 10) {
        Text(data.assistant?.name ?? "Agent AI").font(.footnote.weight(.semibold)).foregroundStyle(APColor.agent)
        ForEach(Array(groups.enumerated()), id: \.offset) { _, group in
          switch group {
          case .steps(let steps): AgentStepsCard(steps: steps, onOpen: onOpen)
          case .text(let text): AgentTextView(text: text)
          case .confirm(let c):
            AgentConfirmCard(confirm: c, active: awaiting && c.status == .pending, deciding: deciding, onDecide: onDecide)
          case .error(let message):
            Label(message, systemImage: "exclamationmark.octagon").font(.subheadline).foregroundStyle(APColor.red)
          }
        }
        if working {
          AgentTyping()
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
  }

  enum Group {
    case steps([AssistantToolStep])
    case text(String)
    case confirm(AssistantConfirmation)
    case error(String)
  }

  /// Kolejne kroki w jednej karcie; tekst, potwierdzenia i błędy osobno.
  var groups: [Group] {
    var out: [Group] = []
    for block in blocks {
      switch block {
      case .tool(let step):
        if case .steps(let steps) = out.last {
          out[out.count - 1] = .steps(steps + [step])
        } else {
          out.append(.steps([step]))
        }
      case .text(let text): if !text.isEmpty { out.append(.text(text)) }
      case .confirm(let c): out.append(.confirm(c))
      case .error(let message): out.append(.error(message))
      case .unknown: break
      }
    }
    return out
  }
}

/// Kroki agenta: co czyta i co zmienia, z odnośnikiem do obiektu.
struct AgentStepsCard: View {
  let steps: [AssistantToolStep]
  let onOpen: (AssistantObjectRef) -> Void

  var body: some View {
    VStack(spacing: 0) {
      ForEach(Array(steps.enumerated()), id: \.offset) { i, step in
        HStack(alignment: .firstTextBaseline, spacing: 10) {
          icon(step).frame(width: 18)
          VStack(alignment: .leading, spacing: 2) {
            Text(step.label).font(.subheadline).foregroundStyle(step.status == .running ? APColor.sub : APColor.ink)
            if let summary = step.summary, !summary.isEmpty {
              Text(summary).font(.caption).foregroundStyle(APColor.sub).lineLimit(2)
            }
          }
          Spacer(minLength: 4)
          if let object = step.object, object.route != nil {
            Button(object.key) { onOpen(object) }
              .font(.caption.monospaced().weight(.semibold))
              .foregroundStyle(APColor.blue)
              .buttonStyle(.plain)
              .accessibilityLabel("Otwórz \(object.key) \(object.title)")
          }
          if step.write { Lozenge("zapis", tone: .agent) }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 9)
        .accessibilityElement(children: .combine)
        if i < steps.count - 1 { Divider().padding(.leading, 40) }
      }
    }
    .background(APColor.bg, in: .rect(cornerRadius: 12))
    .overlay(RoundedRectangle(cornerRadius: 12).stroke(APColor.line))
  }

  @ViewBuilder private func icon(_ step: AssistantToolStep) -> some View {
    switch step.status {
    case .running: ProgressView().controlSize(.small).tint(APColor.agent)
    case .ok: Image(systemName: step.write ? "pencil.circle.fill" : "checkmark.circle.fill").foregroundStyle(step.write ? APColor.agent : APColor.blue)
    case .error: Image(systemName: "exclamationmark.circle.fill").foregroundStyle(APColor.red)
    case .rejected: Image(systemName: "xmark.circle.fill").foregroundStyle(APColor.sub)
    case .needsConfirmation: Image(systemName: "hand.raised.circle.fill").foregroundStyle(APColor.amber)
    }
  }
}

/// Karta prośby o potwierdzenie: co agent chce zrobić i decyzja.
struct AgentConfirmCard: View {
  let confirm: AssistantConfirmation
  let active: Bool
  let deciding: Bool
  let onDecide: (Bool) -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      Label {
        Text(confirm.title).font(.subheadline.weight(.bold))
      } icon: {
        Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(APColor.amber)
      }
      if !confirm.detail.isEmpty {
        AgentTextView(text: confirm.detail).font(.subheadline)
      }
      switch confirm.status {
      case .pending where active:
        Text("Zmiana zapisze się jako Agent AI na Twoją prośbę.").font(.caption).foregroundStyle(APColor.sub)
        HStack(spacing: 8) {
          Button("Odrzuć") { onDecide(false) }
            .buttonStyle(.bordered)
            .frame(maxWidth: .infinity)
          Button(destructive ? "Usuń" : "Zatwierdź", role: destructive ? .destructive : nil) { onDecide(true) }
            .buttonStyle(.borderedProminent)
            .tint(destructive ? APColor.red : APColor.blue)
            // Jasne wypełnienie w ciemnym motywie: ciemny napis (`on-accent`) zamiast białego, kontrast AA.
            .foregroundStyle(APColor.onAccent)
            .frame(maxWidth: .infinity)
        }
        .controlSize(.large)
        .disabled(deciding)
      case .pending:
        Text("Czeka na decyzję").font(.caption.weight(.semibold)).foregroundStyle(APColor.amber)
      case .approved:
        Label("Zatwierdzone", systemImage: "checkmark").font(.caption.weight(.semibold)).foregroundStyle(APColor.green)
      case .rejected:
        Label("Odrzucone", systemImage: "xmark").font(.caption.weight(.semibold)).foregroundStyle(APColor.sub)
      }
    }
    .padding(14)
    .background(APColor.amberbg.opacity(0.5), in: .rect(cornerRadius: 14))
    .overlay(RoundedRectangle(cornerRadius: 14).stroke(APColor.amber.opacity(0.6), lineWidth: 1.5))
    .accessibilityElement(children: .contain)
    .accessibilityLabel("Prośba o potwierdzenie: \(confirm.title)")
  }

  private var destructive: Bool { confirm.tool.hasPrefix("delete") }
}

/// Tekst agenta: markdown z odnośnikami `#KLUCZ`, które otwierają obiekt w aplikacji.
struct AgentTextView: View {
  let text: String
  @Environment(Router.self) private var router
  @Environment(\.horizontalSizeClass) private var sizeClass

  var body: some View {
    MarkdownView(AgentText.decorate(text))
      .environment(\.inlineDecorator, InlineDecorator(apply: ChatBodyView.decorate))
      .environment(
        \.openURL,
        OpenURLAction { url in
          guard url.scheme == ChatText.refScheme else { return .systemAction }
          let key = String(url.absoluteString.dropFirst(ChatText.refScheme.count + 1))
          if let route = Route(objectType: ChatRefType(key: key).rawValue, key: key) {
            router.open(route, compact: sizeClass == .compact)
          }
          return .handled
        })
  }
}

/// Trzy kropki: agent jeszcze pisze.
struct AgentTyping: View {
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    HStack(spacing: 4) {
      ForEach(0..<3, id: \.self) { i in
        Circle().fill(APColor.agent.opacity(0.7)).frame(width: 6, height: 6)
          .phaseAnimator(reduceMotion ? [1.0] : [0.3, 1.0]) { content, phase in
            content.opacity(phase)
          } animation: { _ in .easeInOut(duration: 0.6).delay(Double(i) * 0.2) }
      }
    }
    .padding(.vertical, 4)
    .accessibilityLabel("Agent pracuje")
  }
}

// MARK: Zgoda

/// Zgoda przed pierwszą wiadomością: kto dostaje dane i co robi agent (wymóg App Store 5.1.2).
struct AgentConsentView: View {
  let status: AssistantStatus?
  let accept: () -> Void
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    ScrollView {
      VStack(spacing: 18) {
        Image(systemName: "sparkles")
          .font(.system(size: 30))
          .foregroundStyle(APColor.agent)
          .frame(width: 64, height: 64)
          .background(APColor.agentbg, in: .circle)
          .padding(.top, 24)
          .accessibilityHidden(true)
        Text("\(status?.name ?? "Agent AI") pracuje w Twoim imieniu")
          .font(.title2.bold())
          .multilineTextAlignment(.center)
        Text("Może szukać, podsumowywać, tworzyć i zmieniać to, do czego masz dostęp. Każda jego zmiana jest widoczna jako „\(status?.name ?? "Agent AI") na Twoją prośbę”.")
          .multilineTextAlignment(.center)
          .foregroundStyle(APColor.sub)
        VStack(alignment: .leading, spacing: 14) {
          point("arrow.right.circle", provider)
          point("lock", "Usuwanie, posty na Tablicy i większe zmiany zawsze najpierw potwierdzasz Ty.")
          point("trash", "Rozmowy możesz w każdej chwili usunąć z listy.")
        }
        .padding(16)
        .background(APColor.soft, in: .rect(cornerRadius: 12))
      }
      .padding(.horizontal, 24)
    }
    .safeAreaInset(edge: .bottom) {
      VStack(spacing: 6) {
        Button(action: accept) {
          Text("Zgadzam się, zaczynajmy").frame(maxWidth: .infinity)
        }
        .buttonStyle(.borderedProminent)
        .tint(APColor.agent)
        .controlSize(.large)
        Button("Nie teraz") { dismiss() }
          .controlSize(.large)
      }
      .padding(.horizontal, 24)
      .padding(.bottom, 8)
      .background(.bar)
    }
    .presentationDetents([.large])
    .interactiveDismissDisabled(false)
  }

  private var provider: String {
    guard let status else { return "Twoje wiadomości trafiają do modelu AI wybranego przez administratora." }
    if status.provider.isExternal {
      return "Twoje wiadomości i dane potrzebne do odpowiedzi trafiają do dostawcy modelu: \(status.provider.label) · \(status.provider.hint), wybranego przez administratora."
    }
    return "Twoje wiadomości i dane potrzebne do odpowiedzi trafiają do modelu AI na serwerze wskazanym przez administratora."
  }

  private func point(_ icon: String, _ text: String) -> some View {
    HStack(alignment: .top, spacing: 12) {
      Image(systemName: icon).foregroundStyle(APColor.agent).frame(width: 22).accessibilityHidden(true)
      Text(text).font(.subheadline).frame(maxWidth: .infinity, alignment: .leading)
    }
  }
}

// MARK: Pomocnicze

enum AgentTime {
  /// Godzina dziś, dzień tygodnia w tym tygodniu, inaczej data.
  static func short(_ date: Date, now: Date = Date(), calendar: Calendar = .current) -> String {
    let locale = Locale(identifier: "pl_PL")
    if calendar.isDate(date, inSameDayAs: now) {
      return date.formatted(Date.FormatStyle(date: .omitted, time: .shortened).locale(locale))
    }
    if let days = calendar.dateComponents([.day], from: date, to: now).day, days < 6 {
      return date.formatted(Date.FormatStyle().weekday(.abbreviated).locale(locale))
    }
    return date.formatted(Date.FormatStyle().day().month(.abbreviated).locale(locale))
  }
}

/// „Zapytaj agenta” w menu obiektu: nowa rozmowa z kontekstem (tylko gdy agent jest dostępny).
struct AskAgentButton: View {
  let type: ChatRefType
  let key: String
  @Environment(AppData.self) private var data
  @Environment(Router.self) private var router
  @Environment(\.horizontalSizeClass) private var sizeClass

  var body: some View {
    if data.assistantAvailable {
      Button("Zapytaj agenta", systemImage: "sparkles") {
        router.taskSheet = nil
        router.open(.agentNew(AssistantContext(type: type, key: key)), compact: sizeClass == .compact)
      }
    }
  }
}

// MARK: Dyskusja projektu i wzmianki

/// Komentarze projektu (`/projects/{key}/comments`) z podpowiedziami `@`. Wzmianka agenta: odpowiedź
/// przychodzi jako komentarz, więc lista dociąga nowe komentarze, aż agent odpowie (najwyżej 2 minuty).
struct ProjectDiscussion: View {
  let key: String
  @Environment(AppData.self) private var data
  @State private var comments: [Comment] = []
  @State private var loaded = false
  @State private var draft = ""
  @State private var sending = false
  @State private var suggestions: [Principal] = []
  @State private var waitingForAgent = false
  @FocusState private var focused: Bool

  var body: some View {
    List {
      if loaded, comments.isEmpty {
        ContentUnavailableView(
          "Brak dyskusji", systemImage: "bubble.left.and.bubble.right",
          description: Text(
            data.assistantAvailable && data.assistant?.mentionsEnabled == true
              ? "Napisz pierwszy komentarz. @\(data.assistant?.name ?? "Agent AI") odpowie tutaj, gdy go wspomnisz."
              : "Napisz pierwszy komentarz do projektu."))
        .listRowSeparator(.hidden)
      }
      ForEach(comments) { comment in
        CommentRow(comment: comment, today: data.today)
          .listRowBackground(comment.author?.kind == .agent ? APColor.agentbg.opacity(0.5) : nil)
          .swipeActions {
            if comment.author?.id == data.me?.id {
              Button("Usuń", systemImage: "trash", role: .destructive) { Task { await delete(comment) } }
            }
          }
      }
      if waitingForAgent {
        HStack(spacing: 8) {
          AgentTyping()
          Text("\(data.assistant?.name ?? "Agent AI") odpowiada…").font(.footnote).foregroundStyle(APColor.sub)
        }
      }
    }
    .listStyle(.plain)
    .refreshable { await load() }
    .safeAreaInset(edge: .bottom) {
      if data.canWrite { composer }
    }
    .task { await load() }
    .task(id: mentionQuery) { await suggest() }
  }

  private var composer: some View {
    VStack(alignment: .leading, spacing: 8) {
      if !suggestions.isEmpty {
        MentionSuggestions(people: suggestions) { insert($0) }
      }
      HStack(alignment: .bottom, spacing: 8) {
        TextField("Komentarz… @ wspomina osobę lub agenta", text: $draft, axis: .vertical)
          .lineLimit(1...5)
          .focused($focused)
          .padding(.horizontal, 14)
          .padding(.vertical, 10)
          .apGlass(in: .rect(cornerRadius: 20))
        Button("Wyślij", systemImage: "arrow.up") { Task { await send() } }
          .labelStyle(.iconOnly)
          .buttonStyle(.glassProminent)
          .disabled(draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || sending)
          .keyboardShortcut(.return, modifiers: .command)
      }
    }
    .padding(12)
  }

  private var mentionQuery: String? { MentionQuery.current(in: draft) }

  private func suggest() async {
    guard let query = mentionQuery, let client = data.client else {
      suggestions = []
      return
    }
    try? await Task.sleep(for: .milliseconds(150))
    guard !Task.isCancelled else { return }
    suggestions = (try? await client.searchPrincipals(query, limit: 8)) ?? []
  }

  private func insert(_ person: Principal) {
    draft = MentionQuery.insert(person, into: draft)
    suggestions = []
  }

  private func load() async {
    comments = (try? await data.client?.comments(.project, key: key)) ?? comments
    loaded = true
  }

  private func send() async {
    let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !text.isEmpty, let client = data.client else { return }
    sending = true
    defer { sending = false }
    do {
      comments.append(try await client.addComment(.project, key: key, body: text))
      draft = ""
      focused = false
      if let name = data.assistant?.name, data.assistant?.mentionsEnabled == true, text.contains("@\(name)") {
        await waitForAgent()
      }
    } catch {
      data.banner = TaskEditor.message(error)
    }
  }

  /// Dociąga komentarze, aż pojawi się nowy od agenta.
  private func waitForAgent() async {
    let before = Set(comments.map(\.id))
    waitingForAgent = true
    defer { waitingForAgent = false }
    for _ in 0..<40 {
      try? await Task.sleep(for: .seconds(3))
      guard !Task.isCancelled else { return }
      await load()
      if comments.contains(where: { !before.contains($0.id) && $0.author?.kind == .agent }) { return }
    }
  }

  private func delete(_ comment: Comment) async {
    do {
      try await data.client?.deleteComment(comment.id)
      comments.removeAll { $0.id == comment.id }
    } catch {
      data.banner = TaskEditor.message(error)
    }
  }
}

/// Podpowiedzi `@` nad polem: osoby i agenci (Agent AI z fioletowym awatarem).
struct MentionSuggestions: View {
  let people: [Principal]
  let pick: (Principal) -> Void

  var body: some View {
    ScrollView(.horizontal, showsIndicators: false) {
      HStack(spacing: 6) {
        ForEach(people) { person in
          Button {
            pick(person)
          } label: {
            HStack(spacing: 4) {
              ChatAvatar(principal: person, size: 18)
              Text(person.name).font(.caption)
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 4)
          }
          .buttonStyle(.glass)
        }
      }
    }
  }
}

/// Fraza po ostatnim `@` na końcu szkicu i wstawienie wybranej osoby.
enum MentionQuery {
  static func current(in draft: String) -> String? {
    guard let at = draft.lastIndex(of: "@") else { return nil }
    if at > draft.startIndex, !draft[draft.index(before: at)].isWhitespace { return nil }
    let rest = draft[draft.index(after: at)...]
    guard rest.count <= 30, !rest.contains("\n") else { return nil }
    return String(rest)
  }

  static func insert(_ person: Principal, into draft: String) -> String {
    guard let at = draft.lastIndex(of: "@") else { return draft }
    return String(draft[..<at]) + "@\(person.name) "
  }
}

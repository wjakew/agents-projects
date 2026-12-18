public import SwiftUI
public import WidgetKit
import AppIntents
import APCore
import APDesign
import APWidgetData

/// Widget „Czeka na Ciebie”: propozycje agentów, wzmianki i przypisania do przeczytania.
public struct InboxWidget: Widget {
  public init() {}

  public var body: some WidgetConfiguration {
    AppIntentConfiguration(kind: WidgetKind.inbox, intent: InboxWidgetIntent.self, provider: SnapshotProvider<InboxWidgetIntent>()) { entry in
      InboxWidgetView(entry: entry)
    }
    .configurationDisplayName("Czeka na Ciebie")
    .description("Propozycje agentów, wzmianki i przypisania, które czekają na Ciebie.")
    .supportedFamilies([
      .systemSmall, .systemMedium, .systemLarge, .systemExtraLarge, .accessoryCircular, .accessoryRectangular, .accessoryInline,
    ])
  }
}

public struct InboxWidgetView: View {
  let entry: SnapshotEntry
  let family: WidgetFamily?
  @Environment(\.widgetFamily) private var environmentFamily
  @Environment(\.dynamicTypeSize) private var typeSize

  public init(entry: SnapshotEntry, family: WidgetFamily? = nil) {
    self.entry = entry
    self.family = family
  }

  public var body: some View {
    Group {
      if let snapshot = entry.snapshot.map(filtered) {
        switch family ?? environmentFamily {
        case .systemSmall: small(snapshot)
        case .systemLarge: list(snapshot, rows: 5, header: count(snapshot.unread, ("nieprzeczytane", "nieprzeczytane", "nieprzeczytanych")), actions: true)
        case .systemExtraLarge: columns(snapshot)
        case .accessoryCircular: InboxCircular(value: proposalsOnly ? snapshot.pendingProposals : snapshot.unread, proposals: proposalsOnly)
        case .accessoryRectangular: InboxRectangular(snapshot: snapshot, proposalsOnly: proposalsOnly)
        case .accessoryInline: InboxInline(snapshot: snapshot, proposalsOnly: proposalsOnly)
        default: list(snapshot, rows: 2, header: snapshot.unread > 0 ? "\(snapshot.unread)" : nil)
        }
      } else {
        SignedOutView(icon: .bell, title: "Czeka na Ciebie")
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .widgetURL(WidgetLink.url(path: (entry.snapshot?.pendingProposals ?? 0) > 0 ? Route.proposals.webPath : Route.myDay.webPath))
    .widgetBackground()
  }

  private func stale(_ s: WidgetSnapshot) -> Date? { s.isStale(at: entry.date) ? s.generatedAt : nil }

  private var title: String { entry.preset.map { $0.isStandard ? "Czeka na Ciebie" : $0.title } ?? "Czeka na Ciebie" }
  private var kinds: [WidgetInboxItem.Kind] { entry.preset?.inboxKinds ?? WidgetInboxItem.Kind.allCases }
  /// Tylko propozycje: liczba do decyzji zamiast nieprzeczytanych powiadomień.
  private var proposalsOnly: Bool { kinds == [.proposal] }

  /// Skrzynka z rodzajami wybranymi w konfiguracji.
  private func filtered(_ s: WidgetSnapshot) -> WidgetSnapshot {
    var out = s
    out.inbox = s.inbox.filter { kinds.contains($0.kind) }
    if !kinds.contains(.proposal) { out.pendingProposals = 0 }
    return out
  }

  /// iPad: propozycje agentów i powiadomienia w dwóch kolumnach, z przyciskami.
  private func columns(_ s: WidgetSnapshot) -> some View {
    let proposals = s.inbox.filter { $0.kind == .proposal }
    let other = s.inbox.filter { $0.kind != .proposal }
    return VStack(alignment: .leading, spacing: 6) {
      WidgetHeader(
        icon: .bell, title: title, trailing: count(s.unread, ("nieprzeczytane", "nieprzeczytane", "nieprzeczytanych")),
        staleSince: stale(s))
      if s.inbox.isEmpty {
        WidgetMessage(
          title: "Wszystko przeczytane", detail: "Nowe propozycje agentów i wzmianki pojawią się tutaj.",
          icon: .checkCircle, color: APColor.green)
      } else {
        let both = kinds.contains(.proposal) && kinds != [.proposal]
        GeometryReader { geo in
          let width = both ? (geo.size.width - 16) / 2 : geo.size.width
          HStack(alignment: .top, spacing: 16) {
            if kinds.contains(.proposal) {
              column("Propozycje agentów", proposals, empty: "Nic do decyzji.", s).frame(width: width)
            }
            if kinds != [.proposal] {
              column("Wzmianki i przypisania", other, empty: "Brak nowych powiadomień.", s).frame(width: width)
            }
          }
        }
      }
    }
  }

  private func column(_ heading: String, _ items: [WidgetInboxItem], empty: String, _ s: WidgetSnapshot) -> some View {
    VStack(alignment: .leading, spacing: 0) {
      Text(heading).wfont(10, .bold).foregroundStyle(APColor.sub).padding(.bottom, 2)
        .accessibilityAddTraits(.isHeader)
      if items.isEmpty {
        Text(empty).wfont(11).foregroundStyle(APColor.sub).padding(.top, 4)
      }
      ForEach(Array(items.prefix(rowLimit(4, typeSize)).enumerated()), id: \.element.id) { i, item in
        if i > 0 { Divider().overlay(APColor.line) }
        InboxRow(item: item, hide: s.hideContent, showsTime: true, actions: true).padding(.vertical, 5)
      }
      Spacer(minLength: 0)
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  private func small(_ s: WidgetSnapshot) -> some View {
    VStack(alignment: .leading, spacing: 2) {
      WidgetHeader(icon: .bell, title: title, staleSince: stale(s))
        .padding(.bottom, 4)
      if proposalsOnly {
        BigCount(value: s.pendingProposals, caption: "do decyzji", color: APColor.agent)
      } else {
        BigCount(value: s.unread, caption: word(s.unread, ("nieprzeczytane", "nieprzeczytane", "nieprzeczytanych")))
      }
      Spacer(minLength: 4)
      if s.pendingProposals > 0 && !proposalsOnly {
        DotLine(text: count(s.pendingProposals, ("propozycja", "propozycje", "propozycji")), color: APColor.agent)
      }
      if s.mentionCount > 0 {
        DotLine(text: count(s.mentionCount, ("wzmianka", "wzmianki", "wzmianek")), color: APColor.blue)
      }
    }
  }

  private func list(_ s: WidgetSnapshot, rows: Int, header: String?, actions: Bool = false) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      WidgetHeader(icon: .bell, title: title, trailing: header, staleSince: stale(s))
      if s.inbox.isEmpty {
        WidgetMessage(
          title: "Wszystko przeczytane", detail: "Nowe propozycje agentów i wzmianki pojawią się tutaj.",
          icon: .checkCircle, color: APColor.green)
      } else {
        VStack(alignment: .leading, spacing: 0) {
          ForEach(Array(s.inbox.prefix(rowLimit(rows, typeSize)).enumerated()), id: \.element.id) { i, item in
            if i > 0 { Divider().overlay(APColor.line) }
            InboxRow(item: item, hide: s.hideContent, showsTime: rows > 2, actions: actions).padding(.vertical, 5)
          }
        }
        Spacer(minLength: 0)
      }
    }
  }
}

/// Pozycja skrzynki: znacznik rodzaju, kto i gdzie, a pod spodem treść.
struct InboxRow: View {
  let item: WidgetInboxItem
  let hide: Bool
  let showsTime: Bool
  /// Duży widget: Zaakceptuj i Odrzuć przy propozycji, Przeczytane przy powiadomieniu (jak w push).
  var actions = false

  var body: some View {
    HStack(alignment: .center, spacing: 8) {
      link
      if actions { buttons }
    }
  }

  @ViewBuilder private var buttons: some View {
    if item.kind == .proposal {
      HStack(spacing: 6) {
        ActionButton(
          intent: DecideProposalIntent(proposalID: item.serverID, accept: false), symbol: "xmark", color: APColor.sub,
          label: "Odrzuć propozycję")
        ActionButton(
          intent: DecideProposalIntent(proposalID: item.serverID, accept: true), symbol: "checkmark", color: APColor.green,
          label: "Zaakceptuj propozycję")
      }
    } else {
      ActionButton(
        intent: MarkReadIntent(notificationID: item.serverID), symbol: "envelope.open", color: APColor.blue,
        label: "Oznacz jako przeczytane")
    }
  }

  private var link: some View {
    Link(destination: WidgetLink.url(path: item.path)) {
      VStack(alignment: .leading, spacing: 3) {
        HStack(spacing: 5) {
          WidgetLozenge(item.kind.label, tone: item.kind.tone).scaleEffect(0.9, anchor: .leading)
          Text([item.who, item.context].compactMap { $0 }.joined(separator: " · "))
            .wfont(10.5)
            .foregroundStyle(APColor.sub)
            .lineLimit(1)
          Spacer(minLength: 0)
          if showsTime {
            Text(item.at, format: .dateTime.hour().minute())
              .wfont(10)
              .foregroundStyle(APColor.sub)
          }
        }
        Text(item.text)
          .wfont(12.5, .medium)
          .foregroundStyle(APColor.ink)
          .lineLimit(1)
          .privacySensitive(hide)
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
    .accessibilityElement(children: .combine)
  }
}

/// Okrągły przycisk działania w wierszu skrzynki.
struct ActionButton<I: AppIntent>: View {
  let intent: I
  let symbol: String
  let color: Color
  let label: String
  @Environment(\.widgetRenderingMode) private var mode
  @Environment(\.widgetForceTinted) private var force

  var body: some View {
    let tinted = Tint.isTinted(mode, force: force)
    Button(intent: intent) {
      Image(systemName: symbol)
        .wfont(11, .bold)
        .foregroundStyle(color)
        .frame(width: 26, height: 26)
        .background(tinted ? .clear : APColor.soft, in: .circle)
        .overlay { if tinted { Circle().stroke(lineWidth: 1) } }
        .widgetAccentable()
    }
    .buttonStyle(.plain)
    .accessibilityLabel(label)
  }
}

// MARK: Ekran blokady (W3)

struct InboxInline: View {
  let snapshot: WidgetSnapshot
  let proposalsOnly: Bool

  var body: some View {
    var parts: [String] = []
    if !proposalsOnly { parts.append("\(snapshot.unread) nowe") }
    if snapshot.pendingProposals > 0 || proposalsOnly { parts.append("\(snapshot.pendingProposals) do decyzji") }
    return Label { Text(parts.joined(separator: " · ")) } icon: { Image(systemName: "bell") }
  }
}

struct InboxCircular: View {
  let value: Int
  let proposals: Bool

  var body: some View {
    ZStack {
      AccessoryWidgetBackground()
      VStack(spacing: 0) {
        Image(systemName: proposals ? "sparkles" : "bell.fill").font(.system(size: 11, weight: .semibold))
        Text(value, format: .number).font(.system(size: 22, weight: .bold)).monospacedDigit().widgetAccentable()
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(proposals ? "\(value) do decyzji" : count(value, ("nieprzeczytane", "nieprzeczytane", "nieprzeczytanych")))
  }
}

/// Liczby i najnowsza pozycja; jej treść jest prywatna (ukryta na zablokowanym telefonie, gdy tak ustawiono).
struct InboxRectangular: View {
  let snapshot: WidgetSnapshot
  let proposalsOnly: Bool

  var body: some View {
    VStack(alignment: .leading, spacing: 1) {
      HStack(spacing: 4) {
        Image(systemName: "bell.fill").font(.system(size: 11, weight: .semibold))
        Text(proposalsOnly ? "\(snapshot.pendingProposals) do decyzji" : count(snapshot.unread, ("nieprzeczytane", "nieprzeczytane", "nieprzeczytanych")))
          .font(.system(size: 13, weight: .bold)).widgetAccentable().lineLimit(1)
      }
      if let item = snapshot.inbox.first {
        Text("\(item.kind.label) · \(item.who)").font(.system(size: 11)).foregroundStyle(.secondary).lineLimit(1)
        Text(item.text).font(.system(size: 13)).lineLimit(1).privacySensitive(snapshot.hideContent)
      } else {
        Text("Wszystko przeczytane").font(.system(size: 13))
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .accessibilityElement(children: .combine)
  }
}

public import SwiftUI
public import WidgetKit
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
    .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
  }
}

public struct InboxWidgetView: View {
  let entry: SnapshotEntry
  let family: WidgetFamily?
  @Environment(\.widgetFamily) private var environmentFamily

  public init(entry: SnapshotEntry, family: WidgetFamily? = nil) {
    self.entry = entry
    self.family = family
  }

  public var body: some View {
    Group {
      if let snapshot = entry.snapshot.map(filtered) {
        switch family ?? environmentFamily {
        case .systemSmall: small(snapshot)
        case .systemLarge: list(snapshot, rows: 5, header: count(snapshot.unread, ("nieprzeczytane", "nieprzeczytane", "nieprzeczytanych")))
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

  private func list(_ s: WidgetSnapshot, rows: Int, header: String?) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      WidgetHeader(icon: .bell, title: title, trailing: header, staleSince: stale(s))
      if s.inbox.isEmpty {
        WidgetMessage(
          title: "Wszystko przeczytane", detail: "Nowe propozycje agentów i wzmianki pojawią się tutaj.",
          icon: .checkCircle, color: APColor.green)
      } else {
        VStack(alignment: .leading, spacing: 0) {
          ForEach(Array(s.inbox.prefix(rows).enumerated()), id: \.element.id) { i, item in
            if i > 0 { Divider().overlay(APColor.line) }
            InboxRow(item: item, hide: s.hideContent, showsTime: rows > 2).padding(.vertical, 5)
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

  var body: some View {
    Link(destination: WidgetLink.url(path: item.path)) {
      VStack(alignment: .leading, spacing: 3) {
        HStack(spacing: 5) {
          Lozenge(item.kind.label, tone: item.kind.tone).scaleEffect(0.9, anchor: .leading)
          Text([item.who, item.context].compactMap { $0 }.joined(separator: " · "))
            .font(.system(size: 10.5))
            .foregroundStyle(APColor.sub)
            .lineLimit(1)
          Spacer(minLength: 0)
          if showsTime {
            Text(item.at, format: .dateTime.hour().minute())
              .font(.system(size: 10))
              .foregroundStyle(APColor.sub)
          }
        }
        Text(item.text)
          .font(.system(size: 12.5, weight: .medium))
          .foregroundStyle(APColor.ink)
          .lineLimit(1)
          .privacySensitive(hide)
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
    .accessibilityElement(children: .combine)
  }
}

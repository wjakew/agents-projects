import APCore
import APDesign
import SwiftUI

/// Czat: Tablica na górze i kanały z licznikami nieprzeczytanych i wzmianek. Lista działa tylko z siecią
/// i odświeża się po każdym zdarzeniu czatu ze strumienia.
struct ChatListView: View {
  @Environment(AppData.self) private var data
  @Environment(Router.self) private var router
  @Environment(\.horizontalSizeClass) private var sizeClass
  @FocusState private var searchFocused: Bool
  @State private var channels: [ChatChannel] = []
  @State private var loaded = false
  @State private var error: String?
  @State private var query = ""
  @State private var filter = Filter.all
  @State private var creating = false

  enum Filter: String, CaseIterable, Identifiable {
    case all, unread, mentions
    var id: String { rawValue }
    var title: String {
      switch self {
      case .all: "Wszystkie"
      case .unread: "Nieprzeczytane"
      case .mentions: "@ Wzmianki"
      }
    }
  }

  var body: some View {
    List {
      Section {
        filterChips
          .listRowBackground(Color.clear)
          .listRowInsets(EdgeInsets(top: 4, leading: 0, bottom: 4, trailing: 0))
      }
      if let error, channels.isEmpty {
        ContentUnavailableView("Brak połączenia", systemImage: "wifi.slash", description: Text(error))
          .listRowBackground(Color.clear)
      }
      if let wall, matches(wall) {
        Section {
          NavigationLink(value: Route.chatChannel(wall.slug)) { WallCardRow(channel: wall) }
            .splitSelected(.chatChannel(wall.slug))
        }
      }
      Section("Kanały") {
        ForEach(list) { channel in
          NavigationLink(value: Route.chatChannel(channel.slug)) { ChannelRow(channel: channel) }
            .splitSelected(.chatChannel(channel.slug))
        }
        if loaded, list.isEmpty, error == nil {
          Text(emptyText).font(.subheadline).foregroundStyle(APColor.sub)
        }
      }
    }
    .listStyle(.insetGrouped)
    .navigationTitle(sizeClass == .compact ? "Czat" : "Czat i Tablica")
    .navigationBarTitleDisplayMode(sizeClass == .compact ? .inline : .large)
    .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Szukaj kanałów")
    .searchFocused($searchFocused)
    .onChange(of: router.filterRequest) { if router.tab == .chat { searchFocused = true } }
    .toolbar {
      if data.canWrite {
        ToolbarItem(placement: .primaryAction) {
          Button("Nowy kanał", systemImage: "plus.bubble") { creating = true }
        }
      }
    }
    .overlay { if !loaded && error == nil { ProgressView() } }
    .refreshable { await load() }
    .task(id: "\(data.chatRevision)|\(router.refreshRequest)") {
      if loaded { try? await Task.sleep(for: .milliseconds(400)) }
      guard !Task.isCancelled else { return }
      await load()
    }
    .sheet(isPresented: $creating) {
      ChatNewChannelSheet { channel in
        Task { await load() }
        router.open(.chatChannel(channel.slug), compact: sizeClass == .compact)
      }
    }
  }

  private var wall: ChatChannel? { channels.first(where: \.isWall) }

  private var list: [ChatChannel] {
    channels.filter { !$0.isWall && !$0.archived && matches($0) }
  }

  private func matches(_ c: ChatChannel) -> Bool {
    let q = query.trimmingCharacters(in: .whitespaces).lowercased()
    if !q.isEmpty, !c.name.lowercased().contains(q), !c.slug.contains(q) { return false }
    switch filter {
    case .all: return true
    case .unread: return c.unread > 0
    case .mentions: return c.mentions > 0
    }
  }

  private var emptyText: String {
    if !query.isEmpty { return "Brak kanałów o tej nazwie." }
    switch filter {
    case .all: return "Brak kanałów."
    case .unread: return "Wszystko przeczytane."
    case .mentions: return "Nikt Cię nie wspomniał."
    }
  }

  private var filterChips: some View {
    ScrollView(.horizontal, showsIndicators: false) {
      HStack(spacing: 8) {
        ForEach(Filter.allCases) { f in
          Button {
            filter = f
          } label: {
            Text(f.title).font(.subheadline.weight(.medium)).padding(.horizontal, 4).frame(minHeight: 30)
          }
          .buttonStyle(filter == f ? AnyPrimitiveButtonStyle(.glassProminent) : AnyPrimitiveButtonStyle(.glass))
          .accessibilityAddTraits(filter == f ? .isSelected : [])
        }
      }
      .padding(.horizontal, 4)
    }
  }

  private func load() async {
    guard let client = data.client else {
      loaded = true
      return
    }
    do {
      channels = try await client.chatChannels()
      error = nil
    } catch where error.isCancellation {
      return
    } catch {
      self.error = TaskEditor.message(error)
    }
    loaded = true
  }
}

/// Styl przycisku wybrany w czasie działania (zaznaczony chip filtra).
struct AnyPrimitiveButtonStyle: PrimitiveButtonStyle {
  private let make: (Configuration) -> AnyView

  init(_ style: some PrimitiveButtonStyle) {
    make = { AnyView(style.makeBody(configuration: $0)) }
  }

  func makeBody(configuration: Configuration) -> some View { make(configuration) }
}

/// Karta Tablicy nad kanałami.
private struct WallCardRow: View {
  let channel: ChatChannel

  var body: some View {
    HStack(spacing: 12) {
      Image(systemName: "megaphone")
        .font(.title3)
        .foregroundStyle(APColor.blue)
        .frame(width: 40, height: 40)
        .background(APColor.bluebg, in: .rect(cornerRadius: 8))
      VStack(alignment: .leading, spacing: 2) {
        Text("Tablica").font(.body.weight(channel.unread > 0 ? .bold : .semibold)).foregroundStyle(APColor.ink)
        Text(channel.topic.isEmpty ? "Ogłoszenia i posty dla wszystkich: ludzi i agentów." : channel.topic)
          .font(.subheadline).foregroundStyle(APColor.sub).lineLimit(2)
      }
      Spacer(minLength: 0)
      UnreadBadges(channel: channel)
    }
    .padding(.vertical, 4)
    .accessibilityElement(children: .combine)
    .accessibilityValue(UnreadBadges.text(channel))
  }
}

/// Wiersz kanału: kafelek #, nazwa (pogrubiona przy nieprzeczytanych), czas i liczniki.
private struct ChannelRow: View {
  let channel: ChatChannel

  var body: some View {
    HStack(spacing: 12) {
      Image(systemName: "number")
        .font(.body.weight(.semibold))
        .foregroundStyle(APColor.sub)
        .frame(width: 36, height: 36)
        .background(APColor.soft, in: .rect(cornerRadius: 8))
        .accessibilityHidden(true)
      VStack(alignment: .leading, spacing: 2) {
        Text(channel.name)
          .font(.body.weight(channel.unread > 0 ? .bold : .regular))
          .foregroundStyle(APColor.ink)
          .lineLimit(1)
        if !channel.topic.isEmpty {
          Text(channel.topic).font(.caption).foregroundStyle(APColor.sub).lineLimit(1)
        }
      }
      Spacer(minLength: 0)
      VStack(alignment: .trailing, spacing: 4) {
        if let last = channel.lastMessageAt {
          Text(ChatText.listTime(last)).font(.caption).foregroundStyle(channel.unread > 0 ? APColor.blue : APColor.sub)
        }
        UnreadBadges(channel: channel)
      }
    }
    .padding(.vertical, 2)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("Kanał \(channel.name)")
    .accessibilityValue(
      [UnreadBadges.text(channel), channel.lastMessageAt.map { "ostatnia wiadomość \(ChatText.listTime($0))" } ?? ""]
        .filter { !$0.isEmpty }.joined(separator: ", "))
  }
}

private struct UnreadBadges: View {
  let channel: ChatChannel

  var body: some View {
    HStack(spacing: 4) {
      if channel.mentions > 0 {
        Text("@").font(.caption.weight(.bold)).foregroundStyle(APColor.onAccent)
          .frame(minWidth: 20, minHeight: 20)
          .background(APColor.red, in: .circle)
      }
      if channel.unread > 0 {
        Text("\(channel.unread)").font(.caption.weight(.bold)).monospacedDigit().foregroundStyle(APColor.onAccent)
          .padding(.horizontal, 6)
          .frame(minWidth: 20, minHeight: 20)
          .background(APColor.blue, in: .capsule)
      }
    }
    .accessibilityHidden(true)
  }

  static func text(_ c: ChatChannel) -> String {
    var parts: [String] = []
    if c.unread > 0 { parts.append(APCore.Text.plural(c.unread, ("nieprzeczytana", "nieprzeczytane", "nieprzeczytanych"))) }
    if c.mentions > 0 { parts.append(APCore.Text.plural(c.mentions, ("wzmianka", "wzmianki", "wzmianek"))) }
    return parts.joined(separator: ", ")
  }
}

#if DEBUG
  import APCore
  import Foundation

  /// Czat i Tablica w trybie pokazowym: kanały, wiadomości, wątki, reakcje, przypięcia i nieprzeczytane
  /// w pamięci (kształty jak `ChatChannelDto` i `ChatMessageDto`). Dostęp tylko z `DemoServer` pod jego blokadą.
  final class DemoChat {
    /// Obiekt dla odnośnika `#KLUCZ`: tytuł, status zadania i projekt.
    typealias Lookup = (String) -> (title: String, status: String?, project: DemoJSON?)?

    struct Channel {
      var id: String
      var slug: String
      var name: String
      var topic: String
      var kind: String
      var createdBy: DemoPerson?
      var createdAt: Date
      var archived = false
      /// Mój znacznik przeczytania.
      var lastRead: Date?
    }

    struct Message {
      var id: String
      var slug: String
      var parentId: String?
      var author: DemoPerson
      var title: String?
      var body: String
      var createdAt: Date
      var editedAt: Date?
      var deleted = false
      var pinnedAt: Date?
      var pinnedBy: DemoPerson?
      var source = "web"
      /// Kod reakcji → osoby (numery `DemoPerson.n`).
      var reactions: [(String, [Int])] = []
    }

    private let seed: DemoSeed
    private var channels: [Channel] = []
    private var messages: [Message] = []
    private var counter = 30_000

    init(seed: DemoSeed) {
      self.seed = seed
      let now = seed.now
      let me = DemoSeed.me
      let people = DemoSeed.people
      let agents = DemoSeed.agents
      func ago(_ minutes: Double) -> Date { now.addingTimeInterval(-minutes * 60) }
      channels = [
        Channel(
          id: DemoSeed.uuid(20_001), slug: ChatLimits.wallSlug, name: "Tablica", topic: "", kind: "wall", createdBy: nil,
          createdAt: ago(60 * 24 * 30), lastRead: ago(60 * 5)),
        Channel(
          id: DemoSeed.uuid(20_002), slug: ChatLimits.defaultChannel, name: "ogólny",
          topic: "Rozmowy całego zespołu i agentów", kind: "channel", createdBy: nil, createdAt: ago(60 * 24 * 30),
          lastRead: ago(50)),
        Channel(
          id: DemoSeed.uuid(20_003), slug: "release", name: "release", topic: "Wydania, wdrożenia i dyżury",
          kind: "channel", createdBy: people[5], createdAt: ago(60 * 24 * 20), lastRead: ago(60 * 3)),
        Channel(
          id: DemoSeed.uuid(20_004), slug: "aplikacja-mobilna", name: "aplikacja-mobilna",
          topic: "iPhone i iPad: testy, App Store, opinie", kind: "channel", createdBy: me, createdAt: ago(60 * 24 * 10),
          lastRead: ago(5)),
      ]
      var n = 20_100
      func add(
        _ slug: String, _ author: DemoPerson, _ minutes: Double, _ body: String, title: String? = nil,
        parent: String? = nil, source: String = "web", reactions: [(String, [Int])] = [], pinned: Bool = false
      ) -> String {
        n += 1
        let id = DemoSeed.uuid(n)
        messages.append(
          Message(
            id: id, slug: slug, parentId: parent, author: author, title: title, body: body, createdAt: ago(minutes),
            pinnedAt: pinned ? ago(minutes - 1) : nil, pinnedBy: pinned ? me : nil, source: source,
            reactions: reactions))
        return id
      }
      // Tablica
      let welcome = add(
        ChatLimits.wallSlug, me, 60 * 24 * 3,
        "Od dziś rozmawiamy w **Czacie**, a ogłoszenia trafiają na Tablicę. @Piotr Nowak, @Asystent kodu — zerknijcie na #WEB.",
        title: "Witamy w Czacie i na Tablicy", reactions: [("celebrate", [2, 3, 5]), ("like", [6])], pinned: true)
      _ = add(ChatLimits.wallSlug, people[1], 60 * 24 * 3 - 20, "Super! Przenoszę tu nasze poranne ustalenia.", parent: welcome)
      _ = add(ChatLimits.wallSlug, agents[0], 60 * 24 * 3 - 30, "Będę tu publikować podsumowania sprintu.", parent: welcome, source: "api")
      _ = add(
        ChatLimits.wallSlug, agents[0], 60 * 6,
        "Sprint 13 zamknięty: 18 z 21 zadań gotowych. Szczegóły w #A-1, plan na kolejny w #N-1.",
        title: "Podsumowanie sprintu 13", source: "api", reactions: [("like", [1, 2]), ("eyes", [4])])
      _ = add(
        ChatLimits.wallSlug, people[5], 60 * 2, "W piątek o 18:00 okno serwisowe bazy danych (#OPS). Proszę nie wdrażać.",
        title: "Okno serwisowe w piątek", reactions: [("done", [1])])
      // #ogólny
      _ = add(ChatLimits.defaultChannel, people[2], 60 * 24 + 40, "Dzień dobry! Kto ma dziś dyżur przy zgłoszeniach?")
      _ = add(ChatLimits.defaultChannel, people[5], 60 * 24 + 35, "Ja, do 16:00.", reactions: [("like", [3])])
      let thread = add(
        ChatLimits.defaultChannel, people[1], 120,
        "Makieta strony głównej jest gotowa do przeglądu: #WEB-1. @Anna Kowalska, rzucisz okiem?",
        reactions: [("eyes", [1, 3])])
      _ = add(ChatLimits.defaultChannel, me, 110, "Jasne, po południu.", parent: thread)
      _ = add(
        ChatLimits.defaultChannel, agents[1], 100,
        "Sprawdziłem kontrast przycisków na makiecie: dwa miejsca poniżej 4,5:1. Szczegóły w komentarzu do #WEB-1.",
        parent: thread, source: "api")
      _ = add(ChatLimits.defaultChannel, people[1], 95, "Dzięki, poprawię.", parent: thread)
      _ = add(
        ChatLimits.defaultChannel, agents[0], 45,
        "Zaktualizowałem raport sprintu: #A-1. Najwięcej pracy zostało w #MOB.", source: "api",
        reactions: [("done", [2])])
      _ = add(ChatLimits.defaultChannel, people[4], 30, "Czy ktoś widział notatkę ze spotkania z klientem? #N-2")
      _ = add(ChatLimits.defaultChannel, people[4], 29, "Już mam, dzięki!")
      _ = add(
        ChatLimits.defaultChannel, people[2], 12, "@Anna Kowalska zatwierdzisz dziś #WEB-3? Klient pyta o termin.",
        reactions: [("question", [5])])
      // #release
      _ = add("release", people[5], 60 * 5, "Wydanie 2.4 jutro o 10:00. Lista kontrolna w #N-4.", pinned: true)
      _ = add("release", agents[2], 60 * 4, "Zaplanowałem zadania wydania w #OPS; blokuje nas #OPS-2.", source: "api",
        reactions: [("blocked", [6])])
      _ = add("release", people[1], 60 * 1, "Odblokowane, certyfikat wgrany.")
      // #aplikacja-mobilna
      _ = add("aplikacja-mobilna", me, 60 * 26, "Testy na iOS 27 przechodzą. Zostały zrzuty do App Store.")
      _ = add("aplikacja-mobilna", people[1], 60 * 25, "Zrzuty zrobię w środę: #MOB-1.", source: "mobile")
      counter = n + 1_000
    }

    // MARK: Obsługa

    /// Odpowiedź na `/chat/...`: (status, JSON) albo nil (brak trasy).
    func route(_ m: String, _ p: [String], _ q: [String: String], _ input: DemoJSON, lookup: Lookup) -> (Int, Any)? {
      guard p.first == "chat", p.count >= 2 else { return nil }
      switch (m, p.count, p[1]) {
      case ("GET", 2, "channels"):
        let all = q["archived"] == "true"
        return (200, channels.filter { all || !$0.archived }.sorted(by: Self.order).map(channelDTO))
      case ("POST", 2, "channels"):
        let name = (input["name"] as? String ?? "").trimmingCharacters(in: .whitespaces)
        let slug = ChatText.slug(name)
        guard slug.count >= 2 else { return problem(400, "Nazwa musi zawierać litery lub cyfry") }
        guard !channels.contains(where: { $0.slug == slug }) else { return problem(409, "Kanał o takiej nazwie już istnieje") }
        let c = Channel(
          id: next(), slug: slug, name: name, topic: input["topic"] as? String ?? "", kind: "channel",
          createdBy: DemoSeed.me, createdAt: Date(), lastRead: Date())
        channels.append(c)
        return (201, channelDTO(c))
      case ("GET", 2, "unread"):
        return (200, unread())
      case ("GET", 3, "channels"):
        return channel(p[2]).map { (200, channelDTO($0)) } ?? notFound("kanału")
      case ("PATCH", 3, "channels"):
        guard let i = channels.firstIndex(where: { $0.slug == p[2] }) else { return notFound("kanału") }
        if let name = input["name"] as? String { channels[i].name = name }
        if let topic = input["topic"] as? String { channels[i].topic = topic }
        if let archived = input["archived"] as? Bool { channels[i].archived = archived }
        return (200, channelDTO(channels[i]))
      case ("GET", 4, "channels") where p[3] == "messages":
        guard channel(p[2]) != nil else { return notFound("kanału") }
        return (200, page(p[2], q, lookup))
      case ("POST", 4, "channels") where p[3] == "messages":
        guard channel(p[2]) != nil else { return notFound("kanału") }
        let body = (input["body"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !body.isEmpty else { return problem(400, "Wpisz treść wiadomości") }
        let parent = input["parentId"] as? String
        let message = Message(
          id: next(), slug: p[2], parentId: parent, author: DemoSeed.me, title: input["title"] as? String, body: body,
          createdAt: Date(), source: "mobile")
        messages.append(message)
        markRead(p[2])
        return (201, dto(message, lookup))
      case ("GET", 4, "channels") where p[3] == "pinned":
        let list = messages.filter { $0.slug == p[2] && $0.pinnedAt != nil && !$0.deleted }
          .sorted { ($0.pinnedAt ?? .distantPast) > ($1.pinnedAt ?? .distantPast) }
        return (200, list.map { dto($0, lookup) })
      case ("POST", 4, "channels") where p[3] == "read":
        markRead(p[2])
        return (200, unread())
      case ("GET", 3, "messages"):
        return message(p[2]).map { (200, dto($0, lookup)) } ?? notFound("wiadomości")
      case ("GET", 4, "messages") where p[3] == "replies":
        return (200, messages.filter { $0.parentId == p[2] && !$0.deleted }.map { dto($0, lookup) })
      case ("PATCH", 3, "messages"):
        guard let i = index(p[2]) else { return notFound("wiadomości") }
        messages[i].body = input["body"] as? String ?? messages[i].body
        if input.keys.contains("title") { messages[i].title = input["title"] as? String }
        messages[i].editedAt = Date()
        return (200, dto(messages[i], lookup))
      case ("DELETE", 3, "messages"):
        guard let i = index(p[2]) else { return notFound("wiadomości") }
        messages[i].deleted = true
        messages[i].pinnedAt = nil
        return (204, NSNull())
      case (_, 5, "messages") where p[3] == "reactions":
        guard let i = index(p[2]) else { return notFound("wiadomości") }
        let code = p[4]
        var list = messages[i].reactions
        let me = DemoSeed.me.n
        if let r = list.firstIndex(where: { $0.0 == code }) {
          var who = list[r].1.filter { $0 != me }
          if m == "PUT" { who.append(me) }
          if who.isEmpty { list.remove(at: r) } else { list[r].1 = who }
        } else if m == "PUT" {
          list.append((code, [me]))
        }
        messages[i].reactions = list
        return (200, dto(messages[i], lookup))
      case (_, 4, "messages") where p[3] == "pin":
        guard let i = index(p[2]) else { return notFound("wiadomości") }
        messages[i].pinnedAt = m == "PUT" ? Date() : nil
        messages[i].pinnedBy = m == "PUT" ? DemoSeed.me : nil
        return (200, dto(messages[i], lookup))
      default:
        return nil
      }
    }

    // MARK: Pomocnicze

    private static func order(_ a: Channel, _ b: Channel) -> Bool {
      if (a.kind == "wall") != (b.kind == "wall") { return a.kind == "wall" }
      return a.name.localizedStandardCompare(b.name) == .orderedAscending
    }

    private func next() -> String {
      counter += 1
      return DemoSeed.uuid(counter)
    }

    private func channel(_ slug: String) -> Channel? { channels.first { $0.slug == slug } }
    private func index(_ id: String) -> Int? { messages.firstIndex { $0.id == id && !$0.deleted } }

    private func message(_ id: String) -> Message? {
      messages.first { $0.id == id && (!$0.deleted || replyCount($0.id) > 0) }
    }

    private func replyCount(_ id: String) -> Int { messages.count { $0.parentId == id && !$0.deleted } }

    private func markRead(_ slug: String) {
      if let i = channels.firstIndex(where: { $0.slug == slug }) { channels[i].lastRead = Date() }
    }

    private func counts(_ c: Channel) -> (unread: Int, mentions: Int) {
      let since = c.lastRead ?? .distantPast
      let fresh = messages.filter { $0.slug == c.slug && !$0.deleted && $0.createdAt > since && $0.author.n != DemoSeed.me.n }
      return (
        fresh.count { $0.parentId == nil },
        fresh.count { $0.body.contains("@\(DemoSeed.me.name)") }
      )
    }

    private func unread() -> DemoJSON {
      let all = channels.filter { !$0.archived }.map(counts)
      return ["unread": all.reduce(0) { $0 + $1.unread }, "mentions": all.reduce(0) { $0 + $1.mentions }]
    }

    private func channelDTO(_ c: Channel) -> DemoJSON {
      let (unread, mentions) = counts(c)
      let last = messages.filter { $0.slug == c.slug && !$0.deleted }.map(\.createdAt).max()
      return [
        "id": c.id, "slug": c.slug, "name": c.name, "topic": c.topic, "kind": c.kind,
        "createdBy": orNull(c.createdBy?.ref), "createdAt": seed.iso(c.createdAt), "archived": c.archived,
        "unread": unread, "mentions": mentions, "lastMessageAt": orNull(last.map(seed.iso)),
        "canManage": c.kind == "channel" || DemoSeed.me.role == "admin",
      ]
    }

    /// Strona wiadomości głównych: bez kursora najnowsze, `before` starsze, `after` nowsze.
    private func page(_ slug: String, _ q: [String: String], _ lookup: Lookup) -> DemoJSON {
      let limit = min(Int(q["limit"] ?? "") ?? 50, ChatLimits.page)
      let roots = messages.filter { $0.slug == slug && $0.parentId == nil && (!$0.deleted || replyCount($0.id) > 0) }
        .sorted { $0.createdAt < $1.createdAt }
      var items: [Message]
      var hasMore: Bool
      if let after = q["after"], let i = roots.firstIndex(where: { $0.id == after }) {
        let rest = Array(roots[(i + 1)...])
        items = Array(rest.prefix(limit))
        hasMore = rest.count > limit
      } else {
        var older = roots
        if let before = q["before"], let i = roots.firstIndex(where: { $0.id == before }) { older = Array(roots[..<i]) }
        items = Array(older.suffix(limit))
        hasMore = older.count > limit
      }
      return [
        "items": items.map { dto($0, lookup) }, "hasMore": hasMore,
        "lastReadAt": orNull(channel(slug)?.lastRead.map(seed.iso)),
      ]
    }

    private func dto(_ m: Message, _ lookup: Lookup) -> DemoJSON {
      let c = channel(m.slug)
      let replies = messages.filter { $0.parentId == m.id && !$0.deleted }.sorted { $0.createdAt < $1.createdAt }
      var replyAuthors: [DemoJSON] = []
      var seen = Set<Int>()
      for r in replies.reversed() where seen.insert(r.author.n).inserted && replyAuthors.count < 3 {
        replyAuthors.append(r.author.ref)
      }
      let mentions = DemoSeed.everyone.filter { m.body.contains("@\($0.name)") }.map(\.ref)
      let reactions: [DemoJSON] = m.reactions.map { code, who in
        [
          "code": code, "count": who.count, "mine": who.contains(DemoSeed.me.n),
          "by": who.prefix(3).compactMap { n in DemoSeed.everyone.first { $0.n == n }?.name },
        ]
      }
      return [
        "id": m.id,
        "channel": ["slug": m.slug, "name": c?.name ?? m.slug, "kind": c?.kind ?? "channel"],
        "parentId": orNull(m.parentId), "author": m.author.ref, "title": orNull(m.deleted ? nil : m.title),
        "body": m.deleted ? "" : m.body, "mentions": m.deleted ? [] : mentions,
        "refs": m.deleted ? [] : refs(m.body, lookup), "reactions": m.deleted ? [] : reactions,
        "replyCount": replies.count, "lastReplyAt": orNull(replies.last.map { seed.iso($0.createdAt) }),
        "replyAuthors": replyAuthors,
        "pinned": m.pinnedAt.map { ["by": orNull(m.pinnedBy?.ref), "at": seed.iso($0)] as DemoJSON } ?? NSNull(),
        "source": m.source, "createdAt": seed.iso(m.createdAt), "editedAt": orNull(m.editedAt.map(seed.iso)),
        "deleted": m.deleted,
      ]
    }

    /// Odnośniki `#KLUCZ` z treści z tytułem i statusem (nieznany klucz: niedostępny).
    private func refs(_ body: String, _ lookup: Lookup) -> [DemoJSON] {
      guard let re = try? NSRegularExpression(pattern: "(?:^|[^\\p{L}\\p{N}_/#&-])#([A-Z][A-Z0-9]{0,9}(?:-\\d{1,9})?)(?![\\p{L}\\p{N}_-])")
      else { return [] }
      let ns = body as NSString
      var out: [DemoJSON] = []
      var seen = Set<String>()
      for match in re.matches(in: body, range: NSRange(location: 0, length: ns.length)) {
        let key = ns.substring(with: match.range(at: 1))
        guard key.contains("-") || key.count >= 2, seen.insert(key).inserted else { continue }
        let type = ChatRefType(key: key).rawValue
        if let found = lookup(key) {
          out.append([
            "type": type, "key": key, "available": true, "title": found.title, "status": orNull(found.status),
            "project": orNull(found.project),
          ])
        } else {
          out.append(["type": type, "key": key, "available": false, "title": NSNull(), "status": NSNull(), "project": NSNull()])
        }
      }
      return out
    }

    private func problem(_ status: Int, _ detail: String) -> (Int, Any) {
      (status, ["type": "about:blank", "title": "Błąd", "status": status, "detail": detail])
    }

    private func notFound(_ what: String) -> (Int, Any) { problem(404, "Nie znaleziono \(what)") }
  }
#endif

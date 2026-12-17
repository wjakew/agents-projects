#if DEBUG
  import APCore
  import Foundation

  /// Obiekt JSON w danych pokazowych (kształty jak w `openapi.json`).
  typealias DemoJSON = [String: Any]

  /// Wartość albo `null` w JSON.
  func orNull(_ value: Any?) -> Any { value ?? NSNull() }

  /// Wielkość danych pokazowych (`-APDemoScale small|large|<liczba zadań>`).
  struct DemoScale: Sendable, Equatable {
    /// Liczba zadań we wszystkich projektach.
    var tasks: Int
    /// Liczba kart na tablicy projektu WEB (reszta zadań w innych projektach).
    var boardCards: Int
    /// Węzły dodatkowego dużego diagramu (0: bez niego).
    var bigDiagramNodes: Int

    static let small = DemoScale(tasks: 40, boardCards: 16, bigDiagramNodes: 0)
    static let large = DemoScale(tasks: 1000, boardCards: 300, bigDiagramNodes: 160)

    static func parse(_ text: String?) -> DemoScale {
      switch text?.lowercased() {
      case nil, "", "small": return .small
      case "large": return .large
      case let value?:
        guard let n = Int(value), n > 0 else { return .small }
        if n >= 300 { return DemoScale(tasks: n, boardCards: 300, bigDiagramNodes: 160) }
        return DemoScale(tasks: n, boardCards: max(1, n * 2 / 5), bigDiagramNodes: 0)
      }
    }
  }

  /// Osoba albo agent w danych pokazowych.
  struct DemoPerson {
    let n: Int
    let name: String
    let email: String
    let color: String
    let kind: String
    let role: String

    var id: String { DemoSeed.uuid(n) }
    var ref: DemoJSON { ["id": id, "name": name, "avatarColor": color, "kind": kind] }
  }

  /// Polskie dane pokazowe: projekty, ludzie, agenci, zadania, treści i administracja. Wszystko jest
  /// generowane deterministycznie (te same klucze i identyfikatory przy każdym uruchomieniu), daty względem
  /// „teraz”, żeby terminy i aktywność wyglądały świeżo.
  struct DemoSeed {
    let scale: DemoScale
    let now = Date()
    let today = DateText.today()

    static func uuid(_ n: Int) -> String { String(format: "00000000-0000-4000-8000-%012x", n) }

    static let formatter = Date.ISO8601FormatStyle(includingFractionalSeconds: true)
    func iso(_ date: Date) -> String { date.formatted(Self.formatter) }
    /// Chwila `minutes` minut temu.
    func ago(minutes: Double) -> String { iso(now.addingTimeInterval(-minutes * 60)) }
    func ago(days: Double) -> String { ago(minutes: days * 1440) }
    func day(_ offset: Int) -> String { DateText.adding(days: offset, to: today) }

    // MARK: Ludzie

    static let me = DemoPerson(
      n: 1, name: "Anna Kowalska", email: "anna.kowalska@firma.pl", color: "#0052cc", kind: "user", role: "admin")
    static let people: [DemoPerson] = [
      me,
      DemoPerson(n: 2, name: "Piotr Nowak", email: "piotr.nowak@firma.pl", color: "#00875a", kind: "user", role: "member"),
      DemoPerson(
        n: 3, name: "Katarzyna Wiśniewska", email: "katarzyna.wisniewska@firma.pl", color: "#6554c0", kind: "user",
        role: "member"),
      DemoPerson(n: 4, name: "Tomasz Wójcik", email: "tomasz.wojcik@firma.pl", color: "#de350b", kind: "user", role: "viewer"),
      DemoPerson(
        n: 5, name: "Magdalena Lewandowska", email: "magdalena.lewandowska@firma.pl", color: "#ff8b00", kind: "user",
        role: "member"),
      DemoPerson(n: 6, name: "Jan Zieliński", email: "jan.zielinski@firma.pl", color: "#00a3bf", kind: "user", role: "admin"),
    ]
    static let agents: [DemoPerson] = [
      DemoPerson(n: 101, name: "Asystent kodu", email: "", color: "#6e5dc6", kind: "agent", role: ""),
      DemoPerson(n: 102, name: "Recenzent", email: "", color: "#6e5dc6", kind: "agent", role: ""),
      DemoPerson(n: 103, name: "Planer sprintu", email: "", color: "#6e5dc6", kind: "agent", role: ""),
    ]
    static var everyone: [DemoPerson] { people + agents }

    // MARK: Projekty

    struct ProjectSeed {
      let n: Int
      let key: String
      let name: String
      let description: String
      let status: String
      let lead: DemoPerson
      let members: [DemoPerson]
    }

    static let projects: [ProjectSeed] = [
      ProjectSeed(
        n: 201, key: "WEB", name: "Strona internetowa",
        description: "Nowa strona firmowa: projekt, treści, wdrożenie i SEO.", status: "active", lead: me,
        members: [me, people[1], people[2], agents[0], agents[1]]),
      ProjectSeed(
        n: 202, key: "MOB", name: "Aplikacja mobilna", description: "Aplikacja na iPhone'a i iPada dla klientów.",
        status: "active", lead: people[1], members: [me, people[1], people[4], agents[0]]),
      ProjectSeed(
        n: 203, key: "OPS", name: "Infrastruktura",
        description: "Serwery, kopie zapasowe, monitoring i bezpieczeństwo.", status: "active", lead: people[5],
        members: [me, people[5], agents[2]]),
      ProjectSeed(
        n: 204, key: "KAMP", name: "Kampania jesienna", description: "Zakończona kampania marketingowa.",
        status: "archived", lead: people[2], members: [people[2], people[4]]),
    ]

    func projectRef(_ p: ProjectSeed) -> DemoJSON { ["key": p.key, "name": p.name] }

    // MARK: Etykiety

    static let labels: [(n: Int, name: String, color: String)] = [
      (301, "frontend", "blue"), (302, "backend", "green"), (303, "błąd", "red"), (304, "UX", "purple"),
      (305, "pilne", "orange"), (306, "dokumentacja", "teal"),
    ]
    func label(_ i: Int) -> DemoJSON {
      let l = Self.labels[i % Self.labels.count]
      return ["id": Self.uuid(l.n), "name": l.name, "color": l.color]
    }

    // MARK: Zadania

    static let titles = [
      "Przygotować makietę strony głównej", "Poprawić walidację formularza kontaktowego",
      "Dodać tryb ciemny w ustawieniach", "Zoptymalizować obrazy w galerii", "Napisać testy logowania",
      "Wdrożyć certyfikat TLS na stagingu", "Opisać API płatności w dokumentacji", "Naprawić błąd sortowania listy",
      "Zaprojektować ekran powitalny", "Przenieść kopie zapasowe do nowego magazynu", "Dodać eksport raportu do CSV",
      "Uporządkować tłumaczenia komunikatów", "Skonfigurować alerty monitoringu", "Przejrzeć uprawnienia ról",
      "Zmierzyć czas ładowania strony", "Poprawić kontrast przycisków", "Zaktualizować zależności",
      "Dodać wyszukiwanie w notatkach", "Przygotować dane do migracji", "Ustalić harmonogram wydań",
      "Naprawić przewijanie na iPadzie", "Dodać skróty klawiszowe", "Zrefaktoryzować moduł synchronizacji",
      "Przygotować prezentację dla klienta", "Zebrać opinie z testów użyteczności", "Zaktualizować politykę prywatności",
      "Dodać powiadomienia o terminach", "Usprawnić onboarding nowych osób", "Przetestować aplikację na iOS 27",
      "Sprawdzić dostępność formularzy", "Ograniczyć liczbę zapytań do bazy", "Zaplanować sprint 14",
      "Opisać proces wdrożenia", "Dodać filtr po etykietach", "Uprościć ekran ustawień", "Poprawić stopkę strony",
      "Przygotować kampanię newslettera", "Dodać logowanie zdarzeń audytu", "Naprawić wyciek pamięci w podglądzie",
      "Zweryfikować kopie zapasowe bazy",
    ]
    static let statuses = ["todo", "in_progress", "in_review", "done"]
    static let priorities = ["medium", "high", "low", "medium", "high"]

    /// Klucze zadań z treścią, komentarzami i podzadaniami (zawsze istnieją).
    static let featuredTask = "WEB-1"

    /// Zadania w kolejności tworzenia (z podzadaniami na końcu projektu WEB).
    func tasks() -> [DemoJSON] {
      var result: [DemoJSON] = []
      let web = Self.projects[0]
      let others = [Self.projects[1], Self.projects[2], Self.projects[3]]
      let boardCards = min(scale.boardCards, scale.tasks)
      var counters: [String: Int] = [:]
      for i in 0..<scale.tasks {
        let project: ProjectSeed? =
          i < boardCards ? web : (i % 9 == 8 ? nil : others[(i - boardCards) % others.count])
        let prefix = project?.key ?? "ZAD"
        counters[prefix, default: 0] += 1
        let number = counters[prefix]!
        result.append(task(index: i, key: "\(prefix)-\(number)", project: project))
      }
      // Dwa podzadania pierwszego zadania (na tablicy ich nie widać, w szczegółach tak).
      for (offset, title) in ["Wybrać zdjęcia na baner", "Uzgodnić teksty z marketingiem"].enumerated() {
        counters["WEB", default: 0] += 1
        var sub = task(index: 10_000 + offset, key: "WEB-\(counters["WEB"]!)", project: web)
        sub["title"] = title
        sub["parent"] = ["key": Self.featuredTask, "title": Self.titles[0]]
        sub["status"] = offset == 0 ? "done" : "in_progress"
        result.append(sub)
      }
      return result
    }

    private func task(index i: Int, key: String, project: ProjectSeed?) -> DemoJSON {
      let assignees = project?.members ?? Self.people
      // Co trzecie zadanie należy do zalogowanej osoby (filtr „Moje” ma co pokazać).
      let assignee: DemoPerson? =
        i % 3 == 0 ? Self.me : (i % 11 == 7 ? nil : assignees[(i * 7 + 1) % assignees.count])
      let status = i == 0 ? "in_progress" : Self.statuses[(i * 5 + i / 4) % 4]
      // Zadanie z treścią (WEB-1) jest na zrzutach do App Store: termin za dwa dni, etykiety pasujące do makiety.
      let dueOffset = i == 0 ? 2 : [-3, -1, 0, 1, 2, 5, 9, 14, nil, nil][i % 10]
      var labels: [DemoJSON] = []
      if i == 0 {
        labels = [label(0), label(3)]
      } else {
        if i % 2 == 0 { labels.append(label(i / 2)) }
        if i % 5 == 0 { labels.append(label(i / 5 + 2)) }
      }
      let title =
        i < Self.titles.count ? Self.titles[i] : "\(Self.titles[i % Self.titles.count]) (\(i / Self.titles.count + 1))"
      var json: DemoJSON = [
        "id": Self.uuid(10_000 + i), "key": key, "title": title, "status": status,
        "priority": Self.priorities[i % Self.priorities.count],
        "dueDate": dueOffset.map { day($0) as Any } ?? NSNull(), "position": Double(i + 1) * 1024,
        "createdBy": (i % 4 == 1 ? Self.agents[0] : Self.people[i % 3]).ref,
        "createdAt": ago(days: Double(30 - i % 30)), "updatedAt": ago(minutes: Double(15 + i * 37 % 4000)),
        "attachmentCount": i == 0 ? 2 : (i % 7 == 3 ? 1 : 0), "labels": labels, "parent": NSNull(),
        "subtasks": ["total": i == 0 ? 2 : 0, "done": i == 0 ? 1 : 0], "comments": i == 0 ? 3 : i % 4,
      ]
      if let assignee { json["assignee"] = assignee.ref }
      if let project { json["project"] = projectRef(project) }
      return json
    }

    // MARK: Projekty (JSON)

    func project(_ p: ProjectSeed, tasks: [DemoJSON]) -> DemoJSON {
      let mine = tasks.filter { ($0["project"] as? DemoJSON)?["key"] as? String == p.key }
      var json: DemoJSON = [
        "id": Self.uuid(p.n), "key": p.key, "name": p.name, "description": p.description, "status": p.status,
        "members": p.members.map(\.ref),
        "stats": [
          "tasks": mine.count, "done": mine.filter { $0["status"] as? String == "done" }.count,
          "notes": p.key == "WEB" ? 3 : 1, "files": p.key == "WEB" ? 2 : 0,
        ],
        "createdAt": ago(days: 120 - Double(p.n - 200) * 10), "updatedAt": ago(minutes: 90),
      ]
      json["lead"] = p.lead.ref
      return json
    }

    // MARK: Załączniki i komentarze

    func attachments() -> [DemoJSON] {
      [
        [
          "id": Self.uuid(401), "fileName": "makieta-strony-glownej.png", "mime": "image/png", "size": 482_113,
          "isImage": true, "url": "/api/v1/attachments/\(Self.uuid(401))/content", "uploadedBy": Self.people[2].ref,
          "createdAt": ago(days: 3),
        ],
        [
          "id": Self.uuid(402), "fileName": "brief-klienta.pdf", "mime": "application/pdf", "size": 1_204_551,
          "isImage": false, "url": "/api/v1/attachments/\(Self.uuid(402))/content", "uploadedBy": Self.me.ref,
          "createdAt": ago(days: 5),
        ],
      ]
    }

    func comments() -> [DemoJSON] {
      [
        [
          "id": Self.uuid(501), "body": "Wrzuciłam pierwszą wersję makiety, rzućcie okiem na sekcję z cennikiem.",
          "author": Self.people[2].ref, "mentions": [], "createdAt": ago(days: 2), "editedAt": NSNull(),
        ],
        [
          "id": Self.uuid(502),
          "body": "@Anna Kowalska sprawdziłem kontrast przycisków: dwa warianty nie spełniają WCAG AA, poprawki w PR #128.",
          "author": Self.agents[1].ref, "mentions": [Self.me.ref], "createdAt": ago(minutes: 300), "editedAt": NSNull(),
        ],
        [
          "id": Self.uuid(503), "body": "Dzięki! Akceptuję zmiany, przesuwam do przeglądu.", "author": Self.me.ref,
          "mentions": [], "createdAt": ago(minutes: 42), "editedAt": ago(minutes: 40),
        ],
      ]
    }

    static let taskDescription = """
      Strona główna ma prowadzić do trzech ścieżek: **oferta**, **realizacje** i **kontakt**.

      ## Zakres
      - sekcja hero z hasłem i przyciskiem „Umów rozmowę”
      - trzy kafelki z usługami
      - opinie klientów (karuzela)
      - stopka z danymi firmy

      ## Kryteria akceptacji
      1. Makieta w wersji na telefon i komputer.
      2. Kontrast tekstu co najmniej 4,5:1.
      3. Zgoda zespołu marketingu.

      > Uwaga: zdjęcia tylko z banku zdjęć, na który mamy licencję.
      """

    // MARK: Notatki

    struct NoteSeed {
      let n: Int
      let key: String
      let title: String
      let body: String
      let project: ProjectSeed?
      let pinned: Bool
      let author: DemoPerson
    }

    static let notes: [NoteSeed] = [
      NoteSeed(
        n: 601, key: "N-1", title: "Plan wdrożenia strony",
        body: """
          # Plan wdrożenia

          Wdrożenie w trzech krokach, każdy po akceptacji poprzedniego.

          ## Kroki
          1. **Staging**: pełna kopia danych, testy dymne.
          2. **Ruch testowy**: 10% odwiedzających przez tydzień.
          3. **Produkcja**: przełączenie DNS w poniedziałek rano.

          ## Ryzyka
          - opóźnienie certyfikatu TLS
          - brak tłumaczeń na angielski

          Zobacz też zadanie WEB-1 i diagram architektury.
          """, project: projects[0], pinned: true, author: me),
      NoteSeed(
        n: 602, key: "N-2", title: "Notatki ze spotkania z klientem",
        body: """
          Spotkanie 12 grudnia, obecni: Anna, Piotr, Katarzyna.

          - Klient chce wersję mobilną w pierwszym etapie.
          - Kolorystyka zgodna z nową księgą znaku.
          - Następne spotkanie po makietach.
          """, project: projects[0], pinned: false, author: people[2]),
      NoteSeed(
        n: 603, key: "N-3", title: "Standard nazewnictwa gałęzi",
        body: "Gałęzie: `feat/…`, `fix/…`, `chore/…`. Commity w trybie rozkazującym, pierwsza linia do 72 znaków.",
        project: nil, pinned: true, author: people[1]),
      NoteSeed(
        n: 604, key: "N-4", title: "Checklista wydania aplikacji",
        body: "- [x] testy na iPhonie i iPadzie\n- [x] zrzuty ekranu\n- [ ] notatki do wydania\n- [ ] TestFlight",
        project: projects[1], pinned: false, author: people[1]),
      NoteSeed(
        n: 605, key: "N-5", title: "Procedura odtwarzania kopii",
        body: "Kopie bazy co 6 godzin, przechowywane 30 dni. Odtworzenie testowe raz w miesiącu.",
        project: projects[2], pinned: false, author: agents[2]),
      NoteSeed(
        n: 606, key: "N-6", title: "Pomysły na kolejny kwartał",
        body: "Integracja z kalendarzem, raporty czasu pracy, widżety na ekran początkowy.", project: nil,
        pinned: false, author: me),
    ]

    func noteListItem(_ s: NoteSeed, offset: Int) -> DemoJSON {
      var json: DemoJSON = [
        "id": Self.uuid(s.n), "key": s.key, "title": s.title,
        "excerpt": String(s.body.replacingOccurrences(of: "#", with: "").prefix(140)), "pinned": s.pinned,
        "updatedBy": s.author.ref, "updatedAt": ago(minutes: Double(60 + offset * 300)),
      ]
      if let p = s.project { json["project"] = projectRef(p) }
      return json
    }

    func note(_ s: NoteSeed, offset: Int) -> DemoJSON {
      var json: DemoJSON = [
        "id": Self.uuid(s.n), "key": s.key, "title": s.title, "body": s.body, "pinned": s.pinned,
        "createdBy": s.author.ref, "updatedBy": s.author.ref, "createdAt": ago(days: 20),
        "updatedAt": ago(minutes: Double(60 + offset * 300)), "attachments": [], "comments": s.n == 601 ? 1 : 0,
        "pendingProposals": s.n == 601 ? 1 : 0,
      ]
      if let p = s.project { json["project"] = projectRef(p) }
      return json
    }

    // MARK: Diagramy

    func diagrams() -> [DemoJSON] {
      var result = [architecture()]
      if scale.bigDiagramNodes > 0 { result.append(bigDiagram(nodes: scale.bigDiagramNodes)) }
      return result
    }

    private func architecture() -> DemoJSON {
      func node(_ id: String, _ label: String, _ shape: String, _ color: String, _ x: Double, _ y: Double) -> DemoJSON {
        ["id": id, "label": label, "shape": shape, "color": color, "x": x, "y": y, "w": 150, "h": 56]
      }
      let nodes: [DemoJSON] = [
        node("app", "Aplikacja iOS", "rounded", "blue", 40, 40),
        node("web", "Przeglądarka", "rounded", "blue", 40, 160),
        node("api", "API /api/v1", "rect", "purple", 280, 100),
        node("auth", "Logowanie i DPoP", "rect", "teal", 520, 0),
        node("sync", "Strumień zmian", "rect", "teal", 520, 100),
        node("db", "PostgreSQL", "cylinder", "green", 760, 100),
        node("push", "APNs", "ellipse", "orange", 520, 220),
        node("mail", "Poczta", "ellipse", "orange", 760, 220),
        node("agents", "Agenci AI", "diamond", "red", 280, 260),
        node("todo", "Do zrobienia: kolejka zadań", "note", "yellow", 40, 300),
      ]
      let edges: [DemoJSON] = [
        ["id": "e1", "from": "app", "to": "api", "label": "REST"],
        ["id": "e2", "from": "web", "to": "api"],
        ["id": "e3", "from": "api", "to": "auth"],
        ["id": "e4", "from": "api", "to": "sync", "label": "SSE"],
        ["id": "e5", "from": "sync", "to": "db"],
        ["id": "e6", "from": "auth", "to": "db", "style": "dashed"],
        ["id": "e7", "from": "api", "to": "push", "arrow": "end"],
        ["id": "e8", "from": "push", "to": "mail", "style": "dashed", "arrow": "none"],
        ["id": "e9", "from": "agents", "to": "api", "label": "klucze API", "arrow": "both"],
      ]
      return diagram(
        n: 701, key: "D-1", title: "Architektura systemu", description: "Główne elementy i przepływ danych.",
        pinned: true, project: Self.projects[0], nodes: nodes, edges: edges, version: 12)
    }

    private func bigDiagram(nodes count: Int) -> DemoJSON {
      let columns = 12
      var nodes: [DemoJSON] = []
      var edges: [DemoJSON] = []
      let colors = ["blue", "green", "purple", "teal", "orange", "grey"]
      for i in 0..<count {
        nodes.append([
          "id": "n\(i)", "label": "Usługa \(i + 1)", "shape": i % 10 == 0 ? "cylinder" : "rect",
          "color": colors[i % colors.count], "x": Double(i % columns) * 200, "y": Double(i / columns) * 120, "w": 150,
          "h": 56,
        ])
        if i > 0 { edges.append(["id": "e\(i)", "from": "n\((i - 1) / 2)", "to": "n\(i)"]) }
      }
      return diagram(
        n: 702, key: "D-2", title: "Mapa usług (duży diagram)", description: "\(count) węzłów do testów wydajności.",
        pinned: false, project: Self.projects[2], nodes: nodes, edges: edges, version: 3)
    }

    private func diagram(
      n: Int, key: String, title: String, description: String, pinned: Bool, project: ProjectSeed, nodes: [DemoJSON],
      edges: [DemoJSON], version: Int
    ) -> DemoJSON {
      [
        "id": Self.uuid(n), "key": key, "title": title, "description": description, "pinned": pinned,
        "project": projectRef(project), "version": version,
        "doc": ["schema": 1, "direction": "LR", "nodes": nodes, "edges": edges], "refs": [:],
        "createdBy": Self.me.ref, "updatedBy": Self.agents[0].ref, "createdAt": ago(days: 14),
        "updatedAt": ago(minutes: 180), "pendingProposals": n == 701 ? 1 : 0,
      ]
    }

    func diagramListItem(_ d: DemoJSON) -> DemoJSON {
      let doc = d["doc"] as? DemoJSON ?? [:]
      var json = d
      for key in ["description", "doc", "refs", "createdAt", "pendingProposals"] { json[key] = nil }
      json["nodeCount"] = (doc["nodes"] as? [Any])?.count ?? 0
      json["edgeCount"] = (doc["edges"] as? [Any])?.count ?? 0
      return json
    }

    // MARK: Artefakty

    static let artifactHTML = """
      <!DOCTYPE html><html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
      <style>body{font:16px -apple-system,sans-serif;margin:24px;color:#172b4d}h1{font-size:22px}
      .bar{height:14px;background:#0052cc;border-radius:7px;margin:6px 0}
      @media (prefers-color-scheme: dark){body{background:#1d2125;color:#dee4ea}}</style></head>
      <body><h1>Raport sprintu 13</h1><p>Ukończone zadania według projektu.</p>
      <div>WEB<div class="bar" style="width:80%"></div></div><div>MOB<div class="bar" style="width:55%"></div></div>
      <div>OPS<div class="bar" style="width:30%"></div></div></body></html>
      """

    func artifacts() -> [DemoJSON] {
      let size = Self.artifactHTML.utf8.count
      return [
        [
          "id": Self.uuid(801), "key": "A-1", "title": "Raport sprintu 13",
          "description": "Podsumowanie ukończonych zadań przygotowane przez agenta.", "project": projectRef(Self.projects[0]),
          "task": ["key": Self.featuredTask, "title": Self.titles[0]], "version": 2, "size": size,
          "createdBy": Self.agents[0].ref, "updatedBy": Self.agents[0].ref, "createdAt": ago(days: 4),
          "updatedAt": ago(minutes: 500),
        ],
        [
          "id": Self.uuid(802), "key": "A-2", "title": "Kalkulator kosztów hostingu", "description": "Interaktywny arkusz.",
          "task": NSNull(), "version": 1, "size": size, "createdBy": Self.me.ref, "updatedBy": Self.me.ref,
          "createdAt": ago(days: 9), "updatedAt": ago(days: 9),
        ],
      ]
    }

    func artifact(_ item: DemoJSON) -> DemoJSON {
      var json = item
      let version = item["version"] as? Int ?? 1
      json["versions"] = (1...version).reversed().map { v -> DemoJSON in
        ["version": v, "size": item["size"] ?? 0, "createdBy": item["createdBy"] ?? NSNull(), "createdAt": ago(days: Double(v))]
      }
      json["rawUrl"] = "/api/v1/artifacts/\(item["key"] ?? "")/raw"
      json["canEdit"] = true
      json["canDelete"] = true
      return json
    }

    // MARK: Propozycje, powiadomienia, aktywność, kosz

    func proposals() -> [DemoJSON] {
      func change(_ field: String, _ label: String, _ before: String?, _ after: String?) -> DemoJSON {
        ["field": field, "label": label, "before": before ?? NSNull(), "after": after ?? NSNull()]
      }
      func proposal(
        _ n: Int, agent: DemoPerson, action: String, type: String, key: String?, project: ProjectSeed?, summary: String,
        changes: [DemoJSON], status: String = "pending", minutes: Double, reason: String? = nil
      ) -> DemoJSON {
        var json: DemoJSON = [
          "id": Self.uuid(n), "agent": agent.ref, "action": action, "objectType": type, "objectKey": key ?? NSNull(),
          "summary": summary, "changes": changes, "status": status, "stale": false,
          "decidedAt": orNull(status == "pending" ? nil : ago(minutes: minutes - 30)), "reason": reason ?? NSNull(),
          "resultKey": orNull(status == "accepted" ? (key ?? "WEB-2") : nil), "createdAt": ago(minutes: minutes),
        ]
        if let project { json["project"] = projectRef(project) }
        if status != "pending" { json["decidedBy"] = Self.me.ref }
        return json
      }
      let web = Self.projects[0]
      return [
        proposal(
          901, agent: Self.agents[1], action: "update", type: "task", key: "WEB-3", project: web,
          summary: "Podniesienie priorytetu i nowy termin",
          changes: [change("priority", "Priorytet", "Średni", "Wysoki"), change("dueDate", "Termin", nil, day(2))],
          minutes: 35),
        proposal(
          902, agent: Self.agents[0], action: "create", type: "task", key: nil, project: web,
          summary: "Nowe zadanie: Dodać mapę witryny XML",
          changes: [change("title", "Tytuł", nil, "Dodać mapę witryny XML"), change("status", "Status", nil, "Do zrobienia")],
          minutes: 80),
        proposal(
          903, agent: Self.agents[0], action: "update", type: "diagram", key: "D-1", project: web,
          summary: "Dodanie pamięci podręcznej Redis do architektury",
          changes: [change("doc", "Diagram", "10 węzłów", "11 węzłów")], minutes: 150),
        proposal(
          904, agent: Self.agents[2], action: "update", type: "note", key: "N-1", project: web,
          summary: "Uzupełnienie ryzyk w planie wdrożenia",
          changes: [change("body", "Treść", "2 ryzyka", "3 ryzyka")], minutes: 260),
        proposal(
          905, agent: Self.agents[1], action: "delete", type: "task", key: "OPS-2", project: Self.projects[2],
          summary: "Usunięcie zduplikowanego zadania", changes: [], status: "accepted", minutes: 1500),
        proposal(
          906, agent: Self.agents[2], action: "update", type: "project", key: "MOB", project: Self.projects[1],
          summary: "Zmiana opisu projektu", changes: [change("description", "Opis", "Stary opis", "Nowy opis")],
          status: "rejected", minutes: 2900, reason: "Opis uzgadniamy z klientem."),
      ]
    }

    func notifications() -> [DemoJSON] {
      let rows: [(Int, String, DemoPerson, String, String?, String, String, Double, Bool)] = [
        (1001, "mention", Self.agents[1], "task", "WEB-1", Self.titles[0], "sprawdziłem kontrast przycisków…", 300, false),
        (1002, "proposal", Self.agents[1], "task", "WEB-3", "Podniesienie priorytetu i nowy termin", "", 35, false),
        (1003, "assigned", Self.people[1], "task", "MOB-1", "Przypisano Ci zadanie", Self.titles[1], 120, false),
        (1004, "comment", Self.people[2], "task", "WEB-1", Self.titles[0], "Wrzuciłam pierwszą wersję makiety…", 2880, true),
        (1005, "proposal_decided", Self.me, "project", "MOB", "Zmiana opisu projektu", "Odrzucona", 2900, true),
        (1006, "mention", Self.people[5], "note", "N-5", "Procedura odtwarzania kopii", "@Anna zerknij proszę", 4000, true),
      ]
      return rows.map { r in
        [
          "id": Self.uuid(r.0), "type": r.1, "actor": r.2.ref, "objectType": r.3, "objectKey": r.4 ?? NSNull(),
          "title": r.5, "excerpt": r.6, "createdAt": ago(minutes: r.7), "readAt": orNull(r.8 ? ago(minutes: r.7 - 10) : nil),
        ]
      }
    }

    /// Dziennik zmian, rosnąco według `seq`.
    func events(tasks: [DemoJSON]) -> [DemoJSON] {
      var result: [DemoJSON] = []
      let actors = [Self.agents[0], Self.me, Self.people[1], Self.agents[1], Self.people[2], Self.agents[2]]
      let statusLabels = ["todo": "Do zrobienia", "in_progress": "W toku", "in_review": "Do przeglądu", "done": "Gotowe"]
      for i in 0..<36 {
        let task = tasks[(i * 3) % tasks.count]
        let actor = actors[i % actors.count]
        let kind = i % 4
        let type = ["task.status_changed", "task.created", "comment.created", "task.updated"][kind]
        var data: DemoJSON = [:]
        switch kind {
        case 0:
          let status = task["status"] as? String ?? "todo"
          data = ["status": ["todo", status], "statusLabel": statusLabels[status] ?? status]
        case 1: data = ["title": task["title"] ?? ""]
        case 2: data = ["excerpt": "Wygląda dobrze, można wdrażać."]
        default: data = ["changed": ["title", "dueDate"]]
        }
        var event: DemoJSON = [
          "seq": i + 1, "type": type, "at": ago(minutes: Double(36 - i) * 47), "actor": actor.ref, "objectType": "task",
          "objectId": task["id"] ?? "", "objectKey": task["key"] ?? NSNull(), "data": data,
        ]
        if let project = task["project"] { event["project"] = project }
        result.append(event)
      }
      result.append([
        "seq": 37, "type": "note.updated", "at": ago(minutes: 20), "actor": Self.agents[2].ref, "objectType": "note",
        "objectId": Self.uuid(601), "objectKey": "N-1", "project": projectRef(Self.projects[0]), "data": [:],
      ])
      result.append([
        "seq": 38, "type": "artifact.created", "at": ago(minutes: 8), "actor": Self.agents[0].ref,
        "objectType": "artifact", "objectId": Self.uuid(801), "objectKey": "A-1", "project": projectRef(Self.projects[0]),
        "data": ["title": "Raport sprintu 13"],
      ])
      return result
    }

    func trash() -> [DemoJSON] {
      [
        [
          "type": "task", "id": Self.uuid(1101), "key": "WEB-99", "title": "Stary baner świąteczny",
          "deletedAt": ago(days: 2), "deletedBy": Self.me.ref, "purgeAt": iso(now.addingTimeInterval(28 * 86_400)),
        ],
        [
          "type": "note", "id": Self.uuid(1102), "key": "N-9", "title": "Szkic oferty (nieaktualny)",
          "deletedAt": ago(days: 6), "deletedBy": Self.people[2].ref, "purgeAt": iso(now.addingTimeInterval(24 * 86_400)),
        ],
        [
          "type": "diagram", "id": Self.uuid(1103), "key": "D-7", "title": "Przepływ płatności v1",
          "deletedAt": ago(days: 11), "deletedBy": Self.agents[0].ref, "purgeAt": iso(now.addingTimeInterval(19 * 86_400)),
        ],
        [
          "type": "attachment", "id": Self.uuid(1104), "key": NSNull(), "title": "logo-stare.svg",
          "deletedAt": ago(days: 14), "deletedBy": Self.people[1].ref, "purgeAt": iso(now.addingTimeInterval(16 * 86_400)),
        ],
      ]
    }
  }
#endif

#if DEBUG
  import APCore
  import Foundation

  /// Serwer pokazowy w pamięci: odpowiada na żądania REST jak prawdziwy serwer (kształty z `openapi.json`).
  /// Zapisy zmieniają dane w pamięci (status, osoba, komentarze, propozycje), żeby ekrany reagowały jak
  /// na prawdziwym serwerze; nic nie trafia na dysk ani do sieci.
  final class DemoServer: @unchecked Sendable {
    struct Reply {
      var status = 200
      var contentType = "application/json"
      var body = Data()
      var headers: [String: String] = [:]
    }

    static let host = "demo.agents-project.invalid"
    static let url = URL(string: "https://\(host)")!

    private let lock = NSLock()
    private let seed: DemoSeed
    private var tasks: [DemoJSON]
    private var taskIndex: [String: Int] = [:]
    private var projects: [DemoJSON]
    private var proposals: [DemoJSON]
    private var notifications: [DemoJSON]
    private var events: [DemoJSON]
    private var comments: [String: [DemoJSON]] = [:]
    private var notes: [DemoJSON]
    private var diagrams: [DemoJSON]
    private var agents: [DemoJSON]
    private let chat: DemoChat
    private var assistant: DemoAssistant!
    private var counter = 50_000

    init(scale: DemoScale) {
      let seed = DemoSeed(scale: scale)
      let tasks = seed.tasks()
      self.seed = seed
      self.tasks = tasks
      projects = DemoSeed.projects.map { seed.project($0, tasks: tasks) }
      proposals = seed.proposals()
      notifications = seed.notifications()
      events = seed.events(tasks: tasks)
      notes = DemoSeed.notes.enumerated().map { seed.note($1, offset: $0) }
      diagrams = seed.diagrams()
      agents = seed.agents()
      comments[DemoSeed.featuredTask] = seed.comments()
      chat = DemoChat(seed: seed)
      reindex()
      assistant = DemoAssistant(seed: seed) { [unowned self] in self.tasks }
    }

    private func reindex() {
      taskIndex = [:]
      for (i, t) in tasks.enumerated() { if let key = t["key"] as? String { taskIndex[key] = i } }
    }

    // MARK: Obsługa żądania

    func handle(method: String, path: String, query: [String: String], body: Data) -> Reply {
      lock.lock()
      defer { lock.unlock() }
      let input = (try? JSONSerialization.jsonObject(with: body)) as? DemoJSON ?? [:]
      let parts = path.split(separator: "/").map { $0.removingPercentEncoding ?? String($0) }
      return route(method, parts, query, input) ?? problem(404, "Nie znaleziono", "Brak takiego zasobu w danych pokazowych.")
    }

    /// Zdarzenia strumienia przebiegu Agenta AI (`/assistant/runs/{id}/stream`).
    func assistantStream(run: String, after: Int?) -> [(Int, DemoJSON)] {
      lock.lock()
      defer { lock.unlock() }
      return assistant.streamEvents(run: run, after: after)
    }

    var lastEventSeq: Int {
      lock.lock()
      defer { lock.unlock() }
      return events.last?["seq"] as? Int ?? 0
    }

    private func route(_ m: String, _ p: [String], _ q: [String: String], _ input: DemoJSON) -> Reply? {
      switch (m, p.count, p.first ?? "") {
      // Start, konto, urządzenia
      case ("GET", 2, "mobile") where p[1] == "bootstrap":
        return json(
          seed.bootstrap(unread: unread, pending: pending, lastSeq: events.last?["seq"] as? Int ?? 0))
      case ("GET", 2, "mobile") where p[1] == "devices": return json(seed.myDevices())
      case ("GET", 2, "auth") where p[1] == "me": return json(seed.authMe())
      case (_, 3, "auth") where p[1] == "me": return json(seed.authMe().merging(input) { $1 })
      case ("POST", _, "auth"):
        if p.last == "recovery-codes" { return json(["codes": (1...10).map { String(format: "demo-%04d-%04d", $0 * 37, $0 * 91) }]) }
        return empty()
      case (_, _, "mobile") where p[1] == "devices": return m == "DELETE" ? empty() : json(seed.myDevices()[0])
      case ("POST", 4, "mobile") where p[1] == "notifications": return empty()

      // Synchronizacja
      case ("GET", 1, "events"): return eventsPage(q)
      case ("GET", 2, "events") where p[1] == "heatmap": return json(seed.heatmap(weeks: Int(q["weeks"] ?? "") ?? 12))
      case ("POST", 3, "events"):
        return json(["objectType": "task", "objectKey": "WEB-1", "message": "Zmiana cofnięta."])
      case ("GET", 1, "notifications"):
        let items = q["unread"] == "true" ? notifications.filter { $0["readAt"] is NSNull } : notifications
        let limit = Int(q["limit"] ?? "") ?? 50
        return json(["items": Array(items.prefix(limit)), "unread": unread])
      case ("POST", 2, "notifications"):
        let ids = Set(input["ids"] as? [String] ?? [])
        let all = input["all"] as? Bool ?? false
        for i in notifications.indices where all || ids.contains(notifications[i]["id"] as? String ?? "") {
          if notifications[i]["readAt"] is NSNull { notifications[i]["readAt"] = seed.iso(Date()) }
        }
        return json(["unread": unread])
      case ("GET", 1, "search"): return search(q["q"] ?? "")
      case ("GET", _, "principals"):
        let text = (q["q"] ?? "").lowercased()
        let people = (DemoSeed.everyone + [DemoAssistant.person]).filter { text.isEmpty || $0.name.lowercased().contains(text) }
        return json(
          people.map { p -> DemoJSON in
            p.ref.merging(["mention": p.name.replacingOccurrences(of: " ", with: "."), "assignable": true]) { $1 }
          })
      case ("GET", 1, "dashboard"):
        return json(
          seed.dashboard(
            tasks: tasks, proposals: proposals, notifications: notifications, events: events, projects: projects))

      // Zadania i projekty
      case (_, _, "tasks"): return tasksRoute(m, p, q, input)
      case (_, _, "projects"): return projectsRoute(m, p, input)
      case ("GET", 1, "labels"): return json(seed.labelsWithCounts(tasks: tasks))
      case (_, 2, "labels"): return m == "DELETE" ? empty() : json(seed.label(0))
      case ("GET", 1, "saved-filters"): return json(seed.savedFilters())
      case ("POST", 1, "saved-filters"):
        return json(
          ["id": next(), "name": input["name"] ?? "Filtr", "query": input["query"] ?? [:], "createdAt": seed.iso(Date())],
          status: 201)
      case ("DELETE", 2, "saved-filters"): return empty()
      case (_, _, "comments"):
        if m == "DELETE" { return empty() }
        return json(comment(input["body"] as? String ?? ""))
      case ("POST", 1, "attachments"):
        return json(seed.attachments()[1], status: 201)
      case ("GET", 3, "attachments"):
        return Reply(contentType: "image/png", body: Self.placeholderPNG)
      case ("DELETE", 2, "attachments"): return empty()
      case ("GET", 1, "trash"): return json(seed.trash())
      case ("POST", 4, "trash"): return empty()

      // Treści
      case (_, _, "notes"): return notesRoute(m, p, q, input)
      case (_, _, "diagrams"): return diagramsRoute(m, p, input)
      case (_, _, "artifacts"): return artifactsRoute(m, p)

      // Propozycje
      case ("GET", 2, "proposals") where p[1] == "count": return json(["pending": pending])
      case ("GET", 1, "proposals"):
        let status = q["status"] ?? "pending"
        let items = status == "all" ? proposals : proposals.filter {
          status == "decided" ? $0["status"] as? String != "pending" : $0["status"] as? String == status
        }
        return json(items)
      case ("GET", 2, "proposals"): return proposals.first { $0["id"] as? String == p[1] }.map { json($0) }
      case ("GET", 3, "proposals"): return json(proposalPreview())
      case ("POST", 3, "proposals"):
        guard let i = proposals.firstIndex(where: { $0["id"] as? String == p[1] }) else { return nil }
        proposals[i]["status"] = p[2] == "accept" ? "accepted" : "rejected"
        proposals[i]["decidedBy"] = DemoSeed.me.ref
        proposals[i]["decidedAt"] = seed.iso(Date())
        proposals[i]["reason"] = input["reason"] ?? NSNull()
        return json(proposals[i])

      // Administracja
      case ("GET", 1, "users"): return json(seed.users())
      case ("PATCH", 2, "users"):
        return seed.users().first { $0["id"] as? String == p[1] }.map { json($0.merging(input) { $1 }) }
      case ("POST", 1, "users"):
        var user = seed.users()[1]
        user["id"] = next()
        user["email"] = input["email"] ?? "nowa.osoba@firma.pl"
        user["name"] = input["name"] ?? "Nowa osoba"
        return json(["user": user, "password": "Demo-Haslo-123"], status: 201)
      case (_, _, "users"): return empty()
      case ("GET", 1, "invitations"): return json(seed.invitations())
      case ("POST", 1, "invitations"):
        var invitation = seed.invitations()[0]
        invitation["id"] = next()
        invitation["email"] = input["email"] ?? "osoba@firma.pl"
        return json(invitation, status: 201)
      case (_, _, "invitations"): return p.last == "resend" ? json(seed.invitations()[0]) : empty()
      case (_, _, "agents"): return agentsRoute(m, p, q, input)
      case (_, _, "webhooks"): return webhooksRoute(m, p, q, input)
      case (_, _, "mobile") where p.count > 1 && p[1] == "admin": return mobileAdminRoute(m, p, input)
      case (_, _, "admin") where p.count > 1 && p[1] == "assistant":
        return assistant.adminRoute(m, p, q, input).map { json($0.1, status: $0.0) }
      case (_, _, "admin"): return mailRoute(m, p, input)

      // Czat i Tablica
      case (_, _, "chat"): return chatRoute(m, p, q, input)

      // Agent AI
      case (_, _, "assistant"):
        return assistant.route(m, p, q, input).map { status, body in status == 204 ? empty() : json(body, status: status) }
      default: return nil
      }
    }

    // MARK: Zadania

    private func tasksRoute(_ m: String, _ p: [String], _ q: [String: String], _ input: DemoJSON) -> Reply? {
      if p.count == 1 {
        if m == "POST" { return createTask(input) }
        var items = tasks
        if let project = q["project"] {
          items = items.filter { ($0["project"] as? DemoJSON)?["key"] as? String == project }
        }
        if let assignee = q["assignee"] {
          let id = assignee == "me" ? DemoSeed.me.id : assignee
          items = items.filter { ($0["assignee"] as? DemoJSON)?["id"] as? String == id }
        }
        if let text = q["q"]?.lowercased(), !text.isEmpty {
          items = items.filter { ($0["title"] as? String ?? "").lowercased().contains(text) }
        }
        return json(items)
      }
      let key = p[1]
      guard let index = taskIndex[key] else { return problem(404, "Nie znaleziono", "Zadanie \(key) nie istnieje.") }
      switch (m, p.count) {
      case ("GET", 2): return json(detail(tasks[index]))
      case ("PATCH", 2):
        update(index, input)
        return json(detail(tasks[index]))
      case ("DELETE", 2):
        tasks.remove(at: index)
        reindex()
        return empty()
      case ("GET", 3) where p[2] == "comments": return json(comments[key] ?? [])
      case ("POST", 3) where p[2] == "comments":
        let c = comment(input["body"] as? String ?? "")
        comments[key, default: []].append(c)
        tasks[index]["comments"] = (tasks[index]["comments"] as? Int ?? 0) + 1
        return json(c, status: 201)
      case ("GET", 3) where p[2] == "revisions": return json(seed.revisions(title: tasks[index]["title"] as? String ?? ""))
      case ("POST", 5): return json([:])
      default: return nil
      }
    }

    private func update(_ index: Int, _ input: DemoJSON) {
      var task = tasks[index]
      for field in ["title", "status", "priority", "dueDate", "position"] where input[field] != nil {
        task[field] = input[field]
      }
      if input.keys.contains("assigneeId") {
        if let id = input["assigneeId"] as? String, let person = DemoSeed.everyone.first(where: { $0.id == id }) {
          task["assignee"] = person.ref
        } else {
          task["assignee"] = nil
        }
      }
      if let description = input["description"] as? String { task["description"] = description }
      task["updatedAt"] = seed.iso(Date())
      tasks[index] = task
    }

    private func createTask(_ input: DemoJSON) -> Reply {
      let projectKey = input["projectKey"] as? String
      let prefix = projectKey ?? "ZAD"
      let number = tasks.filter { ($0["key"] as? String ?? "").hasPrefix(prefix + "-") }.count + 1
      var task = tasks[0]
      task["id"] = next()
      task["key"] = "\(prefix)-\(number)"
      task["title"] = input["title"] ?? "Nowe zadanie"
      task["status"] = input["status"] ?? "todo"
      task["priority"] = input["priority"] ?? "medium"
      task["dueDate"] = input["dueDate"] ?? NSNull()
      task["labels"] = []
      task["comments"] = 0
      task["attachmentCount"] = 0
      task["subtasks"] = ["total": 0, "done": 0]
      task["createdAt"] = seed.iso(Date())
      task["updatedAt"] = seed.iso(Date())
      task["position"] = Double(tasks.count + 1) * 1024
      if let parent = input["parentKey"] as? String, let p = taskIndex[parent] {
        task["parent"] = ["key": parent, "title": tasks[p]["title"] ?? ""]
      } else {
        task["parent"] = NSNull()
      }
      task["project"] = projects.first { $0["key"] as? String == projectKey }.map { p -> DemoJSON in
        ["key": p["key"] ?? "", "name": p["name"] ?? ""]
      }
      if let id = input["assigneeId"] as? String {
        task["assignee"] = DemoSeed.everyone.first { $0.id == id }?.ref
      } else {
        task["assignee"] = nil
      }
      tasks.append(task)
      reindex()
      return json(detail(task), status: 201)
    }

    private func detail(_ task: DemoJSON) -> DemoJSON {
      var json = task
      let key = task["key"] as? String ?? ""
      let featured = key == DemoSeed.featuredTask
      json["description"] =
        task["description"] as? String
        ?? (featured ? DemoSeed.taskDescription : "Szczegóły w notatce N-1. Termin uzgodniony z zespołem.")
      json["projectLeadId"] = DemoSeed.me.id
      json["updatedBy"] = DemoSeed.agents[0].ref
      json["attachments"] = featured ? seed.attachments() : []
      json["subtaskList"] = tasks.filter { ($0["parent"] as? DemoJSON)?["key"] as? String == key }
      json["pendingProposals"] = proposals.filter {
        $0["objectKey"] as? String == key && $0["status"] as? String == "pending"
      }.count
      return json
    }

    private func comment(_ body: String) -> DemoJSON {
      ["id": next(), "body": body, "author": DemoSeed.me.ref, "mentions": [], "createdAt": seed.iso(Date()), "editedAt": NSNull()]
    }

    // MARK: Projekty

    private func projectsRoute(_ m: String, _ p: [String], _ input: DemoJSON) -> Reply? {
      if p.count == 1 {
        if m == "POST" {
          var project = projects[1]
          project["id"] = next()
          project["key"] = input["key"] ?? "NOWY"
          project["name"] = input["name"] ?? "Nowy projekt"
          project["description"] = input["description"] ?? ""
          project["stats"] = ["tasks": 0, "done": 0, "notes": 0, "files": 0]
          projects.append(project)
          return json(project, status: 201)
        }
        return json(projects)
      }
      guard let index = projects.firstIndex(where: { $0["key"] as? String == p[1] }) else {
        return problem(404, "Nie znaleziono", "Projekt \(p[1]) nie istnieje.")
      }
      switch (m, p.count) {
      case ("GET", 2): return json(projects[index])
      case ("PATCH", 2):
        for field in ["name", "description", "status"] where input[field] != nil { projects[index][field] = input[field] }
        return json(projects[index])
      case ("DELETE", 2):
        projects.remove(at: index)
        return empty()
      case ("GET", 3) where p[2] == "attachments": return json(p[1] == "WEB" ? seed.attachments() : [])
      case ("GET", 3) where p[2] == "revisions": return json(seed.revisions(title: projects[index]["name"] as? String ?? ""))
      case ("GET", 3) where p[2] == "comments": return json(comments["project:\(p[1])"] ?? [])
      case ("POST", 3) where p[2] == "comments":
        let body = input["body"] as? String ?? ""
        let mine = comment(body)
        comments["project:\(p[1])", default: []].append(mine)
        // Wzmianka Agenta AI: odpowiedź w tym samym miejscu, jak na serwerze po przebiegu.
        if body.contains("@\(DemoAssistant.person.name)") || body.contains("@Agent") {
          var reply = comment(
            "W projekcie **\(projects[index]["name"] as? String ?? p[1])** są 3 zadania po terminie: #WEB-8, #WEB-11 i #WEB-14. "
              + "Najpilniejsze jest #WEB-11 (eksport raportu), termin minął 3 dni temu.")
          reply["author"] = DemoAssistant.person.ref
          comments["project:\(p[1])", default: []].append(reply)
        }
        return json(mine, status: 201)
      case ("POST", 5): return json([:])
      default: return nil
      }
    }

    // MARK: Notatki, diagramy, artefakty

    private func notesRoute(_ m: String, _ p: [String], _ q: [String: String], _ input: DemoJSON) -> Reply? {
      if p.count == 1 {
        if m == "POST" {
          var note = notes[0]
          note["id"] = next()
          note["key"] = "N-\(notes.count + 1)"
          note["title"] = input["title"] ?? "Nowa notatka"
          note["body"] = input["body"] ?? ""
          note["pinned"] = false
          notes.append(note)
          return json(note, status: 201)
        }
        var items = notes
        if let project = q["project"] {
          items = items.filter {
            project == "none" ? $0["project"] == nil : ($0["project"] as? DemoJSON)?["key"] as? String == project
          }
        }
        if let text = q["q"]?.lowercased(), !text.isEmpty {
          items = items.filter { ($0["title"] as? String ?? "").lowercased().contains(text) }
        }
        return json(
          items.map { note -> DemoJSON in
            var item = note
            item["excerpt"] = String((note["body"] as? String ?? "").replacingOccurrences(of: "#", with: "").prefix(140))
            for key in ["body", "createdBy", "createdAt", "attachments", "comments", "pendingProposals"] { item[key] = nil }
            return item
          })
      }
      guard let index = notes.firstIndex(where: { $0["key"] as? String == p[1] }) else {
        return problem(404, "Nie znaleziono", "Notatka \(p[1]) nie istnieje.")
      }
      switch (m, p.count) {
      case ("GET", 2): return json(notes[index])
      case ("PATCH", 2):
        for field in ["title", "body", "pinned"] where input[field] != nil { notes[index][field] = input[field] }
        notes[index]["updatedAt"] = seed.iso(Date())
        return json(notes[index])
      case ("DELETE", 2):
        notes.remove(at: index)
        return empty()
      case ("GET", 3) where p[2] == "comments": return json(index == 0 ? [seed.comments()[0]] : [])
      case ("POST", 3) where p[2] == "comments": return json(comment(input["body"] as? String ?? ""), status: 201)
      case ("GET", 3) where p[2] == "revisions": return json(seed.revisions(title: notes[index]["title"] as? String ?? ""))
      case ("POST", 5): return json([:])
      default: return nil
      }
    }

    private func diagramsRoute(_ m: String, _ p: [String], _ input: DemoJSON) -> Reply? {
      if p.count == 1 {
        if m == "POST" {
          var diagram = diagrams[0]
          diagram["id"] = next()
          diagram["key"] = "D-\(diagrams.count + 10)"
          diagram["title"] = input["title"] ?? "Nowy diagram"
          diagram["doc"] = ["schema": 1, "direction": "LR", "nodes": [], "edges": []]
          diagram["version"] = 1
          diagrams.append(diagram)
          return json(diagram.merging(["warnings": []]) { $1 }, status: 201)
        }
        return json(diagrams.map(seed.diagramListItem))
      }
      guard let index = diagrams.firstIndex(where: { $0["key"] as? String == p[1] }) else {
        return problem(404, "Nie znaleziono", "Diagram \(p[1]) nie istnieje.")
      }
      switch (m, p.count) {
      case ("GET", 2): return json(diagrams[index])
      case ("PATCH", 2):
        for field in ["title", "pinned"] where input[field] != nil { diagrams[index][field] = input[field] }
        return json(diagrams[index])
      case ("DELETE", 2):
        diagrams.remove(at: index)
        return empty()
      case ("POST", 3), ("PUT", 3):
        // Operacje i auto-układ: nowa wersja bez zmian w dokumencie (podgląd zapisu).
        diagrams[index]["version"] = (diagrams[index]["version"] as? Int ?? 1) + 1
        return json(diagrams[index].merging(["warnings": []]) { $1 })
      case ("GET", 3) where p[2] == "comments": return json([])
      case ("POST", 3) where p[2] == "comments": return json(comment(input["body"] as? String ?? ""), status: 201)
      case ("GET", 3) where p[2] == "revisions": return json(seed.revisions(title: diagrams[index]["title"] as? String ?? ""))
      default: return nil
      }
    }

    private func artifactsRoute(_ m: String, _ p: [String]) -> Reply? {
      let items = seed.artifacts()
      if p.count == 1 { return m == "POST" ? json(seed.artifact(items[1]), status: 201) : json(items) }
      guard let item = items.first(where: { $0["key"] as? String == p[1] }) else {
        return problem(404, "Nie znaleziono", "Artefakt \(p[1]) nie istnieje.")
      }
      switch (m, p.count) {
      case ("GET", 2), ("PATCH", 2): return json(seed.artifact(item))
      case ("DELETE", 2): return empty()
      case ("GET", 3):
        return Reply(
          contentType: "text/html; charset=utf-8", body: Data(DemoSeed.artifactHTML.utf8),
          headers: ["Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'"])
      default: return nil
      }
    }

    // MARK: Agenci i webhooki

    private func agentsRoute(_ m: String, _ p: [String], _ q: [String: String], _ input: DemoJSON) -> Reply? {
      if p.count == 1 {
        if m == "POST" {
          var agent = agents[1]
          agent["id"] = next()
          agent["name"] = input["name"] ?? "Nowy agent"
          agent["keys"] = []
          agents.append(agent)
          return json(["agent": agent, "secret": "ap_live_demo_\(UUID().uuidString.prefix(12))"], status: 201)
        }
        return json(agents)
      }
      guard let index = agents.firstIndex(where: { $0["id"] as? String == p[1] }) else {
        return problem(404, "Nie znaleziono", "Agent nie istnieje.")
      }
      let agent = agents[index]
      switch (m, p.count, p.count > 2 ? p[2] : "") {
      case ("GET", 2, _): return json(agent)
      case ("PATCH", 2, _):
        for field in ["name", "description", "status", "mode", "permissions", "scope", "selfWebhooks"] where input[field] != nil {
          agents[index][field] = input[field]
        }
        return json(agents[index])
      case ("GET", 3, "usage"): return json(seed.agentUsage(days: Int(q["days"] ?? "") ?? 7))
      case ("GET", 3, "audit"): return json(seed.agentAudit())
      case ("GET", 3, "permissions"): return json(seed.agentPermissions(agent, check: q["check"]))
      case ("POST", 3, "keys"), ("POST", 5, "keys"):
        let key = seed.agentKey(Int.random(in: 3000...9000), name: input["name"] as? String ?? "Nowy klucz", status: "active", days: 0)
        return json(["key": key, "secret": "ap_live_demo_\(UUID().uuidString.prefix(12))"], status: 201)
      case ("POST", 4, "keys"): return json(["revoked": (agent["keys"] as? [Any])?.count ?? 0])
      case ("PATCH", 4, "keys"): return json(agent)
      case ("DELETE", 4, "keys"): return empty()
      default: return nil
      }
    }

    private func webhooksRoute(_ m: String, _ p: [String], _ q: [String: String], _ input: DemoJSON) -> Reply? {
      let all = DemoSeed.agents.flatMap { seed.webhooks(agentId: $0.id) }
      if p.count == 1 {
        if m == "POST" {
          var hook = all[0]
          hook["id"] = next()
          hook["url"] = input["url"] ?? hook["url"]
          return json(["webhook": hook, "secret": "whsec_demo_\(UUID().uuidString.prefix(12))"], status: 201)
        }
        return json(seed.webhooks(agentId: q["agentId"] ?? ""))
      }
      let hook = all.first { $0["id"] as? String == p[1] } ?? all[0]
      switch (m, p.count) {
      case ("GET", 2): return json(hook)
      case ("PATCH", 2): return json(hook.merging(input) { $1 })
      case ("DELETE", 2): return empty()
      case ("POST", 3) where p[2] == "rotate-secret":
        return json(["webhook": hook, "secret": "whsec_demo_\(UUID().uuidString.prefix(12))"], status: 201)
      case ("POST", 3): return json(seed.webhookDeliveries()[0], status: 201)
      case ("GET", 3): return json(seed.webhookDeliveries())
      case ("POST", 5): return json(seed.webhookDeliveries()[2], status: 201)
      default: return nil
      }
    }

    // MARK: Aplikacja mobilna i poczta

    private func mobileAdminRoute(_ m: String, _ p: [String], _ input: DemoJSON) -> Reply? {
      let section = p.count > 2 ? p[2] : ""
      switch (m, section, p.count) {
      case ("GET", "keys", 3): return json(seed.appKeys())
      case ("POST", "keys", _) where p.last == "revoke":
        var key = seed.appKeys()[0]
        key["status"] = "revoked"
        key["revokedAt"] = seed.iso(Date())
        return json(key)
      case ("POST", "keys", _):
        var key = seed.appKeys()[0]
        key["id"] = next()
        key["name"] = input["name"] ?? key["name"]
        let secret = "ap_app_demo_\(UUID().uuidString.prefix(16))"
        return json(
          ["key": key, "secret": secret, "connectUri": "agentsproject://connect?server=\(Self.url.absoluteString)&key=\(secret)"],
          status: 201)
      case ("GET", "settings", 3): return json(seed.mobileSettings())
      case ("PATCH", "settings", 3): return json(seed.mobileSettings().merging(input) { $1 })
      case ("GET", "devices", 3): return json(seed.adminDevices())
      case ("POST", "devices", 5): return empty()
      case ("POST", "push-credentials", 4):
        return json(["status": seed.pushStatus(), "devices": 2])
      case (_, "push-credentials", 3):
        guard m == "DELETE" else { return json(seed.pushStatus()) }
        let removed: DemoJSON = [
          "configured": false, "keyId": NSNull(), "teamId": NSNull(), "bundleId": NSNull(), "updatedAt": NSNull(),
          "lastTestAt": NSNull(), "lastTestOk": NSNull(), "lastError": NSNull(), "mode": "direct", "active": false,
          "relay": seed.pushRelay(),
        ]
        return json(removed)
      default: return nil
      }
    }

    private func mailRoute(_ m: String, _ p: [String], _ input: DemoJSON) -> Reply? {
      let section = p.count > 2 ? p[2] : ""
      switch (m, p.count > 1 ? p[1] : "", section) {
      case ("GET", "mail", "overview"): return json(seed.mailOverview())
      case ("GET", "mail", "settings"): return json(seed.mailSettings())
      case ("PUT", "mail", "settings"): return json(seed.mailSettings().merging(input) { $1 })
      case ("GET", "mail", "dns"): return json(seed.mailDns())
      case ("POST", "mail", "test"):
        return json(["ok": true, "error": NSNull(), "ms": 412, "settings": seed.mailSettings()])
      case ("GET", "mail", "deliveries"): return json(seed.mailDeliveries())
      case ("POST", "mail", "deliveries"):
        return json(((seed.mailDeliveries()["items"] as? [DemoJSON]) ?? [])[2].merging(["status": "queued"]) { $1 })
      case (_, "mail", "suppressions"): return json(seed.mailSuppressions())
      case (_, "mail", "templates"): return json(seed.mailTemplates())
      case ("GET", "notifications", "policy"): return json(seed.notificationPolicy())
      case ("PUT", "notifications", "policy"): return json(seed.notificationPolicy())
      default: return nil
      }
    }

    // MARK: Czat

    private func chatRoute(_ m: String, _ p: [String], _ q: [String: String], _ input: DemoJSON) -> Reply? {
      let artifacts = seed.artifacts()
      let lookup: DemoChat.Lookup = { key in
        if let i = self.taskIndex[key] {
          let t = self.tasks[i]
          return (t["title"] as? String ?? key, t["status"] as? String, t["project"] as? DemoJSON)
        }
        for list in [self.notes, self.diagrams, artifacts] {
          if let o = list.first(where: { $0["key"] as? String == key }) {
            return (o["title"] as? String ?? key, nil, o["project"] as? DemoJSON)
          }
        }
        if let project = self.projects.first(where: { $0["key"] as? String == key }) {
          return (project["name"] as? String ?? key, nil, nil)
        }
        return nil
      }
      guard let (status, body) = chat.route(m, p, q, input, lookup: lookup) else { return nil }
      if status == 204 { return empty() }
      var reply = json(body, status: status)
      if status >= 400 { reply.contentType = "application/problem+json" }
      return reply
    }

    // MARK: Pomocnicze

    private var unread: Int { notifications.filter { $0["readAt"] is NSNull }.count }
    private var pending: Int { proposals.filter { $0["status"] as? String == "pending" }.count }

    private func eventsPage(_ q: [String: String]) -> Reply {
      let limit = Int(q["limit"] ?? "") ?? 50
      if let after = q["after"].flatMap(Int.init) {
        let items = events.filter { ($0["seq"] as? Int ?? 0) > after }.prefix(limit)
        return json(["items": Array(items), "nextCursor": items.last?["seq"] as? Int ?? after])
      }
      var items = Array(events.reversed())
      if let before = q["before"].flatMap(Int.init) { items = items.filter { ($0["seq"] as? Int ?? 0) < before } }
      if let actor = q["actorId"] { items = items.filter { ($0["actor"] as? DemoJSON)?["id"] as? String == actor } }
      if q["actor"] == "agents" { items = items.filter { ($0["actor"] as? DemoJSON)?["kind"] as? String == "agent" } }
      if q["actor"] == "humans" { items = items.filter { ($0["actor"] as? DemoJSON)?["kind"] as? String == "user" } }
      if let project = q["project"] { items = items.filter { ($0["project"] as? DemoJSON)?["key"] as? String == project } }
      let page = Array(items.prefix(limit))
      return json(["items": page, "nextCursor": page.last?["seq"] as? Int ?? 0])
    }

    private func search(_ text: String) -> Reply {
      let needle = text.lowercased()
      guard !needle.isEmpty else { return json([]) }
      var hits: [DemoJSON] = []
      for t in tasks where (t["title"] as? String ?? "").lowercased().contains(needle) || (t["key"] as? String ?? "").lowercased() == needle {
        var hit: DemoJSON = ["type": "task", "key": t["key"] ?? "", "title": t["title"] ?? "", "subtitle": t["key"] ?? ""]
        hit["project"] = t["project"]
        hits.append(hit)
        if hits.count >= 20 { break }
      }
      for n in notes where (n["title"] as? String ?? "").lowercased().contains(needle) {
        var hit: DemoJSON = ["type": "note", "key": n["key"] ?? "", "title": n["title"] ?? "", "subtitle": "Notatka"]
        hit["project"] = n["project"]
        hits.append(hit)
      }
      for p in projects where (p["name"] as? String ?? "").lowercased().contains(needle) {
        hits.append(["type": "project", "key": p["key"] ?? "", "title": p["name"] ?? "", "subtitle": "Projekt"])
      }
      for d in diagrams where (d["title"] as? String ?? "").lowercased().contains(needle) {
        hits.append(["type": "diagram", "key": d["key"] ?? "", "title": d["title"] ?? "", "subtitle": "Diagram"])
      }
      return json(hits)
    }

    private func proposalPreview() -> DemoJSON {
      let svg = """
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 160"><rect x="10" y="50" width="140" height="56" rx="8" \
        fill="#e9f2ff" stroke="#0052cc"/><text x="80" y="83" text-anchor="middle" font-family="sans-serif" font-size="14">API \
        /api/v1</text><rect x="270" y="50" width="140" height="56" rx="8" fill="#dcfff1" stroke="#22a06b" stroke-width="3"/>\
        <text x="340" y="83" text-anchor="middle" font-family="sans-serif" font-size="14">Redis</text><path d="M150 78 L270 78" \
        stroke="#22a06b" stroke-width="2"/></svg>
        """
      return [
        "svg": svg,
        "changes": [
          "nodes": ["added": ["redis"], "changed": [], "removed": []], "edges": ["added": ["e10"], "changed": [], "removed": []],
        ],
        "summary": "Dodany węzeł Redis i połączenie z API.", "baseVersion": 12, "currentVersion": 12, "error": NSNull(),
      ]
    }

    private func next() -> String {
      counter += 1
      return DemoSeed.uuid(counter)
    }

    private func json(_ value: Any, status: Int = 200) -> Reply {
      let data = (try? JSONSerialization.data(withJSONObject: value, options: [.withoutEscapingSlashes])) ?? Data("{}".utf8)
      return Reply(status: status, body: data)
    }

    private func empty() -> Reply { Reply(status: 204) }

    private func problem(_ status: Int, _ title: String, _ detail: String) -> Reply {
      var reply = json(["type": "about:blank", "title": title, "status": status, "detail": detail], status: status)
      reply.contentType = "application/problem+json"
      return reply
    }

    /// Mały PNG (szary kwadrat 2×2) jako treść załączników-obrazów.
    static let placeholderPNG = Data(
      base64Encoded:
        "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVR42mNkYPhfz0AEYBxVSF+FAAhKDveksOjmAAAAAElFTkSuQmCC"
    ) ?? Data()
  }
#endif

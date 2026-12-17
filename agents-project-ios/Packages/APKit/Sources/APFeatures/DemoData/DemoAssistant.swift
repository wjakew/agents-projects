#if DEBUG
  import APCore
  import Foundation

  /// Agent AI w trybie pokazowym (ADR-029): rozmowy, przebiegi ze zdarzeniami strumienia, potwierdzenia
  /// i panel administratora w pamięci, bez modelu i bez sieci. Odpowiedź wybiera prosty scenariusz po słowach
  /// w wiadomości: „usuń”/„posprzątaj” prosi o potwierdzenie, reszta szuka zadań i podsumowuje.
  /// Dostęp tylko z `DemoServer` pod jego blokadą.
  final class DemoAssistant {
    static let person = DemoPerson(n: 100, name: "Agent AI", email: "", color: "#6e5dc6", kind: "agent", role: "")

    struct Run {
      var id: String
      var conversationId: String?
      var status: String
      var trigger = "chat"
      var steps = 0
      var writes = 0
      var createdAt: Date
      var finishedAt: Date?
      /// Zdarzenia strumienia (numer = indeks); `run.finished` kończy odcinek przebiegu.
      var events: [DemoJSON] = []
      /// Wiadomość agenta tego przebiegu.
      var messageId: String?
      /// Potwierdzenie, na które czeka (scenariusz usuwania).
      var pendingCallId: String?
    }

    struct Conversation {
      var id: String
      var title: String
      var context: DemoJSON?
      var createdAt: Date
      var updatedAt: Date
      var archived = false
      var messages: [DemoJSON] = []
      var lastRunId: String?
    }

    private let seed: DemoSeed
    private let tasks: () -> [DemoJSON]
    private var conversations: [Conversation] = []
    private var runs: [String: Run] = [:]
    private var settings: DemoJSON
    private var counter = 80_000
    private var usedToday = 12

    init(seed: DemoSeed, tasks: @escaping () -> [DemoJSON]) {
      self.seed = seed
      self.tasks = tasks
      settings = [
        "enabled": true, "provider": "anthropic", "model": "claude-opus-5-5", "baseUrl": NSNull(), "apiKeySet": true,
        "apiKeyHint": "a3f9", "displayName": "Agent AI", "instructions": "Odpowiadaj krótko, po polsku.",
        "allowedRoles": ["admin", "member", "viewer"], "mentionsEnabled": true, "answerAgents": false,
        "monthlyBudgetUsd": 150, "dailyRequestsPerUser": 200, "maxSteps": 12, "maxWritesPerRun": 20,
        "priceInputUsd": 4, "priceOutputUsd": 20, "priceCachedUsd": 0.2, "retentionDays": 90,
        "lastTestAt": seed.ago(minutes: 90), "lastTestOk": true, "lastError": NSNull(), "monthCostUsd": 41.2,
        "principalId": Self.person.id, "updatedAt": seed.ago(days: 2),
      ]
      seedConversations()
    }

    private func next() -> String {
      counter += 1
      return DemoSeed.uuid(counter)
    }

    // MARK: Trasy

    /// `/assistant/*`: status, rozmowy, przebiegi. Zwraca (status HTTP, treść) albo nil (404).
    func route(_ m: String, _ p: [String], _ q: [String: String], _ input: DemoJSON) -> (Int, Any)? {
      switch (m, p.count) {
      case ("GET", 1): return (200, status())
      case ("GET", 2) where p[1] == "conversations": return (200, list(q))
      case ("POST", 2) where p[1] == "conversations":
        let text = (input["message"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return problem(400, "Napisz wiadomość") }
        let now = Date()
        var c = Conversation(
          id: next(), title: Self.title(text), context: input["context"] as? DemoJSON, createdAt: now, updatedAt: now)
        conversations.insert(c, at: 0)
        let start = startRun(&c, text: text)
        replace(c)
        return (202, start)
      case ("GET", 3) where p[1] == "conversations":
        guard let c = conversations.first(where: { $0.id == p[2] }) else { return problem(404, "Rozmowa nie istnieje.") }
        return (200, detail(c))
      case ("PATCH", 3) where p[1] == "conversations":
        guard var c = conversations.first(where: { $0.id == p[2] }) else { return problem(404, "Rozmowa nie istnieje.") }
        if let title = input["title"] as? String { c.title = title }
        if let archived = input["archived"] as? Bool { c.archived = archived }
        replace(c)
        return (200, dto(c))
      case ("DELETE", 3) where p[1] == "conversations":
        conversations.removeAll { $0.id == p[2] }
        return (204, [:] as DemoJSON)
      case ("POST", 4) where p[1] == "conversations" && p[3] == "messages":
        guard var c = conversations.first(where: { $0.id == p[2] }) else { return problem(404, "Rozmowa nie istnieje.") }
        if let last = c.lastRunId, let run = runs[last], ["queued", "running", "awaiting_confirmation"].contains(run.status) {
          return problem(409, "Agent jeszcze odpowiada na poprzednią wiadomość.")
        }
        let text = (input["message"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return problem(400, "Napisz wiadomość") }
        let start = startRun(&c, text: text)
        replace(c)
        return (202, start)
      case ("GET", 3) where p[1] == "runs":
        return runs[p[2]].map { (200, runDto($0)) } ?? problem(404, "Przebieg nie istnieje.")
      case ("POST", 4) where p[1] == "runs" && p[3] == "confirm":
        guard var run = runs[p[2]], run.status == "awaiting_confirmation" else {
          return problem(409, "Przebieg nie czeka na potwierdzenie.")
        }
        confirm(&run, approve: input["approve"] as? Bool ?? false)
        runs[run.id] = run
        // Jak na serwerze: po decyzji przebieg biegnie dalej, a resztę odpowiedzi niesie strumień.
        var running = runDto(run)
        running["status"] = "running"
        return (200, running)
      case ("POST", 4) where p[1] == "runs" && p[3] == "cancel":
        guard var run = runs[p[2]] else { return problem(404, "Przebieg nie istnieje.") }
        if ["queued", "running", "awaiting_confirmation"].contains(run.status) {
          run.status = "cancelled"
          run.finishedAt = Date()
          runs[run.id] = run
        }
        return (200, runDto(run))
      default: return nil
      }
    }

    /// Zdarzenia strumienia do wysłania: po `after` albo (bez niego) ostatni odcinek przebiegu.
    func streamEvents(run id: String, after: Int?) -> [(Int, DemoJSON)] {
      guard let run = runs[id] else { return [] }
      let indexed = Array(run.events.enumerated())
      if let after { return indexed.filter { $0.offset > after } }
      let pauses = indexed.filter { $0.element["type"] as? String == "run.finished" }.map(\.offset)
      let cut = pauses.count > 1 ? pauses[pauses.count - 2] : -1
      return indexed.filter { $0.offset > cut }
    }

    /// `/admin/assistant/*`.
    func adminRoute(_ m: String, _ p: [String], _ q: [String: String], _ input: DemoJSON) -> (Int, Any)? {
      switch (m, p.count, p.count > 2 ? p[2] : "") {
      case ("GET", 3, "settings"): return (200, settings)
      case ("PUT", 3, "settings"):
        for (k, v) in input where !["apiKey", "clearApiKey"].contains(k) { settings[k] = v }
        if let key = input["apiKey"] as? String, !key.isEmpty {
          settings["apiKeySet"] = true
          settings["apiKeyHint"] = String(key.suffix(4))
        }
        if input["clearApiKey"] as? Bool == true {
          settings["apiKeySet"] = false
          settings["apiKeyHint"] = NSNull()
        }
        settings["updatedAt"] = seed.iso(Date())
        return (200, settings)
      case ("POST", 3, "test"):
        return (200, ["ok": true, "model": input["model"] ?? settings["model"] ?? "", "latencyMs": 640, "tools": true, "message": "Połączenie działa."])
      case ("POST", 3, "models"):
        return (
          200,
          [
            "models": [
              ["id": "claude-opus-5-5", "name": "Claude Opus 5.5"], ["id": "claude-sonnet-5-5", "name": "Claude Sonnet 5.5"],
              ["id": "claude-haiku-5-5", "name": "Claude Haiku 5.5"],
            ]
          ])
      case ("GET", 3, "usage"): return (200, usage(days: Int(q["days"] ?? "") ?? 30))
      case ("GET", 3, "runs"):
        var items = adminRuns()
        if q["errors"] == "true" { items = items.filter { $0["status"] as? String == "failed" } }
        if let trigger = q["trigger"] { items = items.filter { $0["trigger"] as? String == trigger } }
        return (200, items)
      case ("GET", 4, "runs"):
        guard var run = adminRuns().first(where: { $0["id"] as? String == p[3] }) else { return problem(404, "Przebieg nie istnieje.") }
        run["toolCalls"] = [
          ["tool": "search_tasks", "status": "ok", "summary": "4 wyniki", "write": false, "args": NSNull(), "durationMs": 120, "createdAt": seed.ago(minutes: 30)],
          ["tool": "update_task", "status": "ok", "summary": "WEB-8: osoba", "write": true, "args": NSNull(), "durationMs": 210, "createdAt": seed.ago(minutes: 30)],
        ]
        run["reply"] = run["trigger"] as? String == "mention" ? "Dodałem listę kontrolną z 6 punktami do opisu zadania." : NSNull()
        return (200, run)
      default: return nil
      }
    }

    // MARK: Przebiegi

    private func startRun(_ c: inout Conversation, text: String) -> DemoJSON {
      let now = Date()
      let user: DemoJSON = [
        "id": next(), "role": "user", "runId": NSNull(), "content": [["type": "text", "text": text]], "createdAt": seed.iso(now),
      ]
      c.messages.append(user)
      c.updatedAt = now
      usedToday += 1
      var run = Run(id: next(), conversationId: c.id, status: "running", createdAt: now)
      let messageId = next()
      run.messageId = messageId
      let lower = text.lowercased()
      var blocks: [DemoJSON] = []
      run.events.append(["type": "run.started", "runId": run.id])
      if ["usuń", "usun", "posprzątaj", "posprzataj", "skasuj"].contains(where: lower.contains) {
        tool(&run, &blocks, "search_tasks", summary: "3 zadania w Gotowe starsze niż 30 dni")
        let callId = "call-\(counter)"
        let detail = "Przeniosę do kosza:\n- #\(key(0)) \(title(0))\n- #\(key(1)) \(title(1))\n- #\(key(2)) \(title(2))"
        let confirm: DemoJSON = ["type": "confirm", "callId": callId, "tool": "delete_task", "title": "Przenieść 3 zadania do kosza?", "detail": detail, "status": "pending"]
        blocks.append(confirm)
        run.events.append(["type": "confirm.required", "callId": callId, "tool": "delete_task", "title": confirm["title"]!, "detail": detail])
        run.pendingCallId = callId
        run.status = "awaiting_confirmation"
      } else {
        tool(&run, &blocks, "search_tasks", summary: "\(min(tasks().count, 4)) wyniki")
        tool(&run, &blocks, "get_task", summary: key(0), object: object(0))
        let reply =
          "Najpilniejsze są **#\(key(0))** (\(title(0))) i #\(key(1)). Termin #\(key(0)) mija dziś, a zadanie nie ma jeszcze recenzenta.\n\n"
          + "Proponuję:\n- przypisać recenzję do Piotra,\n- przesunąć #\(key(2)) na przyszły tydzień."
        say(&run, &blocks, reply)
        run.status = "succeeded"
        run.finishedAt = Date()
      }
      let message: DemoJSON = ["id": messageId, "role": "assistant", "runId": run.id, "content": blocks, "createdAt": seed.iso(Date())]
      c.messages.append(message)
      c.lastRunId = run.id
      run.events.append(["type": "run.finished", "run": runDto(run), "message": message])
      runs[run.id] = run
      var queued = runDto(run)
      queued["status"] = "queued"
      return ["conversation": dto(c), "message": user, "run": queued]
    }

    private func confirm(_ run: inout Run, approve: Bool) {
      guard let ci = conversations.firstIndex(where: { $0.id == run.conversationId }),
        let mi = conversations[ci].messages.firstIndex(where: { $0["id"] as? String == run.messageId })
      else { return }
      var blocks = conversations[ci].messages[mi]["content"] as? [DemoJSON] ?? []
      for i in blocks.indices where blocks[i]["callId"] as? String == run.pendingCallId {
        blocks[i]["status"] = approve ? "approved" : "rejected"
      }
      run.status = "running"
      run.pendingCallId = nil
      if approve {
        for i in 0..<3 { tool(&run, &blocks, "delete_task", summary: "#\(key(i)) w koszu", object: object(i), write: true) }
        say(&run, &blocks, "Gotowe: przeniosłem 3 zadania do kosza. Możesz je przywrócić z Kosza projektu.")
      } else {
        say(&run, &blocks, "W porządku, niczego nie usuwam.")
      }
      run.status = "succeeded"
      run.finishedAt = Date()
      conversations[ci].messages[mi]["content"] = blocks
      conversations[ci].updatedAt = Date()
      run.events.append(["type": "run.finished", "run": runDto(run), "message": conversations[ci].messages[mi]])
    }

    private func tool(
      _ run: inout Run, _ blocks: inout [DemoJSON], _ name: String, summary: String, object: DemoJSON? = nil, write: Bool = false
    ) {
      let callId = "call-\(counter)-\(run.events.count)"
      let label = AssistantTools.label(name)
      run.events.append(["type": "tool.started", "callId": callId, "tool": name, "label": label, "write": write])
      run.events.append(["type": "tool.finished", "callId": callId, "status": "ok", "summary": summary, "object": object ?? NSNull()])
      blocks.append(["type": "tool", "callId": callId, "tool": name, "label": label, "status": "ok", "write": write, "summary": summary, "object": object ?? NSNull()])
      run.steps += 1
      if write { run.writes += 1 }
    }

    /// Tekst odpowiedzi w kawałkach po kilka słów (pisanie na żywo).
    private func say(_ run: inout Run, _ blocks: inout [DemoJSON], _ text: String) {
      var chunk = ""
      for (i, word) in text.split(separator: " ", omittingEmptySubsequences: false).enumerated() {
        chunk += (i == 0 ? "" : " ") + word
        if chunk.count > 14 {
          run.events.append(["type": "text.delta", "text": chunk])
          chunk = ""
        }
      }
      if !chunk.isEmpty { run.events.append(["type": "text.delta", "text": chunk]) }
      blocks.append(["type": "text", "text": text])
    }

    // MARK: Kształty

    private func status() -> DemoJSON {
      [
        "enabled": settings["enabled"] ?? true, "available": settings["enabled"] as? Bool ?? true, "reason": NSNull(),
        "name": settings["displayName"] ?? "Agent AI", "principalId": Self.person.id, "provider": settings["provider"] ?? "anthropic",
        "model": settings["model"] ?? "", "readOnly": false, "mentionsEnabled": settings["mentionsEnabled"] ?? true,
        "limit": ["daily": settings["dailyRequestsPerUser"] ?? 200, "usedToday": usedToday],
      ]
    }

    private func list(_ q: [String: String]) -> [DemoJSON] {
      var items = conversations.filter { !$0.archived }
      if let text = q["q"]?.lowercased(), !text.isEmpty { items = items.filter { $0.title.lowercased().contains(text) } }
      if let before = q["before"], let i = items.firstIndex(where: { $0.id == before }) { items = Array(items[(i + 1)...]) }
      return items.prefix(Int(q["limit"] ?? "") ?? 50).map(dto)
    }

    private func dto(_ c: Conversation) -> DemoJSON {
      [
        "id": c.id, "title": c.title, "context": c.context ?? NSNull(), "source": "app", "createdAt": seed.iso(c.createdAt),
        "updatedAt": seed.iso(c.updatedAt), "archived": c.archived,
        "lastRunStatus": c.lastRunId.flatMap { runs[$0]?.status } ?? NSNull(),
      ]
    }

    private func detail(_ c: Conversation) -> DemoJSON {
      var out = dto(c)
      out["messages"] = c.messages
      let active = c.lastRunId.flatMap { runs[$0] }.flatMap { ["queued", "running", "awaiting_confirmation"].contains($0.status) ? $0 : nil }
      out["activeRun"] = active.map(runDto) ?? NSNull()
      return out
    }

    private func runDto(_ r: Run) -> DemoJSON {
      [
        "id": r.id, "trigger": r.trigger, "status": r.status, "conversationId": r.conversationId ?? NSNull(),
        "model": settings["model"] ?? "", "steps": r.steps, "writes": r.writes,
        "usage": ["inputTokens": 1800 * max(r.steps, 1), "cachedTokens": 900, "outputTokens": 240, "costUsd": 0.012 * Double(max(r.steps, 1))],
        "latencyMs": r.finishedAt.map { _ in 2400 } ?? NSNull(), "error": NSNull(), "createdAt": seed.iso(r.createdAt),
        "finishedAt": r.finishedAt.map(seed.iso) ?? NSNull(),
      ]
    }

    private func replace(_ c: Conversation) {
      conversations.removeAll { $0.id == c.id }
      conversations.insert(c, at: 0)
      conversations.sort { $0.updatedAt > $1.updatedAt }
    }

    private func problem(_ status: Int, _ detail: String) -> (Int, Any) {
      (status, ["type": "about:blank", "title": detail, "status": status, "detail": detail])
    }

    static func title(_ text: String) -> String {
      let line = text.split(separator: "\n").first.map(String.init) ?? text
      return line.count > 60 ? String(line.prefix(57)) + "…" : line
    }

    private func key(_ i: Int) -> String {
      let list = tasks()
      return list.isEmpty ? "WEB-\(i + 1)" : list[i % list.count]["key"] as? String ?? "WEB-\(i + 1)"
    }

    private func title(_ i: Int) -> String {
      let list = tasks()
      return list.isEmpty ? "Zadanie" : list[i % list.count]["title"] as? String ?? "Zadanie"
    }

    private func object(_ i: Int) -> DemoJSON { ["type": "task", "key": key(i), "title": title(i), "status": "in_progress"] }

    // MARK: Dane startowe

    private func seedConversations() {
      let samples: [(String, Double, String, String)] = [
        ("Podsumowanie sprintu 48", 3 * 1440, "Podsumuj sprint 48 w projekcie WEB.",
         "Sprint 48: zamknięto **23 zadania**, 4 przechodzą dalej (#\(key(0)), #\(key(1))). Najwięcej pracy poszło w eksport raportów."),
        ("Notatka z planowania Q1", 5 * 1440, "Zrób notatkę z planowania Q1 i zadania w MOB.",
         "Utworzyłem notatkę „Planowanie Q1” i 5 zadań w projekcie #MOB."),
        ("\(key(2)) · uprawnienia ról", 100, "Co zostało do zrobienia w \(key(2))?",
         "Do zrobienia zostały 3 punkty z listy kontrolnej. Dopisałem je do opisu #\(key(2))."),
      ]
      for (title, minutes, question, answer) in samples {
        let at = seed.now.addingTimeInterval(-minutes * 60)
        let runId = next()
        var c = Conversation(id: next(), title: title, createdAt: at, updatedAt: at)
        c.messages = [
          ["id": next(), "role": "user", "runId": NSNull(), "content": [["type": "text", "text": question]], "createdAt": seed.iso(at)],
          [
            "id": next(), "role": "assistant", "runId": runId,
            "content": [
              ["type": "tool", "callId": "s-\(runId)", "tool": "search_tasks", "label": AssistantTools.label("search_tasks"), "status": "ok", "write": false, "summary": "wyniki", "object": NSNull()],
              ["type": "text", "text": answer],
            ],
            "createdAt": seed.iso(at.addingTimeInterval(8)),
          ],
        ]
        c.lastRunId = runId
        runs[runId] = Run(id: runId, conversationId: c.id, status: "succeeded", steps: 1, createdAt: at, finishedAt: at)
        conversations.append(c)
      }
      conversations.sort { $0.updatedAt > $1.updatedAt }
    }

    private func usage(days: Int) -> DemoJSON {
      let daily: [DemoJSON] = (0..<min(days, 30)).reversed().map { i in
        let runs = [42, 96, 75, 81, 63, 17, 44][i % 7]
        return ["day": seed.day(-i), "runs": runs, "costUsd": Double(runs) * 0.03, "tokens": runs * 2500]
      }
      let people = DemoSeed.people.prefix(4)
      return [
        "days": days,
        "totals": [
          "runs": 1284, "chatRuns": 1003, "mentionRuns": 281, "inputTokens": 2_400_000, "cachedTokens": 600_000,
          "outputTokens": 210_000, "costUsd": 41.2, "toolCalls": 3900, "writes": 412, "errors": 7, "p95Ms": 9200,
        ],
        "monthCostUsd": settings["monthCostUsd"] ?? 41.2, "monthlyBudgetUsd": settings["monthlyBudgetUsd"] ?? 150,
        "daily": daily,
        "users": people.enumerated().map { i, p in ["user": p.ref, "runs": 400 - i * 80, "costUsd": 14.0 - Double(i) * 3, "usedToday": 12 - i * 3] },
        "tools": [
          ["tool": "search_tasks", "calls": 1210, "errors": 2], ["tool": "get_task", "calls": 980, "errors": 0],
          ["tool": "update_task", "calls": 310, "errors": 3], ["tool": "add_comment", "calls": 120, "errors": 0],
        ],
      ]
    }

    private func adminRuns() -> [DemoJSON] {
      let rows: [(String, String, String, Int, String, String)] = [
        (DemoSeed.me.name, "mention", "Wzmianka w \(key(2))", 3, "succeeded", seed.ago(minutes: 30)),
        (DemoSeed.me.name, "chat", "Porządki w Tablicy", 1, "awaiting_confirmation", seed.ago(minutes: 90)),
        (DemoSeed.people[1].name, "mention", "Czat #wydania", 0, "failed", seed.ago(minutes: 120)),
        (DemoSeed.people[2].name, "chat", "Podsumowanie sprintu 48", 2, "succeeded", seed.ago(days: 1)),
      ]
      return rows.enumerated().map { i, r in
        let person = DemoSeed.people.first { $0.name == r.0 } ?? DemoSeed.me
        return [
          "id": DemoSeed.uuid(85_000 + i), "trigger": r.1, "status": r.4, "conversationId": NSNull(), "model": "claude-opus-5-5",
          "steps": r.3, "writes": r.3 > 1 ? 1 : 0,
          "usage": ["inputTokens": 2000 * max(r.3, 1), "cachedTokens": 0, "outputTokens": 300, "costUsd": 0.02 * Double(max(r.3, 1))],
          "latencyMs": 2100, "error": r.4 == "failed" ? "Dostawca: przekroczono limit zapytań." : NSNull(), "createdAt": r.5,
          "finishedAt": r.5, "requestedBy": person.ref, "where": r.2, "objectType": r.1 == "mention" ? "task" : NSNull(),
          "objectKey": r.1 == "mention" ? key(2) : NSNull(),
        ]
      }
    }
  }
#endif

#if DEBUG
  import APCore
  import Foundation

  /// Konto, pulpit i panele administracji w danych pokazowych.
  extension DemoSeed {
    static let instanceId = "00000000-0000-4000-8000-00000000d3e0"
    static let notificationTypes = ["mention", "assigned", "comment", "proposal", "proposal_decided"]

    // MARK: Konto i start

    func authMe() -> DemoJSON {
      let me = Self.me
      return [
        "id": me.id, "email": me.email, "name": me.name, "role": me.role, "avatarColor": me.color, "totpEnabled": true,
        "notifyEmail": true,
        "emailTypes": Self.notificationTypes.map { t -> DemoJSON in
          ["type": t, "enabled": t != "comment", "locked": t == "mention"]
        },
        "setup": NSNull(), "recoveryCodesLeft": 8,
      ]
    }

    func device(_ n: Int, name: String, model: String, current: Bool, days: Double) -> DemoJSON {
      [
        "id": Self.uuid(n), "name": name, "model": model, "osVersion": "27.0", "appVersion": "1.0",
        "push": [
          "enabled": current, "environment": "sandbox", "pushTypes": Self.notificationTypes,
          "quietHours": ["start": "22:00", "end": "07:00", "timeZone": "Europe/Warsaw"],
        ],
        "attest": "development", "lastSeenAt": ago(days: days), "createdAt": ago(days: 40 + days), "current": current,
      ]
    }

    func myDevices() -> [DemoJSON] {
      [
        device(1201, name: "iPhone Anny", model: "iPhone18,1", current: true, days: 0),
        device(1202, name: "iPad Anny", model: "iPad16,3", current: false, days: 2),
      ]
    }

    func policy() -> DemoJSON {
      [
        "idleDays": 30, "maxDays": 90, "requireBiometric": false, "requireAttest": false, "pushContentMode": "title",
        "pinnedSpki": [],
      ]
    }

    func bootstrap(unread: Int, pending: Int, lastSeq: Int) -> DemoJSON {
      [
        "me": authMe(), "device": myDevices()[0], "unreadNotifications": unread, "pendingProposals": pending,
        "lastEventSeq": lastSeq, "policy": policy(), "server": ["version": "1.8.0", "minAppVersion": "1.0"],
      ]
    }

    // MARK: Pulpit

    func dashboard(tasks: [DemoJSON], proposals: [DemoJSON], notifications: [DemoJSON], events: [DemoJSON], projects: [DemoJSON])
      -> DemoJSON
    {
      let mine = tasks.filter {
        ($0["assignee"] as? DemoJSON)?["id"] as? String == Self.me.id && $0["status"] as? String != "done"
          && ($0["parent"] is NSNull)
      }
      var days: [DemoJSON] = []
      for offset in 0..<14 {
        let date = day(offset)
        days.append(["date": date, "due": mine.filter { $0["dueDate"] as? String == date }.count])
      }
      var changes: [DemoJSON] = []
      let recent = Array(events.suffix(12).reversed())
      var i = 0
      while i < recent.count {
        let group = Array(recent[i..<min(i + 3, recent.count)])
        var change: DemoJSON = ["at": group[0]["at"] ?? "", "events": group]
        change["actor"] = group[0]["actor"]
        change["project"] = group[0]["project"]
        changes.append(change)
        i += 3
      }
      return [
        "today": today, "since": ago(days: 1), "tasks": Array(mine.prefix(60)), "days": days,
        "proposals": proposals.filter { $0["status"] as? String == "pending" },
        "mentions": notifications.filter { $0["type"] as? String == "mention" }, "changes": changes,
        "projects": projects.filter { $0["status"] as? String == "active" }.map { p -> DemoJSON in
          let key = p["key"] as? String ?? ""
          let inProject = tasks.filter { ($0["project"] as? DemoJSON)?["key"] as? String == key }
          return [
            "key": key, "name": p["name"] ?? "", "total": inProject.count,
            "done": inProject.filter { $0["status"] as? String == "done" }.count,
            "inReview": inProject.filter { $0["status"] as? String == "in_review" }.count,
            "overdue": inProject.filter {
              ($0["dueDate"] as? String).map { $0 < today } == true && $0["status"] as? String != "done"
            }.count,
          ]
        },
        "agents": Self.agents.enumerated().map { i, a -> DemoJSON in
          [
            "agent": a.ref, "status": i == 2 ? "suspended" : "active", "lastSeenAt": ago(minutes: Double(5 + i * 90)),
            "callsToday": [412, 96, 0][i], "errorsToday": [3, 0, 0][i],
          ]
        },
      ]
    }

    func heatmap(weeks: Int) -> DemoJSON {
      let count = max(1, weeks) * 7
      var days: [DemoJSON] = []
      var total = 0
      var top = 0
      for i in 0..<count {
        let offset = i - count + 1
        let weekday = (i + 3) % 7
        let base = weekday >= 5 ? 1 : 6 + (i * 13) % 17
        let value = (i * 7) % 11 == 0 ? 0 : base
        total += value
        top = max(top, value)
        days.append(["date": day(offset), "count": value, "agents": value / 3])
      }
      return ["from": day(1 - count), "to": today, "tz": "Europe/Warsaw", "days": days, "total": total, "max": top]
    }

    func labelsWithCounts(tasks: [DemoJSON]) -> [DemoJSON] {
      Self.labels.indices.map { i in
        var json = label(i)
        let name = json["name"] as? String
        json["tasks"] = tasks.filter { (($0["labels"] as? [DemoJSON]) ?? []).contains { $0["name"] as? String == name } }.count
        return json
      }
    }

    func savedFilters() -> [DemoJSON] {
      [
        ["id": Self.uuid(1301), "name": "Pilne w WEB", "query": ["project": "WEB", "label": "pilne"], "createdAt": ago(days: 7)],
        ["id": Self.uuid(1302), "name": "Moje po terminie", "query": ["assignee": "me", "due": "overdue"], "createdAt": ago(days: 3)],
      ]
    }

    func revisions(title: String) -> [DemoJSON] {
      (1...3).map { i -> DemoJSON in
        let actor: DemoPerson = i == 2 ? Self.agents[0] : Self.me
        let id: Int = 1400 + i
        let seq: Int = 40 - i
        let content = "Wersja \(4 - i) treści."
        var json: DemoJSON = ["id": id, "title": title, "content": content, "actor": actor.ref]
        json["createdAt"] = ago(days: Double(i))
        json["eventSeq"] = seq
        json["current"] = i == 1
        return json
      }
    }

    // MARK: Użytkownicy

    func users() -> [DemoJSON] {
      Self.people.enumerated().map { i, p in
        [
          "id": p.id, "email": p.email, "name": p.name, "role": p.role, "avatarColor": p.color, "totpEnabled": i != 3,
          "status": i == 4 ? "disabled" : "active", "lastLoginAt": orNull(i == 4 ? nil : ago(minutes: Double(10 + i * 400))),
          "createdAt": ago(days: Double(200 - i * 20)), "mustChangePassword": i == 5,
        ]
      }
    }

    func invitations() -> [DemoJSON] {
      [
        [
          "id": Self.uuid(1501), "email": "ewa.kaminska@firma.pl", "role": "member", "status": "pending",
          "invitedBy": Self.me.name, "expiresAt": iso(now.addingTimeInterval(5 * 86_400)), "createdAt": ago(days: 2),
        ],
        [
          "id": Self.uuid(1502), "email": "praktykant@firma.pl", "role": "viewer", "status": "expired",
          "invitedBy": Self.people[5].name, "expiresAt": ago(days: 1), "createdAt": ago(days: 8),
        ],
      ]
    }

    // MARK: Agenci

    static var fullPermissions: DemoJSON { [
      "projects": ["read"], "tasks": ["read", "create", "update"], "notes": ["read", "create", "update"],
      "diagrams": ["read", "create", "update"], "artifacts": ["read", "create", "update"], "files": ["read", "create"],
      "users": [],
    ] }

    func agentKey(_ n: Int, name: String, status: String, days: Double) -> DemoJSON {
      [
        "id": Self.uuid(n), "name": name, "prefix": "ap_live_\(String(n, radix: 16))", "status": status,
        "createdAt": ago(days: days + 30), "expiresAt": status == "expired" ? ago(days: 1) : iso(now.addingTimeInterval(60 * 86_400)),
        "lastUsedAt": status == "active" ? ago(minutes: 4) : ago(days: days), "revokedAt": orNull(status == "revoked" ? ago(days: days) : nil),
        "allowedIps": n == 1601 ? ["10.0.0.0/8"] : [], "rotatedFromId": NSNull(),
      ]
    }

    func agents() -> [DemoJSON] {
      let web = projectRef(Self.projects[0])
      let mob = projectRef(Self.projects[1])
      let rows: [(DemoPerson, String, String, String, DemoJSON, [DemoJSON], Int, Int, Int)] = [
        (
          Self.agents[0], "Pisze kod, otwiera zadania i raporty z wdrożeń.", "active", "full",
          ["mode": "projects", "projects": [web, mob], "standalone": false],
          [agentKey(1601, name: "CI na serwerze", status: "active", days: 0), agentKey(1602, name: "Laptop", status: "revoked", days: 12)],
          412, 3, 2
        ),
        (
          Self.agents[1], "Przegląda zadania i proponuje poprawki (tryb szkiców).", "active", "draft",
          ["mode": "all", "projects": [], "standalone": true],
          [agentKey(1603, name: "Główny", status: "active", days: 0)], 96, 0, 1
        ),
        (
          Self.agents[2], "Planuje sprinty na podstawie zaległości.", "suspended", "full",
          ["mode": "lead", "projects": [], "lead": Self.people[5].ref, "standalone": false],
          [agentKey(1604, name: "Stary klucz", status: "expired", days: 20)], 0, 0, 0
        ),
      ]
      return rows.enumerated().map { i, r in
        [
          "id": r.0.id, "name": r.0.name, "description": r.1, "avatarColor": r.0.color, "status": r.2,
          "owner": Self.me.ref, "permissions": Self.fullPermissions, "scope": r.4, "mode": r.3, "selfWebhooks": i == 0,
          "pendingProposals": [2, 1, 1][i], "keys": r.5, "lastSeenAt": r.6 > 0 ? ago(minutes: Double(4 + i * 60)) : ago(days: 6),
          "changes24h": [37, 5, 0][i], "calls24h": r.6, "errors24h": r.7, "webhooks": r.8, "failedDeliveries24h": i == 0 ? 1 : 0,
          "calls7d": [[320, 410, 380, 290, 455, 512, 412], [80, 75, 90, 110, 60, 88, 96], [40, 22, 0, 0, 0, 0, 0]][i],
          "artifacts": [1, 0, 0][i], "createdAt": ago(days: Double(90 - i * 15)),
        ]
      }
    }

    func agentUsage(days: Int) -> DemoJSON {
      let points = max(1, min(days, 30))
      return [
        "days": days, "calls": 2780, "errors": 14, "changes": 211,
        "series": (0..<points).map { i -> DemoJSON in
          ["at": ago(days: Double(points - i)), "calls": 60 + (i * 37) % 120, "errors": i % 6 == 0 ? 2 : 0]
        },
        "byKey": [
          ["keyId": Self.uuid(1601), "prefix": "ap_live_641", "name": "CI na serwerze", "calls": 2600, "errors": 9],
          ["keyId": Self.uuid(1602), "prefix": "ap_live_642", "name": "Laptop", "calls": 180, "errors": 5],
        ],
        "recentErrors": [
          [
            "at": ago(minutes: 75), "method": "PATCH", "path": "/api/v1/tasks/OPS-4", "status": 403,
            "detail": "Projekt OPS jest poza zakresem agenta", "keyPrefix": "ap_live_641",
          ],
          [
            "at": ago(minutes: 400), "method": "POST", "path": "/api/v1/diagrams/D-1/ops", "status": 409,
            "detail": "Diagram zmienił się w międzyczasie", "keyPrefix": "ap_live_641",
          ],
        ],
        "webhooks": ["succeeded": 182, "failed": 3, "pending": 1], "errorsByClass": ["client": 12, "server": 2],
      ]
    }

    func agentAudit() -> DemoJSON {
      let rows: [(String, String, DemoJSON)] = [
        ("agent.key_created", "Utworzono klucz", ["name": "CI na serwerze"]),
        ("agent.updated", "Zmiana uprawnień", ["changed": ["permissions"]]),
        ("agent.key_revoked", "Odwołano klucz", ["name": "Laptop"]),
        ("agent.created", "Utworzono agenta", [:]),
      ]
      return [
        "items": rows.enumerated().map { i, r -> DemoJSON in
          ["seq": 900 - i, "type": r.0, "at": ago(days: Double(i * 4 + 1)), "actor": Self.me.ref, "data": r.2]
        },
        "nextBefore": NSNull(),
      ]
    }

    func agentPermissions(_ agent: DemoJSON, check: String?) -> DemoJSON {
      let parts = (check ?? "tasks:update").split(separator: ":").map(String.init)
      let resource = parts.first ?? "tasks"
      let action = parts.count > 1 ? parts[1] : "update"
      let allowed = ((Self.fullPermissions[resource] as? [String]) ?? []).contains(action)
      return [
        "kind": "agent", "id": agent["id"] ?? "", "name": agent["name"] ?? "",
        "permissions": Self.fullPermissions, "scope": agent["scope"] ?? NSNull(), "mode": agent["mode"] ?? "full",
        "limits": ["requestsPerMinute": 120, "writesPerMinute": 30],
        "webhooks": ["selfManaged": true, "max": 10, "used": 2, "inactive": 0],
        "summary": "Czyta wszystko w swoich projektach, tworzy i zmienia zadania, notatki i diagramy.",
        "capabilities": [
          [
            "id": "tasks.list", "kind": "rest", "call": "GET /api/v1/tasks", "resource": "tasks", "action": "read",
            "summary": "Lista zadań", "allowed": true,
          ],
          [
            "id": "tasks.update", "kind": "rest", "call": "PATCH /api/v1/tasks/{key}", "resource": "tasks",
            "action": "update", "summary": "Zmiana zadania", "allowed": true,
          ],
          [
            "id": "update_task", "kind": "mcp", "call": "update_task", "resource": "tasks", "action": "update",
            "summary": "Narzędzie MCP: zmiana zadania", "allowed": true,
          ],
          [
            "id": "users.list", "kind": "rest", "call": "GET /api/v1/users", "resource": "users", "action": "read",
            "summary": "Lista użytkowników", "allowed": false,
          ],
        ],
        "check": [
          "resource": resource, "action": action, "allowed": allowed, "inScope": true,
          "reason": allowed ? "Uprawnienie nadane w ustawieniach agenta." : "Brak uprawnienia \(resource):\(action).",
        ],
      ]
    }

    func webhooks(agentId: String) -> [DemoJSON] {
      guard agentId == Self.agents[0].id || agentId == Self.agents[1].id else { return [] }
      let first = agentId == Self.agents[0].id
      var result: [DemoJSON] = [
        [
          "id": Self.uuid(first ? 1701 : 1703), "agentId": agentId,
          "url": first ? "https://ci.firma.pl/hooks/agents-project" : "https://recenzent.firma.pl/webhook",
          "description": first ? "Zmiany zadań do CI" : "Nowe komentarze",
          "eventTypes": first ? ["task.created", "task.status_changed", "task.assigned"] : ["comment.created"],
          "projects": first ? [projectRef(Self.projects[0])] : [], "includeOwn": false, "active": true,
          "disabledReason": NSNull(), "createdAt": ago(days: 20),
          "lastDelivery": ["status": "succeeded", "at": ago(minutes: 12), "responseStatus": 200],
        ]
      ]
      if first {
        result.append([
          "id": Self.uuid(1702), "agentId": agentId, "url": "https://stary-serwer.firma.pl/hook",
          "description": "Stary serwer", "eventTypes": ["notification.mention"], "projects": [], "includeOwn": true,
          "active": false, "disabledReason": "Wyłączony po 20 nieudanych dostarczeniach", "createdAt": ago(days: 60),
          "lastDelivery": ["status": "failed", "at": ago(days: 3), "responseStatus": 502],
        ])
      }
      return result
    }

    func webhookDeliveries() -> [DemoJSON] {
      (0..<6).map { i in
        let failed = i == 2
        return [
          "id": Self.uuid(1800 + i), "eventSeq": 38 - i, "eventType": "task.status_changed", "objectKey": "WEB-\(i + 1)",
          "status": failed ? "failed" : "succeeded", "attempts": failed ? 3 : 1, "responseStatus": failed ? 500 : 200,
          "error": orNull(failed ? "HTTP 500 od odbiorcy" : nil), "durationMs": 120 + i * 30,
          "createdAt": ago(minutes: Double(12 + i * 90)), "lastAttemptAt": ago(minutes: Double(11 + i * 90)),
          "nextAttemptAt": NSNull(), "deliveredAt": orNull(failed ? nil : ago(minutes: Double(11 + i * 90))),
        ]
      }
    }

    // MARK: Aplikacja mobilna

    func appKeys() -> [DemoJSON] {
      [
        [
          "id": Self.uuid(1901), "name": "Firmowe telefony", "prefix": "ap_app_7f3c", "status": "active",
          "expiresAt": iso(now.addingTimeInterval(200 * 86_400)), "graceUntil": NSNull(), "revokedAt": NSNull(),
          "lastUsedAt": ago(minutes: 3), "devices": 14, "rotatedFromId": Self.uuid(1902), "createdBy": Self.me.name,
          "createdAt": ago(days: 30),
        ],
        [
          "id": Self.uuid(1902), "name": "Firmowe telefony (poprzedni)", "prefix": "ap_app_19aa", "status": "grace",
          "expiresAt": NSNull(), "graceUntil": iso(now.addingTimeInterval(4 * 86_400)), "revokedAt": NSNull(),
          "lastUsedAt": ago(days: 1), "devices": 2, "rotatedFromId": NSNull(), "createdBy": Self.me.name,
          "createdAt": ago(days: 180),
        ],
        [
          "id": Self.uuid(1903), "name": "Testy", "prefix": "ap_app_0b12", "status": "revoked", "expiresAt": NSNull(),
          "graceUntil": NSNull(), "revokedAt": ago(days: 40), "lastUsedAt": ago(days: 41), "devices": 0,
          "rotatedFromId": NSNull(), "createdBy": Self.people[5].name, "createdAt": ago(days: 90),
        ],
      ]
    }

    /// Stan push (ADR-031): demo wysyła bezpośrednio kluczem .p8, a przekaźnik wydawcy jest zapisany na zapas.
    func pushStatus() -> DemoJSON {
      [
        "configured": true, "keyId": "AB12CD34EF", "teamId": "TEAM123456", "bundleId": "pl.pakumi.agents-project-ios",
        "updatedAt": ago(days: 10), "lastTestAt": ago(days: 1), "lastTestOk": true, "lastError": NSNull(),
        "mode": "direct", "active": true, "relay": pushRelay(),
      ]
    }

    func pushRelay() -> DemoJSON {
      ["configured": true, "url": "https://push.pakumi.pl", "client": "Agents Project · demo", "updatedAt": ago(days: 30)]
    }

    func mobileSettings() -> DemoJSON {
      var json = policy()
      json["instanceId"] = Self.instanceId
      json["name"] = "Agents Project · demo"
      json["enabled"] = true
      json["minAppVersion"] = "1.0"
      json["appId"] = "TEAM123456.pl.pakumi.agents-project-ios"
      json["push"] = pushStatus()
      json["updatedAt"] = ago(days: 10)
      return json
    }

    func adminDevices() -> [DemoJSON] {
      let rows: [(Int, DemoPerson, String, String, Bool)] = [
        (2001, Self.me, "iPhone Anny", "iPhone18,1", false), (2002, Self.me, "iPad Anny", "iPad16,3", false),
        (2003, Self.people[1], "iPhone Piotra", "iPhone17,2", false), (2004, Self.people[2], "iPhone Kasi", "iPhone16,1", false),
        (2005, Self.people[4], "Stary iPhone", "iPhone14,5", true),
      ]
      return rows.enumerated().map { i, r in
        var json = device(r.0, name: r.2, model: r.3, current: false, days: Double(i))
        json["current"] = nil
        json["user"] = ["id": r.1.id, "name": r.1.name, "email": r.1.email]
        json["appKey"] = ["id": Self.uuid(1901), "name": "Firmowe telefony", "prefix": "ap_app_7f3c"]
        json["revokedAt"] = orNull(r.4 ? ago(days: 5) : nil)
        json["lastIp"] = "10.0.\(i).\(20 + i)"
        return json
      }
    }

    // MARK: Poczta

    func mailSettings() -> DemoJSON {
      [
        "preset": "smtp", "host": "smtp.firma.pl", "port": 587, "security": "starttls", "username": "projekty@firma.pl",
        "hasPassword": true, "fromName": "Agents Project", "fromAddress": "projekty@firma.pl", "replyTo": NSNull(),
        "dailyLimit": 500, "footer": "Wiadomość wysłana automatycznie.", "webhookUrl": NSNull(),
        "lastTestAt": ago(days: 2), "lastTestOk": true, "lastError": NSNull(), "updatedAt": ago(days: 12),
      ]
    }

    func mailOverview() -> DemoJSON {
      ["settings": mailSettings(), "sentToday": 23, "last7Days": ["sent": 184, "problems": 2, "queued": 1], "suppressions": 2]
    }

    func mailDns() -> DemoJSON { ["domain": "firma.pl", "spf": "ok", "dkim": "ok", "dmarc": "missing"] }

    func mailDeliveries() -> DemoJSON {
      let rows: [(String, String, String, String)] = [
        ("invite", "ewa.kaminska@firma.pl", "Zaproszenie do Agents Project", "sent"),
        ("digest", "piotr.nowak@firma.pl", "Podsumowanie: 4 nowe powiadomienia", "sent"),
        ("password_reset", "jan.zielinski@firma.pl", "Reset hasła", "bounced"),
        ("key_expiry", "anna.kowalska@firma.pl", "Klucz API wygasa za 7 dni", "sent"),
        ("digest", "stary.adres@firma.pl", "Podsumowanie dnia", "suppressed"),
        ("test", "anna.kowalska@firma.pl", "Test konfiguracji poczty", "queued"),
      ]
      return [
        "items": rows.enumerated().map { i, r -> DemoJSON in
          [
            "id": Self.uuid(2100 + i), "kind": r.0, "to": r.1, "subject": r.2, "status": r.3, "attempts": r.3 == "bounced" ? 2 : 1,
            "providerId": NSNull(), "error": orNull(r.3 == "bounced" ? "550 Skrzynka nie istnieje" : nil),
            "createdAt": ago(minutes: Double(30 + i * 200)), "sentAt": orNull(r.3 == "sent" ? ago(minutes: Double(29 + i * 200)) : nil),
            "eventAt": NSNull(), "canRetry": r.3 == "bounced",
          ]
        },
        "nextBefore": NSNull(),
      ]
    }

    func mailSuppressions() -> [DemoJSON] {
      [
        ["email": "stary.adres@firma.pl", "reason": "hard_bounce", "detail": "550 User unknown", "createdAt": ago(days: 20)],
        ["email": "nie.wysylac@klient.pl", "reason": "manual", "detail": NSNull(), "createdAt": ago(days: 4)],
      ]
    }

    func mailTemplates() -> DemoJSON {
      [
        "templates": [
          ["kind": "invite", "subject": "Zaproszenie do {{instance}}", "body": "Cześć! {{inviter}} zaprasza Cię do {{instance}}.\n\n{{link}}", "custom": true, "updatedAt": ago(days: 8)],
          ["kind": "password_reset", "subject": "Reset hasła", "body": "Aby ustawić nowe hasło, otwórz link:\n\n{{link}}", "custom": false, "updatedAt": NSNull()],
          ["kind": "digest", "subject": "Podsumowanie: {{count}} nowe powiadomienia", "body": "{{items}}", "custom": false, "updatedAt": NSNull()],
          ["kind": "key_expiry", "subject": "Klucz API wygasa", "body": "Klucz {{key}} wygasa {{date}}.", "custom": false, "updatedAt": NSNull()],
        ],
        "footer": "Wiadomość wysłana automatycznie.",
      ]
    }

    func notificationPolicy() -> DemoJSON {
      var channels: DemoJSON = [:]
      for t in Self.notificationTypes {
        channels[t] = ["email": t != "comment", "push": true, "locked": t == "mention"]
      }
      return [
        "channels": channels, "digestDelayMin": 15, "quietHours": ["start": "22:00", "end": "07:00"],
        "timeZone": "Europe/Warsaw", "updatedAt": ago(days: 6),
      ]
    }
  }
#endif

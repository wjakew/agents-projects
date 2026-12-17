import APCore
import Foundation
import Testing

@testable import APNetworking

private let settingsJSON = #"""
  {"preset":"brevo","host":"smtp-relay.brevo.com","port":587,"security":"starttls","username":"x@smtp-brevo.com",
   "hasPassword":true,"fromName":"Agents Project","fromAddress":"powiadomienia@firma.pl","replyTo":null,
   "dailyLimit":300,"footer":"Firma sp. z o.o.","webhookUrl":"https://projekty.firma.pl/api/v1/mail/webhooks/brevo/s",
   "lastTestAt":"2026-12-16T08:00:00.000Z","lastTestOk":true,"lastError":null,"updatedAt":"2026-12-15T08:00:00.000Z"}
  """#

private let deliveryJSON = #"""
  {"id":"0b9b1c3e-0000-4000-8000-000000000001","kind":"password_reset","to":"anna@firma.pl","subject":"Reset hasła",
   "status":"failed","attempts":5,"providerId":null,"error":"Connection timeout","createdAt":"2026-12-16T07:00:00.000Z",
   "sentAt":null,"eventAt":null,"canRetry":true}
  """#

private let templatesJSON = #"""
  {"templates":[{"kind":"invite","subject":"{{inviter}} zaprasza Cię do {{app}}","body":"Witaj","custom":true,
   "updatedAt":"2026-12-10T10:00:00.000Z"},{"kind":"password_reset","subject":"Reset","body":"B","custom":false,
   "updatedAt":null}],"footer":null}
  """#

private let policyJSON = #"""
  {"channels":{"mention":{"email":true,"push":true,"locked":false},"assigned":{"email":false,"push":true,"locked":true},
   "comment":{"email":true,"push":false,"locked":false},"proposal":{"email":true,"push":true,"locked":false},
   "proposal_decided":{"email":true,"push":true,"locked":false}},"digestDelayMin":15,
   "quietHours":{"start":"20:00","end":"07:00"},"timeZone":"Europe/Warsaw","updatedAt":null}
  """#

private func mailAdminClient() -> APIClient {
  let configuration = URLSessionConfiguration.ephemeral
  configuration.protocolClasses = [StubProtocol.self]
  return APIClient(
    connection: Connection(server: URL(string: "https://projekty.firma.pl")!, appKey: "ap_app_test"),
    session: URLSession(configuration: configuration), authorizer: FixedAuthorizer())
}

private func mailAdminBody(_ index: Int = 0) throws -> [String: Any] {
  try #require(JSONSerialization.jsonObject(with: StubProtocol.requests[index].body) as? [String: Any])
}

// W szeregowym zestawie WorkTests: atrapa StubProtocol jest wspólna dla wszystkich testów sieciowych.
extension WorkTests {
  @Test("Poczta: przegląd i rekordy DNS")
  func mailAdminOverviewDns() async throws {
    StubProtocol.reset([
      .init(
        json: #"{"settings":\#(settingsJSON),"sentToday":12,"last7Days":{"sent":80,"problems":2,"queued":1},"suppressions":3}"#
      ),
      .init(json: #"{"domain":"firma.pl","spf":"ok","dkim":"missing","dmarc":"unknown"}"#),
    ])
    let api = mailAdminClient()
    let overview = try await api.mailAdminOverview()
    #expect(StubProtocol.requests[0].url.path() == "/api/v1/admin/mail/overview")
    #expect(overview.settings.preset == .brevo && overview.settings.hasPassword)
    #expect(overview.sentToday == 12 && overview.last7Days.problems == 2 && overview.suppressions == 3)
    let dns = try await api.mailAdminDns()
    #expect(StubProtocol.requests[1].url.path() == "/api/v1/admin/mail/dns")
    #expect(dns.missing == [.dkim])
    #expect(dns.allUnknown == false)
  }

  @Test("Poczta: zapis dostawcy bez pustego hasła, replyTo null; .env bez danych SMTP")
  func mailAdminProviderSave() async throws {
    StubProtocol.reset([.init(json: settingsJSON), .init(json: settingsJSON)])
    let api = mailAdminClient()
    let settings = try MailAdminSettings.decoded(settingsJSON)
    var form = MailAdminProviderForm(settings)
    #expect(form == MailAdminProviderForm(settings))
    form.pick(.resend)
    #expect(form.host == "smtp.resend.com" && form.port == "465" && form.security == .tls)
    #expect(form.username == "resend" && form.dailyLimit == "100")
    _ = try await api.updateMailAdminSettings(form.update)
    #expect(StubProtocol.requests[0].method == "PUT")
    #expect(StubProtocol.requests[0].url.path() == "/api/v1/admin/mail/settings")
    var body = try mailAdminBody(0)
    #expect(body["preset"] as? String == "resend")
    #expect(body["port"] as? Int == 465)
    #expect(body.keys.contains("password") == false)
    #expect(body["replyTo"] is NSNull)

    form.pick(.env)
    form.password = "tajne"
    _ = try await api.updateMailAdminSettings(form.update)
    body = try mailAdminBody(1)
    #expect(body["preset"] as? String == "env")
    #expect(body.keys.contains("host") == false && body.keys.contains("password") == false)
    #expect(body["fromAddress"] as? String == "powiadomienia@firma.pl")
  }

  @Test("Poczta: wiadomość testowa")
  func mailAdminTest() async throws {
    StubProtocol.reset([.init(json: #"{"ok":false,"error":"Auth failed","ms":321.4,"settings":\#(settingsJSON)}"#)])
    let result = try await mailAdminClient().testMailAdmin()
    #expect(StubProtocol.requests[0].method == "POST")
    #expect(StubProtocol.requests[0].url.path() == "/api/v1/admin/mail/test")
    #expect(result.ok == false && result.error == "Auth failed" && result.ms > 321)
  }

  @Test("Dziennik: filtr, wyszukiwanie, strona i ponowienie")
  func mailAdminLog() async throws {
    StubProtocol.reset([
      .init(json: #"{"items":[\#(deliveryJSON)],"nextBefore":"0b9b1c3e-0000-4000-8000-000000000001"}"#),
      .init(json: deliveryJSON),
    ])
    let api = mailAdminClient()
    let page = try await api.mailAdminDeliveries(filter: .problem, search: " anna ", before: "b1")
    let url = StubProtocol.requests[0].url
    #expect(url.path() == "/api/v1/admin/mail/deliveries")
    let query = Dictionary(
      uniqueKeysWithValues: (URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []).map {
        ($0.name, $0.value ?? "")
      })
    #expect(query == ["filter": "problem", "limit": "50", "q": "anna", "before": "b1"])
    let item = try #require(page.items.first)
    #expect(item.kind == .passwordReset && item.status == .failed && item.canRetry)
    #expect(page.nextBefore != nil)

    _ = try await api.retryMailAdminDelivery(item.id)
    #expect(StubProtocol.requests[1].method == "POST")
    #expect(StubProtocol.requests[1].url.path() == "/api/v1/admin/mail/deliveries/\(item.id)/retry")
  }

  @Test("Blokady: dodanie, zdjęcie z adresem w ścieżce")
  func mailAdminSuppressions() async throws {
    let list = #"[{"email":"a+b@firma.pl","reason":"hard_bounce","detail":"550","createdAt":"2026-12-16T07:00:00.000Z"}]"#
    StubProtocol.reset([.init(json: list), .init(json: list), .init(json: "[]")])
    let api = mailAdminClient()
    #expect(try await api.mailAdminSuppressions().first?.reason == .hardBounce)
    _ = try await api.addMailAdminSuppression(" a+b@firma.pl ")
    #expect(StubProtocol.requests[1].method == "POST")
    #expect(try mailAdminBody(1)["email"] as? String == "a+b@firma.pl")
    #expect(try await api.removeMailAdminSuppression("a+b@firma.pl").isEmpty)
    #expect(StubProtocol.requests[2].method == "DELETE")
    #expect(StubProtocol.requests[2].url.path() == "/api/v1/admin/mail/suppressions/a+b@firma.pl")
  }

  @Test("Szablony: zapis, przywrócenie, podgląd z przykładowymi zmiennymi")
  func mailAdminTemplates() async throws {
    StubProtocol.reset([.init(json: templatesJSON), .init(json: templatesJSON), .init(json: templatesJSON)])
    let api = mailAdminClient()
    let templates = try await api.mailAdminTemplates()
    #expect(templates.template(.invite)?.custom == true)
    #expect(templates.footer == nil)
    _ = try await api.updateMailAdminTemplate(.passwordReset, subject: "Temat", body: "Treść")
    #expect(StubProtocol.requests[1].method == "PUT")
    #expect(StubProtocol.requests[1].url.path() == "/api/v1/admin/mail/templates/password_reset")
    #expect(try mailAdminBody(1) as? [String: String] == ["subject": "Temat", "body": "Treść"])
    _ = try await api.resetMailAdminTemplate(.keyExpiry)
    #expect(StubProtocol.requests[2].method == "DELETE")
    #expect(StubProtocol.requests[2].url.path() == "/api/v1/admin/mail/templates/key_expiry")

    #expect(MailAdminTemplateKind.invite.fill("{{inviter}} zaprasza Cię do {{ app }} {{nieznana}}")
      == "Anna Nowak zaprasza Cię do Agents Project {{nieznana}}")
  }

  @Test("Zasady powiadomień: kanały wszystkich typów, cisza null wyłącza")
  func mailAdminPolicy() async throws {
    StubProtocol.reset([.init(json: policyJSON), .init(json: policyJSON)])
    let api = mailAdminClient()
    let policy = try await api.mailAdminPolicy()
    #expect(StubProtocol.requests[0].url.path() == "/api/v1/admin/notifications/policy")
    #expect(policy.rule(.assigned) == MailAdminChannelRule(email: false, push: true, locked: true))
    #expect(policy.quietHours?.start == "20:00")

    _ = try await api.updateMailAdminPolicy(
      MailAdminPolicyUpdate(channels: policy.channels, digestDelayMin: 60, quietHours: .some(nil)))
    #expect(StubProtocol.requests[1].method == "PUT")
    let body = try mailAdminBody(1)
    #expect(body["digestDelayMin"] as? Int == 60)
    #expect(body["quietHours"] is NSNull)
    let channels = try #require(body["channels"] as? [String: [String: Bool]])
    #expect(Set(channels.keys) == Set(NotificationKind.allCases.map(\.rawValue)))
    #expect(channels["proposal_decided"]?["email"] == true)
  }
}

extension MailAdminSettings {
  fileprivate static func decoded(_ json: String) throws -> MailAdminSettings {
    try Convert.streamDecoder.decode(MailAdminSettings.self, from: Data(json.utf8))
  }
}

#if DEBUG
  import APCore
  import APNetworking
  import APSecurity
  import APSession
  import APSync
  import Foundation
  #if canImport(UIKit)
    import UIKit
  #endif

  /// Tryb pokazowy bez serwera (tylko Debug): aplikacja startuje od razu w zalogowanej powłoce z polskimi
  /// danymi w pamięci. Do testów UI, zrzutów ekranu i pomiarów wydajności.
  ///
  /// Uruchomienie: argument `-APDemo`, opcjonalnie `-APDemoScale small|large|<liczba zadań>`
  /// (domyślnie około 40 zadań; `large`: 1000 zadań, tablica WEB z 300 kartami, diagram ze 160 węzłami)
  /// i `-APDemoRoute <ścieżka webu>` (ekran otwarty od razu, np. `/projects/WEB`, `/tasks?task=WEB-1`, `/account`),
  /// `-APDemoAppearance dark|light` (wygląd okien niezależnie od ustawienia symulatora).
  ///
  /// Klient API jest prawdziwy (`APIClient` z wygenerowanym kodem i pośrednikami), tylko jego `URLSession`
  /// zamiast sieci używa `DemoURLProtocol`, który odpowiada z `DemoServer`. Dzięki temu działają wszystkie
  /// ekrany, także te, które wołają serwer bezpośrednio. Sesja i połączenie są w osobnym magazynie w pamięci:
  /// tryb nie dotyka Keychain ani zapamiętanego serwera.
  enum DemoMode {
    static var isEnabled: Bool { ProcessInfo.processInfo.arguments.contains("-APDemo") }

    /// Wielkość danych z argumentu `-APDemoScale` (trafia do domeny argumentów `UserDefaults`).
    static var scale: DemoScale { DemoScale.parse(UserDefaults.standard.string(forKey: "APDemoScale")) }

    /// Jeden serwer na proces (odpowiedzi z różnych sesji URL widzą te same zmiany).
    nonisolated(unsafe) static var server = DemoServer(scale: .small)

    static let cursorKey = "demo.sync.cursor"

    @MainActor static func model() -> AppModel {
      server = DemoServer(scale: scale)
      let storage = MemoryStorage()
      let store = ConnectionStore(keychain: storage)
      try? store.save(Connection(server: DemoServer.url, appKey: "ap_app_demo"))
      try? store.save(ServerProfile(ServerHandshake(instanceId: DemoSeed.instanceId, name: "Agents Project · demo")))
      // Bez śladów poprzednich uruchomień: kursor synchronizacji i zapamiętany filtr listy zadań.
      UserDefaults.standard.removeObject(forKey: cursorKey)
      UserDefaults.standard.removeObject(forKey: "tasks.filter")
      let model = AppModel(keychain: storage, checksServer: false)
      let cache = (try? CacheStore.make(inMemory: true)) ?? { fatalError("Pamięć podręczna w RAM") }()
      let data = AppData.make(source: client(), cache: cache, cursorKey: cursorKey, server: DemoServer.url)
      model.demoData(data)
      // Ekran startowy przejmuje szkielet aplikacji tak jak trasę z dotkniętego powiadomienia.
      if let path = UserDefaults.standard.string(forKey: "APDemoRoute") {
        PushCenter.shared.pendingRoute = path == "/account" ? .account : Route(path: path)
      }
      applyAppearance()
      return model
    }

    /// `XCUIDevice.appearance` nie zawsze przełącza symulator przed startem aplikacji, więc testy podają
    /// wygląd argumentem, a tryb ustawia go każdemu oknu, które staje się główne.
    @MainActor private static func applyAppearance() {
      #if canImport(UIKit)
        let style: UIUserInterfaceStyle
        switch UserDefaults.standard.string(forKey: "APDemoAppearance") {
        case "dark": style = .dark
        case "light": style = .light
        default: return
        }
        NotificationCenter.default.addObserver(
          forName: UIWindow.didBecomeKeyNotification, object: nil, queue: .main
        ) { _ in
          Task { @MainActor in
            for case let scene as UIWindowScene in UIApplication.shared.connectedScenes {
              for window in scene.windows { window.overrideUserInterfaceStyle = style }
            }
          }
        }
      #endif
    }

    /// Klient API rozmawiający z serwerem pokazowym.
    static func client() -> APIClient {
      let configuration = URLSessionConfiguration.ephemeral
      configuration.protocolClasses = [DemoURLProtocol.self]
      configuration.timeoutIntervalForRequest = 3_600
      return APIClient(
        connection: Connection(server: DemoServer.url, appKey: "ap_app_demo"),
        session: URLSession(configuration: configuration), authorizer: DemoAuthorizer())
    }
  }

  /// Token i dowód „na niby”: serwer pokazowy ich nie sprawdza.
  struct DemoAuthorizer: RequestAuthorizer {
    func credentials(method: String, url: URL) async throws -> RequestCredentials {
      RequestCredentials(accessToken: "ap_mat_demo", dpop: "demo")
    }
  }

  /// Protokół URL zamiast sieci: każde żądanie trafia do `DemoServer`. Strumień `/stream` wysyła `ready`
  /// i potem tylko komentarze co 20 s (połączenie żyje, zmian brak).
  final class DemoURLProtocol: URLProtocol, @unchecked Sendable {
    private var heartbeat: DispatchSourceTimer?

    override class func canInit(with request: URLRequest) -> Bool { request.url?.host() == DemoServer.host }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
      guard let url = request.url else { return }
      var path = url.path(percentEncoded: true)
      if path.hasPrefix("/api/v1") { path.removeFirst("/api/v1".count) }
      var query: [String: String] = [:]
      for item in URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? [] {
        query[item.name] = item.value ?? ""
      }
      if path == "/stream" {
        stream(url)
        return
      }
      let parts = path.split(separator: "/")
      if parts.count == 4, parts[0] == "assistant", parts[1] == "runs", parts[3] == "stream" {
        let after = query["after"].flatMap(Int.init) ?? request.value(forHTTPHeaderField: "Last-Event-ID").flatMap(Int.init)
        assistantStream(url, run: String(parts[2]), after: after)
        return
      }
      let reply = DemoMode.server.handle(method: request.httpMethod ?? "GET", path: path, query: query, body: body())
      var headers = reply.headers
      headers["Content-Type"] = reply.contentType
      let response = HTTPURLResponse(url: url, statusCode: reply.status, httpVersion: "HTTP/1.1", headerFields: headers)!
      client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
      if !reply.body.isEmpty { client?.urlProtocol(self, didLoad: reply.body) }
      client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {
      heartbeat?.cancel()
      heartbeat = nil
    }

    private func stream(_ url: URL) {
      let response = HTTPURLResponse(
        url: url, statusCode: 200, httpVersion: "HTTP/1.1",
        headerFields: ["Content-Type": "text/event-stream", "Cache-Control": "no-cache"])!
      client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
      let cursor = DemoMode.server.lastEventSeq
      client?.urlProtocol(self, didLoad: Data("event: ready\ndata: {\"cursor\":\(cursor)}\n\n".utf8))
      let timer = DispatchSource.makeTimerSource(queue: .global(qos: .utility))
      timer.schedule(deadline: .now() + 20, repeating: 20)
      timer.setEventHandler { [weak self] in
        guard let self else { return }
        client?.urlProtocol(self, didLoad: Data(": ping\n\n".utf8))
      }
      timer.resume()
      heartbeat = timer
    }

    /// Strumień przebiegu Agenta AI: zdarzenia co 120 ms (pisanie na żywo), potem koniec połączenia.
    private func assistantStream(_ url: URL, run: String, after: Int?) {
      let response = HTTPURLResponse(
        url: url, statusCode: 200, httpVersion: "HTTP/1.1",
        headerFields: ["Content-Type": "text/event-stream", "Cache-Control": "no-cache"])!
      client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
      var pending = DemoMode.server.assistantStream(run: run, after: after)
      let timer = DispatchSource.makeTimerSource(queue: .global(qos: .userInitiated))
      timer.schedule(deadline: .now() + 0.3, repeating: 0.12)
      timer.setEventHandler { [weak self] in
        guard let self else { return }
        guard !pending.isEmpty else {
          heartbeat?.cancel()
          heartbeat = nil
          client?.urlProtocolDidFinishLoading(self)
          return
        }
        let (index, event) = pending.removeFirst()
        let data = (try? JSONSerialization.data(withJSONObject: event)).map { String(decoding: $0, as: UTF8.self) } ?? "{}"
        let type = event["type"] as? String ?? "message"
        client?.urlProtocol(self, didLoad: Data("id: \(index)\nevent: \(type)\ndata: \(data)\n\n".utf8))
      }
      timer.resume()
      heartbeat = timer
    }

    private func body() -> Data {
      if let data = request.httpBody { return data }
      guard let stream = request.httpBodyStream else { return Data() }
      var data = Data()
      stream.open()
      defer { stream.close() }
      var buffer = [UInt8](repeating: 0, count: 65_536)
      while true {
        let n = stream.read(&buffer, maxLength: buffer.count)
        if n <= 0 { break }
        data.append(buffer, count: n)
      }
      return data
    }
  }
#endif

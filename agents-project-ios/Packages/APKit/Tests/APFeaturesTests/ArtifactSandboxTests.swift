import Foundation
import Testing
import WebKit

@testable import APFeatures

/// Artefakt to cudzy HTML: jego skrypt może działać, ale nie może niczego wysłać ani pobrać z sieci.
@MainActor
@Suite("Izolacja artefaktów", .timeLimit(.minutes(1)))
struct ArtifactSandboxTests {
  static let probe = """
    <!doctype html><html><body><h1>Raport</h1><script>
    (async () => {
      const r = [];
      try { await fetch('https://example.com/'); r.push('fetch:ok'); } catch (e) { r.push('fetch:blocked'); }
      try {
        await new Promise((ok, fail) => {
          const x = new XMLHttpRequest(); x.open('GET', 'https://example.com/');
          x.onload = ok; x.onerror = fail; x.send();
        });
        r.push('xhr:ok');
      } catch (e) { r.push('xhr:blocked'); }
      await new Promise(done => {
        const i = new Image();
        i.onload = () => { r.push('img:ok'); done(); };
        i.onerror = () => { r.push('img:blocked'); done(); };
        i.src = 'https://example.com/pixel.png';
      });
      document.title = 'done ' + r.join(',');
    })();
    </script></body></html>
    """

  @Test(arguments: [ArtifactPage.fallbackCSP, nil])
  func skryptNieDosięgaSieci(csp: String?) async throws {
    let page = ArtifactPage(key: "A-1", version: 1, html: Data(Self.probe.utf8), csp: csp)
    let delegate = ArtifactWebView.Coordinator()
    let view = ArtifactWebView.makeWebView(page: page, delegate: delegate)
    var title = ""
    for _ in 0..<100 {
      try await Task.sleep(for: .milliseconds(100))
      title = (try? await view.evaluateJavaScript("document.title") as? String) ?? ""
      if title.hasPrefix("done") { break }
    }
    #expect(title == "done fetch:blocked,xhr:blocked,img:blocked", "skrypt działa, ale sieć jest zablokowana")
  }
}

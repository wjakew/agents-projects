import CoreGraphics
import Foundation
import Testing

@testable import APCore

private let docJSON = #"""
  {"schema":1,"direction":"LR","nodes":[
    {"id":"start","label":"Start","shape":"rounded","x":0,"y":0,"w":120,"h":56},
    {"id":"check","label":"Czy działa?","shape":"diamond","color":"orange","x":200,"y":-17,"w":150,"h":90},
    {"id":"task","label":"","shape":"task","x":420,"y":-9,"link":{"task":"WEB-12"}},
    {"id":"grp","label":"Backend","shape":"group","x":-40,"y":-60,"w":700,"h":220},
    {"id":"db","label":"Baza","shape":"cylinder","parent":"grp","link":{"url":"https://example.com"}}
  ],"edges":[
    {"id":"e1","from":"start","to":"check"},
    {"id":"e2","from":"check","to":"task","label":"tak","style":"dashed","arrow":"both"}
  ]}
  """#

private func doc() throws -> DiagramDoc { try JSONDecoder().decode(DiagramDoc.self, from: Data(docJSON.utf8)) }

private func json(_ op: DiagramOp) throws -> [String: Any] {
  try JSONSerialization.jsonObject(with: JSONEncoder().encode(op.json)) as! [String: Any]
}

@Suite("Diagramy")
struct DiagramModelsTests {
  @Test func dokumentZKażdymRodzajemWęzła() throws {
    let d = try doc()
    #expect(d.nodes.map(\.shape) == [.rounded, .diamond, .task, .group, .cylinder])
    #expect(d.node("task")?.link == .task("WEB-12"))
    #expect(d.node("task")?.link?.key == "WEB-12")
    #expect(d.node("db")?.link == .url("https://example.com"))
    #expect(d.node("db")?.parent == "grp")
    #expect(d.node("check")?.resolvedColor == .orange)
    #expect(d.node("db")?.resolvedColor == .teal, "domyślny kolor bazy danych")
    #expect(d.edges[1].arrow == .both && d.edges[1].style == .dashed)
  }

  @Test func domyślneRozmiaryJakWWebie() {
    #expect(DiagramNode.defaultSize(label: "Start", shape: .rect) == CGSize(width: 110, height: 56))
    #expect(DiagramNode.defaultSize(label: "", shape: .task).width == 180)
    let diamond = DiagramNode.defaultSize(label: "Czy działa?", shape: .diamond)
    #expect(abs(diamond.width - 158.49) < 0.01 && diamond.height == 90, "(11 × 7,4 + 36) × 1,35")
    let words = String(repeating: "słowo ", count: 30)
    #expect(abs(DiagramNode.defaultSize(label: words, shape: .rect).width - 206.2) < 0.01, "4 słowa na wiersz (23 znaki)")
    #expect(DiagramNode.defaultSize(label: String(repeating: "x", count: 40), shape: .rect).width == 240)
  }

  @Test func operacjeWJSONieZNullDoUsuwania() throws {
    let update = try json(.updateNode(id: "a", .init(label: "Nowa", x: 12.4, color: .remove, link: .set(.note("N-3")))))
    #expect(update["op"] as? String == "update_node")
    #expect(update["label"] as? String == "Nowa")
    #expect(update["x"] as? Double == 12)
    #expect(update["color"] is NSNull)
    #expect((update["link"] as? [String: String]) == ["note": "N-3"])
    #expect(update["shape"] == nil, "pola bez zmian nie są wysyłane")
    let add = try json(.addNode(DiagramNode(id: "n1", label: "X"), near: "a"))
    #expect(add["op"] as? String == "add_node" && add["near"] as? String == "a" && add["x"] == nil)
    #expect(try json(.removeEdge("e1")) as NSDictionary == ["op": "remove_edge", "id": "e1"])
    #expect(try json(.setDirection(.tb)) as NSDictionary == ["op": "set_direction", "direction": "TB"])
    let edge = try json(.updateEdge(id: "e2", .init(label: .remove, arrow: .set(.none))))
    #expect(edge["label"] is NSNull && edge["arrow"] as? String == "none")
  }

  @Test(arguments: [
    [DiagramOp.addNode(DiagramNode(id: "n1", label: "Nowy"), near: "check")],
    [.updateNode(id: "check", .init(label: "Inna", shape: .rect, x: 5, color: .remove, parent: .set("grp")))],
    [.removeNode("check")],
    [.addEdge(DiagramEdge(id: "e9", from: "start", to: "task"))],
    [.updateEdge(id: "e2", .init(from: "task", to: "check", label: .remove, style: .set(.solid)))],
    [.removeEdge("e2")],
    [.setDirection(.tb)],
    [.addNode(DiagramNode(id: "n1")), .addEdge(DiagramEdge(id: "e3", from: "n1", to: "start")), .removeNode("start")],
  ])
  func każdaOperacjaICofnięcie(ops: [DiagramOp]) throws {
    let before = try doc()
    let after = before.applying(ops)
    #expect(after != before)
    let undo = before.inverse(of: ops)
    let restored = after.applying(undo)
    #expect(Set(restored.nodes) == Set(before.nodes))
    #expect(Set(restored.edges) == Set(before.edges))
    #expect(restored.direction == before.direction)
  }

  @Test func usunięcieWęzłaZabieraKrawędzieIOdpinaDzieci() throws {
    let d = try doc().applying([.removeNode("check"), .removeNode("grp")])
    #expect(d.edges.isEmpty)
    #expect(d.node("db")?.parent == nil)
  }

  @Test func nowyWęzełObokKotwicy() throws {
    let d = try doc().applying([.addNode(DiagramNode(id: "n1", label: "X"), near: "start")])
    let n = try #require(d.node("n1"))
    #expect(n.x == 190, "120 szerokości kotwicy + 70 odstępu")
    #expect(d.freshID("n") == "n2")
    #expect(d.freshID("e") == "e3")
  }

  @Test func trasyKrawędziPoziomeIPionowe() throws {
    let g = DiagramGeometry(try doc())
    let horizontal = try #require(g.route(DiagramEdge(id: "x", from: "start", to: "check")))
    #expect(horizontal.first == CGPoint(x: 120, y: 28))
    #expect(horizontal.last == CGPoint(x: 200, y: 28))
    let frames: [String: CGRect] = ["a": CGRect(x: 0, y: 0, width: 100, height: 50), "b": CGRect(x: 0, y: 200, width: 100, height: 50)]
    let vertical = try #require(DiagramGeometry(frames: frames).route(DiagramEdge(id: "y", from: "a", to: "b")))
    #expect(vertical == [CGPoint(x: 50, y: 50), CGPoint(x: 50, y: 125), CGPoint(x: 50, y: 125), CGPoint(x: 50, y: 200)])
    #expect(DiagramGeometry.midpoint(vertical) == CGPoint(x: 50, y: 125))
  }

  @Test func trafienieWęzłaPrzedGrupą() throws {
    let d = try doc()
    let g = DiagramGeometry(d)
    #expect(g.hit(CGPoint(x: 10, y: 10), in: d) == "start")
    #expect(g.hit(CGPoint(x: -30, y: 150), in: d) == "grp")
    #expect(g.hit(CGPoint(x: 5000, y: 0), in: d) == nil)
  }

  @Test func mermaidPoInteligentnejInterpunkcji() {
    #expect(MermaidInput.normalized("A —> B\nB –>|“tak”| C") == "A --> B\nB -->|\"tak\"| C")
    #expect(MermaidInput.normalized("A --> B") == "A --> B")
  }
}

import CoreGraphics
import Foundation

// MARK: Dokument

/// Dokument diagramu (`schema: 1`), ten sam co w webie i w API agentów.
public struct DiagramDoc: Sendable, Hashable, Codable {
  public enum Direction: String, Sendable, Hashable, Codable, CaseIterable {
    case lr = "LR", tb = "TB"
    public var title: String { self == .lr ? "Od lewej do prawej" : "Z góry na dół" }
  }

  public var schema: Int
  public var direction: Direction
  public var nodes: [DiagramNode]
  public var edges: [DiagramEdge]

  public init(direction: Direction = .lr, nodes: [DiagramNode] = [], edges: [DiagramEdge] = []) {
    schema = 1
    self.direction = direction
    self.nodes = nodes
    self.edges = edges
  }

  public init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    schema = try c.decodeIfPresent(Int.self, forKey: .schema) ?? 1
    direction = try c.decodeIfPresent(Direction.self, forKey: .direction) ?? .lr
    nodes = try c.decodeIfPresent([DiagramNode].self, forKey: .nodes) ?? []
    edges = try c.decodeIfPresent([DiagramEdge].self, forKey: .edges) ?? []
  }

  public func node(_ id: String) -> DiagramNode? { nodes.first { $0.id == id } }
}

public struct DiagramNode: Sendable, Hashable, Codable, Identifiable {
  public enum Shape: String, Sendable, Hashable, Codable, CaseIterable {
    case rect, rounded, diamond, ellipse, cylinder, note, text, task, group

    public var title: String {
      switch self {
      case .rect: "Prostokąt"
      case .rounded: "Zaokrąglony"
      case .diamond: "Romb (decyzja)"
      case .ellipse: "Elipsa"
      case .cylinder: "Baza danych"
      case .note: "Karteczka"
      case .text: "Tekst"
      case .task: "Zadanie"
      case .group: "Grupa"
      }
    }

    /// Kolor, gdy węzeł nie ma własnego (jak `defaultNodeColor` w webie).
    public var defaultColor: DiagramColor {
      switch self {
      case .diamond: .orange
      case .cylinder: .teal
      case .note: .yellow
      case .ellipse, .text, .group: .grey
      default: .blue
      }
    }
  }

  public enum Link: Sendable, Hashable, Codable {
    case task(String), note(String), url(String)

    enum CodingKeys: String, CodingKey { case task, note, url }

    public init(from decoder: any Decoder) throws {
      let c = try decoder.container(keyedBy: CodingKeys.self)
      if let v = try c.decodeIfPresent(String.self, forKey: .task) { self = .task(v) }
      else if let v = try c.decodeIfPresent(String.self, forKey: .note) { self = .note(v) }
      else { self = .url(try c.decode(String.self, forKey: .url)) }
    }

    public func encode(to encoder: any Encoder) throws {
      var c = encoder.container(keyedBy: CodingKeys.self)
      switch self {
      case .task(let v): try c.encode(v, forKey: .task)
      case .note(let v): try c.encode(v, forKey: .note)
      case .url(let v): try c.encode(v, forKey: .url)
      }
    }

    /// Klucz zadania albo notatki (chip na węźle, odnośnik do `refs`).
    public var key: String? {
      switch self {
      case .task(let k), .note(let k): k
      case .url: nil
      }
    }

    var json: JSONValue {
      switch self {
      case .task(let v): .object(["task": .string(v)])
      case .note(let v): .object(["note": .string(v)])
      case .url(let v): .object(["url": .string(v)])
      }
    }
  }

  public let id: String
  public var label: String
  public var shape: Shape
  public var color: DiagramColor?
  public var parent: String?
  public var x: Double?
  public var y: Double?
  public var w: Double?
  public var h: Double?
  public var link: Link?

  public init(
    id: String, label: String = "", shape: Shape = .rect, color: DiagramColor? = nil, parent: String? = nil,
    x: Double? = nil, y: Double? = nil, w: Double? = nil, h: Double? = nil, link: Link? = nil
  ) {
    self.id = id
    self.label = label
    self.shape = shape
    self.color = color
    self.parent = parent
    self.x = x
    self.y = y
    self.w = w
    self.h = h
    self.link = link
  }

  public init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    id = try c.decode(String.self, forKey: .id)
    label = try c.decodeIfPresent(String.self, forKey: .label) ?? ""
    shape = (try? c.decodeIfPresent(Shape.self, forKey: .shape)) ?? .rect
    color = try? c.decodeIfPresent(DiagramColor.self, forKey: .color)
    parent = try c.decodeIfPresent(String.self, forKey: .parent)
    x = try c.decodeIfPresent(Double.self, forKey: .x)
    y = try c.decodeIfPresent(Double.self, forKey: .y)
    w = try c.decodeIfPresent(Double.self, forKey: .w)
    h = try c.decodeIfPresent(Double.self, forKey: .h)
    link = try c.decodeIfPresent(Link.self, forKey: .link)
  }

  public var resolvedColor: DiagramColor { color ?? shape.defaultColor }

  /// Rozmiar węzła: zapisany albo domyślny z etykiety (jak `defaultNodeSize` w webie).
  public var size: CGSize {
    let base = Self.defaultSize(label: label, shape: shape)
    return CGSize(width: w ?? base.width, height: h ?? base.height)
  }

  public static func defaultSize(label: String, shape: Shape) -> CGSize {
    let lines = wrap(label, width: 26)
    let count = max(1, min(lines.count, 6))
    let longest = lines.map(\.count).max() ?? 0
    var w = min(max(Double(longest) * 7.4 + 36, 110), 240)
    var h = max(56, Double(count) * 18 + 26)
    switch shape {
    case .diamond:
      w = min(w * 1.35, 300)
      h = max(90, h * 1.5)
    case .ellipse: w += 24
    case .cylinder: h = max(80, h + 20)
    case .task:
      w = max(w, 180)
      h = max(74, Double(count) * 18 + 50)
    case .text: h = Double(count) * 18 + 14
    case .note: h = max(h, 64)
    case .group:
      w = 240
      h = 140
    default: break
    }
    return CGSize(width: w, height: h)
  }

  /// Zawijanie po słowach do `width` znaków (twarde łamania `\n` zostają).
  public static func wrap(_ text: String, width: Int) -> [String] {
    var out: [String] = []
    for raw in text.split(separator: "\n", omittingEmptySubsequences: false) {
      var line = ""
      for word in raw.split(separator: " ") {
        if line.isEmpty { line = String(word) }
        else if line.count + 1 + word.count <= width { line += " " + word }
        else {
          out.append(line)
          line = String(word)
        }
      }
      out.append(line)
    }
    return out
  }
}

public struct DiagramEdge: Sendable, Hashable, Codable, Identifiable {
  public enum Style: String, Sendable, Hashable, Codable, CaseIterable {
    case solid, dashed
    public var title: String { self == .solid ? "Ciągła" : "Przerywana" }
  }

  public enum Arrow: String, Sendable, Hashable, Codable, CaseIterable {
    case end, both, none
    public var title: String {
      switch self {
      case .end: "Strzałka na końcu"
      case .both: "Strzałki z obu stron"
      case .none: "Bez strzałek"
      }
    }
  }

  public let id: String
  public var from: String
  public var to: String
  public var label: String?
  public var style: Style?
  public var arrow: Arrow?

  public init(
    id: String, from: String, to: String, label: String? = nil, style: Style? = nil, arrow: Arrow? = nil
  ) {
    self.id = id
    self.from = from
    self.to = to
    self.label = label
    self.style = style
    self.arrow = arrow
  }
}

/// Kolory węzłów (paleta jak w webie; wartości hex w APDesign).
public enum DiagramColor: String, Sendable, Hashable, Codable, CaseIterable {
  case blue, green, red, orange, purple, teal, grey, yellow

  public var title: String {
    switch self {
    case .blue: "Niebieski"
    case .green: "Zielony"
    case .red: "Czerwony"
    case .orange: "Pomarańczowy"
    case .purple: "Fioletowy"
    case .teal: "Morski"
    case .grey: "Szary"
    case .yellow: "Żółty"
    }
  }
}

// MARK: Diagram z serwera

public struct DiagramRef: Sendable, Hashable, Codable {
  public let type: String
  public let title: String
  public let status: TaskStatus?

  public init(type: String, title: String, status: TaskStatus? = nil) {
    self.type = type
    self.title = title
    self.status = status
  }

  public init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    type = try c.decode(String.self, forKey: .type)
    title = try c.decode(String.self, forKey: .title)
    status = try? c.decodeIfPresent(TaskStatus.self, forKey: .status)
  }
}

public struct DiagramListItem: Sendable, Hashable, Codable, Identifiable {
  public let id: String
  public let key: String
  public let title: String
  public let pinned: Bool
  public let project: ProjectRef?
  public let version: Int
  public let nodeCount: Int
  public let edgeCount: Int
  public let updatedBy: Principal?
  public let updatedAt: Date

  public init(
    id: String, key: String, title: String, pinned: Bool = false, project: ProjectRef? = nil, version: Int = 1,
    nodeCount: Int = 0, edgeCount: Int = 0, updatedBy: Principal? = nil, updatedAt: Date = Date()
  ) {
    self.id = id
    self.key = key
    self.title = title
    self.pinned = pinned
    self.project = project
    self.version = version
    self.nodeCount = nodeCount
    self.edgeCount = edgeCount
    self.updatedBy = updatedBy
    self.updatedAt = updatedAt
  }
}

/// Diagram (GET, a także odpowiedź na zapis: wtedy z `warnings`).
public struct Diagram: Sendable, Hashable, Codable, Identifiable {
  public let id: String
  public let key: String
  public var title: String
  public var description: String
  public var pinned: Bool
  public var project: ProjectRef?
  public var version: Int
  public var doc: DiagramDoc
  public var refs: [String: DiagramRef]
  public let updatedBy: Principal?
  public let updatedAt: Date
  public let pendingProposals: Int
  public let warnings: [String]

  public init(
    id: String, key: String, title: String, description: String = "", pinned: Bool = false, project: ProjectRef? = nil,
    version: Int = 1, doc: DiagramDoc = DiagramDoc(), refs: [String: DiagramRef] = [:], updatedBy: Principal? = nil,
    updatedAt: Date = Date(), pendingProposals: Int = 0, warnings: [String] = []
  ) {
    self.id = id
    self.key = key
    self.title = title
    self.description = description
    self.pinned = pinned
    self.project = project
    self.version = version
    self.doc = doc
    self.refs = refs
    self.updatedBy = updatedBy
    self.updatedAt = updatedAt
    self.pendingProposals = pendingProposals
    self.warnings = warnings
  }

  public init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    id = try c.decode(String.self, forKey: .id)
    key = try c.decode(String.self, forKey: .key)
    title = try c.decode(String.self, forKey: .title)
    description = try c.decodeIfPresent(String.self, forKey: .description) ?? ""
    pinned = try c.decodeIfPresent(Bool.self, forKey: .pinned) ?? false
    project = try c.decodeIfPresent(ProjectRef.self, forKey: .project)
    version = try c.decode(Int.self, forKey: .version)
    doc = try c.decode(DiagramDoc.self, forKey: .doc)
    refs = try c.decodeIfPresent([String: DiagramRef].self, forKey: .refs) ?? [:]
    updatedBy = try c.decodeIfPresent(Principal.self, forKey: .updatedBy)
    updatedAt = try c.decode(Date.self, forKey: .updatedAt)
    pendingProposals = try c.decodeIfPresent(Int.self, forKey: .pendingProposals) ?? 0
    warnings = try c.decodeIfPresent([String].self, forKey: .warnings) ?? []
  }
}

// MARK: Operacje

/// Zmiana jednego pola: zostaw, ustaw albo usuń (w JSON-ie `null`).
public enum FieldPatch<Value: Sendable & Hashable>: Sendable, Hashable {
  case set(Value), remove
}

/// Operacja na diagramie (`POST /diagrams/:key/ops`), ta sama co w API agentów.
public enum DiagramOp: Sendable, Hashable {
  case addNode(DiagramNode, near: String? = nil)
  case updateNode(id: String, NodePatch)
  case removeNode(String)
  case addEdge(DiagramEdge)
  case updateEdge(id: String, EdgePatch)
  case removeEdge(String)
  case setDirection(DiagramDoc.Direction)

  public struct NodePatch: Sendable, Hashable {
    public var label: String?
    public var shape: DiagramNode.Shape?
    public var x: Double?
    public var y: Double?
    public var w: Double?
    public var h: Double?
    public var color: FieldPatch<DiagramColor>?
    public var parent: FieldPatch<String>?
    public var link: FieldPatch<DiagramNode.Link>?

    public init(
      label: String? = nil, shape: DiagramNode.Shape? = nil, x: Double? = nil, y: Double? = nil, w: Double? = nil,
      h: Double? = nil, color: FieldPatch<DiagramColor>? = nil, parent: FieldPatch<String>? = nil,
      link: FieldPatch<DiagramNode.Link>? = nil
    ) {
      self.label = label
      self.shape = shape
      self.x = x
      self.y = y
      self.w = w
      self.h = h
      self.color = color
      self.parent = parent
      self.link = link
    }
  }

  public struct EdgePatch: Sendable, Hashable {
    public var from: String?
    public var to: String?
    public var label: FieldPatch<String>?
    public var style: FieldPatch<DiagramEdge.Style>?
    public var arrow: FieldPatch<DiagramEdge.Arrow>?

    public init(
      from: String? = nil, to: String? = nil, label: FieldPatch<String>? = nil,
      style: FieldPatch<DiagramEdge.Style>? = nil, arrow: FieldPatch<DiagramEdge.Arrow>? = nil
    ) {
      self.from = from
      self.to = to
      self.label = label
      self.style = style
      self.arrow = arrow
    }
  }

  /// Postać JSON dla API (pola `null` usuwają wartość).
  public var json: JSONValue {
    func num(_ v: Double?) -> JSONValue? { v.map { .number($0.rounded()) } }
    func patch<V>(_ p: FieldPatch<V>?, _ map: (V) -> JSONValue) -> JSONValue? {
      guard let p else { return nil }
      if case .set(let v) = p { return map(v) }
      return .null
    }
    var o: [String: JSONValue?]
    switch self {
    case .addNode(let n, let near):
      o = [
        "op": .string("add_node"), "id": .string(n.id), "label": .string(n.label), "shape": .string(n.shape.rawValue),
        "color": n.color.map { .string($0.rawValue) }, "parent": n.parent.map { .string($0) }, "x": num(n.x),
        "y": num(n.y), "w": num(n.w), "h": num(n.h), "link": n.link?.json, "near": near.map { .string($0) },
      ]
    case .updateNode(let id, let p):
      o = [
        "op": .string("update_node"), "id": .string(id), "label": p.label.map { .string($0) },
        "shape": p.shape.map { .string($0.rawValue) }, "x": num(p.x), "y": num(p.y), "w": num(p.w), "h": num(p.h),
        "color": patch(p.color) { .string($0.rawValue) }, "parent": patch(p.parent) { .string($0) },
        "link": patch(p.link) { $0.json },
      ]
    case .removeNode(let id):
      o = ["op": .string("remove_node"), "id": .string(id)]
    case .addEdge(let e):
      o = [
        "op": .string("add_edge"), "id": .string(e.id), "from": .string(e.from), "to": .string(e.to),
        "label": e.label.map { .string($0) }, "style": e.style.map { .string($0.rawValue) },
        "arrow": e.arrow.map { .string($0.rawValue) },
      ]
    case .updateEdge(let id, let p):
      o = [
        "op": .string("update_edge"), "id": .string(id), "from": p.from.map { .string($0) },
        "to": p.to.map { .string($0) }, "label": patch(p.label) { .string($0) },
        "style": patch(p.style) { .string($0.rawValue) }, "arrow": patch(p.arrow) { .string($0.rawValue) },
      ]
    case .removeEdge(let id):
      o = ["op": .string("remove_edge"), "id": .string(id)]
    case .setDirection(let d):
      o = ["op": .string("set_direction"), "direction": .string(d.rawValue)]
    }
    return .object(o.compactMapValues { $0 })
  }
}

extension DiagramDoc {
  /// Stosuje operacje lokalnie (natychmiastowy podgląd przed odpowiedzią serwera; serwer i tak decyduje).
  public func applying(_ ops: [DiagramOp]) -> DiagramDoc {
    var doc = self
    for op in ops { doc.apply(op) }
    return doc
  }

  mutating func apply(_ op: DiagramOp) {
    switch op {
    case .addNode(var node, let near):
      if node.x == nil || node.y == nil, let anchor = near.flatMap(self.node), let ax = anchor.x, let ay = anchor.y {
        let a = anchor.size
        let s = node.size
        if direction == .lr {
          node.x = ax + a.width + 70
          node.y = ay + (a.height - s.height) / 2
        } else {
          node.x = ax + (a.width - s.width) / 2
          node.y = ay + a.height + 70
        }
      }
      nodes.append(node)
    case .updateNode(let id, let p):
      guard let i = nodes.firstIndex(where: { $0.id == id }) else { return }
      if let v = p.label { nodes[i].label = v }
      if let v = p.shape { nodes[i].shape = v }
      if let v = p.x { nodes[i].x = v }
      if let v = p.y { nodes[i].y = v }
      if let v = p.w { nodes[i].w = v }
      if let v = p.h { nodes[i].h = v }
      if let p = p.color { nodes[i].color = p.value }
      if let p = p.parent { nodes[i].parent = p.value }
      if let p = p.link { nodes[i].link = p.value }
    case .removeNode(let id):
      nodes.removeAll { $0.id == id }
      edges.removeAll { $0.from == id || $0.to == id }
      for i in nodes.indices where nodes[i].parent == id { nodes[i].parent = nil }
    case .addEdge(let e):
      edges.append(e)
    case .updateEdge(let id, let p):
      guard let i = edges.firstIndex(where: { $0.id == id }) else { return }
      if let v = p.from { edges[i].from = v }
      if let v = p.to { edges[i].to = v }
      if let p = p.label { edges[i].label = p.value }
      if let p = p.style { edges[i].style = p.value }
      if let p = p.arrow { edges[i].arrow = p.value }
    case .removeEdge(let id):
      edges.removeAll { $0.id == id }
    case .setDirection(let d):
      direction = d
    }
  }

  /// Wolny identyfikator z prefiksem (`n1`, `n2`… jak serwer).
  public func freshID(_ prefix: String) -> String {
    let taken = Set(nodes.map(\.id) + edges.map(\.id))
    var i = 1
    while taken.contains("\(prefix)\(i)") { i += 1 }
    return "\(prefix)\(i)"
  }
}

extension FieldPatch {
  var value: Value? {
    if case .set(let v) = self { return v }
    return nil
  }
}

// MARK: Geometria

public struct DiagramGeometry: Sendable {
  public let frames: [String: CGRect]

  public init(frames: [String: CGRect]) { self.frames = frames }

  public init(_ doc: DiagramDoc) {
    var frames: [String: CGRect] = [:]
    var fallback = 0
    for node in doc.nodes {
      let size = node.size
      let origin: CGPoint
      if let x = node.x, let y = node.y {
        origin = CGPoint(x: x, y: y)
      } else {
        // Węzeł bez pozycji (np. przed auto-układem): siatka pod resztą.
        origin = CGPoint(x: Double(fallback % 4) * 280, y: -200 - Double(fallback / 4) * 140)
        fallback += 1
      }
      frames[node.id] = CGRect(origin: origin, size: size)
    }
    self.frames = frames
  }

  /// Obszar całego diagramu (do dopasowania widoku).
  public var bounds: CGRect {
    frames.values.reduce(CGRect.null) { $0.union($1) }
  }

  /// Ortogonalna trasa krawędzi: boki wybierane jak `sides()` w webie, łamana przez środek.
  public func route(_ edge: DiagramEdge) -> [CGPoint]? {
    guard let a = frames[edge.from], let b = frames[edge.to] else { return nil }
    let dx = b.midX - a.midX
    let dy = b.midY - a.midY
    if abs(dx) * (a.height + b.height) >= abs(dy) * (a.width + b.width) * 0.8 {
      let start = CGPoint(x: dx >= 0 ? a.maxX : a.minX, y: a.midY)
      let end = CGPoint(x: dx >= 0 ? b.minX : b.maxX, y: b.midY)
      let mx = (start.x + end.x) / 2
      return [start, CGPoint(x: mx, y: start.y), CGPoint(x: mx, y: end.y), end]
    } else {
      let start = CGPoint(x: a.midX, y: dy >= 0 ? a.maxY : a.minY)
      let end = CGPoint(x: b.midX, y: dy >= 0 ? b.minY : b.maxY)
      let my = (start.y + end.y) / 2
      return [start, CGPoint(x: start.x, y: my), CGPoint(x: end.x, y: my), end]
    }
  }

  /// Środek trasy (miejsce etykiety krawędzi).
  public static func midpoint(_ points: [CGPoint]) -> CGPoint {
    guard points.count == 4 else { return points.first ?? .zero }
    return CGPoint(x: (points[1].x + points[2].x) / 2, y: (points[1].y + points[2].y) / 2)
  }

  /// Węzeł pod punktem: najpierw zwykłe węzły, potem grupy (grupy leżą pod spodem).
  public func hit(_ point: CGPoint, in doc: DiagramDoc) -> String? {
    func contains(_ n: DiagramNode) -> Bool { frames[n.id]?.contains(point) == true }
    if let node = doc.nodes.last(where: { $0.shape != .group && contains($0) }) { return node.id }
    return doc.nodes.last { $0.shape == .group && contains($0) }?.id
  }
}

// MARK: Cofanie

extension DiagramDoc {
  /// Operacje cofające `ops` zastosowane do tego dokumentu (w odwrotnej kolejności).
  public func inverse(of ops: [DiagramOp]) -> [DiagramOp] {
    var doc = self
    var undo: [[DiagramOp]] = []
    for op in ops {
      undo.append(doc.inverse(of: op))
      doc.apply(op)
    }
    return undo.reversed().flatMap { $0 }
  }

  func inverse(of op: DiagramOp) -> [DiagramOp] {
    switch op {
    case .addNode(let node, _):
      return [.removeNode(node.id)]
    case .removeNode(let id):
      guard let node = node(id) else { return [] }
      let children = nodes.filter { $0.parent == id }.map {
        DiagramOp.updateNode(id: $0.id, .init(parent: .set(id)))
      }
      let touching = edges.filter { $0.from == id || $0.to == id }.map { DiagramOp.addEdge($0) }
      return [.addNode(node)] + children + touching
    case .updateNode(let id, let p):
      guard let old = node(id) else { return [] }
      var back = DiagramOp.NodePatch()
      if p.label != nil { back.label = old.label }
      if p.shape != nil { back.shape = old.shape }
      if p.x != nil { back.x = old.x }
      if p.y != nil { back.y = old.y }
      if p.w != nil { back.w = old.w }
      if p.h != nil { back.h = old.h }
      if p.color != nil { back.color = old.color.map { .set($0) } ?? .remove }
      if p.parent != nil { back.parent = old.parent.map { .set($0) } ?? .remove }
      if p.link != nil { back.link = old.link.map { .set($0) } ?? .remove }
      return [.updateNode(id: id, back)]
    case .addEdge(let edge):
      return [.removeEdge(edge.id)]
    case .removeEdge(let id):
      return edges.first { $0.id == id }.map { [.addEdge($0)] } ?? []
    case .updateEdge(let id, let p):
      guard let old = edges.first(where: { $0.id == id }) else { return [] }
      var back = DiagramOp.EdgePatch()
      if p.from != nil { back.from = old.from }
      if p.to != nil { back.to = old.to }
      if p.label != nil { back.label = old.label.map { .set($0) } ?? .remove }
      if p.style != nil { back.style = old.style.map { .set($0) } ?? .remove }
      if p.arrow != nil { back.arrow = old.arrow.map { .set($0) } ?? .remove }
      return [.updateEdge(id: id, back)]
    case .setDirection:
      return [.setDirection(direction)]
    }
  }
}

/// Tekst Mermaid wpisany na klawiaturze iOS: inteligentna interpunkcja zamienia `--` na pauzę
/// i cudzysłowy na typograficzne, co psuje składnię strzałek i etykiet.
public enum MermaidInput {
  public static func normalized(_ text: String) -> String {
    var out = ""
    for ch in text {
      switch ch {
      case "—", "–": out += "--"
      case "“", "”", "„": out += "\""
      case "‘", "’": out += "'"
      default: out.append(ch)
      }
    }
    return out
  }
}

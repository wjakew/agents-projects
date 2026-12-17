import Foundation
import SwiftUI

/// Tło ekranów połączenia i logowania jak `Waves` w webie (apps/web/components/waves.tsx): pionowe linie
/// falujące w polu szumu Perlina, odpychane dotykiem (sprężyna z tłumieniem), z winietą, żeby formularz był
/// czytelny. Przy „Ogranicz ruch” jedna nieruchoma klatka; poza aktywną sceną animacja stoi.
public struct WavesBackground: View {
  let field: WavesField
  @Environment(\.colorScheme) private var scheme
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.scenePhase) private var scenePhase

  /// - Parameter field: stan linii; ekran przekazuje go też do gestu dotyku (`WavesField.touch`).
  public init(field: WavesField) { self.field = field }

  public var body: some View {
    ZStack {
      APColor.side
      if reduceMotion {
        Canvas { context, size in draw(&context, size: size, time: 0) }
      } else {
        TimelineView(.animation(minimumInterval: 1 / 60, paused: scenePhase != .active)) { timeline in
          Canvas { context, size in
            draw(&context, size: size, time: timeline.date.timeIntervalSinceReferenceDate)
          }
        }
      }
      // Winieta: środek spokojniejszy (jak radial-gradient w (auth)/layout.tsx).
      EllipticalGradient(
        stops: [
          .init(color: APColor.side, location: 0),
          .init(color: APColor.side.opacity(0.7), location: 0.38),
          .init(color: APColor.side.opacity(0), location: 0.75),
        ],
        center: .center, startRadiusFraction: 0, endRadiusFraction: 0.71)
    }
    .onGeometryChange(for: CGPoint.self) { $0.frame(in: .global).origin } action: { field.origin = $0 }
    .accessibilityHidden(true)
    .allowsHitTesting(false)
  }

  private func draw(_ context: inout GraphicsContext, size: CGSize, time: TimeInterval) {
    field.resize(to: size)
    field.step(time: time, animated: !reduceMotion)
    // Token --waves: jasny rgba(12,102,228,.16), ciemny rgba(87,157,255,.14).
    let color =
      scheme == .dark
      ? Color(red: 87 / 255, green: 157 / 255, blue: 1, opacity: 0.14)
      : Color(red: 12 / 255, green: 102 / 255, blue: 228 / 255, opacity: 0.16)
    context.stroke(field.path(), with: .color(color), lineWidth: 1)
  }
}

/// Stan linii tła: siatka punktów policzona raz dla rozmiaru, potem tylko aktualizowana w miejscu.
/// Klasa (a nie stan SwiftUI), bo zmienia się co klatkę i nie ma powodu przebudowywać widoków.
@MainActor
public final class WavesField {
  /// Odstępy jak w webie: 14 pt między liniami, 32 pt między punktami linii.
  static let xGap: Float = 14
  static let yGap: Float = 32

  struct Point {
    var x: Float, y: Float
    var wx: Float = 0, wy: Float = 0
    var cx: Float = 0, cy: Float = 0
    var vx: Float = 0, vy: Float = 0
  }

  private var points: [Point] = []
  private var rows = 0
  private var size: CGSize = .zero
  private let noise = PerlinNoise()
  private var start: TimeInterval?
  private var lastStep: TimeInterval = 0

  /// Dotyk: pozycja surowa i wygładzona, prędkość (siła odpychania rośnie przy szybkim ruchu).
  private var touch = (x: Float(0), y: Float(0), sx: Float(0), sy: Float(0), vs: Float(0), lx: Float(0), ly: Float(0))
  private var touching = false
  private var touched = false
  /// Położenie tła w układzie globalnym (dotyk przychodzi w globalnych współrzędnych).
  var origin: CGPoint = .zero

  public init() {}

  /// Pozycja palca w układzie globalnym; nil po podniesieniu palca (linie wracają sprężyście).
  public func touch(at location: CGPoint?) {
    guard let location else {
      touching = false
      return
    }
    let x = Float(location.x - origin.x)
    let y = Float(location.y - origin.y)
    touch.x = x
    touch.y = y
    if !touching {
      // Nowy dotyk zaczyna się w miejscu palca, bez „przeskoku” z poprzedniego.
      touch.sx = x
      touch.sy = y
      touch.lx = x
      touch.ly = y
    }
    touching = true
    touched = true
  }

  func resize(to newSize: CGSize) {
    guard newSize != size, newSize.width > 0, newSize.height > 0 else { return }
    size = newSize
    let w = Float(newSize.width)
    let h = Float(newSize.height)
    let cols = Int(((w + 200) / Self.xGap).rounded(.up))
    rows = Int(((h + 30) / Self.yGap).rounded(.up))
    let x0 = (w - Self.xGap * Float(cols)) / 2
    let y0 = (h - Self.yGap * Float(rows)) / 2
    points = []
    points.reserveCapacity((cols + 1) * (rows + 1))
    for i in 0...cols {
      for j in 0...rows {
        points.append(Point(x: x0 + Self.xGap * Float(i), y: y0 + Self.yGap * Float(j)))
      }
    }
  }

  /// Jeden krok symulacji (60 na sekundę, jak `requestAnimationFrame` w webie). `time` w sekundach.
  func step(time: TimeInterval, animated: Bool) {
    let begin = start ?? time
    start = begin
    // Czas szumu w milisekundach jak w webie; bez animacji stała klatka.
    let t = animated ? Float((time - begin) * 1000) : 0
    // Fizyka dotyku w krokach 1/60 s niezależnie od częstotliwości odświeżania; po przerwie najwyżej 3 kroki.
    var steps = 1
    if animated, lastStep > 0 { steps = min(3, Int(((time - lastStep) * 60).rounded())) }
    if steps > 0 { lastStep = time }
    let n = noise
    points.withUnsafeMutableBufferPointer { buffer in
      for _ in 0..<steps { physics(buffer) }
      for index in buffer.indices {
        let p = buffer[index]
        let value = n.value((p.x + t * 0.0125) * 0.002, (p.y + t * 0.005) * 0.0015) * 12
        buffer[index].wx = cos(value) * 32
        buffer[index].wy = sin(value) * 16
      }
    }
  }

  private func physics(_ buffer: UnsafeMutableBufferPointer<Point>) {
    touch.sx += (touch.x - touch.sx) * 0.1
    touch.sy += (touch.y - touch.sy) * 0.1
    let moved = hypot(touch.x - touch.lx, touch.y - touch.ly)
    touch.vs += (min(moved, 100) - touch.vs) * 0.1
    touch.lx = touch.x
    touch.ly = touch.y
    let reach = max(175, touch.vs)
    let force = touched && touch.vs > 0.01
    for index in buffer.indices {
      var p = buffer[index]
      if force {
        let dx = p.x - touch.sx
        let dy = p.y - touch.sy
        let dist = hypot(dx, dy)
        if dist < reach, dist > 0 {
          let s = 1 - dist / reach
          let f = cos(dist * 0.001) * s * reach * touch.vs * 0.00065
          p.vx += dx / dist * f
          p.vy += dy / dist * f
        }
      }
      p.vx += -p.cx * 0.005
      p.vy += -p.cy * 0.005
      p.vx *= 0.925
      p.vy *= 0.925
      p.cx = min(100, max(-100, p.cx + p.vx * 2))
      p.cy = min(100, max(-100, p.cy + p.vy * 2))
      buffer[index] = p
    }
  }

  func path() -> Path {
    Path { path in
      guard rows > 0 else { return }
      let perLine = rows + 1
      points.withUnsafeBufferPointer { buffer in
        for (index, p) in buffer.enumerated() {
          let point = CGPoint(x: CGFloat(p.x + p.wx + p.cx), y: CGFloat(p.y + p.wy + p.cy))
          if index % perLine == 0 { path.move(to: point) } else { path.addLine(to: point) }
        }
      }
    }
  }
}

/// Szum gradientowy 2D (Perlin) z losową permutacją, jak `makeNoise` w webie.
struct PerlinNoise: Sendable {
  private let perm: [Int]
  private static let grad: [(Float, Float)] = [(1, 1), (-1, 1), (1, -1), (-1, -1), (1, 0), (-1, 0), (0, 1), (0, -1)]

  init<G: RandomNumberGenerator>(using generator: inout G) {
    var p = Array(0..<256)
    p.shuffle(using: &generator)
    perm = p + p
  }

  init() {
    var generator = SystemRandomNumberGenerator()
    self.init(using: &generator)
  }

  func value(_ x: Float, _ y: Float) -> Float {
    let fx = x.rounded(.down)
    let fy = y.rounded(.down)
    let X = Int(fx) & 255
    let Y = Int(fy) & 255
    let x = x - fx
    let y = y - fy
    let u = Self.fade(x)
    let v = Self.fade(y)
    let a = perm[X] + Y
    let b = perm[X + 1] + Y
    return Self.lerp(
      Self.lerp(Self.dot(perm[a], x, y), Self.dot(perm[b], x - 1, y), u),
      Self.lerp(Self.dot(perm[a + 1], x, y - 1), Self.dot(perm[b + 1], x - 1, y - 1), u),
      v)
  }

  private static func fade(_ t: Float) -> Float { t * t * t * (t * (t * 6 - 15) + 10) }
  private static func lerp(_ a: Float, _ b: Float, _ t: Float) -> Float { a + (b - a) * t }
  private static func dot(_ h: Int, _ x: Float, _ y: Float) -> Float {
    let g = grad[h & 7]
    return g.0 * x + g.1 * y
  }
}

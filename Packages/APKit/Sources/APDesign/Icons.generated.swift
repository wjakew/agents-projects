// Wygenerowane przez scripts/icons.sh z apps/web/components/icons.tsx. Nie edytuj ręcznie.
import SwiftUI

/// Ikony aplikacji webowej, 1:1 (siatka 16×16, linia 1,5).
public enum APIcon: String, CaseIterable, Sendable {
  case home
  case list
  case note
  case diagram
  case artifact
  case download
  case external
  case package
  case terminal
  case folder
  case pulse
  case users
  case bot
  case trash
  case menu
  case bell
  case search
  case inbox
  case close
  case phone
  case key
  case lock
  case mail
  case check
  case checkCircle
  case warn
  case info
  case refresh
  case globe
  case webhook
  case clock
  case keyboard
  case copy
  case eye
  case eyeOff
  case plusCircle
  case logout

  /// Kształty ikony w kolejności rysowania.
  var shapes: [IconShape] {
    switch self {
    case .home:
      [
        IconShape(.stroke(1.5)) { p in
          p.move(to: CGPoint(x: 2, y: 7.5))
          p.addLine(to: CGPoint(x: 8, y: 2.5))
          p.addLine(to: CGPoint(x: 14, y: 7.5))
          p.addLine(to: CGPoint(x: 14, y: 14))
          p.addLine(to: CGPoint(x: 10, y: 14))
          p.addLine(to: CGPoint(x: 10, y: 10))
          p.addLine(to: CGPoint(x: 6, y: 10))
          p.addLine(to: CGPoint(x: 6, y: 14))
          p.addLine(to: CGPoint(x: 2, y: 14))
          p.closeSubpath()
        },
      ]
    case .list:
      [
        IconShape(.stroke(1.5)) { p in
          p.move(to: CGPoint(x: 5, y: 4))
          p.addLine(to: CGPoint(x: 14, y: 4))
          p.move(to: CGPoint(x: 5, y: 8))
          p.addLine(to: CGPoint(x: 14, y: 8))
          p.move(to: CGPoint(x: 5, y: 12))
          p.addLine(to: CGPoint(x: 14, y: 12))
        },
        IconShape(.fill) { p in
          p.addEllipse(in: CGRect(x: 1, y: 3, width: 2, height: 2))
        },
        IconShape(.fill) { p in
          p.addEllipse(in: CGRect(x: 1, y: 7, width: 2, height: 2))
        },
        IconShape(.fill) { p in
          p.addEllipse(in: CGRect(x: 1, y: 11, width: 2, height: 2))
        },
      ]
    case .note:
      [
        IconShape(.stroke(1.5)) { p in
          p.move(to: CGPoint(x: 3, y: 1.5))
          p.addLine(to: CGPoint(x: 10, y: 1.5))
          p.addLine(to: CGPoint(x: 13, y: 4.5))
          p.addLine(to: CGPoint(x: 13, y: 14.5))
          p.addLine(to: CGPoint(x: 3, y: 14.5))
          p.closeSubpath()
        },
        IconShape(.stroke(1.5)) { p in
          p.move(to: CGPoint(x: 5.5, y: 8))
          p.addLine(to: CGPoint(x: 10.5, y: 8))
          p.move(to: CGPoint(x: 5.5, y: 11))
          p.addLine(to: CGPoint(x: 10.5, y: 11))
        },
      ]
    case .diagram:
      [
        IconShape(.stroke(1.5)) { p in
          p.addRoundedRect(in: CGRect(x: 1.5, y: 2, width: 5, height: 4), cornerSize: CGSize(width: 1, height: 1))
        },
        IconShape(.stroke(1.5)) { p in
          p.addRoundedRect(in: CGRect(x: 9.5, y: 10, width: 5, height: 4), cornerSize: CGSize(width: 1, height: 1))
        },
        IconShape(.stroke(1.5)) { p in
          p.move(to: CGPoint(x: 4, y: 6))
          p.addLine(to: CGPoint(x: 4, y: 9.5))
          p.addCurve(to: CGPoint(x: 5, y: 10.5), control1: CGPoint(x: 4, y: 10.0523), control2: CGPoint(x: 4.4477, y: 10.5))
          p.addLine(to: CGPoint(x: 9.5, y: 10.5))
        },
        IconShape(.stroke(1.5)) { p in
          p.addEllipse(in: CGRect(x: 10, y: 2, width: 4, height: 4))
        },
      ]
    case .artifact:
      [
        IconShape(.stroke(1.5)) { p in
          p.addRoundedRect(in: CGRect(x: 1.5, y: 2, width: 13, height: 12), cornerSize: CGSize(width: 1.5, height: 1.5))
        },
        IconShape(.stroke(1.5)) { p in
          p.move(to: CGPoint(x: 1.5, y: 5))
          p.addLine(to: CGPoint(x: 14.5, y: 5))
        },
        IconShape(.stroke(1.5)) { p in
          p.move(to: CGPoint(x: 6, y: 8))
          p.addLine(to: CGPoint(x: 4.5, y: 9.5))
          p.addLine(to: CGPoint(x: 6, y: 11))
          p.move(to: CGPoint(x: 10, y: 8))
          p.addLine(to: CGPoint(x: 11.5, y: 9.5))
          p.addLine(to: CGPoint(x: 10, y: 11))
        },
      ]
    case .download:
      [
        IconShape(.stroke(1.5)) { p in
          p.move(to: CGPoint(x: 8, y: 2))
          p.addLine(to: CGPoint(x: 8, y: 10))
          p.move(to: CGPoint(x: 4.5, y: 6.5))
          p.addLine(to: CGPoint(x: 8, y: 10))
          p.addLine(to: CGPoint(x: 11.5, y: 6.5))
          p.move(to: CGPoint(x: 2.5, y: 13.5))
          p.addLine(to: CGPoint(x: 13.5, y: 13.5))
        },
      ]
    case .external:
      [
        IconShape(.stroke(1.5)) { p in
          p.move(to: CGPoint(x: 9, y: 2.5))
          p.addLine(to: CGPoint(x: 13.5, y: 2.5))
          p.addLine(to: CGPoint(x: 13.5, y: 7))
          p.move(to: CGPoint(x: 13.5, y: 2.5))
          p.addLine(to: CGPoint(x: 7.5, y: 8.5))
          p.move(to: CGPoint(x: 11.5, y: 9.5))
          p.addLine(to: CGPoint(x: 11.5, y: 13.5))
          p.addLine(to: CGPoint(x: 2.5, y: 13.5))
          p.addLine(to: CGPoint(x: 2.5, y: 4.5))
          p.addLine(to: CGPoint(x: 6.5, y: 4.5))
        },
      ]
    case .package:
      [
        IconShape(.stroke(1.5)) { p in
          p.move(to: CGPoint(x: 8, y: 1.5))
          p.addLine(to: CGPoint(x: 14, y: 4.5))
          p.addLine(to: CGPoint(x: 14, y: 11.5))
          p.addLine(to: CGPoint(x: 8, y: 14.5))
          p.addLine(to: CGPoint(x: 2, y: 11.5))
          p.addLine(to: CGPoint(x: 2, y: 4.5))
          p.closeSubpath()
        },
        IconShape(.stroke(1.5)) { p in
          p.move(to: CGPoint(x: 2, y: 4.5))
          p.addLine(to: CGPoint(x: 8, y: 7.5))
          p.addLine(to: CGPoint(x: 14, y: 4.5))
          p.move(to: CGPoint(x: 8, y: 7.5))
          p.addLine(to: CGPoint(x: 8, y: 14.5))
          p.move(to: CGPoint(x: 5, y: 3))
          p.addLine(to: CGPoint(x: 11, y: 6))
        },
      ]
    case .terminal:
      [
        IconShape(.stroke(1.5)) { p in
          p.addRoundedRect(in: CGRect(x: 1.5, y: 2.5, width: 13, height: 11), cornerSize: CGSize(width: 1.5, height: 1.5))
        },
        IconShape(.stroke(1.5)) { p in
          p.move(to: CGPoint(x: 4.5, y: 6))
          p.addLine(to: CGPoint(x: 6.5, y: 8))
          p.addLine(to: CGPoint(x: 4.5, y: 10))
          p.move(to: CGPoint(x: 8.5, y: 10.5))
          p.addLine(to: CGPoint(x: 11.5, y: 10.5))
        },
      ]
    case .folder:
      [
        IconShape(.stroke(1.5)) { p in
          p.move(to: CGPoint(x: 1.5, y: 3.5))
          p.addLine(to: CGPoint(x: 6.5, y: 3.5))
          p.addLine(to: CGPoint(x: 8, y: 5.5))
          p.addLine(to: CGPoint(x: 14.5, y: 5.5))
          p.addLine(to: CGPoint(x: 14.5, y: 13.5))
          p.addLine(to: CGPoint(x: 1.5, y: 13.5))
          p.closeSubpath()
        },
      ]
    case .pulse:
      [
        IconShape(.stroke(1.5)) { p in
          p.move(to: CGPoint(x: 1, y: 8))
          p.addLine(to: CGPoint(x: 4, y: 8))
          p.addLine(to: CGPoint(x: 6, y: 3))
          p.addLine(to: CGPoint(x: 10, y: 13))
          p.addLine(to: CGPoint(x: 12, y: 8))
          p.addLine(to: CGPoint(x: 15, y: 8))
        },
      ]
    case .users:
      [
        IconShape(.stroke(1.5)) { p in
          p.addEllipse(in: CGRect(x: 3.5, y: 2.5, width: 5, height: 5))
        },
        IconShape(.stroke(1.5)) { p in
          p.move(to: CGPoint(x: 1.5, y: 14))
          p.addCurve(to: CGPoint(x: 6, y: 9.5), control1: CGPoint(x: 1.5, y: 11), control2: CGPoint(x: 3.5, y: 9.5))
          p.addCurve(to: CGPoint(x: 10.5, y: 14), control1: CGPoint(x: 8.5, y: 9.5), control2: CGPoint(x: 10.5, y: 11))
          p.move(to: CGPoint(x: 11, y: 3))
          p.addCurve(to: CGPoint(x: 13.5, y: 5.5), control1: CGPoint(x: 12.3807, y: 3), control2: CGPoint(x: 13.5, y: 4.1193))
          p.addCurve(to: CGPoint(x: 11, y: 8), control1: CGPoint(x: 13.5, y: 6.8807), control2: CGPoint(x: 12.3807, y: 8))
          p.move(to: CGPoint(x: 12, y: 9.5))
          p.addCurve(to: CGPoint(x: 14.5, y: 14), control1: CGPoint(x: 13.7, y: 9.9), control2: CGPoint(x: 14.5, y: 11.5))
        },
      ]
    case .bot:
      [
        IconShape(.stroke(1.5)) { p in
          p.addRoundedRect(in: CGRect(x: 2, y: 5, width: 12, height: 9), cornerSize: CGSize(width: 2, height: 2))
        },
        IconShape(.stroke(1.5)) { p in
          p.move(to: CGPoint(x: 8, y: 2))
          p.addLine(to: CGPoint(x: 8, y: 5))
        },
        IconShape(.fill) { p in
          p.addEllipse(in: CGRect(x: 5, y: 8.5, width: 2, height: 2))
        },
        IconShape(.fill) { p in
          p.addEllipse(in: CGRect(x: 9, y: 8.5, width: 2, height: 2))
        },
      ]
    case .trash:
      [
        IconShape(.stroke(1.5)) { p in
          p.move(to: CGPoint(x: 2.5, y: 4))
          p.addLine(to: CGPoint(x: 13.5, y: 4))
          p.move(to: CGPoint(x: 6, y: 4))
          p.addLine(to: CGPoint(x: 6, y: 2.5))
          p.addLine(to: CGPoint(x: 10, y: 2.5))
          p.addLine(to: CGPoint(x: 10, y: 4))
          p.move(to: CGPoint(x: 4, y: 4))
          p.addLine(to: CGPoint(x: 4.7, y: 13.5))
          p.addLine(to: CGPoint(x: 11.3, y: 13.5))
          p.addLine(to: CGPoint(x: 12, y: 4))
        },
      ]
    case .menu:
      [
        IconShape(.stroke(2)) { p in
          p.move(to: CGPoint(x: 2, y: 4))
          p.addLine(to: CGPoint(x: 14, y: 4))
          p.move(to: CGPoint(x: 2, y: 8))
          p.addLine(to: CGPoint(x: 14, y: 8))
          p.move(to: CGPoint(x: 2, y: 12))
          p.addLine(to: CGPoint(x: 14, y: 12))
        },
      ]
    case .bell:
      [
        IconShape(.stroke(1.5)) { p in
          p.move(to: CGPoint(x: 4, y: 11))
          p.addLine(to: CGPoint(x: 4, y: 7))
          p.addCurve(to: CGPoint(x: 8, y: 3), control1: CGPoint(x: 4, y: 4.7909), control2: CGPoint(x: 5.7909, y: 3))
          p.addCurve(to: CGPoint(x: 12, y: 7), control1: CGPoint(x: 10.2091, y: 3), control2: CGPoint(x: 12, y: 4.7909))
          p.addLine(to: CGPoint(x: 12, y: 11))
          p.addLine(to: CGPoint(x: 13.5, y: 12.5))
          p.addLine(to: CGPoint(x: 2.5, y: 12.5))
          p.closeSubpath()
          p.move(to: CGPoint(x: 6.5, y: 14))
          p.addLine(to: CGPoint(x: 9.5, y: 14))
        },
      ]
    case .search:
      [
        IconShape(.stroke(1.5)) { p in
          p.addEllipse(in: CGRect(x: 2.5, y: 2.5, width: 9, height: 9))
        },
        IconShape(.stroke(1.5)) { p in
          p.move(to: CGPoint(x: 10.5, y: 10.5))
          p.addLine(to: CGPoint(x: 14, y: 14))
        },
      ]
    case .inbox:
      [
        IconShape(.stroke(1.5)) { p in
          p.move(to: CGPoint(x: 1.5, y: 9))
          p.addLine(to: CGPoint(x: 3.5, y: 2.5))
          p.addLine(to: CGPoint(x: 12.5, y: 2.5))
          p.addLine(to: CGPoint(x: 14.5, y: 9))
          p.addLine(to: CGPoint(x: 14.5, y: 13.5))
          p.addLine(to: CGPoint(x: 1.5, y: 13.5))
          p.closeSubpath()
          p.move(to: CGPoint(x: 1.5, y: 9))
          p.addLine(to: CGPoint(x: 5.5, y: 9))
          p.addLine(to: CGPoint(x: 6.5, y: 11))
          p.addLine(to: CGPoint(x: 9.5, y: 11))
          p.addLine(to: CGPoint(x: 10.5, y: 9))
          p.addLine(to: CGPoint(x: 14.5, y: 9))
        },
      ]
    case .close:
      [
        IconShape(.stroke(1.5)) { p in
          p.move(to: CGPoint(x: 4, y: 4))
          p.addLine(to: CGPoint(x: 12, y: 12))
          p.move(to: CGPoint(x: 12, y: 4))
          p.addLine(to: CGPoint(x: 4, y: 12))
        },
      ]
    case .phone:
      [
        IconShape(.stroke(1.5)) { p in
          p.addRoundedRect(in: CGRect(x: 4.5, y: 1.5, width: 7, height: 13), cornerSize: CGSize(width: 1.5, height: 1.5))
        },
        IconShape(.stroke(1.5)) { p in
          p.move(to: CGPoint(x: 7, y: 12.5))
          p.addLine(to: CGPoint(x: 9, y: 12.5))
        },
      ]
    case .key:
      [
        IconShape(.stroke(1.5)) { p in
          p.addEllipse(in: CGRect(x: 2, y: 7.5, width: 6, height: 6))
        },
        IconShape(.stroke(1.5)) { p in
          p.move(to: CGPoint(x: 7.2, y: 8.3))
          p.addLine(to: CGPoint(x: 13.5, y: 2))
          p.move(to: CGPoint(x: 11, y: 4.5))
          p.addLine(to: CGPoint(x: 12.8, y: 6.3))
          p.move(to: CGPoint(x: 9.5, y: 6))
          p.addLine(to: CGPoint(x: 10.8, y: 7.3))
        },
      ]
    case .lock:
      [
        IconShape(.stroke(1.5)) { p in
          p.addRoundedRect(in: CGRect(x: 3, y: 7, width: 10, height: 7.5), cornerSize: CGSize(width: 1.5, height: 1.5))
        },
        IconShape(.stroke(1.5)) { p in
          p.move(to: CGPoint(x: 5.5, y: 7))
          p.addLine(to: CGPoint(x: 5.5, y: 5))
          p.addCurve(to: CGPoint(x: 8, y: 2.5), control1: CGPoint(x: 5.5, y: 3.6193), control2: CGPoint(x: 6.6193, y: 2.5))
          p.addCurve(to: CGPoint(x: 10.5, y: 5), control1: CGPoint(x: 9.3807, y: 2.5), control2: CGPoint(x: 10.5, y: 3.6193))
          p.addLine(to: CGPoint(x: 10.5, y: 7))
          p.move(to: CGPoint(x: 8, y: 10))
          p.addLine(to: CGPoint(x: 8, y: 11.5))
        },
      ]
    case .mail:
      [
        IconShape(.stroke(1.5)) { p in
          p.addRoundedRect(in: CGRect(x: 1.5, y: 3.5, width: 13, height: 9), cornerSize: CGSize(width: 1.5, height: 1.5))
        },
        IconShape(.stroke(1.5)) { p in
          p.move(to: CGPoint(x: 2, y: 4.5))
          p.addLine(to: CGPoint(x: 8, y: 9))
          p.addLine(to: CGPoint(x: 14, y: 4.5))
        },
      ]
    case .check:
      [
        IconShape(.stroke(2)) { p in
          p.move(to: CGPoint(x: 3, y: 8.5))
          p.addLine(to: CGPoint(x: 6, y: 11.5))
          p.addLine(to: CGPoint(x: 13, y: 4.5))
        },
      ]
    case .checkCircle:
      [
        IconShape(.stroke(1.5)) { p in
          p.addEllipse(in: CGRect(x: 1.5, y: 1.5, width: 13, height: 13))
        },
        IconShape(.stroke(1.5)) { p in
          p.move(to: CGPoint(x: 5, y: 8.2))
          p.addLine(to: CGPoint(x: 7, y: 10.2))
          p.addLine(to: CGPoint(x: 11, y: 6))
        },
      ]
    case .warn:
      [
        IconShape(.stroke(1.5)) { p in
          p.move(to: CGPoint(x: 8, y: 1.8))
          p.addLine(to: CGPoint(x: 14.5, y: 13.5))
          p.addLine(to: CGPoint(x: 1.5, y: 13.5))
          p.closeSubpath()
        },
        IconShape(.stroke(1.5)) { p in
          p.move(to: CGPoint(x: 8, y: 6.2))
          p.addLine(to: CGPoint(x: 8, y: 9.5))
        },
        IconShape(.fill) { p in
          p.addEllipse(in: CGRect(x: 7.2, y: 10.8, width: 1.6, height: 1.6))
        },
      ]
    case .info:
      [
        IconShape(.stroke(1.5)) { p in
          p.addEllipse(in: CGRect(x: 1.5, y: 1.5, width: 13, height: 13))
        },
        IconShape(.stroke(1.5)) { p in
          p.move(to: CGPoint(x: 8, y: 7.2))
          p.addLine(to: CGPoint(x: 8, y: 11.2))
        },
        IconShape(.fill) { p in
          p.addEllipse(in: CGRect(x: 7.2, y: 4.1, width: 1.6, height: 1.6))
        },
      ]
    case .refresh:
      [
        IconShape(.stroke(1.5)) { p in
          p.move(to: CGPoint(x: 13.5, y: 6.5))
          p.addCurve(to: CGPoint(x: 9.0726, y: 1.939), control1: CGPoint(x: 13.1411, y: 4.1945), control2: CGPoint(x: 11.3665, y: 2.3663))
          p.addCurve(to: CGPoint(x: 3.3, y: 4.6), control1: CGPoint(x: 6.7788, y: 1.5117), control2: CGPoint(x: 4.465, y: 2.5783))
          p.move(to: CGPoint(x: 2.5, y: 9.5))
          p.addCurve(to: CGPoint(x: 6.9274, y: 14.061), control1: CGPoint(x: 2.8589, y: 11.8055), control2: CGPoint(x: 4.6335, y: 13.6337))
          p.addCurve(to: CGPoint(x: 12.7, y: 11.4), control1: CGPoint(x: 9.2212, y: 14.4883), control2: CGPoint(x: 11.535, y: 13.4217))
        },
        IconShape(.stroke(1.5)) { p in
          p.move(to: CGPoint(x: 3, y: 1.8))
          p.addLine(to: CGPoint(x: 3, y: 4.8))
          p.addLine(to: CGPoint(x: 6, y: 4.8))
          p.move(to: CGPoint(x: 13, y: 14.2))
          p.addLine(to: CGPoint(x: 13, y: 11.2))
          p.addLine(to: CGPoint(x: 10, y: 11.2))
        },
      ]
    case .globe:
      [
        IconShape(.stroke(1.5)) { p in
          p.addEllipse(in: CGRect(x: 1.5, y: 1.5, width: 13, height: 13))
        },
        IconShape(.stroke(1.5)) { p in
          p.move(to: CGPoint(x: 1.5, y: 8))
          p.addLine(to: CGPoint(x: 14.5, y: 8))
          p.move(to: CGPoint(x: 8, y: 1.5))
          p.addCurve(to: CGPoint(x: 10.8, y: 8), control1: CGPoint(x: 10, y: 3.5), control2: CGPoint(x: 10.8, y: 5.5))
          p.addCurve(to: CGPoint(x: 8, y: 14.5), control1: CGPoint(x: 10.8, y: 10.5), control2: CGPoint(x: 10, y: 12.5))
          p.move(to: CGPoint(x: 8, y: 1.5))
          p.addCurve(to: CGPoint(x: 5.2, y: 8), control1: CGPoint(x: 6, y: 3.5), control2: CGPoint(x: 5.2, y: 5.5))
          p.addCurve(to: CGPoint(x: 8, y: 14.5), control1: CGPoint(x: 5.2, y: 10.5), control2: CGPoint(x: 6, y: 12.5))
        },
      ]
    case .webhook:
      [
        IconShape(.stroke(1.5)) { p in
          p.addEllipse(in: CGRect(x: 2, y: 9.5, width: 4, height: 4))
        },
        IconShape(.stroke(1.5)) { p in
          p.addEllipse(in: CGRect(x: 10, y: 9.5, width: 4, height: 4))
        },
        IconShape(.stroke(1.5)) { p in
          p.addEllipse(in: CGRect(x: 6, y: 2, width: 4, height: 4))
        },
        IconShape(.stroke(1.5)) { p in
          p.move(to: CGPoint(x: 7, y: 5.8))
          p.addLine(to: CGPoint(x: 4.8, y: 9.7))
          p.move(to: CGPoint(x: 9, y: 5.8))
          p.addLine(to: CGPoint(x: 11.2, y: 9.7))
          p.move(to: CGPoint(x: 6, y: 11.5))
          p.addLine(to: CGPoint(x: 10, y: 11.5))
        },
      ]
    case .clock:
      [
        IconShape(.stroke(1.5)) { p in
          p.addEllipse(in: CGRect(x: 1.5, y: 1.5, width: 13, height: 13))
        },
        IconShape(.stroke(1.5)) { p in
          p.move(to: CGPoint(x: 8, y: 4.5))
          p.addLine(to: CGPoint(x: 8, y: 8))
          p.addLine(to: CGPoint(x: 10.5, y: 9.5))
        },
      ]
    case .keyboard:
      [
        IconShape(.stroke(1.5)) { p in
          p.addRoundedRect(in: CGRect(x: 1, y: 4, width: 14, height: 8.5), cornerSize: CGSize(width: 1.5, height: 1.5))
        },
        IconShape(.stroke(1.5)) { p in
          p.move(to: CGPoint(x: 3.5, y: 6.5))
          p.addLine(to: CGPoint(x: 4.5, y: 6.5))
          p.move(to: CGPoint(x: 6, y: 6.5))
          p.addLine(to: CGPoint(x: 7, y: 6.5))
          p.move(to: CGPoint(x: 8.5, y: 6.5))
          p.addLine(to: CGPoint(x: 9.5, y: 6.5))
          p.move(to: CGPoint(x: 11, y: 6.5))
          p.addLine(to: CGPoint(x: 12.5, y: 6.5))
          p.move(to: CGPoint(x: 3.5, y: 8.5))
          p.addLine(to: CGPoint(x: 4.5, y: 8.5))
          p.move(to: CGPoint(x: 11.5, y: 8.5))
          p.addLine(to: CGPoint(x: 12.5, y: 8.5))
          p.move(to: CGPoint(x: 5, y: 10.5))
          p.addLine(to: CGPoint(x: 11, y: 10.5))
        },
      ]
    case .copy:
      [
        IconShape(.stroke(1.5)) { p in
          p.addRoundedRect(in: CGRect(x: 5, y: 5, width: 9, height: 9), cornerSize: CGSize(width: 1.5, height: 1.5))
        },
        IconShape(.stroke(1.5)) { p in
          p.move(to: CGPoint(x: 11, y: 5))
          p.addLine(to: CGPoint(x: 11, y: 3.5))
          p.addCurve(to: CGPoint(x: 9.5, y: 2), control1: CGPoint(x: 11, y: 2.6716), control2: CGPoint(x: 10.3284, y: 2))
          p.addLine(to: CGPoint(x: 3.5, y: 2))
          p.addCurve(to: CGPoint(x: 2, y: 3.5), control1: CGPoint(x: 2.6716, y: 2), control2: CGPoint(x: 2, y: 2.6716))
          p.addLine(to: CGPoint(x: 2, y: 9.5))
          p.addCurve(to: CGPoint(x: 3.5, y: 11), control1: CGPoint(x: 2, y: 10.3284), control2: CGPoint(x: 2.6716, y: 11))
          p.addLine(to: CGPoint(x: 5, y: 11))
        },
      ]
    case .eye:
      [
        IconShape(.stroke(1.5)) { p in
          p.move(to: CGPoint(x: 1, y: 8))
          p.addCurve(to: CGPoint(x: 8, y: 3), control1: CGPoint(x: 1, y: 8), control2: CGPoint(x: 3.5, y: 3))
          p.addCurve(to: CGPoint(x: 15, y: 8), control1: CGPoint(x: 12.5, y: 3), control2: CGPoint(x: 15, y: 8))
          p.addCurve(to: CGPoint(x: 8, y: 13), control1: CGPoint(x: 15, y: 8), control2: CGPoint(x: 12.5, y: 13))
          p.addCurve(to: CGPoint(x: 1, y: 8), control1: CGPoint(x: 3.5, y: 13), control2: CGPoint(x: 1, y: 8))
          p.closeSubpath()
        },
        IconShape(.stroke(1.5)) { p in
          p.addEllipse(in: CGRect(x: 6, y: 6, width: 4, height: 4))
        },
      ]
    case .eyeOff:
      [
        IconShape(.stroke(1.5)) { p in
          p.move(to: CGPoint(x: 6.6, y: 3.2))
          p.addCurve(to: CGPoint(x: 8, y: 3), control1: CGPoint(x: 7.0587, y: 3.0862), control2: CGPoint(x: 7.5278, y: 3.0192))
          p.addCurve(to: CGPoint(x: 15, y: 8), control1: CGPoint(x: 12.5, y: 3), control2: CGPoint(x: 15, y: 8))
          p.addCurve(to: CGPoint(x: 13.1, y: 10.5), control1: CGPoint(x: 14.4789, y: 8.913), control2: CGPoint(x: 13.8401, y: 9.7535))
          p.move(to: CGPoint(x: 4.3, y: 4.4))
          p.addCurve(to: CGPoint(x: 1, y: 8), control1: CGPoint(x: 2.2, y: 5.7), control2: CGPoint(x: 1, y: 8))
          p.addCurve(to: CGPoint(x: 8, y: 13), control1: CGPoint(x: 1, y: 8), control2: CGPoint(x: 3.5, y: 13))
          p.addCurve(to: CGPoint(x: 11.5, y: 12), control1: CGPoint(x: 9.3, y: 13), control2: CGPoint(x: 10.5, y: 12.6))
          p.move(to: CGPoint(x: 2, y: 2))
          p.addLine(to: CGPoint(x: 14, y: 14))
        },
        IconShape(.stroke(1.5)) { p in
          p.move(to: CGPoint(x: 6.6, y: 6.6))
          p.addCurve(to: CGPoint(x: 6.7858, y: 9.2142), control1: CGPoint(x: 6.0028, y: 7.3962), control2: CGPoint(x: 6.082, y: 8.5104))
          p.addCurve(to: CGPoint(x: 9.4, y: 9.4), control1: CGPoint(x: 7.4896, y: 9.918), control2: CGPoint(x: 8.6038, y: 9.9972))
        },
      ]
    case .plusCircle:
      [
        IconShape(.stroke(1.5)) { p in
          p.addEllipse(in: CGRect(x: 1.5, y: 1.5, width: 13, height: 13))
        },
        IconShape(.stroke(1.5)) { p in
          p.move(to: CGPoint(x: 8, y: 5))
          p.addLine(to: CGPoint(x: 8, y: 11))
          p.move(to: CGPoint(x: 5, y: 8))
          p.addLine(to: CGPoint(x: 11, y: 8))
        },
      ]
    case .logout:
      [
        IconShape(.stroke(1.5)) { p in
          p.move(to: CGPoint(x: 6, y: 2.5))
          p.addLine(to: CGPoint(x: 3.5, y: 2.5))
          p.addCurve(to: CGPoint(x: 2.5, y: 3.5), control1: CGPoint(x: 2.9477, y: 2.5), control2: CGPoint(x: 2.5, y: 2.9477))
          p.addLine(to: CGPoint(x: 2.5, y: 12.5))
          p.addCurve(to: CGPoint(x: 3.5, y: 13.5), control1: CGPoint(x: 2.5, y: 13.0523), control2: CGPoint(x: 2.9477, y: 13.5))
          p.addLine(to: CGPoint(x: 6, y: 13.5))
          p.move(to: CGPoint(x: 10.5, y: 11))
          p.addLine(to: CGPoint(x: 13.5, y: 8))
          p.addLine(to: CGPoint(x: 10.5, y: 5))
          p.move(to: CGPoint(x: 13.5, y: 8))
          p.addLine(to: CGPoint(x: 6, y: 8))
        },
      ]
    }
  }
}

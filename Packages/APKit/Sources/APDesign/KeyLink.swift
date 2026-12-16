import SwiftUI

/// Klucz obiektu jako odnośnik w wierszu (np. `WEB-3` w karcie propozycji). Tekst jest mały, więc obszar
/// dotyku sięga 44 pt wysokości bez zmiany układu wiersza.
public struct KeyLink: View {
  let key: String
  let action: () -> Void

  public init(_ key: String, action: @escaping () -> Void) {
    self.key = key
    self.action = action
  }

  public var body: some View {
    Button(action: action) {
      Text(key).padding(.vertical, 15).contentShape(.rect)
    }
    .font(.caption.monospaced())
    .foregroundStyle(APColor.blue)
    .buttonStyle(.plain)
    .padding(.vertical, -15)
  }
}

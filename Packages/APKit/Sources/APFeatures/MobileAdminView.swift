import APCore
import SwiftUI

// Szkielet fazy I7: do zastąpienia pełnym ekranem.
struct MobileAdminView: View {
  var body: some View { WebOnlyView(route: .admin(.app), title: "Aplikacja mobilna", icon: .phone) }
}

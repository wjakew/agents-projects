import APCore
import SwiftUI

// Szkielet fazy I7: do zastąpienia pełnym ekranem.
struct MailAdminView: View {
  var body: some View { WebOnlyView(route: .admin(.mail), title: "Poczta i powiadomienia", icon: .mail) }
}

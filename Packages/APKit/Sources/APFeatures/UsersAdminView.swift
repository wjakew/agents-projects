import APCore
import SwiftUI

// Szkielet fazy I7: do zastąpienia pełnym ekranem.
struct UsersAdminView: View {
  var body: some View { WebOnlyView(route: .admin(.users), title: "Użytkownicy", icon: .users) }
}

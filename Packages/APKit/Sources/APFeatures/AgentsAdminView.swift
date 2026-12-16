import APCore
import SwiftUI

// Szkielet fazy I7: do zastąpienia pełnym ekranem.
struct AgentsAdminView: View {
  var body: some View { WebOnlyView(route: .admin(.agents), title: "Agenci i klucze API", icon: .bot) }
}

struct AgentAdminView: View {
  let id: String
  var body: some View { WebOnlyView(route: .adminAgent(id), title: "Agent", icon: .bot) }
}

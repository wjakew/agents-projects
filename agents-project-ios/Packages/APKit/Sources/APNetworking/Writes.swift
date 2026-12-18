public import APCore
import Foundation

/// Prosty zapis, który może czekać w kolejce bez sieci (decyzja z planu: status, osoba, priorytet,
/// komentarz, podzadanie, przeczytane). Bardziej złożone zmiany wymagają połączenia.
public enum WriteOperation: Sendable, Hashable, Codable {
  case setTaskStatus(task: String, status: TaskStatus)
  case setTaskPriority(task: String, priority: TaskPriority)
  /// Przypisanie osoby (identyfikator z `PrincipalRef`; nil odpina).
  case assignTask(task: String, assigneeId: String?)
  case addComment(task: String, body: String)
  case addSubtask(parent: String, title: String, project: String?)
  case markNotificationsRead(ids: [String])
  /// Zaakceptuj albo Odrzuć propozycję agenta (przycisk w widgecie, W3).
  case decideProposal(id: String, accept: Bool)

  /// Zadanie, którego dotyczy zapis (do odświeżenia po odmowie serwera).
  public var taskKey: String? {
    switch self {
    case .setTaskStatus(let key, _), .setTaskPriority(let key, _), .assignTask(let key, _),
      .addComment(let key, _):
      key
    case .addSubtask(let parent, _, _): parent
    case .markNotificationsRead, .decideProposal: nil
    }
  }
}

extension APIClient {
  /// Wysyła zapis z kluczem idempotencji z kolejki: ponowienie tej samej operacji nie tworzy duplikatu.
  /// Propozycja (202, tryb szkiców) też kończy wpis: decyzja należy do osoby zatwierdzającej.
  public func perform(_ operation: WriteOperation, idempotencyKey: String) async throws {
    try await IdempotencyKey.$current.withValue(idempotencyKey) {
      switch operation {
      case .setTaskStatus(let key, let status):
        _ = try await updateTask(key, [.status(status)])
      case .setTaskPriority(let key, let priority):
        _ = try await updateTask(key, [.priority(priority)])
      case .assignTask(let key, let assigneeId):
        _ = try await updateTask(key, [.assignee(assigneeId)])
      case .addComment(let key, let body):
        _ = try await addComment(task: key, body: body)
      case .addSubtask(let parent, let title, let project):
        _ = try await createTask(NewTask(title: title, projectKey: project, parentKey: parent))
      case .markNotificationsRead(let ids):
        _ = try await send(.post, "/notifications/read", body: try Self.encode(["ids": ids]))
      case .decideProposal(let id, let accept):
        _ = accept ? try await acceptProposal(id) : try await rejectProposal(id)
      }
    }
  }
}

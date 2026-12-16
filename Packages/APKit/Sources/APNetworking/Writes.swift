public import APCore
import Foundation

/// Prosty zapis, który może czekać w kolejce bez sieci (decyzja z planu: status, osoba, priorytet,
/// komentarz, podzadanie, przeczytane). Bardziej złożone zmiany wymagają połączenia.
public enum WriteOperation: Sendable, Hashable, Codable {
  case setTaskStatus(task: String, status: TaskStatus)
  case setTaskPriority(task: String, priority: TaskPriority)
  /// Przypisanie osoby (identyfikator z `PrincipalRef`).
  case assignTask(task: String, assigneeId: String)
  case addComment(task: String, body: String)
  case addSubtask(parent: String, title: String, project: String?)
  case markNotificationsRead(ids: [String])

  /// Zadanie, którego dotyczy zapis (do odświeżenia po odmowie serwera).
  public var taskKey: String? {
    switch self {
    case .setTaskStatus(let key, _), .setTaskPriority(let key, _), .assignTask(let key, _),
      .addComment(let key, _):
      key
    case .addSubtask(let parent, _, _): parent
    case .markNotificationsRead: nil
    }
  }
}

extension APIClient {
  /// Wysyła zapis z kluczem idempotencji z kolejki: ponowienie tej samej operacji nie tworzy duplikatu.
  public func perform(_ operation: WriteOperation, idempotencyKey: String) async throws {
    try await IdempotencyKey.$current.withValue(idempotencyKey) {
      switch operation {
      case .setTaskStatus(let key, let status):
        _ = try await client.updateTask(
          path: .init(key: key), body: .json(.init(status: .init(rawValue: status.rawValue)))
        ).ok
      case .setTaskPriority(let key, let priority):
        _ = try await client.updateTask(
          path: .init(key: key), body: .json(.init(priority: .init(rawValue: priority.rawValue)))
        ).ok
      case .assignTask(let key, let assigneeId):
        _ = try await client.updateTask(path: .init(key: key), body: .json(.init(assigneeId: assigneeId))).ok
      case .addComment(let key, let body):
        _ = try await client.createTaskComment(path: .init(key: key), body: .json(.init(body: body))).created
      case .addSubtask(let parent, let title, let project):
        _ = try await client.createTask(
          body: .json(.init(title: title, projectKey: project, parentKey: parent))
        ).created
      case .markNotificationsRead(let ids):
        _ = try await client.markNotificationsRead(body: .json(.init(ids: ids))).ok
      }
    }
  }
}

import APCore
import APNetworking
import Foundation
import Observation

/// Stan otwartego zadania: szczegóły z serwera (albo z pamięci podręcznej bez sieci), komentarze,
/// zapisy pól z natychmiastową zmianą na ekranie i cofnięciem przy błędzie.
@MainActor @Observable
final class TaskEditor {
  let key: String
  private let data: AppData
  private(set) var detail: TaskDetail?
  private(set) var comments: [Comment] = []
  private(set) var loading = true
  private(set) var missing = false
  /// Brak sieci: widać dane z pamięci podręcznej, edycja tylko prostych pól.
  private(set) var offline = false
  var error: String?
  var uploadProgress: Double?

  init(key: String, data: AppData) {
    self.key = key
    self.data = data
  }

  var task: TaskItem? { detail?.task }
  var client: APIClient? { data.client }

  func load() async {
    if detail == nil, let cached = await data.task(key, refresh: false) {
      detail = TaskDetail(task: cached)
    }
    guard let client else {
      loading = false
      return
    }
    do {
      let fresh = try await client.taskDetail(key)
      detail = fresh
      offline = false
      missing = false
      await data.store(fresh.task)
      comments = (try? await client.comments(task: key)) ?? comments
    } catch let problem as APIProblem where problem.kind == .notFound || problem.kind == .forbidden {
      missing = true
      detail = nil
      await data.forget(key)
    } catch where error.isCancellation || Task.isCancelled {
      // Nowsza wersja zadania już się wczytuje: zostaje to, co jest na ekranie.
      return
    } catch {
      offline = true
    }
    loading = false
  }

  /// Zapis pól z serwera; ekran zmienia się od razu, przy błędzie wraca poprzednia wersja.
  func update(_ changes: [TaskChange], optimistic: (inout TaskDetail) -> Void = { _ in }) async {
    guard var current = detail, let client else { return }
    let before = current
    optimistic(&current)
    detail = current
    do {
      switch try await client.updateTask(key, changes) {
      case .saved(let saved):
        detail = saved
        await data.store(saved.task)
      case .proposed(let message):
        detail = before
        data.banner = message
      }
    } catch {
      detail = before
      self.error = Self.message(error)
    }
  }

  /// Status, priorytet i osoba działają też bez sieci (kolejka zapisów).
  func setStatus(_ status: TaskStatus) async {
    guard var current = detail else { return }
    if offline || client == nil {
      current.task.status = status
      detail = current
      await data.setStatus(status, of: current.task)
      return
    }
    await update([.status(status)]) { $0.task.status = status }
  }

  func setPriority(_ priority: TaskPriority) async {
    if offline, let task {
      var changed = task
      changed.priority = priority
      detail?.task = changed
      await data.enqueue(.setTaskPriority(task: key, priority: priority), changed: changed)
      return
    }
    await update([.priority(priority)]) { $0.task.priority = priority }
  }

  func assign(_ person: Principal?) async {
    if offline, let task {
      var changed = task
      changed.assignee = person
      detail?.task = changed
      await data.enqueue(.assignTask(task: key, assigneeId: person?.id), changed: changed)
      return
    }
    await update([.assignee(person?.id)]) { $0.task.assignee = person }
  }

  func rename(_ title: String) async {
    let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, trimmed != task?.title else { return }
    await update([.title(trimmed)]) { $0.task.title = trimmed }
  }

  func setDescription(_ text: String) async {
    guard text != detail?.description else { return }
    await update([.description(text)]) { $0.description = text }
  }

  func setDue(_ date: String?) async {
    await update([.dueDate(date)]) { $0.task.dueDate = date }
  }

  func setLabels(_ names: [String]) async {
    await update([.labels(names)])
  }

  // MARK: Podzadania

  func addSubtask(_ title: String) async {
    let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, let task else { return }
    if offline || client == nil {
      await data.enqueue(.addSubtask(parent: key, title: trimmed, project: task.project?.key), changed: nil)
      data.banner = "Podzadanie zostanie dodane po odzyskaniu połączenia."
      return
    }
    do {
      switch try await client!.createTask(NewTask(title: trimmed, projectKey: task.project?.key, parentKey: key)) {
      case .saved: await load()
      case .proposed(let message): data.banner = message
      }
    } catch {
      self.error = Self.message(error)
    }
  }

  func toggle(_ subtask: TaskItem) async {
    let status: TaskStatus = subtask.status == .done ? .todo : .done
    if let i = detail?.subtaskList.firstIndex(where: { $0.key == subtask.key }) {
      detail?.subtaskList[i].status = status
    }
    var changed = subtask
    changed.status = status
    await data.setStatus(status, of: changed)
  }

  // MARK: Komentarze

  func comment(_ text: String) async -> Bool {
    let body = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !body.isEmpty else { return false }
    guard let client, !offline else {
      await data.enqueue(.addComment(task: key, body: body), changed: nil)
      data.banner = "Komentarz zostanie wysłany po odzyskaniu połączenia."
      return true
    }
    do {
      comments.append(try await client.addComment(task: key, body: body))
      return true
    } catch {
      self.error = Self.message(error)
      return false
    }
  }

  func edit(_ comment: Comment, body: String) async {
    guard let client else { return }
    do {
      let saved = try await client.editComment(comment.id, body: body)
      if let i = comments.firstIndex(where: { $0.id == comment.id }) { comments[i] = saved }
    } catch {
      self.error = Self.message(error)
    }
  }

  func delete(_ comment: Comment) async {
    guard let client else { return }
    let before = comments
    comments.removeAll { $0.id == comment.id }
    do {
      try await client.deleteComment(comment.id)
    } catch {
      comments = before
      self.error = Self.message(error)
    }
  }

  // MARK: Pliki

  func upload(_ file: Upload) async {
    guard let client else { return }
    guard file.data.count <= Upload.maxBytes else {
      error = "Plik „\(file.fileName)” ma więcej niż 25 MB."
      return
    }
    uploadProgress = 0
    defer { uploadProgress = nil }
    do {
      let attachment = try await client.upload(file, ownerType: "task", ownerKey: key) { value in
        Task { @MainActor in self.uploadProgress = value }
      }
      detail?.attachments.append(attachment)
    } catch {
      self.error = Self.message(error)
    }
  }

  func remove(_ attachment: Attachment) async {
    guard let client else { return }
    let before = detail?.attachments
    detail?.attachments.removeAll { $0.id == attachment.id }
    do {
      try await client.deleteAttachment(attachment.id)
    } catch {
      detail?.attachments = before ?? []
      self.error = Self.message(error)
    }
  }

  func open(_ attachment: Attachment) async -> URL? {
    do {
      return try await client?.download(attachment)
    } catch {
      self.error = Self.message(error)
      return nil
    }
  }

  // MARK: Usuwanie

  /// Zadanie do Kosza; baner pozwala cofnąć (przywrócenie z Kosza).
  func delete() async -> Bool {
    guard let client, let task else { return false }
    do {
      switch try await client.deleteTask(key) {
      case .saved:
        await data.forget(key)
        data.undo = UndoAction(message: "Zadanie \(key) przeniesione do Kosza") { [data] in
          try await client.restoreFromTrash(type: "task", id: task.id)
          await data.reload(.task, key: task.key)
        }
        return true
      case .proposed(let message):
        data.banner = message
        return false
      }
    } catch {
      self.error = Self.message(error)
      return false
    }
  }

  static func message(_ error: any Error) -> String {
    if let problem = APIProblem.from(error) { return problem.message }
    return "Brak połączenia z serwerem. Spróbuj ponownie."
  }
}

/// Działanie do cofnięcia z banera (np. przywrócenie z Kosza).
struct UndoAction: Identifiable {
  let id = UUID()
  let message: String
  let perform: @MainActor () async throws -> Void
}

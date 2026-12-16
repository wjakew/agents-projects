import APCore
import APDesign
import APNetworking
import SwiftUI

/// Tablica projektu: kolumny według statusu. iPhone: jedna kolumna na ekran z widocznym początkiem
/// następnej; iPad: wszystkie obok siebie. Kartę przeciąga się między kolumnami i w kolumnie;
/// nowa pozycja to `positionBetween` sąsiadów, jak w webie.
struct BoardView: View {
  let project: String
  @Environment(AppData.self) private var data
  @Environment(Router.self) private var router
  @Environment(\.horizontalSizeClass) private var sizeClass
  @State private var tasks: [TaskItem] = []
  @State private var query = ""
  @State private var person: String?
  @State private var target: DropTarget?

  struct DropTarget: Hashable {
    let status: TaskStatus
    let before: String?
  }

  var body: some View {
    VStack(spacing: 0) {
      filters
      GeometryReader { geo in
        ScrollView(.horizontal) {
          HStack(alignment: .top, spacing: 12) {
            ForEach(TaskStatus.allCases, id: \.self) { status in
              column(status)
                .frame(width: columnWidth(geo.size.width))
            }
          }
          .scrollTargetLayout()
          .padding(.horizontal, 16)
          .padding(.bottom, 16)
        }
        .scrollTargetBehavior(.viewAligned)
      }
    }
    .task(id: data.revision(of: .task)) { tasks = await data.tasks(project: project) }
  }

  private func columnWidth(_ total: CGFloat) -> CGFloat {
    if sizeClass == .compact { return max(260, total - 72) }
    return max(240, (total - 32 - 36) / 4)
  }

  private var filters: some View {
    HStack(spacing: 8) {
      HStack {
        Image(systemName: "magnifyingglass").foregroundStyle(APColor.sub).accessibilityHidden(true)
        TextField("Filtruj karty", text: $query)
      }
      .padding(.horizontal, 10)
      .padding(.vertical, 7)
      .background(APColor.soft, in: .capsule)
      Menu {
        Button("Wszyscy") { person = nil }
        if let me = data.me { Button("Moje") { person = me.id } }
        ForEach(people, id: \.id) { p in Button(p.name) { person = p.id } }
      } label: {
        FilterChip(title: "Osoba", value: person.flatMap { id in people.first { $0.id == id }?.name }, active: person != nil)
      }
    }
    .padding(.horizontal, 16)
    .padding(.vertical, 8)
  }

  private var people: [Principal] {
    var seen = Set<String>()
    return tasks.compactMap(\.assignee).filter { seen.insert($0.id).inserted }
  }

  private func cards(_ status: TaskStatus) -> [TaskItem] {
    tasks
      .filter { $0.status == status && $0.parent == nil }
      .filter { person == nil || $0.assignee?.id == person }
      .filter {
        query.isEmpty || $0.title.localizedCaseInsensitiveContains(query)
          || $0.key.localizedCaseInsensitiveContains(query)
      }
  }

  private func column(_ status: TaskStatus) -> some View {
    let items = cards(status)
    return VStack(alignment: .leading, spacing: 8) {
      HStack {
        StatusLozenge(status)
          .accessibilityLabel("\(status.label), \(Text.plural(items.count, ("karta", "karty", "kart")))")
          .accessibilityHeading()
        Text("\(items.count)").font(.caption).foregroundStyle(APColor.sub).accessibilityHidden(true)
        Spacer()
        if data.canWrite {
          Button {
            router.create = .task(NewTaskDefaults(project: project, status: status))
          } label: {
            Image(systemName: "plus").font(.subheadline)
          }
          .accessibilityLabel("Nowe zadanie: \(status.label)")
        }
      }
      .padding(.horizontal, 4)
      ScrollView {
        LazyVStack(spacing: 8) {
          ForEach(items) { task in
            BoardCard(task: task, today: data.today)
              .overlay(alignment: .top) {
                if target == DropTarget(status: status, before: task.key) {
                  Capsule().fill(APColor.blue).frame(height: 3).offset(y: -6)
                }
              }
              .onTapGesture { router.open(.task(task.key), compact: sizeClass == .compact) }
              .accessibilityAddTraits(.isButton)
              .accessibilityActions {
                if data.canWrite {
                  ForEach(TaskStatus.allCases.filter { $0 != status }, id: \.self) { s in
                    Button("Przenieś do: \(s.label)") { move(task.key, to: s, before: nil) }
                  }
                }
              }
              .draggable(task.key)
              .dropDestination(for: String.self) { keys, _ in
                guard let key = keys.first else { return false }
                move(key, to: status, before: task.key)
                return true
              } isTargeted: { on in
                target = on ? DropTarget(status: status, before: task.key) : (target?.before == task.key ? nil : target)
              }
          }
          Color.clear.frame(height: 60)
        }
      }
    }
    .padding(8)
    .background(APColor.soft, in: .rect(cornerRadius: 10))
    .dropDestination(for: String.self) { keys, _ in
      guard let key = keys.first else { return false }
      move(key, to: status, before: nil)
      return true
    } isTargeted: { on in
      if on && target?.status != status { target = DropTarget(status: status, before: nil) }
    }
  }

  /// Przeniesienie karty przed `before` (nil = na koniec kolumny).
  private func move(_ key: String, to status: TaskStatus, before: String?) {
    target = nil
    guard data.canWrite, key != before, let task = tasks.first(where: { $0.key == key }) else { return }
    let column = tasks.filter { $0.status == status && $0.key != key && $0.parent == nil }
    let index = before.flatMap { b in column.firstIndex { $0.key == b } } ?? column.count
    let prev = index > 0 ? column[index - 1].position : nil
    let next = index < column.count ? column[index].position : nil
    let position = Self.position(prev: prev, next: next, hasPrev: index > 0, hasNext: index < column.count)
    var moved = task
    moved.status = status
    moved.position = position
    if let i = tasks.firstIndex(where: { $0.key == key }) { tasks[i] = moved }
    tasks.sort { ($0.position ?? .greatestFiniteMagnitude) < ($1.position ?? .greatestFiniteMagnitude) }
    Task {
      await data.store(moved)
      guard let client = data.client else { return }
      var changes: [TaskChange] = [.position(position)]
      if status != task.status { changes.insert(.status(status), at: 0) }
      do {
        if case .proposed(let message) = try await client.updateTask(key, changes) { data.banner = message }
      } catch {
        data.banner = TaskEditor.message(error)
      }
      await data.reload(.task, key: key)
    }
  }

  /// Pozycja między sąsiadami; sąsiad bez pozycji liczy się jak brak sąsiada.
  static func position(prev: Double?, next: Double?, hasPrev: Bool, hasNext: Bool) -> Double {
    positionBetween(hasPrev ? prev : nil, hasNext ? next : nil)
  }
}

/// Karta na tablicy.
struct BoardCard: View {
  let task: TaskItem
  let today: String
  @Environment(\.colorSchemeContrast) private var contrast

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      Text(task.title).font(.subheadline).foregroundStyle(APColor.ink).adaptiveLineLimit(3)
        .frame(maxWidth: .infinity, alignment: .leading)
      if let labels = task.labels, !labels.isEmpty {
        AdaptiveStack(spacing: 4) { ForEach(labels.prefix(3)) { LabelChip($0.name, color: $0.color) } }
      }
      AdaptiveStack(spacing: 6) {
        PriorityIcon(task.priority)
        TaskKey(task.key)
        if let due = task.dueDate {
          Text(DateText.dueLabel(due, today: today))
            .font(.caption)
            .foregroundStyle(due < today && task.status != .done ? APColor.red : APColor.sub)
        }
        if let sub = task.subtasks, sub.total > 0 {
          Text("\(sub.done)/\(sub.total)").font(.caption).foregroundStyle(APColor.sub)
        }
        Spacer(minLength: 0)
        if let a = task.assignee {
          if a.kind == .agent { Avatar(agentNamed: a.name, size: 22) } else {
            Avatar(name: a.name, colorHex: a.avatarColor, size: 22)
          }
        }
      }
    }
    .padding(10)
    .background(APColor.bg, in: .rect(cornerRadius: 8))
    .overlay(RoundedRectangle(cornerRadius: 8).stroke(APColor.line, lineWidth: contrast == .increased ? 2 : 1))
    .contentShape(.rect)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(A11yText.task(task, today: today))
    .accessibilityValue(A11yText.taskValue(task))
    .accessibilityHint("Otwiera zadanie")
  }
}

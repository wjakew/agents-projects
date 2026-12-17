import APCore
import APDesign
import APNetworking
import SwiftUI

/// Pulpit „Mój dzień” jak w webie: powitanie z podsumowaniem, pas tygodnia, Do zrobienia, Czeka na Ciebie,
/// Co się zmieniło, Moje projekty i mapa aktywności. Ostatni pulpit jest zapisany na telefonie,
/// więc bez sieci widać stan z poprzedniego otwarcia.
struct MyDayView: View {
  @Environment(AppData.self) private var data
  @Environment(Router.self) private var router
  @Environment(\.horizontalSizeClass) private var sizeClass
  @State private var dashboard: Dashboard?
  @State private var heatmap: Heatmap?
  @State private var error: String?
  @State private var tab = TodoTab.today
  @State private var day: String?
  /// Tydzień widoczny w pasie i kierunek ostatniej zmiany (animacja).
  @State private var weekPage = 0
  @State private var weekForward = true
  @State private var who = Who.all
  /// Odhaczone w tej wizycie: zostają na liście z możliwością cofnięcia (jak w webie).
  @State private var completed: [String: TaskStatus] = [:]
  @State private var deciding: Set<String> = []

  enum TodoTab: String, CaseIterable {
    case today, week, review
    var title: String {
      switch self {
      case .today: "Na dziś"
      case .week: "Ten tydzień"
      case .review: "Do przeglądu"
      }
    }
  }

  enum Who: String, CaseIterable {
    case all, people, agents
    var title: String {
      switch self {
      case .all: "Wszystko"
      case .people: "Ludzie"
      case .agents: "Agenci"
      }
    }
  }

  var body: some View {
    List {
      header
      if let error, dashboard == nil {
        Label(error, systemImage: "wifi.slash").foregroundStyle(APColor.sub)
      }
      if let d = dashboard {
        Section { ribbon(d) }
          .listRowInsets(EdgeInsets(top: 0, leading: 8, bottom: 0, trailing: 8))
        waiting(d)
        todo(d)
        changes(d)
        projects(d)
        if let heatmap {
          Section("Aktywność w projektach") { HeatmapView(map: heatmap) }
        }
      } else if error == nil {
        ProgressView().frame(maxWidth: .infinity)
      }
    }
    .listStyle(.insetGrouped)
    .navigationTitle("Mój dzień")
    .navigationBarTitleDisplayMode(sizeClass == .compact ? .inline : .large)
    .refreshable { await load() }
    .onChange(of: router.refreshRequest) { Task { await load() } }
    .task(id: data.revision(of: .task)) {
      if dashboard != nil, (try? await Task.sleep(for: .milliseconds(400))) == nil { return }
      await load()
    }
  }

  // MARK: Nagłówek

  private var header: some View {
    Section {
      VStack(alignment: .leading, spacing: 4) {
        Text(Date.now.formatted(.dateTime.weekday(.wide).day().month(.wide).locale(Locale(identifier: "pl_PL"))).capitalizedFirst)
          .font(.subheadline)
          .foregroundStyle(APColor.sub)
        Text("\(Calendar.current.component(.hour, from: .now) >= 18 ? "Dobry wieczór" : "Dzień dobry"), \(firstName)")
          .font(.title2.bold())
        if let d = dashboard, let me = data.me {
          Text(d.summary(me: me.id)).font(.subheadline).foregroundStyle(APColor.sub)
        }
      }
      .listRowBackground(Color.clear)
      .listRowInsets(EdgeInsets(top: 4, leading: 4, bottom: 4, trailing: 4))
    }
  }

  private var firstName: String {
    data.me?.name.split(separator: " ").first.map(String.init) ?? ""
  }

  // MARK: Pas tygodnia

  /// Pas tygodnia jak w Kalendarzu systemowym: dni w równych kolumnach na całą szerokość, numer dnia
  /// w kółku (dziś na niebiesko, wybrany dzień wypełniony), kropka pod dniem z terminami. Zaległe są osobnym
  /// przyciskiem pod pasem, więc kolumny zostają symetryczne.
  private func ribbon(_ d: Dashboard) -> some View {
    let overdue = mine(d).filter { $0.dueDate! < d.today }.count
    let style = Date.FormatStyle(locale: Locale(identifier: "pl_PL"), timeZone: TimeZone(identifier: "UTC")!)
    // Po 7 dni na stronę; kolejne tygodnie przewija się w bok jak w Kalendarzu.
    let weeks = stride(from: 0, to: d.days.count, by: 7).map { Array(d.days[$0..<min($0 + 7, d.days.count)]) }
    return VStack(spacing: 12) {
      // Jeden tydzień naraz, kolejne przesuwa się gestem w bok jak w Kalendarzu. Bez przewijanego pasa
      // z sąsiednimi stronami: ich dni leżały tuż za krawędzią karty i audyt dostępności mierzył ich kontrast.
      let page = min(weekPage, max(weeks.count - 1, 0))
      HStack(spacing: 0) {
        if weeks.indices.contains(page) {
          ForEach(0..<7, id: \.self) { i in
            if i < weeks[page].count { weekDay(weeks[page][i], d, style) } else { Color.clear.frame(maxWidth: .infinity) }
          }
        }
      }
      .id(page)
      .transition(.push(from: weekForward ? .trailing : .leading))
      .frame(maxWidth: .infinity)
      .clipped()
      .contentShape(.rect)
      .gesture(
        DragGesture(minimumDistance: 20).onEnded { g in
          guard abs(g.translation.width) > abs(g.translation.height), abs(g.translation.width) > 40 else { return }
          turnWeek(g.translation.width < 0 ? 1 : -1, count: weeks.count)
        })
      .accessibilityElement(children: .contain)
      .accessibilityLabel("Tydzień \(page + 1) z \(weeks.count)")
      .accessibilityScrollAction { edge in
        switch edge {
        case .trailing: turnWeek(1, count: weeks.count)
        case .leading: turnWeek(-1, count: weeks.count)
        default: break
        }
      }
      if overdue > 0 {
        let on = day == "overdue"
        Button {
          day = on ? nil : "overdue"
        } label: {
          // Ikona i tekst osobno: Label w kapsule ściskał tytuł (audyt: ucięty tekst).
          HStack(spacing: 6) {
            Image(systemName: "exclamationmark.circle")
            Text("Zaległe: \(overdue)").fixedSize()
          }
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(on ? APColor.onAccent : APColor.red)
            .padding(.horizontal, 14)
            .frame(minHeight: 36)
            .background(on ? APColor.red : APColor.redbg, in: .capsule)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Zaległe zadania: \(overdue)")
        .accessibilityAddTraits(on ? .isSelected : [])
      }
    }
    .padding(.vertical, 12)
    .padding(.horizontal, 4)
  }

  /// Następny albo poprzedni tydzień w pasie (gest, VoiceOver).
  private func turnWeek(_ step: Int, count: Int) {
    let next = weekPage + step
    guard next >= 0, next < count else { return }
    weekForward = step > 0
    withAnimation(.snappy) { weekPage = next }
  }

  private func weekDay(_ item: Dashboard.Day, _ d: Dashboard, _ style: Date.FormatStyle) -> some View {
    let date = DateText.date(item.date) ?? .now
    return dayCell(
      id: item.date,
      weekday: date.formatted(style.weekday(.short)).replacingOccurrences(of: ".", with: "").uppercased(),
      number: date.formatted(style.day()),
      full: item.date == d.today ? "Dziś" : date.formatted(style.weekday(.wide).day().month(.wide)),
      today: item.date == d.today, due: item.due)
  }

  private func dayCell(id: String, weekday: String, number: String, full: String, today: Bool, due: Int) -> some View {
    let selected = day == id
    return Button {
      day = selected ? nil : id
    } label: {
      VStack(spacing: 6) {
        Text(weekday)
          .font(.caption2.weight(.semibold))
          .foregroundStyle(today ? APColor.blue : APColor.sub)
        Text(number)
          .font(.title3.weight(today || selected ? .bold : .regular))
          .monospacedDigit()
          .foregroundStyle(selected ? APColor.onAccent : today ? APColor.blue : APColor.ink)
          .frame(minWidth: 40, minHeight: 40)
          .background {
            Circle().fill(selected ? APColor.blue : today ? APColor.bluebg : .clear)
          }
        Circle()
          .fill(due > 0 ? (selected ? APColor.blue : APColor.sub) : .clear)
          .frame(width: 5, height: 5)
      }
      .frame(maxWidth: .infinity, minHeight: 44)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityLabel(due > 0 ? "\(full), \(Text.plural(due, ("zadanie", "zadania", "zadań"))) z terminem" : full)
    .accessibilityAddTraits(selected ? .isSelected : [])
  }

  // MARK: Do zrobienia

  private func mine(_ d: Dashboard) -> [TaskItem] {
    d.tasks.filter { $0.assignee?.id == data.me?.id && $0.dueDate != nil }
  }

  private func todo(_ d: Dashboard) -> some View {
    let all = d.tasks.sorted { ($0.dueDate ?? "9999", $0.key) < ($1.dueDate ?? "9999", $1.key) }
    let mine = all.filter { $0.assignee?.id == data.me?.id && $0.dueDate != nil }
    let overdue = mine.filter { $0.dueDate! < d.today }
    let groups: [(String, [TaskItem], Bool)]
    let empty: String
    if let day {
      groups = [(day == "overdue" ? "Zaległe" : "Termin w tym dniu", day == "overdue" ? overdue : mine.filter { $0.dueDate == day }, day == "overdue")]
      empty = day == "overdue" ? "Nic zaległego." : "Brak Twoich zadań z terminem w tym dniu."
    } else {
      switch tab {
      case .today:
        groups = [("Zaległe", overdue, true), ("Dziś", mine.filter { $0.dueDate == d.today }, false)]
        if let next = mine.first(where: { $0.dueDate! > d.today }) {
          empty = "Na dziś nie ma więcej zadań. Najbliższy termin: \(DateText.dueLabel(next.dueDate!, today: d.today)), \(next.key)."
        } else {
          empty = "Na dziś nie ma więcej zadań."
        }
      case .week:
        groups = [("Najbliższe 7 dni, według terminu", mine, false)]
        empty = "Brak Twoich zadań z terminem w najbliższych 7 dniach."
      case .review:
        groups = [("Czekają na przegląd: Twoje i z projektów, które prowadzisz", all.filter { $0.status == .inReview }, false)]
        empty = "Nic nie czeka na przegląd."
      }
    }
    return Section {
      if day == nil {
        Picker("Do zrobienia", selection: $tab) {
          ForEach(TodoTab.allCases, id: \.self) { Text($0.title) }
        }
        .pickerStyle(.segmented)
      } else {
        Button("Pokaż wszystkie dni") { day = nil }.font(.subheadline)
      }
      if groups.allSatisfy({ $0.1.isEmpty }) {
        Text(empty).font(.subheadline).foregroundStyle(APColor.sub)
      }
      ForEach(groups.filter { !$0.1.isEmpty }, id: \.0) { group in
        Text(group.0.uppercased())
          .font(.caption.weight(.semibold))
          .foregroundStyle(group.2 ? APColor.red : APColor.sub)
          .accessibilityLabel(group.0)
          .accessibilityHeading()
        ForEach(group.1) { task in todoRow(task, today: d.today) }
      }
    } header: {
      Text("Do zrobienia")
    }
  }

  private func todoRow(_ task: TaskItem, today: String) -> some View {
    let done = completed[task.key] != nil || task.status == .done
    return HStack(alignment: .top, spacing: 10) {
      Button {
        toggle(task)
      } label: {
        Image(systemName: done ? "checkmark.circle.fill" : "circle")
          .font(.title3)
          .foregroundStyle(done ? APColor.green : APColor.sub)
      }
      .buttonStyle(.plain)
      .disabled(!data.canWrite)
      .accessibilityLabel(done ? "Cofnij oznaczenie jako gotowe" : "Oznacz jako gotowe")
      Button {
        router.open(.task(task.key), compact: sizeClass == .compact)
      } label: {
        TaskRow(task: done ? taskDone(task) : task, today: today, showsAssignee: task.assignee?.id != data.me?.id)
      }
      .buttonStyle(.plain)
    }
  }

  private func taskDone(_ task: TaskItem) -> TaskItem {
    var t = task
    t.status = .done
    return t
  }

  private func toggle(_ task: TaskItem) {
    if let previous = completed[task.key] {
      completed[task.key] = nil
      Task { await data.setStatus(previous, of: task) }
    } else {
      completed[task.key] = task.status
      Task { await data.setStatus(.done, of: task) }
    }
  }

  // MARK: Czeka na Ciebie

  @ViewBuilder private func waiting(_ d: Dashboard) -> some View {
    let proposals = d.proposals
    if !proposals.isEmpty || !d.mentions.isEmpty {
      Section {
        ForEach(proposals) { p in
          VStack(alignment: .leading, spacing: 8) {
            AdaptiveStack(spacing: 8) {
              Avatar(agentNamed: p.agent.name, size: 22).accessibilityHidden(true)
              Text(p.agent.name).font(.subheadline.weight(.semibold))
              Lozenge("Agent", tone: .agent)
              Spacer()
              Text(p.createdAt.relativeText).font(.caption).foregroundStyle(APColor.sub)
            }
            Text(p.summary).font(.subheadline)
            if let key = p.objectKey {
              KeyLink(key) { router.open(Route(objectType: p.objectType, key: key) ?? .proposals, compact: sizeClass == .compact) }
            }
            if data.canWrite {
              HStack {
                Button("Akceptuj") { decide(p, accept: true) }.buttonStyle(.glassProminent)
                Button("Odrzuć") { decide(p, accept: false) }.buttonStyle(.glass)
              }
              .disabled(deciding.contains(p.id))
            }
          }
          .padding(.vertical, 4)
          .accessibilityElement(children: .combine)
        }
        ForEach(d.mentions) { n in
          Button {
            data.markRead(n)
            if let route = n.route { router.open(route, compact: sizeClass == .compact) }
          } label: {
            NotificationRow(item: n)
          }
          .buttonStyle(.plain)
        }
      } header: {
        Text("Czeka na Ciebie")
      }
    }
  }

  private func decide(_ p: ChangeRequest, accept: Bool) {
    guard let client = data.client else { return }
    deciding.insert(p.id)
    Task {
      defer { deciding.remove(p.id) }
      do {
        if accept { try await client.acceptProposal(p.id) } else { try await client.rejectProposal(p.id) }
        dashboard?.proposals.removeAll { $0.id == p.id }
        data.banner = accept ? "Propozycja zaakceptowana" : "Propozycja odrzucona"
        data.proposalDecided()
      } catch {
        data.banner = TaskEditor.message(error)
      }
    }
  }

  // MARK: Co się zmieniło

  private func changes(_ d: Dashboard) -> some View {
    let list = d.changes.filter { c in
      switch who {
      case .all: true
      case .people: c.actor?.kind != .agent
      case .agents: c.actor?.kind == .agent
      }
    }
    return Section {
      Picker("Kto", selection: $who) {
        ForEach(Who.allCases, id: \.self) { Text($0.title) }
      }
      .pickerStyle(.segmented)
      if list.isEmpty {
        Text(who == .agents ? "Agenci nic nie zmienili od Twojej ostatniej wizyty." : "Od Twojej ostatniej wizyty nikt nic nie zmienił.")
          .font(.subheadline)
          .foregroundStyle(APColor.sub)
      }
      ForEach(Array(list.prefix(15).enumerated()), id: \.offset) { _, change in
        ChangeRow(change: change) { route in router.open(route, compact: sizeClass == .compact) }
      }
    } header: {
      Text("Co się zmieniło")
    }
  }

  // MARK: Projekty

  @ViewBuilder private func projects(_ d: Dashboard) -> some View {
    if !d.projects.isEmpty {
      Section("Moje projekty") {
        ForEach(d.projects) { p in
          NavigationLink(value: Route.project(p.key)) {
            VStack(alignment: .leading, spacing: 6) {
              HStack {
                Text(p.name).font(.subheadline.weight(.semibold))
                Spacer()
                if p.overdue > 0 { Lozenge("\(p.overdue) po terminie", tone: .red) }
              }
              ProgressView(value: Double(p.done), total: Double(max(p.total, 1))).tint(APColor.green)
              Text("\(p.done)/\(p.total) gotowe\(p.inReview > 0 ? " · \(p.inReview) do przeglądu" : "")")
                .font(.caption)
                .foregroundStyle(APColor.sub)
            }
          }
        }
      }
    }
  }

  // MARK: Dane

  private static let cacheKey = "dashboard.cache"

  private func load() async {
    if dashboard == nil, let saved = UserDefaults.standard.data(forKey: Self.cacheKey),
      let cached = try? JSONDecoder().decode(Dashboard.self, from: saved)
    {
      dashboard = cached
    }
    guard let client = data.client else { return }
    do {
      let fresh = try await client.dashboard()
      dashboard = fresh
      error = nil
      UserDefaults.standard.set(try? JSONEncoder().encode(fresh), forKey: Self.cacheKey)
      heatmap = try? await client.heatmap(weeks: sizeClass == .compact ? 17 : 26)
    } catch where error.isCancellation {
      return
    } catch {
      self.error = dashboard == nil ? "Pulpit wymaga połączenia z serwerem." : nil
    }
  }
}

/// Seria zmian jednego autora: najnowsza zmiana i liczba pozostałych.
struct ChangeRow: View {
  let change: Dashboard.Change
  let open: (Route) -> Void

  var body: some View {
    let first = change.events[0]
    HStack(alignment: .top, spacing: 10) {
      if let actor = change.actor {
        if actor.kind == .agent { Avatar(agentNamed: actor.name, size: 24).accessibilityHidden(true) } else {
          Avatar(name: actor.name, colorHex: actor.avatarColor, size: 24).accessibilityHidden(true)
        }
      }
      VStack(alignment: .leading, spacing: 3) {
        AdaptiveStack(spacing: 6) {
          Text(change.actor?.name ?? "System").font(.subheadline.weight(.semibold))
          if let project = change.project { Text(project.name).font(.caption).foregroundStyle(APColor.sub) }
          Spacer()
          Text(change.at.relativeText).font(.caption).foregroundStyle(APColor.sub)
        }
        HStack(spacing: 6) {
          if let key = first.objectKey, !first.isDeletion, let route = Route(objectType: first.objectType.rawValue, key: key) {
            KeyLink(key) { open(route) }
          }
          Text(first.summary).font(.subheadline).foregroundStyle(APColor.sub).adaptiveLineLimit(2)
        }
        if change.events.count > 1 {
          Text("i \(Text.plural(change.events.count - 1, ("inna zmiana", "inne zmiany", "innych zmian")))")
            .font(.caption)
            .foregroundStyle(APColor.sub)
        }
      }
    }
    .padding(.vertical, 2)
    .accessibilityElement(children: .combine)
  }
}

/// Mapa aktywności: tygodnie w kolumnach, dni w wierszach (jak w webie).
struct HeatmapView: View {
  let map: Heatmap

  var body: some View {
    let weeks = stride(from: 0, to: map.days.count, by: 7).map { Array(map.days[$0..<min($0 + 7, map.days.count)]) }
    VStack(alignment: .leading, spacing: 6) {
      HStack(alignment: .top, spacing: 3) {
        ForEach(Array(weeks.enumerated()), id: \.offset) { _, week in
          VStack(spacing: 3) {
            ForEach(week, id: \.date) { day in
              RoundedRectangle(cornerRadius: 2)
                .fill(color(day.count))
                .frame(width: 11, height: 11)
                .accessibilityLabel("\(day.date): \(Text.plural(day.count, ("zmiana", "zmiany", "zmian")))")
            }
          }
        }
      }
      Text("\(Text.plural(map.total, ("zmiana", "zmiany", "zmian"))) w ostatnich tygodniach")
        .font(.caption)
        .foregroundStyle(APColor.sub)
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("Mapa aktywności: \(Text.plural(map.total, ("zmiana", "zmiany", "zmian"))) w ostatnich tygodniach")
  }

  private func color(_ count: Int) -> Color {
    guard count > 0, map.max > 0 else { return APColor.soft }
    let level = Double(count) / Double(map.max)
    return APColor.viz1.opacity(0.25 + 0.75 * level)
  }
}

extension String {
  var capitalizedFirst: String { prefix(1).uppercased() + dropFirst() }
}

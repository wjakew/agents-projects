import APCore
import APDesign
import APNetworking
import Charts
import SwiftUI

// Użycie API agenta (usage-tab.tsx): okres, kafelki, wykres wywołań i błędów (Swift Charts), podział według
// klucza i klasy odpowiedzi, ostatnie błędy wywołań z filtrem 4xx/5xx.

/// Słupki skumulowane: udane wywołania i błędy; dotknięcie pokazuje wartości przedziału.
struct AgentUsageChart: View {
  let series: [AgentUsage.Point]
  let range: AgentUsageRange
  var compact = false
  @State private var selected: Date?

  private var unit: Calendar.Component { range == .day ? .hour : .day }

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      HStack(spacing: 14) {
        legend(APColor.viz1, "udane")
        legend(APColor.vizErr, "błędy")
        Spacer()
        if let point = selectedPoint {
          SwiftUI.Text("\(label(point.at)): \(point.calls - point.errors) / \(point.errors)")
            .font(.caption.monospacedDigit())
            .foregroundStyle(APColor.ink)
        }
      }
      Chart {
        ForEach(series, id: \.at) { p in
          BarMark(x: .value("Czas", p.at, unit: unit), y: .value("Wywołania", p.calls - p.errors))
            .foregroundStyle(by: .value("Rodzaj", "udane"))
          BarMark(x: .value("Czas", p.at, unit: unit), y: .value("Wywołania", p.errors))
            .foregroundStyle(by: .value("Rodzaj", "błędy"))
        }
        if let selectedPoint {
          RuleMark(x: .value("Czas", selectedPoint.at, unit: unit))
            .foregroundStyle(APColor.line)
        }
      }
      .chartForegroundStyleScale(["udane": APColor.viz1, "błędy": APColor.vizErr])
      .chartLegend(.hidden)
      .chartXSelection(value: $selected)
      .chartXAxis {
        AxisMarks(values: .stride(by: unit, count: range == .day ? 6 : range == .week ? 1 : 5)) { value in
          AxisGridLine()
          AxisValueLabel {
            if let date = value.as(Date.self) { SwiftUI.Text(label(date)) }
          }
        }
      }
      .frame(height: compact ? 140 : 200)
      .accessibilityLabel("Wywołania API")
      .accessibilityValue(
        "\(series.reduce(0) { $0 + $1.calls }) wywołań, \(series.reduce(0) { $0 + $1.errors }) błędów")
    }
  }

  private var selectedPoint: AgentUsage.Point? {
    guard let selected else { return nil }
    let calendar = Calendar.current
    return series.first { calendar.isDate($0.at, equalTo: selected, toGranularity: unit) }
  }

  private func label(_ date: Date) -> String {
    let pl = Locale(identifier: "pl_PL")
    return range == .day
      ? date.formatted(.dateTime.hour(.twoDigits(amPM: .omitted)).minute().locale(pl))
      : date.formatted(.dateTime.day().month(.abbreviated).locale(pl))
  }

  private func legend(_ color: Color, _ text: String) -> some View {
    HStack(spacing: 4) {
      RoundedRectangle(cornerRadius: 2).fill(color).frame(width: 10, height: 10)
      SwiftUI.Text(text).font(.caption).foregroundStyle(APColor.sub)
    }
  }
}

struct AgentAdminUsageView: View {
  let store: AgentAdminStore
  @Environment(AppData.self) private var data
  @State private var range = AgentUsageRange.week
  @State private var state: Loadable<AgentUsage> = .loading
  @State private var errorFilter = ErrorFilter.all

  enum ErrorFilter: Hashable { case all, client, server }

  var body: some View {
    LoadableView(state: state, reload: load) { u in content(u) }
      .navigationTitle("Użycie API")
      .navigationBarTitleDisplayMode(.inline)
      .task(id: range) {
        state = .loading
        // Dane godzinowe, odświeżane co minutę jak w webie.
        while !Task.isCancelled {
          await load()
          try? await Task.sleep(for: .seconds(60))
        }
      }
  }

  private func content(_ u: AgentUsage) -> some View {
    let delivered = u.webhooks.succeeded + u.webhooks.failed
    let maxKey = max(1, u.byKey.map(\.calls).max() ?? 0)
    let errors = u.recentErrors.filter {
      switch errorFilter {
      case .all: true
      case .client: $0.status < 500
      case .server: $0.status >= 500
      }
    }
    return List {
      Section {
        Picker("Okres", selection: $range) {
          ForEach(AgentUsageRange.allCases) { SwiftUI.Text($0.label).tag($0) }
        }
        .pickerStyle(.segmented)
      } footer: {
        SwiftUI.Text("Dane godzinowe, odświeżane co minutę")
      }
      Section {
        AgentAdminTiles(tiles: [
          AgentAdminTile(
            label: "Wywołania", value: AgentAdminFormat.n(u.calls),
            sub: range != .day ? "średnio \(AgentAdminFormat.n(Int((Double(u.calls) / Double(range.rawValue)).rounded()))) dziennie" : nil),
          AgentAdminTile(
            label: "Błędy", value: AgentAdminFormat.n(u.errors),
            sub: u.calls > 0 ? "\(AgentAdminFormat.pct(u.errors, u.calls)) wywołań" : nil),
          AgentAdminTile(label: "Zmiany danych", value: AgentAdminFormat.n(u.changes)),
          AgentAdminTile(
            label: "Dostawy webhooków", value: delivered > 0 ? AgentAdminFormat.pct(u.webhooks.succeeded, delivered) : "—",
            sub: delivered > 0 || u.webhooks.pending > 0
              ? "\(u.webhooks.succeeded) z \(delivered) udanych\(u.webhooks.pending > 0 ? " · \(u.webhooks.pending) w kolejce" : "")"
              : "brak dostaw"),
        ])
      }
      .listRowInsets(EdgeInsets())
      .listRowBackground(Color.clear)
      Section("Wywołania i błędy") {
        AgentUsageChart(series: u.series, range: range)
          .padding(.vertical, 4)
      }
      Section("Według klucza") {
        if u.byKey.isEmpty {
          SwiftUI.Text("Brak wywołań w tym okresie.").font(.subheadline).foregroundStyle(APColor.sub)
        }
        ForEach(u.byKey) { k in
          VStack(alignment: .leading, spacing: 4) {
            HStack {
              SwiftUI.Text("\(k.prefix)…").font(.caption.monospaced())
              SwiftUI.Text(k.name).font(.subheadline).adaptiveLineLimit(1)
              Spacer()
              SwiftUI.Text(AgentAdminFormat.n(k.calls)).font(.subheadline.weight(.semibold).monospacedDigit())
            }
            ProgressView(value: Double(k.calls), total: Double(maxKey)).tint(APColor.viz1)
            if k.errors > 0 {
              SwiftUI.Text("\(AgentAdminFormat.n(k.errors)) błędów").font(.caption).foregroundStyle(APColor.sub)
            }
          }
        }
      }
      Section("Według odpowiedzi") {
        GeometryReader { geo in
          let total = max(1, u.calls)
          HStack(spacing: 0) {
            Rectangle().fill(APColor.viz1).frame(width: geo.size.width * CGFloat(u.calls - u.errors) / CGFloat(total))
            Rectangle().fill(APColor.amber).frame(width: geo.size.width * CGFloat(u.errorsByClass.client) / CGFloat(total))
            Rectangle().fill(APColor.vizErr).frame(width: geo.size.width * CGFloat(u.errorsByClass.server) / CGFloat(total))
            Spacer(minLength: 0)
          }
          .background(APColor.soft)
          .clipShape(.capsule)
        }
        .frame(height: 10)
        .accessibilityHidden(true)
        LabeledContent("2xx: udane", value: AgentAdminFormat.n(u.calls - u.errors))
        LabeledContent("4xx: błędy agenta (uprawnienia, walidacja, konflikty)", value: AgentAdminFormat.n(u.errorsByClass.client))
        LabeledContent("5xx: błędy serwera", value: AgentAdminFormat.n(u.errorsByClass.server))
      }
      .font(.subheadline)
      Section {
        Picker("Rodzaj błędów", selection: $errorFilter) {
          SwiftUI.Text("Wszystkie \(u.errorsByClass.client + u.errorsByClass.server)").tag(ErrorFilter.all)
          SwiftUI.Text("4xx \(u.errorsByClass.client)").tag(ErrorFilter.client)
          SwiftUI.Text("5xx \(u.errorsByClass.server)").tag(ErrorFilter.server)
        }
        .pickerStyle(.segmented)
        if errors.isEmpty {
          SwiftUI.Text("Brak błędów w tym okresie.").font(.subheadline).foregroundStyle(APColor.sub)
        }
        ForEach(Array(errors.enumerated()), id: \.offset) { _, e in
          VStack(alignment: .leading, spacing: 4) {
            HStack {
              Lozenge("\(e.status)", tone: e.status >= 500 ? .red : .amber)
              SwiftUI.Text(AdminDate.full(e.at)).font(.caption).foregroundStyle(APColor.sub)
              Spacer()
              if let prefix = e.keyPrefix { SwiftUI.Text("\(prefix)…").font(.caption.monospaced()).foregroundStyle(APColor.sub) }
            }
            SwiftUI.Text("\(e.method) \(e.path)").font(.caption.monospaced()).adaptiveLineLimit(3)
            SwiftUI.Text(e.detail).font(.subheadline)
          }
          .accessibilityElement(children: .combine)
        }
      } header: {
        SwiftUI.Text("Błędy wywołań · przechowywane 14 dni, ostatnie 50")
      }
    }
    .listStyle(.insetGrouped)
    .refreshable { await load() }
  }

  private func load() async {
    guard let client = data.admin else {
      state = .failed("Panel agentów wymaga połączenia z serwerem.")
      return
    }
    do {
      state = .loaded(try await client.agentUsage(store.id, range: range))
    } catch where error.isCancellation {
      return
    } catch {
      if state.value == nil { state = .failed(TaskEditor.message(error)) }
    }
  }
}

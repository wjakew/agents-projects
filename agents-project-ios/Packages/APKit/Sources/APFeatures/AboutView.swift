import APCore
import APDesign
import APNetworking
import SwiftUI
import UIKit

/// „Informacje”: wersja aplikacji, serwer, urządzenie i diagnostyka z MetricKit do skopiowania
/// (bez danych osobowych: bez imienia, e-maila i treści).
struct AboutView: View {
  @Environment(AppModel.self) private var model
  @State private var events: [DiagnosticEvent] = []
  @State private var copied = false
  @State private var confirmingClear = false

  private var report: DiagnosticsReport {
    DiagnosticsReport(
      version: AppVersion.current(),
      system: "\(UIDevice.current.systemName) \(UIDevice.current.systemVersion)",
      model: DeviceInfo.current.model,
      serverName: model.profile?.name,
      serverHost: model.connection?.server.host(),
      instanceId: model.profile?.instanceId,
      events: events)
  }

  var body: some View {
    let report = report
    List {
      Section("Aplikacja") {
        LabeledContent("Wersja", value: report.version.marketing)
        LabeledContent("Kompilacja", value: report.version.build)
      }
      Section("Serwer") {
        LabeledContent("Nazwa", value: report.serverName ?? "Brak połączenia")
        if let host = report.serverHost { LabeledContent("Adres", value: host) }
        if let instance = report.instanceId {
          LabeledContent("Instancja") { Text(instance).font(.footnote.monospaced()).textSelection(.enabled) }
        }
      }
      Section("Urządzenie") {
        LabeledContent("System", value: report.system)
        LabeledContent("Model", value: report.model)
      }
      Section {
        LabeledContent("Awarie", value: "\(report.crashes.count)")
        LabeledContent("Zawieszenia", value: "\(report.hangs.count)")
        LabeledContent("Średni czas startu", value: report.launchSeconds.map(DiagnosticsReport.seconds) ?? "Brak danych")
        Button(copied ? "Skopiowano" : "Kopiuj diagnostykę", systemImage: copied ? "checkmark" : "doc.on.doc") {
          UIPasteboard.general.string = report.text
          copied = true
        }
        ShareLink(item: report.text, subject: Text("Diagnostyka Agents Project")) {
          Label("Udostępnij diagnostykę", systemImage: "square.and.arrow.up")
        }
        if !events.isEmpty {
          Button("Wyczyść diagnostykę", systemImage: "trash", role: .destructive) { confirmingClear = true }
        }
      } header: {
        Text("Diagnostyka · 30 dni")
      } footer: {
        Text(
          "Raporty o awariach, zawieszeniach i czasie startu zbiera system iOS raz na dobę. Zostają w telefonie; nikt ich nie dostaje, dopóki ich nie skopiujesz. Nie zawierają imienia, e-maila ani treści."
        )
      }
    }
    .listStyle(.insetGrouped)
    .navigationTitle("Informacje")
    .task { events = DiagnosticsLog().load() }
    .confirmationDialog("Wyczyścić zapisaną diagnostykę?", isPresented: $confirmingClear, titleVisibility: .visible) {
      Button("Wyczyść", role: .destructive) {
        DiagnosticsLog().clear()
        events = []
      }
    }
  }
}

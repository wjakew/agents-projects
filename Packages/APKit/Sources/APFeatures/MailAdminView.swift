import APCore
import APDesign
import APNetworking
import SwiftUI

/// Administracja → Poczta i powiadomienia: przegląd (dostawca, zużycie limitu, ostatnie 7 dni, DNS) i podstrony
/// jak zakładki webu: dostawca, zasady powiadomień, szablony, dziennik wysyłek, blokady.
struct MailAdminView: View {
  @Environment(AppData.self) private var data
  @State private var state: Loadable<MailAdminOverview> = .loading
  @State private var dns: MailAdminDns?
  @State private var dnsFailed = false

  var body: some View {
    List {
      Section {
        Text("Dostawca e-mail, zasady powiadomień, treść wiadomości i historia wysyłek.")
          .font(.subheadline)
          .foregroundStyle(APColor.sub)
      }
      switch state {
      case .loading:
        ProgressView().frame(maxWidth: .infinity).listRowBackground(Color.clear)
      case .failed(let message):
        Section {
          ErrorLine(message: message)
          Button("Spróbuj ponownie") { Task { await load() } }
        }
      case .loaded(let overview):
        MailAdminOverviewSections(overview: overview, dns: dns, dnsFailed: dnsFailed)
      }
      Section("Ustawienia") {
        NavigationLink {
          MailAdminProviderView()
        } label: {
          MobileAdminLinkRow(icon: .globe, title: "Dostawca", detail: "Serwer SMTP, nadawca, limit i test")
        }
        NavigationLink {
          MailAdminRulesView()
        } label: {
          MobileAdminLinkRow(icon: .bell, title: "Zasady powiadomień", detail: "Kanały, e-mail zbiorczy, cisza")
        }
        NavigationLink {
          MailAdminTemplatesView()
        } label: {
          MobileAdminLinkRow(icon: .note, title: "Szablony", detail: "Temat, treść i stopka z podglądem")
        }
        NavigationLink {
          MailAdminLogView()
        } label: {
          MobileAdminLinkRow(icon: .list, title: "Dziennik wysyłek", detail: "Historia z 90 dni i ponowienia")
        }
        NavigationLink {
          MailAdminBlocksView()
        } label: {
          MobileAdminLinkRow(icon: .lock, title: "Blokady", detail: "Adresy, na które nie wysyłamy")
        }
      }
    }
    .listStyle(.insetGrouped)
    .navigationTitle("Poczta i powiadomienia")
    .navigationBarTitleDisplayMode(.inline)
    // Po powrocie z podstrony (zapis dostawcy, ponowienie) przegląd jest aktualny.
    .onAppear { Task { await load() } }
    .refreshable { await load() }
  }

  private func load() async {
    guard let api = data.admin else {
      state = .failed("Panel administracji wymaga połączenia z serwerem.")
      return
    }
    async let overview = api.mailAdminOverview()
    async let records = try? api.mailAdminDns()
    do {
      state = .loaded(try await overview)
    } catch {
      if state.value == nil { state = .failed(TaskEditor.message(error)) }
    }
    let loaded = await records
    if let loaded { dns = loaded }
    dnsFailed = loaded == nil && dns == nil
  }
}

/// Sekcje przeglądu poczty (`overview-tab.tsx`).
struct MailAdminOverviewSections: View {
  let overview: MailAdminOverview
  let dns: MailAdminDns?
  let dnsFailed: Bool

  private var s: MailAdminSettings { overview.settings }

  var body: some View {
    if s.preset == .env {
      Section {
        VStack(alignment: .leading, spacing: 8) {
          NoticeBox(
            message:
              "Wybierz dostawcę poczty. Wiadomości idą przez serwer SMTP z pliku .env. Ustaw dostawcę w panelu, żeby wysyłać do prawdziwych skrzynek: Brevo w darmowym planie wysyła 300 wiadomości dziennie.")
          NavigationLink("Ustaw dostawcę") { MailAdminProviderView() }
        }
      }
    }

    Section {
      Text(s.preset.overviewName).font(.title3.weight(.semibold))
      LabeledContent("Nadawca", value: "\(s.fromName) <\(s.fromAddress)>")
      LabeledContent(
        "Ostatni test",
        value: s.lastTestAt.map { "\(MailAdminDate.when($0)), \(s.lastTestOk == true ? "udany" : "nieudany")" } ?? "—")
      LabeledContent("Domena") {
        if let dns {
          HStack(spacing: 4) {
            ForEach(MailAdminDns.Record.allCases, id: \.self) { record in
              MailAdminDnsLozenge(record: record, check: dns.check(record))
            }
          }
        } else {
          Text(dnsFailed ? "—" : "sprawdzanie…")
        }
      }
      if let error = s.lastError {
        Text(error).font(.footnote).foregroundStyle(APColor.red)
      }
    } header: {
      HStack(spacing: 8) {
        Text("Dostawca")
        MailAdminTestLozenge(settings: s)
      }
    }

    Section("Wysłane dziś") {
      VStack(alignment: .leading, spacing: 8) {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
          Text("\(overview.sentToday)").font(.system(size: 28, weight: .bold)).monospacedDigit()
          if s.dailyLimit > 0 {
            Text("z \(s.dailyLimit) dziennie").font(.subheadline).foregroundStyle(APColor.sub)
          }
        }
        if s.dailyLimit > 0 {
          let fraction = min(1, Double(overview.sentToday) / Double(s.dailyLimit))
          ProgressView(value: fraction).tint(fraction >= 0.9 ? APColor.amber : APColor.blue)
          Text(
            "Przy \(Int((Double(s.dailyLimit) * 0.9).rounded(.down))) e-maile zbiorcze i przypomnienia czekają do północy. Zaproszenia i resety haseł wychodzą zawsze."
          )
          .font(.footnote)
          .foregroundStyle(APColor.sub)
        } else {
          Text("Bez limitu dziennego po stronie aplikacji.").font(.footnote).foregroundStyle(APColor.sub)
        }
      }
      .padding(.vertical, 2)
    }

    Section("Ostatnie 7 dni") {
      LabeledContent("Wysłano", value: "\(overview.last7Days.sent)")
      if overview.last7Days.problems > 0 {
        NavigationLink {
          MailAdminLogView(initialFilter: .problem)
        } label: {
          LabeledContent(
            "Nie doszło",
            value: APCore.Text.plural(overview.last7Days.problems, ("wiadomość", "wiadomości", "wiadomości")))
        }
      } else {
        LabeledContent("Nie doszło", value: "0")
      }
      LabeledContent("W kolejce", value: "\(overview.last7Days.queued)")
      LabeledContent("Zablokowane adresy", value: "\(overview.suppressions)")
    }

    Section("Do zrobienia") {
      if let dns, !dns.missing.isEmpty {
        ForEach(dns.missing, id: \.self) { record in
          Text("Brak rekordu \(record.rawValue.uppercased()) dla \(dns.domain). \(record.help)")
            .font(.subheadline)
            .listRowBackground(APColor.amberbg)
        }
      } else {
        Text(dnsSummary).font(.subheadline).foregroundStyle(APColor.sub)
      }
    }
  }

  private var dnsSummary: String {
    guard let dns else { return dnsFailed ? "Nie udało się sprawdzić rekordów DNS." : "Sprawdzanie rekordów DNS…" }
    if dns.allUnknown {
      return
        "Nie udało się sprawdzić DNS domeny \(dns.domain.isEmpty ? "nadawcy" : dns.domain). Ustaw adres nadawcy w prawdziwej domenie."
    }
    return "Nic do poprawienia w DNS domeny nadawcy."
  }
}

/// Stan dostawcy: Błąd, Działa albo Nie testowano.
struct MailAdminTestLozenge: View {
  let settings: MailAdminSettings

  var body: some View {
    if settings.lastError != nil {
      Lozenge("Błąd", tone: .red)
    } else if settings.lastTestOk == true {
      Lozenge("Działa", tone: .green)
    } else {
      Lozenge("Nie testowano", tone: .grey)
    }
  }
}

/// Rekord DNS: zielony gdy jest, bursztynowy gdy brak, szary gdy nie wiadomo.
struct MailAdminDnsLozenge: View {
  let record: MailAdminDns.Record
  let check: MailAdminDns.Check

  var body: some View {
    switch check {
    case .ok: Lozenge(record.rawValue, tone: .green)
    case .missing: Lozenge("\(record.rawValue) brak", tone: .amber)
    case .unknown: Lozenge("\(record.rawValue) ?", tone: .grey)
    }
  }
}

/// Daty w panelu poczty (`when` w webie): dziś sama godzina, wcześniej data i godzina.
enum MailAdminDate {
  static func when(_ date: Date, now: Date = Date()) -> String {
    Calendar.current.isDate(date, inSameDayAs: now)
      ? date.formatted(.dateTime.hour().minute())
      : date.formatted(.dateTime.day().month(.abbreviated).year().hour().minute())
  }
}

public import AppIntents
import APWidgetData
import WidgetKit

// Przyciski w widgetach (W3, ADR-030). Intent działa w procesie rozszerzenia, które nie ma tokenów:
// zapisuje działanie w grupie aplikacji, daje znać działającej aplikacji i przeładowuje widgety.
// Na serwer wysyła je aplikacja (pierwszy plan albo odświeżanie w tle) z tym samym kluczem idempotencji.

/// Wspólny przebieg: działanie do pliku, sygnał dla aplikacji, nowe osie czasu wszystkich widgetów
/// (to samo zadanie może być w Moim dniu i w Zadaniach).
func record(_ kind: WidgetAction.Kind) {
  WidgetStore().toggle(kind)
  WidgetSignal.post()
  WidgetCenter.shared.reloadAllTimelines()
}

/// Pole wyboru przy zadaniu: odhacza, a drugie dotknięcie przed wysłaniem cofa odhaczenie.
public struct ToggleTaskIntent: AppIntent {
  public static let title: LocalizedStringResource = "Odhacz zadanie"
  public static let description = IntentDescription("Oznacza zadanie jako gotowe z widgetu.")
  public static let isDiscoverable = false
  @Parameter(title: "Zadanie") public var taskKey: String

  public init() {}
  public init(taskKey: String) { self.taskKey = taskKey }

  public func perform() async throws -> some IntentResult {
    record(.completeTask(key: taskKey))
    return .result()
  }
}

/// „Przeczytane” przy powiadomieniu w Czeka na Ciebie.
public struct MarkReadIntent: AppIntent {
  public static let title: LocalizedStringResource = "Oznacz jako przeczytane"
  public static let isDiscoverable = false
  @Parameter(title: "Powiadomienie") public var notificationID: String

  public init() {}
  public init(notificationID: String) { self.notificationID = notificationID }

  public func perform() async throws -> some IntentResult {
    record(.markRead(notificationID: notificationID))
    return .result()
  }
}

/// Zaakceptuj albo Odrzuć propozycję agenta. Jak akcja w powiadomieniu push: tylko na odblokowanym telefonie.
public struct DecideProposalIntent: AppIntent {
  public static let title: LocalizedStringResource = "Rozpatrz propozycję"
  public static let isDiscoverable = false
  public static let authenticationPolicy = IntentAuthenticationPolicy.requiresAuthentication
  @Parameter(title: "Propozycja") public var proposalID: String
  @Parameter(title: "Akceptuj") public var accept: Bool

  public init() {}
  public init(proposalID: String, accept: Bool) {
    self.proposalID = proposalID
    self.accept = accept
  }

  public func perform() async throws -> some IntentResult {
    record(accept ? .acceptProposal(id: proposalID) : .rejectProposal(id: proposalID))
    return .result()
  }
}

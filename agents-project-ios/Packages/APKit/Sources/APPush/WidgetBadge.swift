public import APWidgetData
import WidgetKit

/// Licznik „Czeka na Ciebie” z powiadomienia push (W3, ADR-030): rozszerzenie powiadomień zapisuje
/// liczbę nieprzeczytanych z `aps.badge` w migawce i przeładowuje widgety, bez sieci i bez tokenu.
public enum WidgetBadge {
  public static func apply(unread: Int, store: WidgetStore = WidgetStore()) {
    guard var snapshot = store.load(), snapshot.unread != unread else { return }
    snapshot.unread = unread
    store.save(snapshot)
    WidgetCenter.shared.reloadTimelines(ofKind: WidgetKind.inbox)
    WidgetCenter.shared.reloadTimelines(ofKind: WidgetKind.myDay)
  }
}

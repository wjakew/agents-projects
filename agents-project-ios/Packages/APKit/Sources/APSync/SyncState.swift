import APSession
import Foundation

/// Stan synchronizacji z serwerem, pokazywany w pasku (strumień zmian `/stream`, kolejka zapisów offline).
/// Pamięć podręczna SwiftData i kolejka dochodzą w tym module przy pracy offline.
public enum SyncState: Sendable, Equatable {
  /// Strumień zmian działa, kolejka pusta.
  case live
  /// Łączenie albo ponowne łączenie ze strumieniem.
  case connecting
  /// Brak sieci; zapisy czekają w kolejce.
  case offline(pending: Int)
}

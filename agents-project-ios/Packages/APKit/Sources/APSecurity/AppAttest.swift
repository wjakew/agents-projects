public import Foundation
import CryptoKit
import DeviceCheck

/// App Attest przy logowaniu (docs/aplikacja-ios.md, sekcja 3): poświadczenie Apple, że klucz DPoP należy
/// do oryginalnej aplikacji. Symulator i starsze urządzenia nie mają tej usługi.
public enum AppAttest {
  /// Poświadczenie do pola `attestation` w `POST /mobile/auth/login`.
  public struct Attestation: Sendable, Equatable {
    public let challenge: String
    public let keyId: String
    /// Obiekt poświadczenia (CBOR) w base64.
    public let attestation: String
  }

  public static var isSupported: Bool { DCAppAttestService.shared.isSupported }

  /// `clientDataHash` = SHA-256 z tekstu `"<challenge>.<jkt>"` (wiąże poświadczenie z kluczem DPoP).
  public static func clientDataHash(challenge: String, jkt: String) -> Data {
    Data(SHA256.hash(data: Data("\(challenge).\(jkt)".utf8)))
  }

  /// Nowy klucz App Attest (przy każdym logowaniu) i jego poświadczenie dla wyzwania z serwera.
  public static func attest(challenge: String, jkt: String) async throws -> Attestation {
    let service = DCAppAttestService.shared
    let keyId = try await service.generateKey()
    let object = try await service.attestKey(keyId, clientDataHash: clientDataHash(challenge: challenge, jkt: jkt))
    return Attestation(challenge: challenge, keyId: keyId, attestation: object.base64EncodedString())
  }
}

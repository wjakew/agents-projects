public import CryptoKit
public import Foundation
import Security

/// Klucz urządzenia P-256, który wiąże tokeny sesji z telefonem (DPoP, RFC 9449). Na urządzeniu żyje
/// w Secure Enclave i nie da się go wyeksportować; zapisany w Keychain jest tylko zaszyfrowany uchwyt,
/// działający wyłącznie na tym telefonie. Symulator nie ma Secure Enclave: tam (i tylko w Debug) klucz
/// jest programowy.
public struct DeviceKey: Sendable {
  enum Storage: Sendable {
    case enclave(SecureEnclave.P256.Signing.PrivateKey)
    case software(P256.Signing.PrivateKey)
  }

  let storage: Storage

  public enum Failure: Error, Equatable {
    /// Urządzenie bez Secure Enclave w kompilacji Release.
    case enclaveUnavailable
    /// Zapisany klucz jest nieczytelny (np. przeniesiony z innego telefonu).
    case unreadable
  }

  /// Nowy klucz: Secure Enclave, gdy jest; inaczej programowy (tylko gdy `allowSoftware`).
  public static func generate(allowSoftware: Bool = DeviceKey.softwareAllowed) throws -> DeviceKey {
    if SecureEnclave.isAvailable {
      var error: Unmanaged<CFError>?
      guard
        let access = SecAccessControlCreateWithFlags(
          nil, kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly, .privateKeyUsage, &error)
      else { throw Failure.enclaveUnavailable }
      return DeviceKey(storage: .enclave(try SecureEnclave.P256.Signing.PrivateKey(accessControl: access)))
    }
    guard allowSoftware else { throw Failure.enclaveUnavailable }
    return DeviceKey(storage: .software(P256.Signing.PrivateKey()))
  }

  /// Klucz programowy dopuszczamy tylko w kompilacji Debug (symulator, testy).
  public static var softwareAllowed: Bool {
    #if DEBUG
      true
    #else
      false
    #endif
  }

  /// Klucz programowy z podanych bajtów (testy z ustalonym kluczem).
  public init(software key: P256.Signing.PrivateKey) {
    storage = .software(key)
  }

  init(storage: Storage) {
    self.storage = storage
  }

  public var isHardwareBacked: Bool {
    if case .enclave = storage { return true }
    return false
  }

  public var publicKey: P256.Signing.PublicKey {
    switch storage {
    case .enclave(let key): key.publicKey
    case .software(let key): key.publicKey
    }
  }

  /// Podpis ES256 w formacie surowym r‖s (64 bajty), jak wymaga JWS.
  public func sign(_ data: Data) throws -> Data {
    switch storage {
    case .enclave(let key): try key.signature(for: data).rawRepresentation
    case .software(let key): try key.signature(for: data).rawRepresentation
    }
  }

  /// Publiczna część klucza jako JWK (pola wysyłane w `dpopJwk` i w nagłówku dowodu).
  public var jwk: JWK {
    let point = publicKey.x963Representation  // 0x04 ‖ X ‖ Y
    return JWK(
      x: Base64URL.encode(point.subdata(in: 1..<33)),
      y: Base64URL.encode(point.subdata(in: 33..<65)))
  }

  /// Odcisk klucza (RFC 7638), potrzebny do App Attest.
  public var thumbprint: String { jwk.thumbprint }

  // MARK: Zapis

  /// Bajty do Keychain: znacznik rodzaju i uchwyt Secure Enclave albo surowy klucz programowy.
  public var stored: Data {
    switch storage {
    case .enclave(let key): Data([1]) + key.dataRepresentation
    case .software(let key): Data([2]) + key.rawRepresentation
    }
  }

  public init(stored data: Data) throws {
    guard let kind = data.first else { throw Failure.unreadable }
    let body = data.dropFirst()
    do {
      switch kind {
      case 1:
        storage = .enclave(try SecureEnclave.P256.Signing.PrivateKey(dataRepresentation: Data(body)))
      case 2 where Self.softwareAllowed:
        storage = .software(try P256.Signing.PrivateKey(rawRepresentation: body))
      default:
        throw Failure.unreadable
      }
    } catch {
      throw Failure.unreadable
    }
  }
}

/// Publiczny klucz EC P-256 w formacie JWK (RFC 7517).
public struct JWK: Sendable, Equatable, Codable {
  public var kty = "EC"
  public var crv = "P-256"
  public let x: String
  public let y: String

  public init(x: String, y: String) {
    self.x = x
    self.y = y
  }

  /// SHA-256 z JSON-a wymaganych pól w kolejności alfabetycznej, base64url (RFC 7638).
  public var thumbprint: String {
    let canonical = #"{"crv":"\#(crv)","kty":"\#(kty)","x":"\#(x)","y":"\#(y)"}"#
    return Base64URL.encode(Data(SHA256.hash(data: Data(canonical.utf8))))
  }
}

/// base64url bez dopełnienia (RFC 4648, sekcja 5).
public enum Base64URL {
  public static func encode(_ data: Data) -> String {
    data.base64EncodedString()
      .replacingOccurrences(of: "+", with: "-")
      .replacingOccurrences(of: "/", with: "_")
      .replacingOccurrences(of: "=", with: "")
  }

  public static func decode(_ text: String) -> Data? {
    var s = text.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
    s += String(repeating: "=", count: (4 - s.count % 4) % 4)
    return Data(base64Encoded: s)
  }
}

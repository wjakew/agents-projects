public import Foundation
import CryptoKit
import Security

/// Przypinanie klucza publicznego certyfikatu (`policy.pinnedSpki`): połączenie TLS przechodzi, gdy zwykła
/// weryfikacja się udała i któryś certyfikat łańcucha ma klucz o jednym z podanych skrótów SHA-256 (base64)
/// struktury SubjectPublicKeyInfo. Pusta lista = bez przypinania.
public final class PinningDelegate: NSObject, URLSessionDelegate, Sendable {
  public let pins: Set<String>

  public init(pins: some Sequence<String>) {
    self.pins = Set(pins)
  }

  public func urlSession(
    _ session: URLSession, didReceive challenge: URLAuthenticationChallenge
  ) async -> (URLSession.AuthChallengeDisposition, URLCredential?) {
    guard challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust,
      let trust = challenge.protectionSpace.serverTrust
    else { return (.performDefaultHandling, nil) }
    guard !pins.isEmpty else { return (.performDefaultHandling, nil) }
    guard SecTrustEvaluateWithError(trust, nil) else { return (.cancelAuthenticationChallenge, nil) }
    let chain = (SecTrustCopyCertificateChain(trust) as? [SecCertificate]) ?? []
    let matches = chain.contains { cert in
      SecCertificateCopyKey(cert).flatMap(Self.spkiHash).map(pins.contains) ?? false
    }
    return matches ? (.useCredential, URLCredential(trust: trust)) : (.cancelAuthenticationChallenge, nil)
  }

  /// SHA-256 (base64) z DER SubjectPublicKeyInfo: nagłówek ASN.1 dla typu i rozmiaru klucza + klucz.
  static func spkiHash(_ key: SecKey) -> String? {
    guard let raw = SecKeyCopyExternalRepresentation(key, nil) as Data?,
      let attributes = SecKeyCopyAttributes(key) as? [String: Any],
      let type = attributes[kSecAttrKeyType as String] as? String,
      let bits = attributes[kSecAttrKeySizeInBits as String] as? Int,
      let header = spkiHeader(type: type, bits: bits)
    else { return nil }
    return Data(SHA256.hash(data: header + raw)).base64EncodedString()
  }

  static func spkiHeader(type: String, bits: Int) -> Data? {
    let hex: String? =
      switch (type == (kSecAttrKeyTypeECSECPrimeRandom as String), bits) {
      case (true, 256): "3059301306072a8648ce3d020106082a8648ce3d030107034200"
      case (true, 384): "3076301006072a8648ce3d020106052b81040022036200"
      case (false, 2048): "30820122300d06092a864886f70d01010105000382010f00"
      case (false, 3072): "308201a2300d06092a864886f70d01010105000382018f00"
      case (false, 4096): "30820222300d06092a864886f70d01010105000382020f00"
      default: nil
      }
    // Klucz EC z SecKey zaczyna się od 0x04 (punkt nieskompresowany), RSA to DER RSAPublicKey.
    guard let hex else { return nil }
    var data = Data()
    var index = hex.startIndex
    while index < hex.endIndex {
      let next = hex.index(index, offsetBy: 2)
      data.append(UInt8(hex[index..<next], radix: 16)!)
      index = next
    }
    return data
  }
}

import CryptoKit
import Foundation
import Testing

@testable import APSecurity

/// Klucz z ustalonych bajtów 0x01…0x20: wartości oczekiwane policzone przez node:crypto (jak serwer).
let fixedKey = DeviceKey(software: try! P256.Signing.PrivateKey(rawRepresentation: Data(1...32)))

private func decode(_ part: Substring) throws -> [String: Any] {
  let data = try #require(Base64URL.decode(String(part)))
  return try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
}

@Suite("Klucz urządzenia i DPoP")
struct SecurityTests {
  @Test func jwkIOdciskJakNaSerwerze() {
    #expect(fixedKey.jwk.x == "UVw9brnjlrkE0_7Kf1T9zQzB6Ze_N13KUVrQpsO0A18")
    #expect(fixedKey.jwk.y == "RTa-OlDzGPv5pUdZAqIhUCvvDVfgjFOyzApW8X2fk1Q")
    #expect(fixedKey.thumbprint == "6UoWwDCkLjV0J-pQG8c0THxbVhBcpR0AZDift1Yl5DM")
  }

  @Test func athToSkrótTokenu() {
    #expect(DPoP.ath("ap_mat_test") == "8Y7aqDKewZ2zLbRpxp0Y7g7ex6NZ-cthQT0RHCkY42Q")
  }

  @Test func dowódMaNagłówekTreśćIPodpis() throws {
    let url = URL(string: "https://projekty.firma.pl/api/v1/tasks?project=AP&page=2#x")!
    let now = Date(timeIntervalSince1970: 1_800_000_000)
    let proof = try DPoP.proof(
      key: fixedKey, method: "post", url: url, accessToken: "ap_mat_test", now: now, jti: "jti-0123456789abcdef")
    let parts = proof.split(separator: ".")
    try #require(parts.count == 3)

    let header = try decode(parts[0])
    #expect(header["typ"] as? String == "dpop+jwt")
    #expect(header["alg"] as? String == "ES256")
    let jwk = try #require(header["jwk"] as? [String: String])
    #expect(jwk == ["kty": "EC", "crv": "P-256", "x": fixedKey.jwk.x, "y": fixedKey.jwk.y])

    let claims = try decode(parts[1])
    #expect(claims["htm"] as? String == "POST")
    #expect(claims["htu"] as? String == "https://projekty.firma.pl/api/v1/tasks")
    #expect(claims["iat"] as? Int == 1_800_000_000)
    #expect(claims["jti"] as? String == "jti-0123456789abcdef")
    #expect(claims["ath"] as? String == DPoP.ath("ap_mat_test"))

    let signature = try #require(Base64URL.decode(String(parts[2])))
    #expect(signature.count == 64)
    let ecdsa = try P256.Signing.ECDSASignature(rawRepresentation: signature)
    #expect(fixedKey.publicKey.isValidSignature(ecdsa, for: Data("\(parts[0]).\(parts[1])".utf8)))
  }

  @Test func dowódBezTokenuNieMaAth() throws {
    let proof = try DPoP.proof(key: fixedKey, method: "GET", url: URL(string: "http://localhost:3000/api/v1/mobile/auth/refresh")!)
    let claims = try decode(proof.split(separator: ".")[1])
    #expect(claims["ath"] == nil)
    #expect(claims["htu"] as? String == "http://localhost:3000/api/v1/mobile/auth/refresh")
    #expect((claims["jti"] as? String)?.count ?? 0 >= 16)
  }

  @Test func każdyDowódMaInneJti() throws {
    let url = URL(string: "https://projekty.firma.pl/api/v1/tasks")!
    let a = try decode(DPoP.proof(key: fixedKey, method: "GET", url: url).split(separator: ".")[1])
    let b = try decode(DPoP.proof(key: fixedKey, method: "GET", url: url).split(separator: ".")[1])
    #expect(a["jti"] as? String != b["jti"] as? String)
  }

  @Test func kluczProgramowyPrzeżywaZapis() throws {
    let key = try DeviceKey.generate(allowSoftware: true)
    let restored = try DeviceKey(stored: key.stored)
    #expect(restored.jwk == key.jwk)
    #expect(throws: DeviceKey.Failure.unreadable) { try DeviceKey(stored: Data([9, 1, 2])) }
  }

  @Test func clientDataHashAppAttest() {
    let hash = AppAttest.clientDataHash(challenge: "abc", jkt: "xyz")
    #expect(hash == Data(SHA256.hash(data: Data("abc.xyz".utf8))))
  }

  @Test func nagłówkiSpki() {
    let ec = kSecAttrKeyTypeECSECPrimeRandom as String
    let rsa = kSecAttrKeyTypeRSA as String
    // Nagłówek + klucz = pełna długość DER SubjectPublicKeyInfo.
    #expect((PinningDelegate.spkiHeader(type: ec, bits: 256)?.count ?? 0) + 65 == 91)
    #expect((PinningDelegate.spkiHeader(type: ec, bits: 384)?.count ?? 0) + 97 == 120)
    #expect((PinningDelegate.spkiHeader(type: rsa, bits: 2048)?.count ?? 0) + 270 == 294)
    #expect(PinningDelegate.spkiHeader(type: rsa, bits: 1024) == nil)
  }

  @Test func odciskSpkiKluczaEc() throws {
    // Ten sam klucz zapisany jako DER SubjectPublicKeyInfo przez CryptoKit: skrót musi się zgadzać.
    let key = try P256.Signing.PrivateKey(rawRepresentation: Data(1...32))
    let secKey = try #require(
      SecKeyCreateWithData(
        key.publicKey.x963Representation as CFData,
        [kSecAttrKeyType: kSecAttrKeyTypeECSECPrimeRandom, kSecAttrKeyClass: kSecAttrKeyClassPublic] as CFDictionary,
        nil))
    let expected = Data(SHA256.hash(data: key.publicKey.derRepresentation)).base64EncodedString()
    #expect(PinningDelegate.spkiHash(secKey) == expected)
  }
}

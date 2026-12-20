import Foundation

// Access only on Studio.Files. No socket, shell commands, or client-supplied paths.
final class StudioLink {
  private let directory = support.appendingPathComponent("Studio Link", isDirectory: true)
  private var session: String?
  private let names = ["state.json","score.json","proposal.json","receipt.json","hum.wav","excerpt.wav"]

  private func file(_ name: String) -> URL { directory.appendingPathComponent(name) }

  private func clearExchange() {
    for name in names { _ = unlink(file(name).path) }
  }

  func disconnect() {
    guard session != nil else { return }
    session = nil
    clearExchange()
  }

  private func write(_ bytes: Data, _ name: String) throws {
    try bytes.write(to: file(name), options: .atomic)
  }

  func handle(_ op: String, _ text: String, _ d: Dict) throws -> Any {
    if op == "linkStart" {
      try fm.createDirectory(at: directory, withIntermediateDirectories: true,
        attributes: [.posixPermissions: 0o700])
      let attributes = try fm.attributesOfItem(atPath: directory.path)
      guard attributes[.type] as? FileAttributeType == .typeDirectory,
        (attributes[.ownerAccountID] as? NSNumber)?.uint32Value == getuid()
      else { throw Issue("Invalid Studio Link directory.") }
      try fm.setAttributes([.posixPermissions: 0o700], ofItemAtPath: directory.path)
      clearExchange()
      let id = UUID().uuidString
      session = id
      return id
    }
    guard let session, d["session"] as? String == session else {
      throw Issue("Studio Link is disconnected.")
    }
    switch op {
    case "testLink" where testing:
      guard fm.fileExists(atPath: file("hum.wav").path), fm.fileExists(atPath: file("score.json").path)
      else { throw Issue("Missing shared audio or score.") }
      try write(Data(text.utf8), "proposal.json")
    case "linkStop": disconnect()
    case "linkLayer":
      // Accept only canonical stereo PCM produced by the local client. Never open a supplied path.
      guard text.utf8.count <= 7_200_000, let pcm = Data(base64Encoded: text),
        (44+4410*4...44+44100*30*4).contains(pcm.count), pcm.count % 4 == 0,
        pcm.starts(with: Data("RIFF".utf8)), pcm[8..<16] == Data("WAVEfmt ".utf8),
        pcm[16..<36] == Data([16,0,0,0,1,0,2,0,68,172,0,0,16,177,2,0,4,0,16,0]),
        pcm[36..<40] == Data("data".utf8),
        pcm.withUnsafeBytes({ $0.loadUnaligned(fromByteOffset: 4, as: UInt32.self) }) == pcm.count - 8,
        pcm.withUnsafeBytes({ $0.loadUnaligned(fromByteOffset: 40, as: UInt32.self) }) == pcm.count - 44
      else { throw Issue("Expected 0.1–30 seconds of stereo 44.1 kHz PCM16.") }
      let id = UUID().uuidString
      try pcm.write(to: asset(id), options: .withoutOverwriting)
      return ["asset":id, "name":"Studio Link"]
    case "linkAudio":
      guard text.utf8.count < 9_000_000, let audio = Data(base64Encoded: text),
        audio.starts(with: Data("RIFF".utf8)) else { throw Issue("Expected a short WAV.") }
      try write(audio, d["hum"] as? Bool == true ? "hum.wav" : "excerpt.wav")
    case "linkClear":
      for name in ["hum.wav","excerpt.wav"] where fm.fileExists(atPath:file(name).path) {
        guard unlink(file(name).path) == 0 else { throw Issue("Could not clear shared audio.") }
      }
    case "linkReceipt": try write(Data(text.utf8), "receipt.json")
    case "linkTick":
      if let score = d["score"] as? String, !score.isEmpty { try write(Data(score.utf8), "score.json") }
      if !text.isEmpty { try write(Data(text.utf8), "state.json") }
      let incoming = file("proposal.json")
      guard d["ready"] as? Bool == true, fm.fileExists(atPath:incoming.path) else { return "" }
      defer { _ = unlink(incoming.path) }
      let meta = try fm.attributesOfItem(atPath: incoming.path)
      guard meta[.type] as? FileAttributeType == .typeRegular,
        (meta[.size] as? NSNumber)?.intValue ?? Int.max <= 8000000 else {
        return "invalid proposal"
      }
      return try String(contentsOf:incoming,encoding:.utf8)
    default: throw Issue("Unknown Studio Link operation.")
    }
    return true
  }
}

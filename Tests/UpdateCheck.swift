import Foundation
import CryptoKit

// Build this small verifier separately from AppKit. The production app uses
// its existing process wrapper, the same tool paths and the same arguments.
struct Issue: Error {
  let reason: String
  init(_ reason: String) { self.reason = reason }
}
func run(_ path: String, _ arguments: [String], timeout: Double) throws -> String {
  let task = Process(), pipe = Pipe()
  task.executableURL = URL(fileURLWithPath: path)
  task.arguments = arguments
  task.standardOutput = pipe
  try task.run()
  let text = pipe.fileHandleForReading.readDataToEndOfFile()
  task.waitUntilExit()
  guard task.terminationStatus == 0 else { throw Issue("Verification failed") }
  return String(decoding: text, as: UTF8.self)
}

@main enum CheckUpdates {
  static func main() throws {
    let files = FileManager.default
    let dir = files.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try files.createDirectory(at: dir, withIntermediateDirectories: true)
    defer { try? files.removeItem(at: dir) }
    let bytes = Data("test archive".utf8)
    let digest = SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
    func info(_ version: String, _ size: Int = bytes.count, _ test: Bool = false) -> MacRelease {
      MacRelease(version:version, digest:digest, size:size, test:test)
    }
    let valid = info("v0.10.0")
    precondition(valid.newer(than:"0.9.0") && !valid.newer(than:"0.10.0"))
    precondition(!valid.newer(than:"1.0.0"))
    precondition(!info("v0.3.0-beta").valid && !info("v0.3.0\n").valid)
    precondition(!info("v0.4.0", 0).valid && !info("v0.4.0", 32_000_001).valid)
    precondition(!info("v0.4.0", 4, true).valid)
    precondition(valid.matches(bytes) && !valid.matches(Data("bad! archive".utf8)))
    precondition(UpdatePackage.safePaths("TEMPU.app/\nTEMPU.app/Contents/Info.plist\n"))
    precondition(!UpdatePackage.safePaths("TEMPU.app/../outside"))
    precondition(!UpdatePackage.safePaths("/Applications/other.app"))
    let installed = dir.appendingPathComponent("Applications/TEMPU.app")
    let work = dir.appendingPathComponent("staging")
    let update = UpdatePackage(installed:installed, folder:work)
    for (app, label) in [(installed,"old"), (update.candidate,"new")] {
      try files.createDirectory(at:app, withIntermediateDirectories:true)
      try Data(label.utf8).write(to:app.appendingPathComponent("test"))
    }
    precondition(UpdatePackage.destination(installed, home:dir))
    precondition(!UpdatePackage.destination(update.candidate, home:dir))
    func read(_ app: URL) -> String? { try? String(contentsOf:app.appendingPathComponent("test"), encoding:.utf8) }
    try update.exchange()
    precondition(read(installed) == "new" && read(update.candidate) == "old")
    try update.exchange()
    precondition(read(installed) == "old" && read(update.candidate) == "new")
    let missing = UpdatePackage(installed:installed, folder:dir.appendingPathComponent("missing"))
    do { try missing.exchange(); fatalError("Replaced from missing directory") } catch {}
    precondition(read(installed) == "old")
    if CommandLine.arguments.count == 3 {
      // Optional local smoke test against an existing, signed distribution ZIP.
      let zip = URL(fileURLWithPath:CommandLine.arguments[1])
      let data = try Data(contentsOf: zip)
      let hash = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
      let info = MacRelease(version: CommandLine.arguments[2], digest: hash, size: data.count, test: false)
      let staged = try UpdatePackage.stage(data, release: info, at: installed, current: "0.0.0", home: dir)
      defer { try? files.removeItem(at: staged.folder) }
      do {
        try UpdatePackage.verifyApp(staged.candidate, version: "v999.0.0")
        fatalError("Accepted wrong version")
      } catch {}
      try staged.exchange()
      try UpdatePackage.verifyApp(installed, version: info.version)
      try staged.exchange()
      precondition(read(installed) == "old")
      print("Signed package and version verified")
    }
    print("Update validation, replacement and rollback passed")
  }
}

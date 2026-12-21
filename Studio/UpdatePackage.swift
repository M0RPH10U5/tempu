import Foundation
import CryptoKit

struct MacRelease: Decodable {
  let version: String
  let digest: String
  let size: Int
  let test: Bool?

  // "available" controls *sales*. Existing customers can still download if
  // sales are paused. A signed release must have a full, valid manifest.
  var valid: Bool {
    test != true && (1...32_000_000).contains(size) &&
      version.wholeMatch(of: #/v[0-9]{1,6}\.[0-9]{1,6}\.[0-9]{1,6}/#) != nil &&
      digest.wholeMatch(of: #/[0-9a-f]{64}/#) != nil
  }
  func newer(than installed: String) -> Bool {
    valid && version.compare("v" + installed, options: .numeric) == .orderedDescending
  }
  func matches(_ data: Data) -> Bool {
    valid && data.count == size &&
      SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined() == digest
  }
}

// Exchange whole bundles on the same volume. There is never a moment when
// the installed path is missing, and the old app remains available to undo it.
struct UpdatePackage {
  let installed: URL
  let folder: URL
  var candidate: URL { folder.appendingPathComponent("TEMPU.app") }

  static func destination(_ app: URL, home: URL = FileManager.default.homeDirectoryForCurrentUser) -> Bool {
    let parent = app.deletingLastPathComponent().standardizedFileURL.path
    return app.lastPathComponent == "TEMPU.app" &&
      ["/Applications", home.appendingPathComponent("Applications").path].contains(parent) &&
      app.resolvingSymlinksInPath().path == app.standardizedFileURL.path
  }

  static func stage(_ archive: Data, release: MacRelease, at app: URL, current: String,
                    home: URL = FileManager.default.homeDirectoryForCurrentUser) throws -> Self {
    let files = FileManager.default
    guard destination(app, home: home), files.isWritableFile(atPath: app.deletingLastPathComponent().path) else {
      throw Issue("Move TEMPU to a writable Applications folder or use the manual download.")
    }
    guard release.newer(than: current), release.matches(archive) else {
      throw Issue("The download did not match the newer signed release. Check again.")
    }
    let dir = try files.url(for: .itemReplacementDirectory, in: .userDomainMask,
                             appropriateFor: app, create: true).resolvingSymlinksInPath()
    let package = Self(installed: app, folder: dir)
    do {
      let zip = dir.appendingPathComponent("TEMPU.zip")
      try archive.write(to: zip, options: .withoutOverwriting)
      let names = try run("/usr/bin/unzip", ["-Z1", zip.path], timeout: 15)
      guard safePaths(names) else { throw Issue("Unexpected update layout.") }
      _ = try run("/usr/bin/ditto", ["-x", "-k", zip.path, dir.path], timeout: 45)
      try verifyApp(package.candidate, version: release.version)
      return package
    } catch {
      try? files.removeItem(at: dir)
      throw Issue("The update couldn’t be verified. Your current app is unchanged. Try the manual download.")
    }
  }

  static func safePaths(_ names: String) -> Bool {
    !names.isEmpty && names.split(separator: "\n").allSatisfy {
      ($0.hasPrefix("TEMPU.app/") || $0.hasPrefix("__MACOSX/TEMPU.app/")) &&
      !$0.split(separator: "/").contains("..") && !$0.contains("\\")
    }
  }

  static func verifyApp(_ app: URL, version: String) throws {
    let rule = #"anchor apple generic and identifier "ai.tempu.studio" and certificate leaf[subject.OU] = "8SVWSV2GB3" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists"#
    guard app.resolvingSymlinksInPath().path == app.standardizedFileURL.path else {
      throw Issue("Invalid update path.")
    }
    _ = try run("/usr/bin/codesign", ["--verify", "--strict", "--deep", "-R=" + rule, app.path], timeout: 30)
    _ = try run("/usr/sbin/spctl", ["--assess", "--type", "execute", app.path], timeout: 45)
    let data = try Data(contentsOf: app.appendingPathComponent("Contents/Info.plist"))
    guard let info = try PropertyListSerialization.propertyList(from: data, format: nil) as? [String:Any],
          info["CFBundleIdentifier"] as? String == "ai.tempu.studio",
          info["CFBundleExecutable"] as? String == "TEMPU",
          info["CFBundleShortVersionString"] as? String == String(version.dropFirst()),
          info["TEMPUOfficialDistribution"] as? Bool == true else {
      throw Issue("Unexpected edition or version.")
    }
  }

  func exchange() throws {
    guard renamex_np(candidate.path, installed.path, UInt32(RENAME_SWAP)) == 0 else {
      throw Issue("Couldn’t replace TEMPU. Check Applications permissions or use the manual download.")
    }
  }
}

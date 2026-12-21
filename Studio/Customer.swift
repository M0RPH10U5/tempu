import AppKit
import Security

// No cookies or credentials shared with a browser. Never redirect a bearer
// token, sign-in code or private feedback to another URL.
private final class DirectOnly: NSObject, URLSessionTaskDelegate {
  func urlSession(_ session: URLSession, task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
    completionHandler: @escaping (URLRequest?) -> Void) { completionHandler(nil) }
}

enum Customer {
  static let root = URL(string: "https://www.tempu.app/")!
  private static let session: URLSession = {
    let c = URLSessionConfiguration.ephemeral
    c.timeoutIntervalForRequest = 30
    c.timeoutIntervalForResource = 90
    c.httpCookieStorage = nil
    c.urlCache = nil
    c.urlCredentialStorage = nil
    return URLSession(configuration: c, delegate: DirectOnly(), delegateQueue: nil)
  }()
  private static let query: Dict = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: "ai.tempu.studio.updates",
    kSecAttrAccount as String: "Signed Mac downloads"
  ]
  static var connected: Bool {
    official && SecItemCopyMatching(query as CFDictionary, nil) == errSecSuccess
  }
  private static func credential() throws -> String {
    var q = query
    q[kSecReturnData as String] = true
    var value: CFTypeRef?
    guard SecItemCopyMatching(q as CFDictionary, &value) == errSecSuccess,
          let data = value as? Data, let token = String(data: data, encoding: .utf8),
          token.wholeMatch(of: #/[0-9a-f]{64}/#) != nil else {
      throw Issue("Connect your purchase in Settings → Updates.")
    }
    return token
  }
  private static func store(_ token: String) throws {
    guard token.wholeMatch(of: #/[0-9a-f]{64}/#) != nil else { throw Issue("Invalid purchase response.") }
    let attributes: Dict = [
      kSecValueData as String: Data(token.utf8),
      kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    ]
    let add = query.merging(attributes) { _, new in new }
    let result = SecItemAdd(add as CFDictionary, nil)
    if result == errSecSuccess { return }
    if result == errSecDuplicateItem &&
      SecItemUpdate(query as CFDictionary, attributes as CFDictionary) == errSecSuccess { return }
    throw Issue("Couldn’t save access to Keychain. Unlock your Mac and try again.")
  }

  private static func fetch(_ request: URLRequest, limit: Int = 32_768) async throws -> Data {
    let (stream, response) = try await session.bytes(for: request)
    guard let http = response as? HTTPURLResponse, http.url == request.url,
          http.expectedContentLength <= limit else { throw Issue("Unexpected server response.") }
    var data = Data()
    for try await byte in stream {
      guard data.count < limit else { throw Issue("Unexpected response size.") }
      data.append(byte)
    }
    guard http.statusCode == 200 else {
      let details = try? JSONDecoder().decode([String:String].self, from: data)
      throw Issue(details?["error"] ?? "Couldn’t reach TEMPU. Please try again.")
    }
    return data
  }
  private static func post(_ path: String, _ body: [String:String], token: String? = nil,
                           limit: Int = 32768) async throws -> Data {
    var request = URLRequest(url: root.appendingPathComponent("api/" + path, isDirectory: true))
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField:"Content-Type")
    request.setValue("mac", forHTTPHeaderField:"X-TEMPU-Client")
    if let token { request.setValue("Bearer " + token, forHTTPHeaderField:"Authorization") }
    request.httpBody = try JSONEncoder().encode(body)
    return try await fetch(request, limit: limit)
  }
  static func release() async throws -> MacRelease {
    guard official else { throw Issue("Source builds use the MIT repository.") }
    let request = URLRequest(url: root.appendingPathComponent("api/release", isDirectory:true))
    let data = try await fetch(request)
    guard let info = try? JSONDecoder().decode(MacRelease.self, from: data), info.valid else {
      throw Issue("Signed downloads are currently unavailable.")
    }
    return info
  }
  static func request(_ op: String, _ payload: [String:String]) async throws -> Any {
    guard !testing, !reviewBuild else { throw Issue("Unavailable in this build.") }
    let decode = JSONDecoder()
    if op == "feedback" {
      let os = ProcessInfo.processInfo.operatingSystemVersion
      var form = payload.filter { ["kind","message","email"].contains($0.key) }
      if payload["includeVersion"] == "yes" {
        form["version"] = appVersion
        form["macOS"] = "\(os.majorVersion).\(os.minorVersion).\(os.patchVersion)"
      }
      let result = try await post("feedback", form)
      guard try decode.decode([String:Bool].self, from:result)["sent"] == true else {
        throw Issue("Couldn’t confirm delivery. Please email e@ethanplus.ai.")
      }
      return true
    }
    guard official else { throw Issue("Signed updates require the official Mac edition.") }
    switch op {
    case "release":
      let current = try await release()
      return current.newer(than: appVersion) ? current.version : "current"
    case "requestCode", "connectMac":
      let linking = op == "connectMac"
      let response = try await post("mac", ["action": linking ? "connect" : "send",
        "email":payload["email"] ?? "", "code":payload["code"] ?? ""])
      if linking {
        let value = try decode.decode([String:String].self, from: response)
        try store(value["token"] ?? "")
      } else if try decode.decode([String:Bool].self, from:response)["sent"] != true {
        throw Issue("Couldn’t send a code.")
      }
    case "disconnectMac":
      let response = try await post("mac", ["action":"disconnect"], token:credential())
      guard try decode.decode([String:Bool].self, from:response)["disconnected"] == true else {
        throw Issue("Couldn’t disconnect this Mac.")
      }
      let result = SecItemDelete(query as CFDictionary)
      guard result == errSecSuccess || result == errSecItemNotFound else {
        throw Issue("Access disconnected. Keychain could not remove the saved entry.")
      }
    default: throw Issue("Unknown request.")
    }
    return true
  }

  static func prepare(_ version: String) async throws -> UpdatePackage {
    let manifest = try await release()
    guard manifest.version == version, manifest.newer(than: appVersion) else {
      throw Issue("This version is no longer current. Check for updates again.")
    }
    let response = try await post("mac", ["action":"download","version":version,"digest":manifest.digest],
                                  token:credential(), limit:max(manifest.size, 32768))
    let data: Data
    if response.starts(with: [0x50,0x4b]) { data = response }
    else {
      let result = try JSONDecoder().decode([String:String].self, from: response)
      guard result["version"] == version, result["digest"] == manifest.digest,
            let url = URL(string: result["url"] ?? ""), url.scheme == "https",
            url.host == "release-assets.githubusercontent.com", url.user == nil, url.password == nil,
            url.port == nil else { throw Issue("Unable to verify the download location.") }
      // A short-lived GitHub URL carries its own authorization. No TEMPU token here.
      data = try await fetch(URLRequest(url:url), limit:manifest.size)
    }
    return try UpdatePackage.stage(data, release:manifest, at:Bundle.main.bundleURL, current:appVersion)
  }
}

extension Host {
  @MainActor private func confirmSaved() async throws -> Bool {
    try await withCheckedThrowingContinuation { continuation in
      web.callAsyncJavaScript("return await window.readyToRestart?.()", arguments: [:],
        in: nil, in: .page) { result in
          continuation.resume(with: result.map { $0 as? Bool == true })
        }
    }
  }

  // The web view only receives success or an actionable message. Neither the
  // download grant nor the long-lived Keychain item enters JavaScript.
  @MainActor func customerAction(_ op: String, payload: [String:String],
                               reply: @escaping (Any?, String?) -> Void) {
    guard !installingUpdate else { reply(nil, "An update is in progress."); return }
    if op == "installUpdate" { installingUpdate = true }
    Task { @MainActor in
      do {
        guard op == "installUpdate" else {
          let result = try await Customer.request(op, payload)
          reply(result, nil)
          return
        }
        let package = try await Customer.prepare(payload["version"] ?? "")
        var keepBackup = false
        defer { if !keepBackup { try? fm.removeItem(at: package.folder) } }
        // No restart if a second app is using the bundle or the editor was
        // reloaded during verification. Save one last snapshot before swapping.
        guard !mic.saving, mic.take?.armed != true,
              NSRunningApplication.runningApplications(withBundleIdentifier: "ai.tempu.studio").count == 1,
              try await confirmSaved() else {
          throw Issue("Finish recording and close other TEMPU windows before updating.")
        }
        try package.exchange()
        keepBackup = true
        let config = NSWorkspace.OpenConfiguration()
        config.createsNewApplicationInstance = true
        if practice { config.arguments = ["--practice"] }
        if songwriting { config.arguments = ["--songwriting"] }
        do {
          let app = try await NSWorkspace.shared.openApplication(at: package.installed, configuration: config)
          guard app.processIdentifier != ProcessInfo.processInfo.processIdentifier, !app.isTerminated else {
            throw Issue("Couldn’t restart TEMPU.")
          }
        } catch {
          do { try package.exchange() }
          catch { throw Issue("Couldn’t restart. The previous copy is at " + package.candidate.path) }
          keepBackup = false
          throw Issue("Couldn’t restart TEMPU. Your previous version has been restored.")
        }
        keepBackup = false
        reply(true, nil)
        installingUpdate = false
        NSApp.terminate(nil)
      } catch {
        if op == "installUpdate" { installingUpdate = false }
        // Network exceptions can include a temporary private URL.
        reply(nil, (error as? Issue)?.errorDescription ??
              "Couldn’t reach TEMPU. Check your connection, then try again.")
      }
    }
  }
}

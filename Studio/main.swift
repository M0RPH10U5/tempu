import AVFoundation
import Cocoa
import UniformTypeIdentifiers
import WebKit

let rendering = CommandLine.arguments.count == 4 && CommandLine.arguments[1] == "--render"
let testing = CommandLine.arguments.contains("--check") || rendering
let practice = CommandLine.arguments.contains("--practice")
let songwriting = CommandLine.arguments.contains("--songwriting") && !testing && !practice
let autosave = support.appendingPathComponent(
  songwriting ? "Songwriting.json" : (practice ? "Practice.json" : "Session.json"))
let queue = DispatchQueue(label: "Studio.Files")
final class Host: NSObject, NSApplicationDelegate, WKScriptMessageHandlerWithReply,
  NSWindowDelegate, WKNavigationDelegate
{
  var stemDestination: (String, URL)?
  let studioLink = StudioLink()
  let performance = PerformanceInput()
  lazy var mic = MicController()
  var window: NSWindow!
  var web: WKWebView!
  var installingUpdate = false
  private var routeTimer: Timer?
  private var lastRecovery: TimeInterval?
  func applicationDidFinishLaunching(_ note: Notification) {
    do {
      if testing || reviewBuild {
        try fm.createDirectory(at: support, withIntermediateDirectories: true)
        if testing && !rendering { try checkLibraryUpgrade(in: support) }
      } else {
        try prepareLibrary(at: support, from: legacyLibrary)
      }
    } catch {
      NSApp.presentError(error)
      NSApp.terminate(nil)
      return
    }
    NSApp.appearance = NSAppearance(named: .darkAqua)
    let menu = NSMenu()
    func section(_ title: String, _ items: [(String, String, String)]) {
      let sub = NSMenu(title: title)
      menu.addItem(withTitle: title, action: nil, keyEquivalent: "").submenu = sub
      for (label, action, key) in items {
        sub.addItem(withTitle: label, action: NSSelectorFromString(action), keyEquivalent: key)
      }
    }
    section(
      "TEMPU",
      [
        ("About TEMPU", "orderFrontStandardAboutPanel:", ""),
        ("Hide TEMPU", "hide:", "h"), ("Quit TEMPU", "terminate:", "q"),
      ])
    section(
      "File",
      [
        ("New Session", "newSession:", "n"), ("Open…", "openProject:", "o"),
        ("Save As…", "saveProject:", "s"), ("Import Audio…", "importFile:", "i"),
        ("Export…", "bounce:", "e"), ("Close", "performClose:", "w"),
      ])
    section(
      "Edit",
      [
        ("Undo", "back:", "z"), ("Redo", "forward:", "Z"), ("Cut", "cutRegions:", "x"),
        ("Copy", "copyRegions:", "c"), ("Paste", "pasteRegions:", "v"),
        ("Select All", "selectRegions:", "a"),
        ("Split at Playhead", "splitRegions:", "t"), ("Repeat Regions", "duplicateRegions:", "d"),
      ])
    section(
      "View",
      [
        ("Toggle Chat", "toggleChat:", "j"), ("Minimize", "performMiniaturize:", "m"),
        ("Full Screen", "toggleFullScreen:", "f"),
      ])
    studioMenus(menu)
    NSApp.mainMenu = menu
    if testing {
      let labels = menu.items.compactMap { $0.submenu?.title }
      precondition(
        labels == ["TEMPU", "File", "Edit", "View", "Track", "Playback", "Studio", "Help"],
        "Unexpected menus: " + labels.joined(separator: ", "))
      precondition(menu.items.first?.submenu?.item(withTitle: "Settings…")?.keyEquivalent == ",")
    }
    let config = WKWebViewConfiguration()
    config.mediaTypesRequiringUserActionForPlayback = []
    config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "tempu")
    // Background playback also depends on the rolling clip scheduler.
    if #available(macOS 14.0, *) {
      config.preferences.inactiveSchedulingPolicy = .none
    }
    if reviewBuild {
      config.websiteDataStore = WKWebsiteDataStore(forIdentifier: UUID(uuidString: "BBD86DF2-3167-4EE7-9B1D-FB04E29174F3")!)
      config.userContentController.addUserScript(WKUserScript(source:"window.reviewBuild=true", injectionTime:.atDocumentStart, forMainFrameOnly:true))
    }
    if songwriting {
      config.userContentController.addUserScript(
        WKUserScript(
          source: "window.songwriting=true", injectionTime: .atDocumentStart,
          forMainFrameOnly: true))
    }
    if testing {
      config.websiteDataStore = .nonPersistent()
      config.userContentController.addUserScript(
        WKUserScript(
          source: "window.rendering=" + (rendering ? "true" : "false")
            + ";window.checking=true;window.samplerShot="
            + (CommandLine.arguments.contains("--sampler-shot") ? "true" : "false")
            + ";window.voiceAgents="
            + (CommandLine.arguments.contains("--voice-agents") ? "true" : "false")
            + ";window.localRhythm="
            + (CommandLine.arguments.contains("--local-rhythm") ? "true" : "false")
            + ";window.integration="
            + (CommandLine.arguments.contains("--integration") ? "true" : "false"),
          injectionTime: .atDocumentStart, forMainFrameOnly: true))
    }
    web = WKWebView(frame: .zero, configuration: config)
    web.navigationDelegate = self
    web.underPageBackgroundColor = .black
    let screen = NSScreen.main?.visibleFrame.size ?? NSSize(width: 1400, height: 880)
    let size =
      CommandLine.arguments.contains("--compact")
      ? NSSize(width: 1000, height: 635)
      : NSSize(width: min(1460, screen.width - 24), height: min(900, screen.height - 28))
    window = TimelineWindow(
      contentRect: NSRect(origin: .zero, size: size),
      styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false
    )
    window.title =
      reviewBuild ? "TEMPU · Model Review" : songwriting
      ? "TEMPU · Songwriting" : practice ? "TEMPU · Practice" : "TEMPU"
    window.titlebarAppearsTransparent = true
    window.isReleasedWhenClosed = false
    window.backgroundColor = NSColor(srgbRed: 0.055, green: 0.059, blue: 0.071, alpha: 1)
    window.delegate = self
    window.contentView = web
    window.minSize = NSSize(width: 980, height: 630)
    window.center()
    if !testing && !practice && !songwriting { window.setFrameAutosaveName("TEMPUMain") }
    if !rendering {
      window.makeKeyAndOrderFront(nil)
      NSApp.activate(ignoringOtherApps: true)
    }
    loadStudio()
    if testing { DispatchQueue.main.asyncAfter(deadline: .now() + 420) { exit(2) } }
  }
  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    guard !testing else { return }
    routeTimer?.invalidate()
    var last: OutputRoute?
    // Poll outside the audio callback. Require two matching reads so a route
    // negotiation with transient formats only causes one reconnect.
    var candidate = OutputRoute.current()
    let timer = Timer(timeInterval: 0.5, repeats: true) { [weak self] _ in
      let current = OutputRoute.current()
      defer { candidate = current }
      guard let r = current, candidate == r, last != r else { return }
      last = r
      self?.web.evaluateJavaScript(
        "window.outputRouteChanged?.(\(r.device),\(r.rate),\(r.channels),\(r.bluetooth))")
    }
    timer.tolerance = 0.1
    routeTimer = timer
    RunLoop.main.add(timer, forMode: .common)
    timer.fire()
  }
  private func loadStudio() {
    let root = Bundle.main.resourceURL!.appendingPathComponent("Web")
    web.loadFileURL(root.appendingPathComponent("index.html"), allowingReadAccessTo: root)
  }
  func windowShouldClose(_ sender: NSWindow) -> Bool {
    if installingUpdate { NSSound.beep(); return false }
    guard mic.saving || mic.take?.armed == true else { return true }
    web.evaluateJavaScript("toast('Finish saving your recording before closing TEMPU.')")
    NSSound.beep()
    return false
  }
  func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
    guard let window else { return .terminateNow }
    return windowShouldClose(window) ? .terminateNow : .terminateCancel
  }
  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    queue.sync { studioLink.disconnect() }
    performance.stop()
    if mic.take?.armed == true { mic.handle("micEnd",[:]) { _,_ in } }
    else { mic.reset() }
    if testing { exit(2) }
    // WebKit can discard the entire page under memory pressure. Boot through
    // the normal autosave path, but never loop on a session that cannot load.
    let now = ProcessInfo.processInfo.systemUptime
    if let previous = lastRecovery, now - previous < 60 {
      let alert = NSAlert()
      alert.messageText = "TEMPU could not keep the studio open"
      alert.informativeText = "The interface stopped twice. Try freeing memory before reloading the last autosave. Unsaved edits may be missing."
      alert.addButton(withTitle: "Reload")
      alert.addButton(withTitle: "Quit")
      alert.beginSheetModal(for: window) { [weak self] response in
        if response == .alertFirstButtonReturn {
          self?.lastRecovery = ProcessInfo.processInfo.systemUptime
          self?.loadStudio()
        } else { NSApp.terminate(nil) }
      }
      return
    }
    lastRecovery = now
    loadStudio()
  }
  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
  func applicationWillTerminate(_ n: Notification) { performance.stop(); mic.reset();queue.sync { studioLink.disconnect() } }
  func webView(
    _ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    decisionHandler(
      action.request.url?.isFileURL == true && action.request.url?.lastPathComponent == "index.html"
        && action.targetFrame?.isMainFrame == true ? .allow : .cancel)
  }
  func js(_ code: String) {
    web.evaluateJavaScript("if(!document.querySelector('dialog[open]')){" + code + "}")
  }
  func routeEdit(_ command: String) {
    web.evaluateJavaScript(
      "document.activeElement.matches('input,textarea') || document.querySelector('dialog').open || Boolean(window.getSelection()?.toString())"
    ) { result, _ in
      if result as? Bool == true {
        NSApp.sendAction(NSSelectorFromString(command + ":"), to: nil, from: self)
      } else {
        self.js("editCommand('" + command + "')")
      }
    }
  }
  @objc func copyRegions(_ s: Any) { routeEdit("copy") }
  @objc func cutRegions(_ s: Any) { routeEdit("cut") }
  @objc func pasteRegions(_ s: Any) { routeEdit("paste") }
  @objc func selectRegions(_ s: Any) { routeEdit("selectAll") }
  @objc func splitRegions(_ s: Any) { js("editCommand('split')") }
  @objc func duplicateRegions(_ s: Any) { js("editCommand('repeat')") }
  @objc func newSession(_ s: Any) { js("fresh()") }
  @objc func openProject(_ s: Any) { js("openSong()") }
  @objc func saveProject(_ s: Any) { js("saveSong()") }
  @objc func importFile(_ s: Any) { js("addAudio()") }
  @objc func bounce(_ s: Any) { js("exportStudio()") }
  @objc func back(_ s: Any) { js("historyStep(false)") }
  @objc func forward(_ s: Any) { js("historyStep(true)") }
  @objc func toggleChat(_ s: Any) { js("toggleChat()") }
  func userContentController(
    _ controller: WKUserContentController, didReceive message: WKScriptMessage,
    replyHandler reply: @escaping (Any?, String?) -> Void
  ) {
    guard message.frameInfo.isMainFrame, let d = message.body as? Dict, let op = d["op"] as? String
    else {
      reply(nil, "Invalid request")
      return
    }
    let value = d["value"] as? String ?? ""
    if op == "midiOpen" {
      performance.deliver = { [weak self] kind, payload in
        self?.web.callAsyncJavaScript(
          "window.performanceInput?.(kind, payload)", arguments: ["kind":kind, "payload":payload],
          in: nil, in: .page, completionHandler: nil)
      }
      do { reply(try performance.start(), nil) }
      catch { reply(nil, error.localizedDescription) }
      return
    }
    if op == "midiClose" {
      performance.stop()
      reply(true, nil)
      return
    }
    if op.hasPrefix("mic") {
      mic.handle(op,d,reply)
      return
    }
    if op == "masterWav" {
      let panel = NSSavePanel()
      panel.allowedContentTypes = [.wav]
      panel.nameFieldStringValue = safeTitle(d["name"] as? String ?? "Master") + ".wav"
      guard panel.runModal() == .OK, let output = panel.url else {
        reply(false, nil)
        return
      }
      queue.async {
        do {
          let origin = try asset(value).appendingPathExtension("master")
          try Data(contentsOf: origin).write(to: output, options: .atomic)
          DispatchQueue.main.async { reply(true, nil) }
        } catch { DispatchQueue.main.async { reply(nil, error.localizedDescription) } }
      }
      return
    }
    if op == "connectLyria" {
      do { reply(try connectLyria(), nil) } catch { reply(nil, error.localizedDescription) }
      return
    }
    if op == "lyria" {
      generateLyria(
        d["info"] as? Dict ?? [:], reference: d["audio"] as? String,
        previous: d["previous"] as? String, reply: reply)
      return
    }
    if op == "officialBuild" {
      reply(Customer.official, nil)
      return
    }
    if op == "version" {
      reply(appVersion, nil)
      return
    }
    if op == "macConnected" {
      reply(Customer.connected, nil)
      return
    }
    if ["release", "feedback", "requestCode", "connectMac", "disconnectMac", "installUpdate"].contains(op) {
      customerAction(op, payload: d["payload"] as? [String:String] ?? [:], reply: reply)
      return
    }
    if op == "login" {
      guard ["codex", "claude"].contains(value),
        let url = Bundle.main.url(
          forResource: value == "codex" ? "Connect Codex" : "Connect Claude",
          withExtension: "command")
      else {
        reply(nil, "Login unavailable")
        return
      }
      reply(NSWorkspace.shared.open(url), nil)
      return
    }
    if op == "previous" {
      queue.async {
        let prior = support.appendingPathComponent(
          autosave.deletingPathExtension().lastPathComponent + "Previous.json")
        let content = (try? String(contentsOf: prior, encoding: .utf8)) ?? ""
        DispatchQueue.main.async { reply(content, nil) }
      }
      return
    }
    if op == "citation" {
      guard let link = URL(string: value), link.scheme == "https", link.host != nil,
        link.user == nil, link.password == nil
      else {
        reply(nil, "Invalid citation")
        return
      }
      reply(NSWorkspace.shared.open(link), nil)
      return
    }
    if op == "references" {
      let panel = NSOpenPanel()
      panel.allowedContentTypes = [.audio]
      panel.allowsMultipleSelection = true
      guard panel.runModal() == .OK else {
        reply(false, nil)
        return
      }
      let urls = panel.urls
      guard urls.count <= 4 else {
        reply(nil, "Choose up to four references together.")
        return
      }
      queue.async {
        do {
          let refs = try urls.map { try importAudio($0) }
          DispatchQueue.main.async { reply(refs, nil) }
        } catch { DispatchQueue.main.async { reply(nil, error.localizedDescription) } }
      }
      return
    }
    var target: URL?
    if testing && op == "stemFolder" {
      stemDestination = ("test", support)
      reply("test", nil)
      return
    }
    if op == "stemFolder" {
      let panel = NSOpenPanel()
      panel.canChooseFiles = false
      panel.canChooseDirectories = true
      panel.canCreateDirectories = true
      panel.prompt = "Export stems here"
      guard panel.runModal() == .OK, let parent = panel.url else {
        reply(false, nil)
        return
      }
      let token = UUID().uuidString
      let folder = parent.appendingPathComponent(
        safeTitle(value) + " · Stems " + String(token.prefix(5)))
      do {
        try fm.createDirectory(at: folder, withIntermediateDirectories: false)
        stemDestination = (token, folder)
        reply(token, nil)
      } catch { reply(nil, error.localizedDescription) }
      return
    }
    if op == "stemFile" {
      guard let (id, folder) = stemDestination, id == d["token"] as? String else {
        reply(nil, "Choose a destination first.")
        return
      }
      target = folder.appendingPathComponent(safeTitle(d["name"] as? String ?? "Stem") + ".wav")
    }
    if testing && (op == "export" || op == "midi") {
      target = support.appendingPathComponent("bounce." + (op == "midi" ? "mid" : "wav"))
    } else if op == "save" || op == "export" || op == "midi" {
      let panel = NSSavePanel()
      panel.nameFieldStringValue =
        safeTitle(d["name"] as? String ?? "Mix")
        + (op == "save" ? ".tempu" : op == "midi" ? ".mid" : ".wav")
      guard panel.runModal() == .OK else {
        reply(false, nil)
        return
      }
      target = panel.url
    }
    if op == "open" || op == "import" {
      let panel = NSOpenPanel()
      panel.allowedContentTypes =
        op == "open" ? ["tempu", "relay"].compactMap { UTType(filenameExtension: $0) } : [.audio]
      guard panel.runModal() == .OK else {
        reply(false, nil)
        return
      }
      target = panel.url
    }
    if testing && op == "shot" {
      let name =
        [
          "crate", "editor", "export", "sound", "sampler", "welcome", "settings", "project",
          "mixer", "create", "vocals", "modelPicker", "activity", "sessions",
        ].contains(value) ? value : "studio"
      web.takeSnapshot(with: nil) { img, err in
        if let data = img?.tiffRepresentation,
          let png = NSBitmapImageRep(data: data)?.representation(using: .png, properties: [:])
        {
          do {
            try png.write(
              to: URL(fileURLWithPath: fm.currentDirectoryPath).appendingPathComponent(
                "docs/" + name + ".png"))
            reply(true, nil)
          } catch { reply(nil, error.localizedDescription) }
        } else {
          reply(nil, "Snapshot failed")
        }
      }
      return
    }
    if testing && op == "finish" {
      try? fm.removeItem(at: support)
      print(value)
      exit(value.hasPrefix("PASS") ? 0 : 1)
    }
    let dest = target
    let worker: DispatchQueue =
      op == "musicAnalysis" ? tasteQueue : ["agent", "research", "claudeModels", "split", "loops", "listenMix"].contains(op) ? .global(qos: .userInitiated) : queue
    worker.async {
      do {
        let result: Any
        switch op {
        case "linkLayer", "testLink", "linkStart", "linkStop", "linkTick", "linkAudio", "linkReceipt", "linkClear":
          result = try self.studioLink.handle(op, value, d)
        case "crate": result = try loadCrate()
        case "crateUpdate":
          try putCrate(d["record"] as? Dict ?? [:])
          result = true
        case "localRecord":
          guard let bytes = Data(base64Encoded: value) else { throw Issue("Invalid recording.") }
          result = try storeRecording(bytes, meta: d["info"] as? Dict ?? [:])
        case "lyriaStatus":
          result = ["configured": lyriaConfigured(), "usage": try usage()] as Dict
        case "lyriaCap":
          guard let cap = Int(value) else { throw Issue("Choose a whole number.") }
          try changeUsage(cap: cap)
          result = try usage()
        case "lastTake": result = try lastTake()
        case "testVoice" where testing: result = try syntheticTake()
        case "checkLyria" where testing: result = try checkLyria(Data(contentsOf: asset(value)))
        case "inspectExports" where testing:
          let files = try fm.contentsOfDirectory(at: support, includingPropertiesForKeys: nil)
          let waves = files.filter { $0.pathExtension == "wav" }
          let readable = try waves.map { try AVAudioFile(forReading: $0) }
          result = [
            "files": waves.count, "midi": files.contains { $0.pathExtension == "mid" },
            "lengths": readable.map { Int($0.length) },
            "rates": readable.map { $0.processingFormat.sampleRate },
          ]
        case "inputProject" where rendering:
          result = try unpack(URL(fileURLWithPath: CommandLine.arguments[2]))
        case "outputMix" where rendering:
          let path = URL(fileURLWithPath: CommandLine.arguments[3])
          guard path.pathExtension.lowercased() == "wav", let bytes = Data(base64Encoded: value),
            bytes.starts(with: Data("RIFF".utf8))
          else { throw Issue("Expected WAV output") }
          try bytes.write(to: path, options: .withoutOverwriting)
          result = true
        case "roundtrip" where testing:
          let file = temp.appendingPathComponent(UUID().uuidString + ".tempu")
          defer { try? fm.removeItem(at: file) }
          try archive(value, to: file)
          result = try unpack(file)
        case "restore":
          result = testing ? "" : (try? String(contentsOf: autosave, encoding: .utf8)) ?? ""
        case "autosave":
          if !testing {
            if let previous = d["previous"] as? String {
              try previous.write(
                to: support.appendingPathComponent(
                  autosave.deletingPathExtension().lastPathComponent + "Previous.json"),
                atomically: true, encoding: .utf8)
            }
            try value.write(to: autosave, atomically: true, encoding: .utf8)
          }
          result = true
        case "auth":
          let cli = binary(value)
          guard ["codex", "claude"].contains(value), let cli else { throw Issue("CLI unavailable") }
          _ = try run(
            cli, value == "codex" ? ["login", "status"] : ["auth", "status"], timeout: 12)
          result = true
        case "musicAnalysis": result = try musicAnalysis(value,d["part"] as? String)
        case "tasteRead", "tasteVote", "tasteReset": result = try tasteHistory(op,value)
        case "listenMix": result = try listenToMix(value, musical: d["musical"] as? Bool == true)
        case "status":
          let local = LocalAI.ready()
          result = [
            "local": local, "localAuth": local,
            "codex": binary("codex") != nil, "claude": binary("claude") != nil,
            "listener": listenerPython() != nil, "musicModels": modelsReady,
            "split": fm.isExecutableFile(atPath: separatorPython),
          ]
        case "agent", "research":
          result = try AgentHistory.call(d,prompt:value,research:op == "research")
        case "checkActivity" where testing: try checkAgentActivity(); result = true
        case "modelList": result = ["codex":ModelCatalog.models(), "claude":ClaudeCatalog.models]
        case "claudeModels": result = ClaudeCatalog.refresh()
        case "agentHistory": result = try AgentHistory.records()
        case "clearAgentHistory": try AgentHistory.clear(); result = true
        case "instrument": result = try instrument(d)
        case "loops": result = loops()
        case "loopInfo":
          guard let paths = d["paths"] as? [String], paths.count <= 96 else {
            throw Issue("Check the loop shortlist.")
          }
          result = paths.map(loopInfo)
        case "arrangedLoop": result = try arrangedLoop(value, bpm: d["bpm"] as? Double ?? 0)
        case "loop": result = try apple(value)
        case "import": result = try importAudio(dest!)
        case "vocalRender": result=try vocalRender(value,d)
        case "read": result = try Data(contentsOf: asset(value)).base64EncodedString()
        case "split": result = try split(value)
        case "save":
          try archive(value, to: dest!)
          result = true
        case "open": result = try unpack(dest!)
        case "midi", "export", "stemFile":
          guard let bytes = Data(base64Encoded: value),
            bytes.starts(with: Data((op == "midi" ? "MThd" : "RIFF").utf8))
          else { throw Issue("Invalid export") }
          try bytes.write(to: dest!, options: op == "stemFile" ? .withoutOverwriting : .atomic)
          result = true
        default: throw Issue("Unsupported action")
        }
        DispatchQueue.main.async { reply(result, nil) }
      } catch { DispatchQueue.main.async { reply(nil, error.localizedDescription) } }
    }
  }
}
if testing || practice || songwriting {
  UserDefaults.standard.setVolatileDomain(
    ["ApplePersistenceIgnoreState": true, "NSQuitAlwaysKeepsWindows": false],
    forName: UserDefaults.argumentDomain)
}
let app = NSApplication.shared
let delegate = Host()
app.setActivationPolicy(.regular)
app.delegate = delegate
app.run()

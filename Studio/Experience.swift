import AppKit
import WebKit

extension Host {
  func studioMenus(_ root: NSMenu) {
    func menu(_ name: String) -> NSMenu {
      if let existing = root.item(withTitle: name)?.submenu { return existing }
      let sub = NSMenu(title: name)
      root.addItem(withTitle: name, action: nil, keyEquivalent: "").submenu = sub
      return sub
    }
    func command(
      _ name: String, _ title: String, _ id: String, _ key: String = "", _ position: Int? = nil
    ) {
      let m = menu(name)
      let item = NSMenuItem(title: title, action: #selector(studioAction(_:)), keyEquivalent: key)
      item.representedObject = id
      item.target = self
      m.insertItem(item, at: position ?? m.numberOfItems)
    }
    func divider(_ name: String) { menu(name).addItem(.separator()) }
    let app = menu("TEMPU")
    app.insertItem(.separator(), at: 1)
    command("TEMPU", "Settings…", "settings", ",", 2)
    command("TEMPU", "Check for Updates…", "updates", "", 3)
    app.insertItem(.separator(), at: 4)
    menu("File").item(at: 0)?.title = "New Blank Session"
    command("File", "Open Demo", "demo", "", 1)
    command("File", "Rename Project…", "rename", "", 3)
    menu("Edit").insertItem(.separator(), at: 2)
    menu("Edit").insertItem(.separator(), at: 7)
    command("Edit", "Join Regions", "join")
    command("Edit", "Make Independent Layer", "detach")
    command("Edit", "Slice at Transients", "transients")
    for (a, b, k) in [
      ("Arrange", "arrange", "1"), ("Mixer", "mix", "2"), ("Crate", "crate", "3"),
      ("Zoom In", "zoomin", "="), ("Zoom Out", "zoomout", "-"),
    ].reversed() { command("View", a, b, k, 0) }
    menu("View").insertItem(.separator(), at: 3)
    menu("View").insertItem(.separator(), at: 7)
    for (a, b) in [
      ("Add Layer…", "add"), ("Browse Apple Loops…", "loops"), ("Render Layer to Crate", "bounce"),
      ("References…", "refs"),
    ] { command("Track", a, b) }
    for (a, b) in [
      ("Play or Pause", "play"), ("Return to Start", "rewind"), ("Toggle Cycle", "cycle"),
    ] { command("Playback", a, b) }
    command("Track", "Record Audio…", "recordVoice", "r")
    command("Track", "Recover Last Recording", "recoverTake")
    command("Studio", "Dictate Prompt", "dictate", "D")
    command("Studio", "Dictation Settings…", "speechPreferences")
    command("Studio", "Focus Chat", "focus", "l")
    command("Studio", "Sessions & Usage…", "activity", "u")
    command("Studio", "Choose Model…", "chooseModel")
    command("Studio", "Manage Agents…", "agents")
    divider("Studio")
    command("Studio", "Create Recordings…", "create")
    command("Studio", "Music Generation…", "music")
    command("Help", "Welcome to TEMPU", "welcome")
    command("Help", "Keyboard Shortcuts", "shortcuts", "/")
    command("Help", "User Guide", "guide")
    command("Help", "Send Feedback…", "feedback")
    command("Help", "Public GitHub Issues…", "issue")
    NSApp.helpMenu = menu("Help")
  }
  @objc func studioAction(_ item: NSMenuItem) {
    guard let name = item.representedObject as? String else { return }
    js("window.studioCommand?.('\(name)')")
  }
}
let appVersion = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0.1.0"

// The distribution pipeline adds this flag only for the official Mac build.
extension Customer {
  static let official = Bundle.main.object(forInfoDictionaryKey: "TEMPUOfficialDistribution") as? Bool == true
    && !reviewBuild && !testing && Bundle.main.bundleIdentifier == "ai.tempu.studio"
}

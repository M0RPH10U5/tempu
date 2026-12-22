import AVFoundation
import Foundation

typealias Dict = [String: Any]
let fm = FileManager.default
let home = fm.homeDirectoryForCurrentUser
let reviewBuild = Bundle.main.bundleIdentifier == "ai.tempu.studio.review"
let appData = home.appendingPathComponent(reviewBuild ? "Library/Application Support/TEMPU Review" : "Library/Application Support/TEMPU")
let support = testing ? fm.temporaryDirectory.appendingPathComponent(UUID().uuidString) : appData
let library = URL(fileURLWithPath: "/Library/Audio/Apple Loops/Apple")
let temp = fm.temporaryDirectory
let nodeBins = ((try? fm.contentsOfDirectory(atPath: home.path + "/.nvm/versions/node")) ?? [])
  .sorted { $0.compare($1, options: .numeric) == .orderedDescending }.map {
    home.path + "/.nvm/versions/node/" + $0 + "/bin"
  }
let bins =
  [home.path + "/.local/bin", "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"] + nodeBins
func binary(_ name: String) -> String? {
  var paths = bins.map { $0 + "/" + name }
  if name == "codex" {
    paths.insert(
      "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex",
      at: 0)
  }
  return paths.first { fm.isExecutableFile(atPath: $0) }
}
struct Issue: LocalizedError {
  var errorDescription: String?
  init(_ s: String) { errorDescription = s }
}
// Provider output can contain session IDs and account details. Only return
// known, actionable messages across the WebKit bridge.
func agentFailure(_ name: String, _ output: String, _ diagnostic: String = "") -> Issue {
  let text = (output + "\n" + diagnostic).lowercased()
  let label = name == "claude" ? "Claude" : "Codex"
  if ["failed to authenticate", "auth login", "not logged in", "login required", "please log in",
      "token has expired", "authentication_error", "unauthorized", "invalid api key"].contains(where: text.contains) {
    return Issue("\(label) needs a fresh sign-in. Sign in again, then resend your request.")
  }
  if ["rate limit","rate_limit","usage limit","quota","http 429","status 429"].contains(where:text.contains) {
    return Issue("\(label) reached a usage limit. Try again later or choose another agent.")
  }
  if ["model_not_found","unknown model","invalid model","model is not available","do not have access","may not have access","model not found"].contains(where:text.contains) {
    if name == "claude" {
      return Issue("Claude could not use this model. Check your plan and Claude Code version, then refresh Agents or choose another model.")
    }
    return Issue("This model is unavailable. Choose another \(label) model in chat.")
  }
  if ["timed out","timeout","network","connection refused"].contains(where:text.contains) {
    return Issue("Could not reach \(label). Check your connection and try again.")
  }
  return Issue("\(label) could not complete the request. Check your model and account in Settings → Agents.")
}
func run(_ path: String, _ args: [String], input: String = "", timeout: Double = 180,
         metadataOnly: Bool = false) throws
  -> String
{
  let dir = temp.appendingPathComponent(UUID().uuidString)
  try fm.createDirectory(
    at: dir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
  defer { try? fm.removeItem(at: dir) }
  let p = Process()
  p.executableURL = URL(fileURLWithPath: path)
  p.arguments = args
  p.currentDirectoryURL = dir
  p.environment = [
    "USER": NSUserName(), "LOGNAME": NSUserName(), "HOME": home.path,
    "PATH": bins.joined(separator: ":"), "LANG": "en_US.UTF-8", "TMPDIR": temp.path,
  ]
  if metadataOnly {
    p.environment?["CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC"] = "1"
    p.environment?["DISABLE_AUTOUPDATER"] = "1"
  }
  let src = dir.appendingPathComponent("input")
  let dst = dir.appendingPathComponent("output")
  let log = dir.appendingPathComponent("log")
  try input.write(to: src, atomically: true, encoding: .utf8)
  try Data().write(to: dst)
  try Data().write(to: log)
  p.standardInput = try FileHandle(forReadingFrom: src)
  p.standardOutput = try FileHandle(forWritingTo: dst)
  p.standardError = try FileHandle(forWritingTo: log)
  try p.run()
  let timer = DispatchWorkItem { if p.isRunning { p.terminate() } }
  DispatchQueue.global().asyncAfter(deadline: .now() + timeout, execute: timer)
  p.waitUntilExit()
  timer.cancel()
  let output = try String(contentsOf: dst, encoding: .utf8)
  if p.terminationStatus != 0 {
    let info = (try? String(contentsOf: log, encoding: .utf8)) ?? ""
    let executable = URL(fileURLWithPath:path).lastPathComponent
    if ["claude","codex"].contains(executable) {
      throw agentFailure(executable,output,info)
    }
    let reason = info.split(separator: "\n").last.map(String.init) ?? String(output.prefix(240))
    throw Issue(
      reason.isEmpty
        ? "Process stopped. Check your connection and sign-in." : String(reason.prefix(300)))
  }
  return output
}
func agent(_ choice: AgentChoice, _ prompt: String, research: Bool, counters: inout Dict) throws -> String {
  let name = choice.provider
  if name == "local" {
    guard !research else { throw Issue("Local AI has no web search.") }
    return try LocalAI.reply(prompt, counters:&counters)
  }
  guard let path = binary(name) else { throw Issue("Install this CLI and sign in in Terminal.") }
  let reply = try run(path, choice.arguments(research: research), input: prompt, timeout: research ? 240 : 180)
  return try parseAgent(name, reply, research:research, counters:&counters)
}
func parseAgent(_ name:String,_ reply:String,research:Bool,counters:inout Dict) throws -> String {
  if name == "codex" {
    let events = reply.split(whereSeparator: { $0.isNewline }).compactMap {
      try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? Dict
    }
    for event in events where event["type"] as? String == "turn.completed" {
      for (k,v) in agentCounters(name,event) { counters[k] = (counters[k] as? Int ?? 0) + (v as? Int ?? 0) }
    }
    let items = events.compactMap { $0["item"] as? Dict }
    guard !research || items.contains(where: { $0["type"] as? String == "web_search" }),
      let message = items.last(where: { $0["type"] as? String == "agent_message" })?["text"]
        as? String
    else { throw Issue(research ? "No web search confirmed." : "Codex returned no final message.") }
    return message
  }
  let single = try? JSONSerialization.jsonObject(with: Data(reply.utf8)) as? Dict
  let events = single.map { [$0] } ?? reply.split(whereSeparator: { $0.isNewline }).compactMap {
    try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? Dict
  }
  if let event = events.last(where: { $0["type"] as? String == "result" }) {
    counters = agentCounters(name,event)
    guard event["is_error"] as? Bool != true else { throw agentFailure(name,event["result"] as? String ?? "") }
    if !research, let message = event["result"] as? String { return message }
  }
  let messages = events.compactMap { $0["message"] as? Dict }.flatMap {
    $0["content"] as? [Dict] ?? []
  }
  let searches = Set(
    messages.filter { $0["name"] as? String == "WebSearch" }.compactMap { $0["id"] as? String })
  guard
    messages.contains(where: { item in
      searches.contains(item["tool_use_id"] as? String ?? "") && (item["is_error"] as? Bool != true)
        && (item["content"] as? String ?? "").contains("https://")
    }),
    let message = events.last(where: { $0["type"] as? String == "result" })?["result"] as? String
  else { throw Issue("Claude did not confirm a web search.") }
  return message

}
func asset(_ key: String) throws -> URL {
  guard let id = UUID(uuidString: key) else { throw Issue("Invalid audio reference") }
  return support.appendingPathComponent(id.uuidString + ".wav")
}
func importAudio(_ url: URL) throws -> Dict {
  let key = UUID().uuidString
  let out = try asset(key)
  let file = try AVAudioFile(forReading: url)
  guard Double(file.length) / file.processingFormat.sampleRate <= 900 else {
    throw Issue("Choose a file under 15 minutes.")
  }
  _ = try run(
    "/usr/bin/afconvert", ["-f", "WAVE", "-d", "LEI16@44100", "-c", "2", url.path, out.path])
  return ["name": url.deletingPathExtension().lastPathComponent, "asset": key]
}
func loops() -> [String] {
  guard let list = fm.enumerator(atPath: library.path) else { return [] }
  return list.compactMap { $0 as? String }.filter { $0.lowercased().hasSuffix(".caf") }.sorted()
}
func apple(_ path: String) throws -> Dict {
  try importAudio(loopFile(path))
}
func split(_ key: String) throws -> [Dict] {
  let file = try asset(key)
  let dir = temp.appendingPathComponent(UUID().uuidString)
  try fm.createDirectory(at: dir, withIntermediateDirectories: true)
  defer { try? fm.removeItem(at: dir) }
  guard let script = Bundle.main.path(forResource: "separate", ofType: "py") else {
    throw Issue("Missing separator")
  }
  _ = try run(separatorPython, [script, file.path, dir.path], timeout: 1200)
  return try ["Drums", "Bass", "Other", "Vocals"].map {
    try importAudio(dir.appendingPathComponent($0 + ".wav"))
  }
}
func archive(_ json: String, to url: URL) throws {
  guard let obj = try JSONSerialization.jsonObject(with: Data(json.utf8)) as? Dict,
    let tracks = obj["tracks"] as? [Dict]
  else { throw Issue("Invalid project") }
  var audio = [String: String]()
  for key in Set(
    (tracks + (obj["references"] as? [Dict] ?? [])).compactMap { $0["asset"] as? String })
  {
    audio[key] = try Data(contentsOf: asset(key)).base64EncodedString()
  }
  try JSONSerialization.data(withJSONObject: ["song": obj, "audio": audio]).write(
    to: url, options: .atomic)
}
func unpack(_ url: URL) throws -> String {
  guard let data = try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? Dict,
    var song = data["song"] as? Dict, var tracks = song["tracks"] as? [Dict],
    let audio = data["audio"] as? [String: String]
  else { throw Issue("Invalid project") }
  let count = tracks.count
  tracks += song["references"] as? [Dict] ?? []
  var ids = [String: String]()
  for i in tracks.indices {
    if let key = tracks[i]["asset"] as? String {
      if ids[key] == nil {
        guard let bytes = Data(base64Encoded: audio[key] ?? ""),
          bytes.starts(with: Data("RIFF".utf8))
        else { throw Issue("Missing audio") }
        let id = UUID().uuidString
        try bytes.write(to: asset(id), options: .atomic)
        ids[key] = id
      }
      tracks[i]["asset"] = ids[key]
    }
  }
  song["tracks"] = Array(tracks.prefix(count))
  song["references"] = Array(tracks.dropFirst(count))
  return String(decoding: try JSONSerialization.data(withJSONObject: song), as: UTF8.self)
}

// Render the system General MIDI bank offline. No Logic process or private plug-in paths.
func instrument(_ data: Dict) throws -> String {
  guard let notes = data["notes"] as? [[Double]], let program = data["program"] as? UInt8,
    let seconds = data["seconds"] as? Double, seconds > 0, seconds <= 120,
    let beat = data["beat"] as? Double, beat > 0, beat <= 2
  else { throw Issue("Keep Apple instrument patterns under two minutes.") }
  let engine = AVAudioEngine()
  let sampler = AVAudioUnitSampler()
  let rate = 44100.0
  engine.attach(sampler)
  let format = AVAudioFormat(standardFormatWithSampleRate: rate, channels: 2)!
  engine.connect(sampler, to: engine.mainMixerNode, format: format)
  try sampler.loadSoundBankInstrument(
    at: URL(
      fileURLWithPath:
        "/System/Library/Components/CoreAudio.component/Contents/Resources/gs_instruments.dls"),
    program: program, bankMSB: 121, bankLSB: 0)
  try engine.enableManualRenderingMode(.offline, format: format, maximumFrameCount: 1024)
  try engine.start()
  defer { engine.stop() }
  var events = [(Int, UInt8, UInt8)]()
  for n in notes
  where n.count == 4 && (0...8192).contains(n[0]) && (0...127).contains(n[1])
    && (0...128).contains(n[2]) && (0...1).contains(n[3])
  {
    let key = UInt8(n[1])
    events.append((Int(n[0] * beat * rate), key, UInt8(n[3] * 120)))
    events.append((Int((n[0] + n[2]) * beat * rate), key, 0))
  }
  events.sort { $0.0 > $1.0 }
  let buf = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 1024)!
  var result = Data()
  var frame = 0
  let total = Int(seconds * rate)
  while frame < total {
    while let e = events.last, e.0 <= frame {
      events.removeLast()
      if e.2 == 0 {
        sampler.stopNote(e.1, onChannel: 0)
      } else {
        sampler.startNote(e.1, withVelocity: e.2, onChannel: 0)
      }
    }
    let count = min(1024, total - frame, (events.last?.0 ?? total) - frame)
    guard try engine.renderOffline(AVAudioFrameCount(count), to: buf) == .success,
      buf.frameLength > 0
    else { throw Issue("Sampler failed to render") }
    result.append(UnsafeBufferPointer(start: buf.floatChannelData![0], count: Int(buf.frameLength)))
    frame += Int(buf.frameLength)
  }
  return result.base64EncodedString()
}
func safeTitle(_ raw: String) -> String {
  let clean = String(raw.prefix(100)).components(
    separatedBy: CharacterSet(charactersIn: "/:").union(.controlCharacters)
  ).joined(separator: "-").trimmingCharacters(in: .whitespacesAndNewlines)
  return clean.isEmpty || clean.hasPrefix(".") ? "TEMPU Mix" : clean
}

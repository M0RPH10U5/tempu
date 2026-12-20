import CoreMIDI
import Foundation

private final class PacketBatch {
  var messages = [[Int]]()
}

// CoreMIDI converts the device protocol to MIDI 1 channel voice messages.
// Never call WebKit or mutate the connected source list on the MIDI thread.
final class PerformanceInput {
  private var client = MIDIClientRef()
  private var port = MIDIPortRef()
  private var sources = Set<MIDIEndpointRef>()
  private var generation = 0
  var deliver: ((String, Any) -> Void)?

  func start() throws -> [String] {
    if port != 0 { return refresh() }
    generation += 1
    let session = generation
    let result = MIDIClientCreateWithBlock("TEMPU" as CFString, &client) { [weak self] _ in
      DispatchQueue.main.async {
        guard let self, self.port != 0, self.generation == session else { return }
        self.deliver?("devices", self.refresh())
      }
    }
    guard result == noErr else { throw Issue("CoreMIDI could not start.") }
    let status = MIDIInputPortCreateWithProtocol(client, "Performance" as CFString, ._1_0, &port) {
      [weak self] list, ref in
      let batch = PacketBatch()
      MIDIEventListForEachEvent(list, { context, _, message in
        guard message.type.rawValue == 2, let context else { return }
        let v = message.channelVoice1
        let kind = Int(v.status.rawValue)
        let batch = Unmanaged<PacketBatch>.fromOpaque(context).takeUnretainedValue()
        if kind == 8 || kind == 9 {
          batch.messages.append([kind, Int(v.channel), Int(v.note.number), Int(v.note.velocity)])
        } else if kind == 11 && [64,120,123].contains(Int(v.controlChange.index)) {
          batch.messages.append([kind, Int(v.channel), Int(v.controlChange.index), Int(v.controlChange.data)])
        }
      }, Unmanaged.passUnretained(batch).toOpaque())
      guard !batch.messages.isEmpty else { return }
      let source = Int(bitPattern: ref)
      DispatchQueue.main.async {
        guard let self, self.generation == session, self.sources.contains(UInt32(source)) else { return }
        self.deliver?("events", batch.messages.map { [source] + $0 })
      }
    }
    guard status == noErr else { stop(); throw Issue("Unable to open a MIDI input port.") }
    return refresh()
  }

  private func refresh() -> [String] {
    let endpoints = Set((0..<MIDIGetNumberOfSources()).map { MIDIGetSource($0) }.filter { $0 != 0 })
    for id in sources.subtracting(endpoints) {
      MIDIPortDisconnectSource(port, id)
      sources.remove(id)
      deliver?("lost", Int(id))
    }
    for id in endpoints.subtracting(sources) {
      if MIDIPortConnectSource(port, id, UnsafeMutableRawPointer(bitPattern: Int(id))) == noErr {
        sources.insert(id)
      }
    }
    return sources.sorted().map { id in
      var name: Unmanaged<CFString>?
      MIDIObjectGetStringProperty(id, kMIDIPropertyDisplayName, &name)
      return name.map { $0.takeRetainedValue() as String } ?? "MIDI \(id)"
    }
  }

  func stop() {
    generation += 1
    if port != 0 { MIDIPortDispose(port); port = 0 }
    if client != 0 { MIDIClientDispose(client); client = 0 }
    sources.removeAll()
  }
}

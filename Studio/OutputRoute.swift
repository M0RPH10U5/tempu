import CoreAudio
import Foundation

// Read the actual device, independently of WebKit's fixed project render rate.
// A Bluetooth device can change format without changing its device ID.
struct OutputRoute: Equatable {
  let device: AudioDeviceID
  let rate: Int
  let channels: Int
  let bluetooth: Bool

  static func current() -> OutputRoute? {
    func read<T>(_ id: AudioObjectID, _ selector: AudioObjectPropertySelector, _ initial: T,
                 scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal) -> T? {
      var address = AudioObjectPropertyAddress(mSelector: selector, mScope: scope, mElement: 0)
      var size = UInt32(MemoryLayout<T>.size)
      var value = initial
      let result = withUnsafeMutableBytes(of: &value) {
        AudioObjectGetPropertyData(id, &address, 0, nil, &size, $0.baseAddress!)
      }
      return result == noErr ? value : nil
    }
    guard let device = read(AudioObjectID(kAudioObjectSystemObject),
                            kAudioHardwarePropertyDefaultOutputDevice, UInt32(0)), device != 0,
          let rate = read(device, kAudioDevicePropertyNominalSampleRate, 0.0),
          rate.isFinite, rate > 0, rate < 1_000_000,
          let format = read(device, kAudioDevicePropertyStreamFormat, AudioStreamBasicDescription(),
                            scope: kAudioDevicePropertyScopeOutput), format.mChannelsPerFrame > 0
    else { return nil }
    let transport = read(device, kAudioDevicePropertyTransportType, UInt32(0))
    return OutputRoute(device: device, rate: Int(rate.rounded()), channels: Int(format.mChannelsPerFrame),
                       bluetooth: transport == kAudioDeviceTransportTypeBluetooth ||
                         transport == kAudioDeviceTransportTypeBluetoothLE)
  }
}

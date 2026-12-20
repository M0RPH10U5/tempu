// Run from the repository root with swift Tests/RenderParity.swift.
// No microphone, external media, application session or live output required.
import Cocoa
import WebKit

final class Report: NSObject, WKScriptMessageHandler {
  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    print(message.body)
    exit((message.body as? String)?.hasPrefix("PASS") == true ? 0 : 1)
  }
}
let app = NSApplication.shared
let config = WKWebViewConfiguration()
config.websiteDataStore = .nonPersistent()
config.userContentController.add(Report(), name: "renderResult")
let web = WKWebView(frame: .zero, configuration: config)
let code = try ["regions", "audio", "designer"].map {
  try String(contentsOfFile: "Web/\($0).js", encoding: .utf8)
}.joined(separator: "\n")
let test = """
const report = text => window.webkit.messageHandlers.renderResult.postMessage(text);
const clamp = (x,a,b) => Math.min(b, Math.max(a,x));
(async () => {
  const source = ctx.createBuffer(2, sr, sr);
  for (let c=0;c<2;c++) {
    const pcm = source.getChannelData(c);
    for (let j=0;j<sr;j++) pcm[j] = .3 * Math.cos(2*Math.PI*j*(48+c*2)/sr);
  }
  async function pass(rate, split) {
    const off = new OfflineAudioContext(2, rate, rate);
    const tracks = Array.from({length:50}, (_,i) => ({
      gain:.015, rate:1, tone:1, pan:i%2 ? .2 : -.2, drive:0, echo:i === 0 ? .2 : 0,
      clips: split ? [[0,1,0],[1,1,1]] : [[0,2,0]]
    }));
    const g = graph(off,{bpm:120, tracks},tracks.map(()=>source),0,2,0);
    if (g.nodes.filter(n=>n.echo).length!==1) throw Error('Unexpected echo routing');
    return off.startRendering();
  }
  for (const rate of [44100,48000]) {
    const a = await pass(rate,false), b = await pass(rate,true);
    for (let ch=0;ch<2;ch++) {
      const x=a.getChannelData(ch), y=b.getChannelData(ch);
      if (!x.some(v=>Math.abs(v)>.05)) throw Error('Silent render');
      if (x.some((v,i)=>!Number.isFinite(v-y[i]) || Math.abs(v-y[i])>1e-6))
        throw Error('Split changed audio at '+rate+' Hz, channel '+ch);
    }
  }
  report('PASS • 50 stereo lanes, continuous vs split, dry + echo, 44.1 and 48 kHz');
})().catch(e=>report('FAIL '+e.message));
"""
web.loadHTMLString("<script>" + code + "\n" + test + "</script>", baseURL: nil)
DispatchQueue.main.asyncAfter(deadline: .now()+30) { print("Render timed out"); exit(2) }
app.run()

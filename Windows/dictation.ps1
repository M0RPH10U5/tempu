param([string]$Culture = "")
$ErrorActionPreference = "Stop"
try {
  Add-Type -AssemblyName System.Speech
  $source = @'
using System;
using System.Globalization;
using System.Speech.Recognition;
using System.Text;
using System.Threading;
public static class TempuSpeech {
  static readonly object output = new object();
  static void Send(string s) { lock(output) { Console.WriteLine(s); Console.Out.Flush(); } }
  public static void Run(string culture) {
    using (var done = new ManualResetEvent(false))
    using (var engine = String.IsNullOrEmpty(culture)
      ? new SpeechRecognitionEngine() : new SpeechRecognitionEngine(new CultureInfo(culture))) {
      engine.LoadGrammar(new DictationGrammar());
      engine.SetInputToDefaultAudioDevice();
      engine.SpeechRecognized += (s,e) => {
        if (e.Result != null) Send("TEXT " + Convert.ToBase64String(Encoding.UTF8.GetBytes(e.Result.Text)));
      };
      engine.AudioLevelUpdated += (s,e) => Send("LEVEL " + e.AudioLevel);
      engine.RecognizeCompleted += (s,e) => done.Set();
      engine.RecognizeAsync(RecognizeMode.Multiple);
      Send("READY");
      Console.ReadLine();
      engine.RecognizeAsyncStop();
      done.WaitOne(4000);
    }
  }
}
'@
  Add-Type -TypeDefinition $source -ReferencedAssemblies ([System.Speech.Recognition.SpeechRecognitionEngine].Assembly.Location)
  [TempuSpeech]::Run($Culture)
} catch {
  [Console]::Error.WriteLine("Windows desktop speech recognition is unavailable. Install a speech language pack in Windows Settings.")
  exit 1
}

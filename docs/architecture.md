# Inside TEMPU

A session is a JSON score. The Mac host owns file access, Apple’s sampler and the two command-line processes. A local WebKit view handles arrangement, chat and Web Audio. No localhost service is required.

## Crate and generation

The library has its own atomic index in `Crate.json`. Recording IDs refer to local PCM assets. New renders are indexed before waveform analysis so interrupted indexing can resume on launch. Highlights use seconds. Placement and the sample planner convert to project beats. Saving a project embeds only assets referenced by its score and references.

The producer can return a batch of constrained recording descriptions and two-bar note motifs. Local synthesis renders eight bars through the offline graph. Google generation runs in the native host through the [Gemini Interactions API](https://ai.google.dev/gemini-api/docs/music-generation). Each cloud batch has a review step. The native serial queue reserves one attempt before each call, refuses redirects and never automatically retries uncertain charges. The Keychain value never crosses into the web view. The review checkbox controls interaction storage. Only a returned ID from a stored interaction is reused for subsequent edits.

The full returned WAV stays alongside the converted asset. The library and its master files can grow over time. No background service is required. Google calls can take several minutes. Keep the app open until the current take finishes.

## One edit, end to end

A layer stores one pattern and a list of regions. Beats are quarter notes, measured from zero. A region is `[start, length, sourceOffset]` with optional trailing `gain, fadeIn, fadeOut, semitones, reversed` in that order. Fades use beats. The final pair applies to audio only. The sample planner converts seconds to beats, accounts for playback speed and maps reversed cuts into the reversed buffer. Layer volume automation interpolates between sorted `[songBeat, multiplier]` pairs. A note is `[beat, midiPitch, duration, velocity]`. A four-beat pattern can cover any number of bars.

```json
{
  "message": "A short pickup into the next bar.",
  "edits": [{
    "track": "new",
    "name": "Pickup",
    "voice": "pluck",
    "period": 4,
    "notes": [[3, 68, 0.25, 0.48], [3.5, 72, 0.4, 0.65]],
    "clips": [[16, 16, 0]],
    "echo": 0.25
  }]
}
```

For score generation the app sends a bounded recent chat history with the current score. Codex runs in a temporary working directory with ephemeral, read-only execution, shell and multi-agent tools disabled and web search off. Claude runs in print mode with built-in tools disabled, an empty strict MCP configuration and session persistence off. See [Codex noninteractive mode](https://developers.openai.com/codex/noninteractive/) and [Claude Code headless mode](https://code.claude.com/docs/en/headless).

For named references, a separate CLI call enables live search in Codex or WebSearch in Claude. It receives an extracted topic and a fixed research brief. TEMPU checks for search events and filters for distinct titles with HTTPS links and production notes. Source accuracy still needs human review. The score pass receives those notes, selected preferences and measurements. Search failures are disclosed in chat.

Reference audio stays in the asset library and is embedded on portable save. Sixteen windows provide approximate frequency balance, attack density, dynamic spread and stereo width. Pinning a role adds it to the project context. The agent can address sources by index and propose cuts in source seconds, duration in beats, pitch, direction and gain. TEMPU validates and expands phrases locally before preview.


The parser projects the proposal onto known musical fields, validates timing and ranges and enforces selected track indices and clip boundaries before creating audio buffers. An edit targeting one repetition is routed to a separate layer with only the selected time intervals. Both versions are available during review. Discard restores the previous score. Keep records one undo step. The local autosave records both scores during review. After a restart, TEMPU rebuilds the audio buffers and restores the pending decision.

## Audio path

1. Synth patterns render into deterministic PCM. Apple instruments render through [AVAudioUnitSampler](https://developer.apple.com/documentation/avfaudio/avaudiounitsampler) using [offline rendering](https://developer.apple.com/documentation/avfaudio/performing-offline-audio-processing). Audio files are converted by the system audio file converter.
2. Source buffers feed fade envelopes, tone filters, waveshaping, gain, stereo panning, a feedback delay and a master dynamics compressor. The live and offline paths use the same graph builder. Mixdown ends at the song boundary.
3. The optional separator loads safetensors weights into HTDemucs and overlap-adds windowed predictions. MIDI export writes a format 1 file at 480 ticks per quarter. Audio regions, reverse processing, plug-in state and effects do not transfer as MIDI.
4. Source analysis estimates pulse by correlating onset energy, tests periodicity on short frames from the first 24 seconds and reports an energy contour over the file. Complex chords, tempo drift, silence and percussion can mislead these estimators.

### Playback and output

The editor creates 44.1 kHz AudioBuffers in an offline context so opening a project does not open a hardware stream. The crate, pads, references and vocal auditions acquire their own shared playback context on demand and close it when the last preview ends. The live transport mixes at that rate even when the Mac changes its hardware format. Export uses the selected offline rate. Master compression is part of the graph, so summing independently compressed stem exports need not reproduce the mix exactly. The dry recording path uses a separate native AVAudioEngine and captures at the input rate.

- Adjacent regions reading the same continuous samples share one source during playback and export. Explicit fades, changed levels, pitch changes, gaps and sample retriggers keep separate envelopes.
- Gain, pan, cutoff, echo, mute and solo update the running or suspended graph. The first echo edit on a dry track creates its delay line. Structural edits invalidate the graph.
- The Mac host checks the default output device, rate and channels independently of the Web Audio render clock. A stable change replaces the active playback stream at the playhead and invalidates a paused one. An amber output readout means low rate or mono. A headset mic used by any app can force a Bluetooth call profile. Select a separate input in macOS Sound and check the app’s own mic selection.
- Internal meters measure PCM before the OS mixer. They cannot prove when audio reached a speaker. To diagnose a delay, compare a recording of the physical output with the internal render, log route changes and align a sharp transient. Keep the same gain, master processing, region offsets and sample rate for a null test. For an intermittent problem compare multiple passes with and without solo, pause and device switches.

## Implementation choices

[AudioKit](https://github.com/AudioKit/AudioKit) and [Tone.js](https://github.com/Tonejs/Tone.js) offer higher-level synthesis and scheduling. Direct Web Audio kept offline and live routing together, and AVFAudio covers the system bank. [JUCE](https://github.com/juce-framework/JUCE) and [Tracktion Engine](https://github.com/Tracktion/tracktion_engine) are broader frameworks with their own licensing and build requirements. None of those four frameworks is vendored or linked here. Demucs runs as an optional external environment.

The app does not host arbitrary third-party Audio Units, load private Logic channel strips, stream commercial catalogs or perform pitch-preserving time stretching. For those workflows export MIDI and audio to a full DAW. The MIT license covers this project's code. External software, weights, loops and recordings retain their respective terms.

const bridge = (op, value = '', extra = {}) =>
  window.webkit.messageHandlers.tempu.postMessage({
    op, value, ...extra,
    ...(['agent','research'].includes(op) ? agentContext(extra.provider) : {}),
  });
const ctx = new AudioContext({ sampleRate: 44100 }),
  sr = 44100,
  pi = Math.PI;
function bytes(s) {
  const raw = atob(s),
    array = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) array[i] = raw.charCodeAt(i);
  return array;
}
function encode(data) {
  let s = '';
  for (let i = 0; i < data.length; i += 24576)
    s += btoa(String.fromCharCode(...data.subarray(i, i + 24576)));
  return s;
}
const cache = new Map();
let buffers = [],
  playing = false,
  head = 0,
  origin = 0,
  active = [],
  cycle = false,
  version = 0;
function synth(t, beat) {
  const seconds = t.period * beat;
  check(
    seconds <= 120,
    'Synth patterns can be up to two minutes. Use longer regions to repeat them.',
  );
  const b = ctx.createBuffer(1, Math.max(1, Math.round(seconds * sr)), sr),
    a = b.getChannelData(0);
  let seed = 1234,
    work = 0;
  let previous;
  for (const [pos, pitch, len, v] of [...t.notes].sort((a, b) => a[0] - b[0])) {
    const prior = previous;
    previous = pitch;
    const slide =
      prior !== undefined && t.glide ? 2 ** ((prior - pitch) / 12) - 1 : 0;
    const bend = 2 ** ((t.bend ?? (t.voice === '808' ? 9 : 0)) / 12) - 1;
    let phase = 0;
    const freq = 440 * Math.pow(2, (pitch - 69) / 12),
      start = Math.round(pos * beat * sr),
      dur = len * beat;
    const size = Math.ceil(Math.min(seconds, dur + t.release) * sr);
    work += size;
    check(
      work < 32000000,
      'Pattern too dense. Shorten notes or reduce polyphony.',
    );
    let last = 0;
    for (let j = 0; j < size; j++) {
      let x = j / sr,
        p = 2 * pi * freq * x,
        env =
          Math.min(1, x / t.attack) *
          Math.pow(clamp(1 - (x - dur) / t.release, 0, 1), 2);
      if (bend || slide || t.vibrato) {
        const variation =
          ((t.vibrato || 0) / 1731) * Math.sin(x * 2 * pi * (t.flutter ?? 5));
        phase +=
          ((2 * pi * freq) / sr) *
          (1 +
            bend * Math.exp(-55 * x) +
            (slide ? slide * Math.exp((-4 * x) / t.glide) : 0) +
            variation);
        p = phase;
      }
      if (t.sustain !== undefined)
        env *=
          1 - (1 - t.sustain) * clamp((x - t.attack) / (t.decay ?? 0.2), 0, 1);
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      let n = seed / 2147483648 - 1,
        h = (n - last) * 0.5,
        y;
      last = n;
      switch (t.voice) {
        case '808':
          y =
            Math.tanh(1.28 * Math.sin(p) + 0.21 * Math.sin(2 * p)) *
            Math.exp(-0.52 * x);
          break;
        case 'triangle':
          y = (2 / pi) * Math.asin(Math.sin(p));
          break;
        case 'pulse':
          y = 0;
          for (let k = 1; k < 22 && k * freq < 20000; k += 2)
            y += Math.sin(p * k) / k;
          break;
        case 'fm':
          y =
            0.77 *
            Math.sin(
              p +
                (t.index ?? 2) *
                  Math.exp(-2 * x) *
                  Math.sin((t.ratio ?? 2) * p),
            );
          break;
        case 'kick':
          y =
            Math.sin(
              2 * pi * (0.79 * freq * x + 2.3 * (1 - Math.exp(-35 * x))),
            ) *
              Math.exp(-9 * x) +
            0.32 * n * Math.exp(-320 * x);
          break;
        case 'snare':
          y =
            (n * 0.62 + Math.sin(p * 2.6) * 0.45 * Math.exp(-29 * x)) *
            Math.exp(-14 * x);
          break;
        case 'hat':
          y = h * Math.exp((-7 * x) / Math.max(0.1, dur));
          break;
        case 'bass':
          y =
            0.86 * Math.sin(p) +
            0.19 * Math.sin(p * 2) +
            0.075 * Math.sin(3 * p);
          break;
        case 'pad':
          y =
            (Math.sin(p) +
              Math.sin(p * 1.004) +
              Math.sin(0.997 * p) +
              0.4 * Math.sin(2 * p)) *
            0.22;
          break;
        case 'bell':
          y =
            Math.sin(p + 1.7 * Math.exp(-5 * x) * Math.sin(2.002 * p)) *
            0.68 *
            Math.exp(-1.35 * x);
          break;
        case 'pluck':
          y =
            (Math.sin(p) + 0.32 * Math.sin(2 * p) + 0.16 * Math.sin(p * 3)) *
            0.7 *
            Math.exp(-6 * x);
          break;
        case 'saw':
          y = 0;
          for (let k = 1; k <= 12 && freq * k < 20000; k++)
            y += (Math.sin(k * p) * 0.52) / k;
          break;
        case 'noise':
          y = n;
          break;
        default:
          y = Math.sin(p);
      }
      if (t.detune) y = y * 0.69 + 0.31 * Math.sin(p * 2 ** (t.detune / 1200));
      if (t.sub) y = y * (1 - 0.4 * t.sub) + 0.5 * t.sub * Math.sin(p * 0.5);
      a[(start + j) % a.length] += v * env * y;
    }
  }
  return b;
}
// Key the actual decoded buffer, not a mutable track or its timeline index.
const decodedKeys = new WeakMap();
async function sound(t, bpm, reusable) {
  const key = JSON.stringify(
    t.asset
      ? [t.asset, t.reverse, t.vocal]
      : [
          t.voice,
          t.notes,
          t.period,
          bpm,
          t.attack,
          t.release,
          t.reverse,
          ...[
            'bend',
            'glide',
            'detune',
            'index',
            'ratio',
            'vibrato',
            'flutter',
            'sub',
            'decay',
            'sustain',
          ].map((k) => t[k]),
        ],
  );
  if (reusable?.has(key)) return reusable.get(key);
  if (cache.has(key)) return cache.get(key);
  let b,
    beat = 60 / bpm;
  if (t.asset)
    b = await ctx.decodeAudioData(
      bytes(t.vocal
        ? await bridge('vocalRender', t.asset, rackSettings(t.vocal))
        : await bridge('read', t.asset)).buffer,
    );
  else if (Object.hasOwn(programs, t.voice)) {
    let raw = await bridge('instrument', '', {
      seconds: t.period * beat,
      program: programs[t.voice],
      notes: t.notes,
      beat,
    });
    let floats = new Float32Array(bytes(raw).buffer);
    b = ctx.createBuffer(1, floats.length, sr);
    b.copyToChannel(floats, 0);
  } else b = synth(t, beat);
  if (t.reverse)
    for (let i = 0; i < b.numberOfChannels; i++) b.getChannelData(i).reverse();
  decodedKeys.set(b, key);
  // Auditioning many chains on a long recording should not retain every render.
  const size = (buffer) => buffer.length * buffer.numberOfChannels * 4;
  let bytesUsed = size(b);
  for (const cached of cache.values()) bytesUsed += size(cached);
  while (cache.size && (cache.size >= 24 || bytesUsed > 192 * 1024 * 1024)) {
    const oldest = cache.keys().next().value;
    bytesUsed -= size(cache.get(oldest));
    cache.delete(oldest);
  }
  if (size(b) > 192 * 1024 * 1024) return b;
  cache.set(key, b);
  return b;
}
async function prepare(s, current = buffers) {
  // The audition cache can only hold a few long stems. Reuse the live session
  // even after eviction so a mute never decodes a second copy of the song.
  const reusable = new Map();
  for (const buffer of current) {
    const key = decodedKeys.get(buffer);
    if (key !== undefined) reusable.set(key, buffer);
  }
  // Bound the number of simultaneous base64, PCM and decoded copies of long stems.
  const result = [];
  for (const track of s.tracks) {
    const buffer = await sound(track, s.bpm, reusable);
    reusable.set(decodedKeys.get(buffer), buffer);
    result.push(buffer);
  }
  return result;
}
function audible(t, s) {
  return !t.mute && (!s.tracks.some((q) => q.solo) || t.solo);
}
const reverseCache = new WeakMap();
function backwards(buffer) {
  if (reverseCache.has(buffer)) return reverseCache.get(buffer);
  const out = ctx.createBuffer(
    buffer.numberOfChannels,
    buffer.length,
    buffer.sampleRate,
  );
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    out.copyToChannel(buffer.getChannelData(ch), ch);
    out.getChannelData(ch).reverse();
  }
  reverseCache.set(buffer, out);
  return out;
}
// Keep future clips as metadata instead of constructing hundreds of Web Audio
// sources on the play button's event handler. Offline renders still queue all.
function clipQueue(context, events, live) {
  events.sort((a, b) => a.time - b.time);
  let cursor = 0, timer;
  function pump() {
    const now = context.currentTime;
    const horizon = live ? now + 2.5 : Infinity;
    while (cursor < events.length && events[cursor].time <= horizon) {
      events[cursor++].schedule(now);
    }
  }
  pump();
  if (cursor < events.length) {
    timer = setInterval(() => {
      pump();
      if (cursor === events.length) clearInterval(timer);
    }, 200);
  }
  return () => clearInterval(timer);
}
function graph(context, s, bufs, from, to, when, only = -1) {
  const beat = 60 / s.bpm,
    master = context.createGain();
  master.gain.value = 0.68;
  const limiter = context.createDynamicsCompressor();
  limiter.threshold.value = -5;
  limiter.knee.value = 3;
  limiter.ratio.value = 16;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.12;
  master.connect(limiter);
  // Observe each channel separately so out-of-phase stereo cannot read as silence.
  const meters = [];
  if (context === output) {
    const split = context.createChannelSplitter(2);
    const merge = context.createChannelMerger(2);
    limiter.connect(split);
    for (let i = 0; i < 2; i++) {
      const meter = context.createAnalyser();
      meter.fftSize = 2048;
      split.connect(meter, i);
      meter.connect(merge, 0, i);
      meters.push(meter);
    }
    merge.connect(context.destination);
  } else {
    limiter.connect(context.destination);
  }
  const events = [];
  let nodes = s.tracks.map((t, i) => {
    const gain = context.createGain(),
      pan = context.createStereoPanner(),
      filter = context.createBiquadFilter(),
      delay = context.createDelay(3),
      send = context.createGain(),
      meter = context.createAnalyser();
    meter.fftSize = 256;
    const shape = context.createWaveShaper(),
      amount = 1 + 5 * t.drive;
    if (t.drive)
      shape.curve = Float32Array.from(
        sequence(
          1025,
          (j) => Math.tanh((j / 512 - 1) * amount) / Math.tanh(amount),
        ),
      );
    const volume = context.createGain();
    volume.gain.setValueAtTime(levelAt(t.volume, from), when);
    for (const [a, v] of t.volume || [])
      if (a > from && a <= to)
        volume.gain.linearRampToValueAtTime(v, when + (a - from) * beat);
    if (t.volume?.length)
      volume.gain.linearRampToValueAtTime(
        levelAt(t.volume, to),
        when + (to - from) * beat,
      );
    filter.connect(shape);
    filter.Q.value = t.resonance ?? 0;
    effects(context, t, shape, volume, pan, master);
    volume.connect(gain).connect(pan).connect(meter).connect(master);
    delay.delayTime.value = (t.delayBeats ?? 0.75) * beat;
    pan.connect(delay).connect(send).connect(master);
    send.connect(delay);
    gain.gain.value = (only < 0 ? audible(t, s) : only === i) ? t.gain : 0;
    pan.pan.value = t.pan;
    filter.frequency.value = 120 * Math.pow(160, t.tone);
    send.gain.value = t.echo;
    let sources = [];
    for (const c of t.clips) {
      const [start, length, offset, level = 1, fadeIn = 0, fadeOut = 0] = c;
      let a = Math.max(start, from),
        z = Math.min(start + length, to);
      if (z <= a) continue;
      events.push({
        time: when + (a - from) * beat,
        schedule(now) {
          // A late timer (e.g. after sleep) skips elapsed audio rather than
          // playing missed starts together.
          const at = context === output ? Math.max(a, from + (now - when) / beat) : a;
          if (at >= z) return;
          let src = context.createBufferSource(),
            gate = context.createGain(),
            begin = when + (at - from) * beat,
            end = when + (z - from) * beat;
          src.buffer = c[7] ? backwards(bufs[i]) : bufs[i];
          src.loop = true;
          const speed = clipSpeed(t, c);
          src.playbackRate.value = speed;
          const rampIn = Math.min((end - begin) / 3, 0.003),
            rampOut = Math.min((end - begin) / 3, 0.006);
          gate.gain.setValueAtTime(0, begin);
          const points = [
            begin + rampIn,
            when + (start + fadeIn - from) * beat,
            when + (start + length - fadeOut - from) * beat,
            end - rampOut,
          ]
            .filter((x) => x >= begin + rampIn && x <= end - rampOut)
            .sort((a, b) => a - b);
          for (const p of points)
            gate.gain.linearRampToValueAtTime(
              gainAt(c, (p - when) / beat + from - start),
              p,
            );
          gate.gain.linearRampToValueAtTime(0, end);
          src.connect(gate).connect(filter);
          src.start(
            begin,
            ((offset + (at - start) * speed) * beat) % src.buffer.duration,
          );
          src.stop(end);
          sources.push(src);
        },
      });
    }
    return { sources, gain, pan, filter, send, meter, delay };
  });
  const cancel = clipQueue(context, events, context === output);
  return {
    nodes,
    meters,
    stop() {
      cancel();
      master.disconnect();
      limiter.disconnect();
      for (const n of nodes) {
        n.send.disconnect();
        n.delay.disconnect();
        for (const src of n.sources) src.stop();
      }
    },
  };
}
function liveMix() {
  for (const g of active)
    g.nodes.forEach((n, i) => {
      const t = song.tracks[i];
      if (!t) return;
      for (const [param, value] of [
        [n.gain.gain, audible(t, song) ? t.gain : 0],
        [n.pan.pan, t.pan],
        [n.filter.frequency, 120 * Math.pow(160, t.tone)],
        [n.send.gain, t.echo],
      ])
        param.setTargetAtTime(value, output.currentTime, 0.012);
    });
}
// Keep recording, previews and decoded assets independent of the hardware stream.
let output = null, failedChecks = 0, lastClock = 0, retries = 0;
const samples = new Float32Array(2048);
let idleClose;
function pauseTransport() {
  // Read the device clock even if drawing the last frame was delayed.
  if (playing && active.length) updateTransport();
  const warm = active.length > 0 && output?.state === 'running';
  halt(warm);
  if (warm) {
    const pausedVersion = version;
    idleClose = setTimeout(() => {
      if (version === pausedVersion && !playing) halt();
    }, 15000);
  }
  paintTransport();
}
function halt(keepOutput = false) {
  clearTimeout(idleClose);
  version++;
  active.forEach((g) => g.stop());
  active = [];
  playing = false;
  if (!keepOutput && output) {
    const old = output;
    output = null;
    if (old.state !== 'closed') old.close().catch(() => {});
  }
}
function range() {
  if (cycle && focus !== null && regions().length) {
    const clips = regions().map((x) => region(song, x));
    return [
      Math.min(...clips.map((c) => c[0])),
      Math.min(song.bars * 4, Math.max(...clips.map((c) => c[0] + c[1]))),
    ];
  }
  return cycle && panel && selectedClip()
    ? [
        selectedClip()[0],
        Math.min(song.bars * 4, selectedClip()[0] + selectedClip()[1]),
      ]
    : [0, song.bars * 4];
}
async function play(recovering = false) {
  if (dictation) return toast('Finish dictation before playback.');
  halt(true);
  const ticket = version;
  const [a, z] = range();
  if (z <= a) return halt();
  if (head < a || head >= z) head = a;
  if (!recovering) retries = 0;
  playing = true;
  paintTransport();
  let timeout;
  try {
    // Let WebKit negotiate the device rate. AudioBuffers retain their own rates.
    const engine = output ??= new AudioContext();
    if (engine.state !== 'running') {
      await Promise.race([
        engine.resume(),
        new Promise((_, reject) => {
          timeout = setTimeout(() => reject(new Error('Audio start timed out')), 2000);
        }),
      ]);
    }
    if (ticket !== version) return;
    if (engine.state !== 'running') throw new Error('Audio unavailable');
    failedChecks = 0;
    lastClock = engine.currentTime;
    const when = lastClock + 0.04;
    origin = when - (head * 60) / song.bpm;
    active = [graph(engine, song, buffers, head, z, when)];
  } catch (error) {
    if (ticket === version) recoverPlayback(error.message);
  } finally {
    clearTimeout(timeout);
  }
}
function restartAudio() {
  const resume = playing;
  halt();
  if (resume) return play();
  toast('Audio reset. Press Play to resume.');
}
function recoverPlayback(reason) {
  halt();
  if (retries++ === 0) {
    toast('Reconnecting audio…');
    return play(true);
  }
  paintTransport();
  toast(reason + '. Check Mac output, then press Play to retry.', 8000);
}
// Check PCM under the playhead before treating digital silence as a failure.
// Silence in gaps, muted/soloed sections and zero-level automation is valid.
function expectsSignal() {
  const beat = 60 / song.bpm;
  return song.tracks.some((t, i) => {
    if (!audible(t, song) || !t.gain || !levelAt(t.volume, head)) return false;
    return t.clips.some((c) => {
      const elapsed = head - c[0];
      if (elapsed < 0 || elapsed >= c[1] || !gainAt(c, elapsed)) return false;
      const b = buffers[i];
      const frame = Math.floor(((c[2] + elapsed * clipSpeed(t, c)) * beat * b.sampleRate) % b.length);
      const index = c[7] ? b.length - 1 - frame : frame;
      for (let ch = 0; ch < b.numberOfChannels; ch++) {
        if (Math.abs(b.getChannelData(ch)[index]) > 0.001) return true;
      }
      return false;
    });
  });
}
function checkOutput() {
  if (!playing || !active.length) return;
  const stalled = output.state !== 'running' || output.currentTime <= lastClock;
  lastClock = output.currentTime;
  const signal = !stalled && active.some(g => g.meters.some(m => {
    m.getFloatTimeDomainData(samples);
    return samples.some(x => x !== 0);
  }));
  if (signal || (!stalled && !expectsSignal())) {
    failedChecks = 0;
    return;
  }
  if (++failedChecks >= 6) recoverPlayback(stalled ? 'Audio stalled' : 'No audio signal');
}
setInterval(checkOutput, 250);
function updateTransport() {
  if (playing && active.length) {
    const beat = 60 / song.bpm,
      [a, z] = range();
    head = Math.max(head, (output.currentTime - origin) / beat);
    if (cycle && active.length === 1 && head > z - 0.4 / beat)
      active.push(graph(output, song, buffers, a, z, origin + z * beat));
    if (head >= z) {
      if (cycle && active.length > 1) {
        active.shift().stop();
        origin += (z - a) * beat;
        head = a + (head - z);
      } else {
        halt();
        head = 0;
        paintTransport();
      }
    }
  }
}
function tick() {
  updateTransport();
  position();
  requestAnimationFrame(tick);
}
function wav(b, depth = 16, normalize = false) {
  const width = depth / 8,
    size = b.length * 2 * width,
    out = new Uint8Array(44 + size),
    v = new DataView(out.buffer);
  function str(i, s) {
    for (let j = 0; j < s.length; j++) out[i + j] = s.charCodeAt(j);
  }
  str(0, 'RIFF');
  v.setUint32(4, size + 36, true);
  str(8, 'WAVEfmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 2, true);
  v.setUint32(24, b.sampleRate, true);
  v.setUint32(28, b.sampleRate * 2 * width, true);
  v.setUint16(32, 2 * width, true);
  v.setUint16(34, depth, true);
  str(36, 'data');
  v.setUint32(40, size, true);
  let peak = 0;
  if (normalize)
    for (let c = 0; c < 2; c++) {
      let a = b.getChannelData(c);
      for (let i = 0; i < a.length; i++) peak = Math.max(peak, Math.abs(a[i]));
    }
  const gain = peak ? Math.pow(10, -1 / 20) / peak : 1,
    scale = 2 ** (depth - 1) - 1;
  for (let c = 0; c < 2; c++) {
    let a = b.getChannelData(c);
    for (let i = 0; i < a.length; i++) {
      const value = Math.round(clamp(a[i] * gain, -1, 1) * scale),
        at = 44 + (i * 2 + c) * width;
      out[at] = value;
      out[at + 1] = value >> 8;
      if (width === 3) out[at + 2] = value >> 16;
    }
  }
  return out;
}
async function render(s, bufs, only = -1) {
  const frames = Math.ceil(((s.bars * 240) / s.bpm) * sr);
  check(frames <= sr * 900, 'Export up to 15 minutes at once.');
  const offline = new OfflineAudioContext(2, frames, sr);
  graph(offline, s, bufs, 0, s.bars * 4, 0, only);
  return offline.startRendering();
}

// WebKit can suspend animation frames when a different app covers the window.
setInterval(() => {
  if (playing) updateTransport();
}, 100);

// Keep onset and duration in seconds until a tempo is chosen. Reject isolated
// pitch jumps and leave sustained rests intact, including repeated notes.
function humNotes(audio, rate, bpm, detect) {
  const hop = Math.round(rate * 0.02),
    frames = [];
  for (let i = 0; i < audio.length && i < rate * 30; i += hop)
    frames.push(detect(audio, i, rate));
  const notes = [];
  let start = 0;
  for (let i = 1; i < frames.length - 1; i++)
    if (frames[i - 1] === frames[i + 1]) frames[i] = frames[i - 1];
  for (let i = 1; i <= frames.length; i++) {
    if (frames[start] === frames[i]) continue;
    if (frames[start] != null && i - start >= 4) {
      let unit = ((hop / rate) * bpm) / 60;
      notes.push([start * unit, frames[start], (i - start) * unit, 0.76]);
    }
    start = i;
  }
  return notes;
}
function pinLabel(track, beat, bpm) {
  const time = (60 * beat) / bpm;
  return (
    track +
    ' at bar ' +
    (1 + Math.floor(beat / 4)) +
    ', beat ' +
    ((beat % 4) + 1).toFixed(2) +
    ' (' +
    time.toFixed(2) +
    's)'
  );
}
function midiGate(press, release) {
  const down = new Map(),
    pedal = new Set();
  function stop(key) {
    const note = down.get(key);
    if (note) release(note.value);
    down.delete(key);
  }
  function panic(prefix = '') {
    for (const key of down.keys()) if (key.startsWith(prefix)) stop(key);
    for (const key of pedal) if (key.startsWith(prefix)) pedal.delete(key);
  }
  function receive([port, type, ch, pitch, velocity]) {
    const channel = port + '/' + ch + '/',
      key = channel + pitch;
    if (type === 11) {
      if (pitch === 120 || pitch === 123) panic(channel);
      if (pitch === 64) {
        if (velocity >= 64) pedal.add(channel);
        else {
          pedal.delete(channel);
          for (const [k, v] of down)
            if (k.startsWith(channel) && v.held) stop(k);
        }
      }
    } else if (type === 9 && velocity) {
      stop(key);
      if (down.size >= 48) stop(down.keys().next().value);
      const value = press(ch, pitch, velocity / 127);
      if (value) down.set(key, { value });
    } else if (type === 8 || type === 9) {
      if (pedal.has(channel) && down.has(key)) down.get(key).held = true;
      else stop(key);
    }
  }
  return { receive, panic };
}
function performanceTake(events, at, bpm, tracks, make) {
  const lanes = new Map();
  for (const { sound, beat, pitch, duration, velocity } of events) {
    const id = JSON.stringify(sound);
    const t = tracks[sound.index];
    const rate = bpm / 60;
    if (!lanes.has(id)) {
      const lane = t?.asset
        ? {
            ...t,
            name: t.name.slice(0, 220) + ' · Played',
            clips: [],
            mute: false,
            solo: false,
            volume: undefined,
            echo: 0,
            drive: 0,
            tone: 1,
            pan: 0,
            rate: 1,
            gain: sound.level,
          }
        : make('Played · ' + sound.voice, sound.voice, [], 0.25, [], 3, 0.55);
      lanes.set(id, lane);
    }
    const lane = lanes.get(id);
    if (t?.asset) {
      const transpose = sound.pad
        ? 0
        : Math.max(-24, Math.min(24, pitch - sound.root));
      const length = Math.min(
        sound.pad ? Infinity : duration,
        (sound.length * rate) / 2 ** (transpose / 12),
      );
      lane.clips.push([
        at + beat,
        length,
        sound.offset * rate,
        velocity,
        Math.min(0.006, length / 4),
        Math.min(0.025, length / 4),
        transpose,
        false,
      ]);
    } else {
      lane.notes.push([beat, pitch, Math.min(128, duration), velocity]);
      lane.period = Math.max(lane.period, beat + duration + 0.18);
      lane.clips = [[at, lane.period, 0]];
    }
  }
  return [...lanes.values()];
}
if (typeof module !== 'undefined')
  module.exports = { humNotes, midiGate, pinLabel, performanceTake };
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  window.startPins = (d) => {
    const cue = $('pinCue');
    d.pins = [];
    cue.hidden = false;
    cue.textContent =
      'Click the timeline as you say “here” to mark a layer and time.';
    document.body.classList.add('pinning');
    d.mark = (e) => {
      const lane = e.target.closest('.regions,#times');
      if (!lane || e.button !== 0) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.type !== 'pointerdown' || d.closing) return;
      const rect = lane.getBoundingClientRect(),
        beat = clamp(
          ((e.clientX - rect.left) / rect.width) * song.bars * 4,
          0,
          song.bars * 4 - 0.001,
        );
      const i = Number(lane.id.slice(4)),
        label =
          lane.id === 'times'
            ? 'Timeline'
            : 'Layer ' + (i + 1) + ' “' + song.tracks[i].name + '”';
      if (d.pins.length >= 12) {
        cue.textContent = '12 pins marked. Finish dictation to review.';
        return;
      }
      const mark = pinLabel(label, beat, song.bpm);
      window.linkDictationPoint?.(e);
      d.pins.push(
        mark +
          ' · ' +
          ((Date.now() - d.started) / 1000).toFixed(1) +
          's into dictation' +
          (d.text ? ' after “' + d.text.slice(-50) + '”' : ''),
      );
      cue.textContent = 'Pin ' + d.pins.length + ' · ' + mark;
    };
    for (const type of ['pointerdown', 'mousedown', 'click', 'dblclick'])
      document.addEventListener(type, d.mark, true);
  };
  window.endPins = (d, cancel) => {
    if (!d.mark) return '';
    for (const type of ['pointerdown', 'mousedown', 'click', 'dblclick'])
      document.removeEventListener(type, d.mark, true);
    document.body.classList.remove('pinning');
    $('pinCue').hidden = true;
    return cancel || !d.pins.length
      ? ''
      : '\nTimeline points in speaking order\n' +
          d.pins.map((p, i) => i + 1 + '. ' + p).join('\n');
  };
  window.performRequest = (q) => {
    if (
      !/^(?:let me |i want to |can i )?hum\b|(?:map|put|assign|load).{0,100}\b(?:my keys|keyboard|midi keys|pad \d+)\b/i.test(
        q,
      )
    )
      return false;
    const normal = (text) =>
      text
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
    const source = song.tracks.reduce((best, t, i) => {
      const n = normal(t.name);
      return t.asset &&
        n &&
        (' ' + normal(q) + ' ').includes(' ' + n + ' ') &&
        (best < 0 || n.length > normal(song.tracks[best].name).length)
        ? i
        : best;
    }, -1);
    $('prompt').value = '';
    performPanel(
      source === -1 ? idx : source,
      Number(q.match(/pad (\d+)/i)?.[1] || 0),
    );
    return true;
  };
  function performPanel(initial, requestedPad = 0, io = bridge) {
    if (locked() || $('modal').open) return;
    if (playing) {
      halt();
      paintTransport();
    }
    const at = head,
      sec = 60 / song.bpm,
      owner = {},
      dialog = $('modal');
    const choices = [
      'bell',
      'fm',
      'pluck',
      'saw',
      'sine',
      'pad',
      '808',
      'kick',
      'hat',
      'snare',
    ];
    const sampleOptions = song.tracks
      .map((t, i) =>
        t.asset
          ? '<option value="' +
            i +
            '">' +
            (i + 1) +
            ' · ' +
            esc(t.name) +
            '</option>'
          : '',
      )
      .join('');
    modal(
      'Perform',
      '<div id="performBox">' +
        '<div class="io"><button id="humNow" class="primary">Hum / voice memo</button><button id="openMidi">Connect MIDI</button><button id="captureNotes">Record keys</button><button id="stopKeys">Stop sounds</button></div>' +
        '<div class="strip"><div id="devices">Play below or connect your USB keyboard. Use headphones for mic input.</div><div id="perfMessage" role="status"></div></div>' +
        '<div class="io"><label>Sound<select id="playSource">' +
        choices.map((x) => '<option>' + x + '</option>').join('') +
        sampleOptions +
        '</select></label>' +
        '<label>Root MIDI<input id="keyRoot" type="number" min="0" max="127" value="60"></label><label>Start · sec<input id="sampleAt" type="number" min="0" step=".01"></label><label>Length · sec<input id="sampleLen" type="number" min=".03" max="12" step=".05" value="1"></label><button id="playSlice">Test</button></div>' +
        '<div class="keys" id="testKeys"></div>' +
        '<div class="io"><strong>Pad bank</strong><button id="bindPad">Assign sound</button><button id="learnPad">Learn MIDI</button><button id="resetPad">Clear pad</button><button id="storePads">Save mapping</button></div>' +
        '<div id="padGrid" class="bank"></div><small>Choose a pad, assign the current sound, then press Learn MIDI and hit the physical pad. Mappings use note and channel. Assigned pads take priority over keys.</small>' +
        '<div class="strip"><div id="takeStatus">Take starts at ' +
        clock(at * sec) +
        ' · bar ' +
        (Math.floor(at / 4) + 1) +
        '</div><div class="io"><button id="hearTake">Hear take</button><button id="saveMemo">Save WAV</button><button id="shareHum" hidden>Share take</button><button id="voiceKeys">Try on sound</button><button id="useTake">Add take</button><button id="keepSound" hidden>Add preview</button><button id="chatTake">Draft for chat</button></div></div></div>',
      'performance',
    );
    const say = (text) => {
      $('perfMessage').textContent = text;
    };
    const context = previewContext(owner);
    context.resume().catch(fail);
    let closed = false,
      working = false,
      mic = false,
      timer,
      armed = false,
      startTime,
      memo,
      events = [],
      midi = false,
      learn = false,
      selected = clamp(requestedPad - 1, 0, 15),
      patches = new Map();
    const saved = song.performance || {};
    const pads = sequence(16, (i) => {
      const p = saved.pads?.[i];
      return p && typeof p === 'object' ? clone(p) : {};
    });
    const source = $('playSource');
    function validSound(s) {
      return (
        s &&
        (s.index == null
          ? choices.includes(s.voice)
          : Number.isInteger(s.index) &&
            song.tracks[s.index]?.asset &&
            song.tracks[s.index].name === s.name &&
            num(s.offset, 0, buffers[s.index].duration) &&
            num(s.length, 0.001, 12) &&
            num(s.root, 0, 127) &&
            num(s.level, 0, 1.5))
      );
    }
    for (const p of pads) if (!validSound(p.sound)) delete p.sound;
    function choose() {
      const i = Number(source.value),
        t = song.tracks[i],
        buf = buffers[i];
      for (const id of ['keyRoot', 'sampleAt', 'sampleLen'])
        $(id).disabled = !buf;
      if (!buf) return;
      const c = t.clips.find(([a, n]) => a <= at && a + n > at) || t.clips[0];
      const pos = c
        ? ((c[2] +
            (at >= c[0] && at < c[0] + c[1] ? at - c[0] : 0) *
              clipSpeed(t, c)) *
            sec) %
          buf.duration
        : 0;
      let offset = Math.floor(pos * sr),
        data = buf.getChannelData(0);
      const end = Math.min(data.length, offset + sr * 3);
      while (offset < end && Math.abs(data[offset]) < 0.018) offset++;
      if (offset === end) offset = Math.floor(pos * sr);
      $('sampleAt').value = (offset / sr).toFixed(4);
      $('keyRoot').value = pitchAt(data, offset, sr) || 60;
    }
    source.onchange = choose;
    if (
      song.tracks[initial]?.asset &&
      ((initial === idx && focus) ||
        requestedPad ||
        !validSound(saved.keys) ||
        initial !== idx)
    )
      source.value = String(initial);
    else if (validSound(saved.keys))
      source.value = String(saved.keys.index ?? saved.keys.voice);
    choose();
    if (validSound(saved.keys) && String(saved.keys.index) === source.value) {
      $('sampleAt').value = saved.keys.offset;
      $('sampleLen').value = saved.keys.length;
      $('keyRoot').value = saved.keys.root;
    }
    function current(pad = false) {
      const i = Number(source.value);
      if (!Number.isInteger(i)) return { voice: source.value, pad };
      const buf = buffers[i],
        offset = clamp(
          +$('sampleAt').value,
          0,
          Math.max(0, buf.duration - 0.03),
        );
      const length = Math.min(
        buf.duration - offset,
        clamp(+$('sampleLen').value, 0.03, 12),
      );
      return {
        index: i,
        name: song.tracks[i].name,
        offset,
        length,
        root: clamp(Math.round(+$('keyRoot').value), 0, 127),
        pad,
        level: clamp(song.tracks[i].gain, 0.1, 0.85),
      };
    }
    function draw() {
      $('padGrid').innerHTML = pads
        .map(
          (p, i) =>
            '<button id="perfPad' +
            i +
            '" class="' +
            (i === selected ? 'active' : '') +
            '"><small>' +
            String(i + 1).padStart(2, '0') +
            ' · ' +
            (p.link ? esc(p.link) : 'Unmapped') +
            '</small>' +
            esc(p.sound?.name || p.sound?.voice || 'Empty') +
            '</button>',
        )
        .join('');
      pads.forEach((p, i) =>
        on('perfPad' + i, () => {
          selected = i;
          learn = false;
          draw();
          if (p.sound) press(-1, p.sound.root ?? 60, 0.86, i);
        }),
      );
      $('learnPad').textContent = learn ? 'Hit a pad…' : 'Learn MIDI';
    }
    draw();
    on('bindPad', () => {
      pads[selected].sound = current(true);
      draw();
    });
    on('learnPad', () => {
      learn = !learn;
      draw();
      say(
        learn ? 'Hit the MIDI pad to bind pad ' + (selected + 1) : 'Learn off',
      );
    });
    on('resetPad', () => {
      learn = false;
      pads[selected] = {};
      draw();
    });
    on('storePads', async () => {
      if (
        await edit((s) => {
          s.performance = { pads: clone(pads), keys: current() };
        })
      )
        say(
          'Mapping saved in this session. Save the project to carry it with you.',
        );
    });

    const live = new Set();
    const nowBeat = () => Math.max(0, (context.currentTime - startTime) / sec);
    function release(v, force = false) {
      if (v.done) return;
      if (v.event && !v.sound.pad)
        v.event.duration = clamp(nowBeat() - v.event.beat, 0.03, 128);
      if (!force && v.sound.pad) return;
      v.done = true;
      const now = context.currentTime;
      v.g.gain.cancelScheduledValues(now);
      v.g.gain.setTargetAtTime(0, now, 0.009);
      v.src.stop(now + 0.05);
    }
    function press(ch, n, velocity, slot, custom) {
      if (closed || mic || working) return;
      const link = ch + 1 + ' / ' + n;
      if (learn && ch >= 0) {
        for (const p of pads) if (p.link === link) delete p.link;
        pads[selected].link = link;
        pads[selected].sound ??= current(true);
        learn = false;
        draw();
        say('Mapped channel ' + (ch + 1) + ' note ' + n);
        return;
      }
      const i =
        slot ??
        (ch >= 0 ? pads.findIndex((p) => p.link === link && p.sound) : -1);
      const sound = custom || pads[i]?.sound || current();
      if (sound.pad) n = sound.root ?? 60;
      if (sound.index != null && Math.abs(n - sound.root) > 24) {
        say('Sample range is ±24 semitones. Adjust the root note.');
        return;
      }
      const key = $('perfKey' + n),
        pad = $('perfPad' + i);
      const src = context.createBufferSource(),
        g = context.createGain();
      let len,
        offset = 0;
      if (sound.index != null) {
        src.buffer = buffers[sound.index];
        offset = sound.offset;
        src.playbackRate.value = 2 ** ((n - sound.root) / 12);
        len = sound.length / src.playbackRate.value;
      } else {
        const id = sound.voice + ':' + n + ':' + !!sound.pad;
        if (!patches.has(id)) {
          if (patches.size >= 32) patches.delete(patches.keys().next().value);
          patches.set(
            id,
            synth(
              layer(
                'Live',
                sound.voice,
                [[0, n, sound.pad ? 0.3 : 2.8, 1]],
                3,
                [],
                0,
              ),
              1,
            ),
          );
        }
        src.buffer = patches.get(id);
        len = sound.pad ? 0.45 : 3;
      }
      if (live.size >= 32) {
        const first = live.values().next().value;
        release(first, true);
        live.delete(first);
      }
      const time = context.currentTime,
        amp = velocity * (sound.level ?? 0.55);
      g.gain.setValueAtTime(0, time);
      g.gain.linearRampToValueAtTime(amp, time + Math.min(0.004, len / 4));
      g.gain.setValueAtTime(amp, time + len * 0.85);
      g.gain.linearRampToValueAtTime(0, time + len);
      src.connect(g).connect(context.destination);
      const v = { src, g, sound };
      live.add(v);
      if (armed && events.length < 1024) {
        startTime ??= time;
        v.event = {
          sound,
          beat: nowBeat(),
          pitch: n,
          velocity,
          duration: sound.pad ? 0.3 : len / sec,
        };
        events.push(v.event);
      }
      key?.classList.add('hit');
      pad?.classList.add('hit');
      src.onended = () => {
        live.delete(v);
        key?.classList.remove('hit');
        pad?.classList.remove('hit');
      };
      src.start(time, offset);
      src.stop(time + len);
      say(
        (sound.name || sound.voice) +
          ' · ' +
          vocalNote(n) +
          ' · ' +
          Math.round(velocity * 127) +
          (armed ? ' · ' + events.length + ' events' : ''),
      );
      return v;
    }
    const gate = midiGate(press, release);
    function silence() {
      endReplay();
      gate.panic();
      for (const v of live) release(v, true);
    }

    on('playSlice', () => {
      const s = current();
      press(-1, s.root ?? 60, 0.83);
    });
    const kb = $('testKeys');
    for (let n = 48; n <= 72; n++) {
      let k = document.createElement('button');
      k.id = 'perfKey' + n;
      k.title = vocalNote(n);
      k.setAttribute('aria-label', k.title);
      if ([1, 3, 6, 8, 10].includes(n % 12)) k.className = 'black';
      if (n % 12 === 0) k.textContent = k.title;
      let v;
      k.onpointerdown = (e) => {
        k.setPointerCapture(e.pointerId);
        v = press(-1, n, 0.8);
      };
      k.onlostpointercapture = () => {
        if (v) release(v);
        v = null;
      };
      k.onclick = (e) => {
        if (!e.detail) press(-1, n, 0.8);
      };
      kb.append(k);
    }
    function devices(list) {
      $('devices').textContent = list.length
        ? 'MIDI · ' + list.join(' · ')
        : 'Listening for a CoreMIDI keyboard or pad controller…';
    }
    window.performanceInput = (kind, payload) => {
      if (closed || !midi) return;
      if (kind === 'devices') devices(payload);
      if (kind === 'lost') gate.panic(payload + '/');
      if (kind === 'events') payload.forEach(gate.receive);
    };
    on('openMidi', async () => {
      try {
        midi = !midi;
        if (midi) {
          await context.resume();
          if (closed || !midi) return;
          const list = await bridge('midiOpen');
          if (!closed && midi) devices(list);
        } else {
          silence();
          await bridge('midiClose');
          $('devices').textContent = 'MIDI off';
        }
      } catch (e) {
        midi = false;
        say(e.message);
      }
      if (!closed)
        $('openMidi').textContent = midi ? 'Disconnect MIDI' : 'Connect MIDI';
    });
    function buttons() {
      $('humNow').textContent = mic ? 'Stop mic' : 'Hum / voice memo';
      $('humNow').classList.toggle('hot', mic);
      $('humNow').disabled = working || armed;
      $('captureNotes').textContent = armed ? 'Finish keys' : 'Record keys';
      $('captureNotes').classList.toggle('hot', armed);
      $('captureNotes').disabled = working || mic;
      for (const id of ['hearTake', 'useTake', 'chatTake', 'saveMemo']) {
        $(id).disabled =
          working ||
          mic ||
          armed ||
          (id === 'saveMemo'
            ? !memo
            : id === 'hearTake'
              ? !memo && !events.length
              : !events.length);
      }
      if (mic || armed || working) {
        mappedTake = null;
        $('keepSound').hidden = true;
      }
      $('voiceKeys').disabled = working || mic || armed || !events.length;
      $('shareHum').hidden = !window.studioLinked?.() || !memo || mic || working || armed;
      $('storePads').disabled = working || mic || armed;
    }
    const summary = () =>
      events
        .map((e) => vocalNote(e.pitch))
        .slice(0, 32)
        .join('  ');
    function review() {
      $('takeStatus').textContent = events.length
        ? events.length + ' notes · ' + summary()
        : memo
          ? 'No steady pitch detected. Save the recording or try humming a single clear line.'
          : 'No notes captured.';
      buttons();
    }
    function finishKeys() {
      silence();
      armed = false;
      clearInterval(timer);
      review();
    }
    on('captureNotes', () => {
      if (armed) return finishKeys();
      silence();
      memo = null;
      startTime = null;
      events = [];
      armed = true;
      buttons();
      say(
        'Ready · recording starts on the first key or pad. Up to 30 seconds.',
      );
      timer = setInterval(() => {
        if (startTime != null && nowBeat() * sec >= 30) finishKeys();
      }, 100);
    });
    async function record() {
      if (closed || working) return;
      working = true;
      buttons();
      try {
        if (mic) {
          mic = false;
          clearTimeout(timer);
          const ref = await io('micEnd');
          if (closed) return;
          memo = await sound({ asset: ref.asset, reverse: false }, song.bpm);
          if (closed) return;
          const notes = humNotes(
            memo.getChannelData(0),
            memo.sampleRate,
            song.bpm,
            pitchAt,
          );
          events = notes.map(([beat, pitch, duration, velocity]) => ({
            beat,
            pitch,
            duration,
            velocity,
            sound: { voice: 'pluck' },
          }));
          review();
          say(
            'Local recording · ' +
              memo.duration.toFixed(1) +
              's. Draft sends notes only. Save WAV to share the audio separately.',
          );
        } else {
          silence();
          say('Starting your microphone…');
          const info = await io('micBegin', '', { monitor: false });
          if (closed) return;
          await io('micArm', '', {
            bpm: song.bpm,
            limit: 30,
            count: 0,
            click: false,
          });
          if (closed) return;
          events = [];
          memo = null;
          mic = true;
          $('takeStatus').textContent =
            'Recording locally · ' + info.input + ' · 30s maximum';
          const poll = async () => {
            if (!mic || closed) return;
            try {
              const m = await io('micMeter');
              if (!mic || closed) return;
              say(
                'Recording · ' +
                  Number(m.time).toFixed(1) +
                  's · ' +
                  vocalNote(m.note) +
                  (m.clipped ? ' · clipping' : ''),
              );
              if (m.full || m.interrupted) return record();
              timer = setTimeout(poll, 85);
            } catch {
              if (mic && !closed) record();
            }
          };
          timer = setTimeout(poll, 100);
        }
      } catch (e) {
        mic = false;
        if (!closed) {
          await io('micCancel').catch(() => {});
          say(e.message);
        }
      } finally {
        working = false;
        if (!closed) buttons();
      }
    }
    on('humNow', record);
    let replay = [],
      mappedTake;
    function endReplay() {
      for (const h of replay) clearTimeout(h);
      replay = [];
    }
    on('hearTake', () => {
      endReplay();
      silence();
      if (memo) {
        const src = context.createBufferSource();
        src.buffer = memo;
        const g = context.createGain();
        src.connect(g).connect(context.destination);
        const v = { src, g, sound: {} };
        live.add(v);
        src.onended = () => live.delete(v);
        src.start();
      } else playNotes(events);
    });
    function playNotes(notes) {
      silence();
      for (const e of notes) {
        replay.push(
          setTimeout(
            () => {
              const v = press(-1, e.pitch, e.velocity, -1, e.sound);
              if (v)
                replay.push(
                  setTimeout(() => release(v), e.duration * sec * 1000),
                );
            },
            e.beat * sec * 1000,
          ),
        );
      }
    }
    on('stopKeys', silence);
    on('shareHum', async () => {
      try {
        await window.linkHum(memo, events, at);
        say('Shared locally. Tell your linked agent to listen to this take.');
      } catch (e) { say(e.message); }
    });
    on('saveMemo', async () => {
      try {
        if (
          await bridge('export', encode(wav(memo)), {
            name: 'TEMPU voice memo',
          })
        )
          say('Saved WAV. Attach it to your conversation here or elsewhere.');
      } catch (e) {
        say(e.message);
      }
    });
    on('voiceKeys', () => {
      const s = current();
      const sorted = events.map((e) => e.pitch).sort((a, b) => a - b);
      const octave =
        s.index == null
          ? 0
          : 12 *
            Math.round((s.root - sorted[Math.floor(sorted.length / 2)]) / 12);
      if (
        sorted.some(
          (n) =>
            n + octave > 127 ||
            n + octave < 0 ||
            (s.index != null && Math.abs(n + octave - s.root) > 24),
        )
      )
        return say(
          'Phrase exceeds this sample’s two octave range. Select a synth or adjust the root.',
        );
      const mapped = events.map((e) => ({
        ...e,
        pitch: e.pitch + octave,
        sound: s,
      }));
      mappedTake = mapped;
      $('keepSound').hidden = false;
      playNotes(mapped);
      say(
        'Preview · ' +
          (s.name || s.voice) +
          ' · Add preview keeps this sound. Add take keeps the original take.',
      );
    });
    on('chatTake', () => {
      const phrase = events
        .slice(0, 64)
        .map((e) => [
          +e.beat.toFixed(3),
          e.pitch,
          +e.duration.toFixed(3),
          +e.velocity.toFixed(2),
        ]);
      const field = $('prompt');
      field.value +=
        '\nUse my ' +
        (memo ? 'hummed' : 'played') +
        ' phrase at song beat ' +
        at.toFixed(2) +
        (focus && track() ? ' for “' + track().name + '”' : '') +
        '. Make a new editable melody layer. Keep the original. ' +
        (events.length > 64 ? 'First 64 notes only. ' : '') +
        '[relative beat, MIDI, duration in beats, velocity] ' +
        JSON.stringify(phrase);
      dialog.close();
      document.body.classList.remove('closed');
      field.focus();
    });
    on('useTake', () => addPerformance(events));
    on('keepSound', () => addPerformance(mappedTake));
    async function addPerformance(take) {
      endReplay();
      silence();
      try {
        const lanes = performanceTake(take, at, song.bpm, song.tracks, layer);
        check(
          song.tracks.length + lanes.length <= 64,
          'Not enough layer slots. Record fewer sounds at once.',
        );
        const next = clone(song);
        next.tracks.push(...lanes);
        next.bars = Math.max(
          next.bars,
          ...lanes.flatMap((t) =>
            t.clips.map(([a, n]) => Math.ceil((a + n) / 4)),
          ),
        );
        check(next.bars <= 512, 'Move the playhead earlier.');
        if (await commit(next)) {
          dialog.close();
          setTargets(
            [{ track: song.tracks.length - 1, clip: null }],
            { track: song.tracks.length - 1, clip: null },
            false,
          );
          // A dialog opened from chat otherwise restores textarea focus and routes Undo to the draft.
          $('perform').focus();
          toast(
            'Added ' +
              lanes.length +
              ' performance layer(s). Original preserved.',
          );
        } else say($('toast').textContent);
      } catch (e) {
        say(e.message);
      }
    }
    buttons();
    say(
      'Hum one note at a time for editable notes. Save WAV keeps the actual voice.',
    );
    dialog.onclose = () => {
      closed = true;
      clearTimeout(timer);
      endReplay();
      silence();
      if (mic || working) io('micCancel').catch(fail);
      if (midi) bridge('midiClose').catch(fail);
      window.performanceInput = null;
      releasePreview(owner);
    };
  }
  on('perform', () => performPanel(idx));
  if (window.checking)
    window.testPerformance = async function (wait) {
      const count = song.tracks.length;
      const io = async (op) =>
        op === 'micBegin'
          ? { input: 'Test' }
          : op === 'micEnd'
            ? bridge('testVoice')
            : op === 'micMeter'
              ? { time: 0.4 }
              : true;
      performPanel(idx, 0, io);
      check($('testKeys').children.length === 25, 'Missing keys');
      $('bindPad').click();
      $('captureNotes').click();
      $('perfPad0').click();
      $('captureNotes').click();
      check(!$('useTake').disabled, 'No recorded pad');
      await $('humNow').onclick();
      await $('humNow').onclick();
      check(
        !$('saveMemo').disabled && !$('chatTake').disabled,
        'Synthetic hum failed: ' + $('perfMessage').textContent,
      );
      $('voiceKeys').click();
      check(!$('keepSound').hidden, 'No mapped hum preview');
      const old = $('prompt').value;
      $('chatTake').click();
      check(
        $('prompt').value.includes('hummed') && song.tracks.length === count,
        'Hum draft modified the arrangement',
      );
      $('prompt').value = old;
      await wait();
      performPanel(idx, 0, io);
      await $('humNow').onclick();
      await $('humNow').onclick();
      $('playSource').value = 'fm';
      $('voiceKeys').click();
      await $('keepSound').onclick();
      check(
        song.tracks.length === count + 1 && song.tracks.at(-1).voice === 'fm',
        'Mapped take was not added',
      );
      await wait();
      await historyStep(false);
      check(song.tracks.length === count, 'Undo did not restore session');
      const d = { started: Date.now(), text: 'right here' };
      window.startPins(d);
      const lane = $('lane0'),
        rect = lane.getBoundingClientRect();
      lane.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true,
          clientX: rect.left + rect.width * 0.25,
        }),
      );
      const pin = window.endPins(d, false);
      check(
        pin.includes(song.tracks[0].name) && pin.includes('right here'),
        'Missing timeline pin',
      );
    };
}

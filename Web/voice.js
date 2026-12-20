const rackPresets = {
  Dry: {},
  Natural: {
    amount: 0.65,
    speed: 55,
    human: 0.65,
    squeeze: 0.28,
    deess: 0.37,
    air: 0.14,
  },
  'Hard tune': {
    amount: 1,
    speed: 0,
    squeeze: 0.42,
    air: 0.22,
    deess: 0.38,
    space: 0.13,
  },
  'Airy pop': {
    amount: 0.88,
    speed: 22,
    human: 0.2,
    squeeze: 0.48,
    air: 0.52,
    deess: 0.51,
    space: 0.24,
  },
  'Low double': {
    shift: -12,
    amount: 0.86,
    speed: 11,
    blend: 0.36,
    squeeze: 0.3,
  },
  'High double': { shift: 12, amount: 1, speed: 7, blend: 0.24, space: 0.32 },
};
const vocalLabels = {
  amount: 'Correction',
  speed: 'Retune',
  human: 'Keep bends',
  shift: 'Transpose',
  gate: 'Gate',
  squeeze: 'Compression',
  deess: 'De-ess',
  air: 'Air',
  space: 'Room',
  blend: 'Mix',
};
function vocalPatch(label, v) {
  return {
    ...vocalDefaults,
    root: v.root,
    scale: v.scale,
    ...rackPresets[label],
  };
}
function vocalNote(m) {
  if (!m) return '—';
  let i = Math.round(m);
  return vocalKeys[(i + 120) % 12] + (Math.floor(i / 12) - 1);
}
// Sample across the arrangement, including clip transposition and source offsets.
// Bound pitch analysis on large sessions and ignore the take we are editing.
function backingNotes(s, audio, exclude) {
  const weights = Array(12).fill(0);
  const parts = s.tracks.map((t, i) => ({ t, i })).filter(({ t, i }) =>
    i !== exclude && t.asset && audio[i] && t.gain && !t.mute && !t.vocal &&
    !/\b(kick|snare|drums?|hats?|percussion|clap|noise|fills?|vocals?|voice|tick)\b/i.test(t.name)
  ).sort((a, b) => b.t.gain - a.t.gain).slice(0, 12);
  for (const { t, i } of parts) {
    const b = audio[i], data = b.getChannelData(0);
    // A prime number avoids hitting the same beat in every repeated phrase.
    const steps = 31;
    const length = t.clips.reduce((n, c) => n + c[1], 0);
    for (let step = 0; step < steps; step++) {
      let elapsed = length * (step + 0.5) / steps;
      for (const c of t.clips) {
        if (elapsed >= c[1]) {
          elapsed -= c[1];
          continue;
        }
        const gain = t.gain * gainAt(c, elapsed) * levelAt(t.volume, c[0] + elapsed);
        if (!gain) break;
        const speed = clipSpeed(t, c);
        const pos = ((c[2] + elapsed * speed) * 60 / s.bpm * b.sampleRate) % b.length;
        const frame = Math.floor(c[7] ? b.length - 1 - pos : pos);
        const offset = Math.max(0, frame - 2048);
        const note = pitchAt(data, offset, b.sampleRate) ??
          (b.numberOfChannels > 1 ? pitchAt(b.getChannelData(1), offset, b.sampleRate) : null);
        if (note !== null) {
          const midi = note + Math.round(12 * Math.log2(speed));
          weights[(midi + 120) % 12] += gain;
        }
        break;
      }
    }
  }
  return weights;
}
function inferVocalKey(s, audio = [], exclude = -1) {
  const weights = Array(12).fill(0);
  for (let t of s.tracks) {
    if (t.mute || t.asset || /kick|hat|snare|noise|drum/i.test(t.voice))
      continue;
    for (const [, p, n, v] of t.notes)
      weights[p % 12] += n * v * (p < 52 ? 2 : 1);
  }
  const fromAudio = weights.filter(Boolean).length < 3;
  if (fromAudio) {
    const notes = backingNotes(s, audio, exclude);
    const total = notes.reduce((a, b) => a + b, 0);
    if (total < 1 || notes.filter(w => w > total * 0.04).length < 3) return null;
    weights.splice(0, 12, ...notes);
  }
  let best = null;
  for (const scale of ['major', 'minor'])
    for (let root = 0; root < 12; root++) {
      let intervals = vocalScales[scale],
        score = weights.reduce((sum, w, i) => {
          const j = (i + 12 - root) % 12;
          return (
            sum +
            w *
              (j === 0 ? 1.55 : j === 7 ? 1.2 : intervals.includes(j) ? 1 : -2)
          );
        }, 0);
      if (!best || score > best.score) best = { root, scale, score };
    }
  if (fromAudio) {
    const total = weights.reduce((a, b) => a + b, 0);
    if (best.score < total * 0.8) return null;
    best.source = 'audio';
  }
  return best;
}
function vocalStyle(q, v) {
  let style = /\b(?:t[ -]?pain|hard[ -]?tun\w*|robotic|instant pitch)\b/i.test(
    q,
  )
    ? 'Hard tune'
    : /\b(?:natural|subtle|gentle)\b/i.test(q)
      ? 'Natural'
      : /airy|pop vocal/i.test(q)
        ? 'Airy pop'
        : /\b(?:dry|bypass)\b/i.test(q)
          ? 'Dry'
          : null;
  if (!style) return null;
  let s = vocalPatch(style, v),
    key = q.match(/\b([A-G])\s*([#b♭♯]|flat|sharp)?\s+(major|minor)\b/i);
  if (key) {
    s.root =
      (vocalKeys.indexOf(key[1].toUpperCase()) +
        (/^(#|♯|sharp)$/i.test(key[2]) ? 1 : key[2] ? -1 : 0) +
        12) %
      12;
    s.scale = key[3].toLowerCase();
  }
  return s;
}
function inputVoiceRequest(q) {
  if (
    referenceRequest(q, focus) ||
    (songBrief(q, focus, song) && !/mic|monitor|while i sing/i.test(q))
  )
    return false;
  if (
    !/\b(mic|microphone|monitor(?:ing)?|as i sing|while i sing|live vocal|record(?:ing)? (?:my )?vocals?)\b/i.test(
      q,
    ) &&
    (targets(focus).length || song.tracks.some((t) => t.asset))
  )
    return false;
  if (
    !/auto[ -]?tun|t[ -]?pain|pitch correct|hard[ -]?tun|live vocal|vocal (?:chain|preset)|monitor my voice|record (?:my )?vocals?/i.test(
      q,
    )
  )
    return false;
  $('prompt').value = '';
  voicePanel(false, q);
  return true;
}
function placeTake(session, t, start, offset, v) {
  let slip = (offset * session.bpm) / 60000;
  const source = Math.max(0, slip),
    at = start + Math.max(0, -slip);
  const grid = Math.round(t.period * 4) / 4;
  if (Math.abs(t.period - grid) < 0.0002) t.period = grid;
  const n = Math.min(t.period - source, 2048 - at);
  check(n > 0.005, 'Not enough timeline remaining. Move the playhead earlier.');
  t.period = Math.max(0.25, t.period);
  t.clips = [[at, n, source, 1, Math.min(0.006, n / 4), Math.min(0.02, n / 4)]];
  if (
    v.blend > 0 &&
    ['amount', 'shift', 'gate', 'squeeze', 'air', 'deess', 'space'].some(
      (k) => v[k],
    )
  )
    t.vocal = clone(v);
  session.tracks.push(t);
  session.bars = Math.max(session.bars, Math.min(512, Math.ceil((at + n) / 4)));
}
async function recoverTake() {
  if (locked() || $('modal').open) return;
  if (song.tracks.length >= 64)
    return toast('Make room for another layer first.');
  halt();
  busy = true;
  try {
    const t = await audioLayer(await bridge('lastTake'), song.tracks.length);
    const next = clone(song);
    placeTake(next, t, head >= 2048 ? 0 : head, 0, vocalDefaults);
    busy = false;
    if (await commit(next)) {
      idx = song.tracks.length - 1;
      ci = 0;
      view = 'arrange';
      setTargets([{ track: idx, clip: null }], { track: idx, clip: null });
      toast('Recovered the last dry recording.');
    }
  } catch (e) {
    fail(e);
  } finally {
    busy = false;
  }
}
function auditionMix(session, audio, index, take, rendered, withSong) {
  const lead = { ...take, mute: false, solo: false };
  if (!withSong) return [{ ...session, tracks: [lead] }, [rendered]];
  // Respect the backing mix while always auditioning the selected take once.
  const tracks = session.tracks.map((t, i) => i === index ? lead
    : { ...t, mute: !audible(t, session), solo: false });
  return [{ ...session, tracks }, audio.map((b, i) => i === index ? rendered : b)];
}
function voicePanel(editing = false, brief = '', io = bridge) {
  if (locked() || $('modal').open) return;
  if (editing && !track()?.asset) return toast('Select an audio layer first.');
  if (!editing && song.tracks.length >= 64)
    return toast('Make room for another layer first.');
  halt();
  paintTransport();
  const original = track(),
    selectedIndex = idx,
    session = song,
    dialog = $('modal');
  const start = head >= 2048 ? 0 : head;
  let v = { ...vocalDefaults },
    initial = editing ? original.vocal : null;
  if (!editing)
    try {
      initial = validateVocal(JSON.parse(localStorage.vocalChain || '{}'));
    } catch {}
  Object.assign(v, initial);
  const guessed = inferVocalKey(song, buffers, editing ? selectedIndex : -1);
  if (brief && guessed && v.scale === 'chromatic') {
    v.root = guessed.root;
    v.scale = guessed.scale;
  }
  const matched = brief && vocalStyle(brief, v);
  if (matched) v = matched;
  let stream = false,
    armed = false,
    working = false,
    leaving = false,
    saving = false,
    agentBusy = false,
    rehearsalTimer,
    timer,
    backing,
    commitRef,
    preview,
    revision = 0;
  const options = (items) =>
    items
      .map(([key, label]) => `<option value="${key}">${label}</option>`)
      .join('');
  modal(
    editing ? 'Voice FX' : 'Record audio',
    `<div class="vstack">
 ${
   editing
     ? `<div class="vline"><b>${esc(original.name)}</b><span>Whole layer · original retained</span></div>`
     : `<div class="vmeter"><div><b id="vDevice">System input</b><span id="vInfo">Bar ${+(start / 4 + 1).toFixed(2)} · ${song.bpm} BPM</span></div><div class="vread"><b id="vTime">00:00</b><span id="vNote">Pitch —</span></div>
 <div class="vrail"><div id="vLevel"></div></div><small id="vPeak">Input off</small></div>
 <div class="vline vsetup"><label>Count-in<select id="vLead"><option value="0">Off</option><option value="4" selected>1 bar</option><option value="8">2 bars</option></select></label>
 <label><input type="checkbox" id="vClick">Click</label>
 <label><input type="checkbox" id="vBacking" ${song.tracks.length ? 'checked' : 'disabled'}>Play song</label>
 <label title="Positive values trim the start of the recording">Offset <input id="vOffset" type="number" step="1" min="-250" max="250" value="0"> ms</label></div>
 <div class="vline"><label><input type="checkbox" id="vMonitor">Monitor in headphones</label><input id="vGain" type="range" min="0" max="85" value="30" aria-label="Monitor volume" disabled>${btn('vConnect', 'Check input', 'outline')}</div>`
 }
 <div class="vline"><b>Vocal chain</b><div class="vgroup"><select id="vRoot" aria-label="Key">${options(vocalKeys.map((x, i) => [i, x]))}</select><select id="vScale" aria-label="Scale">${options(Object.entries({ chromatic: 'Chromatic', major: 'Major', minor: 'Minor', pentatonic: 'Minor pentatonic', harmonic: 'Harmonic minor' }))}</select>
 ${guessed ? btn('vGuess', 'Use ' + vocalKeys[guessed.root] + ' ' + guessed.scale, '', guessed.source === 'audio' ? 'Estimate from backing audio. Confirm by ear.' : 'Estimate from MIDI layers') : ''}</div></div>
 <div class="vpresets">${Object.keys(rackPresets)
   .map((n, i) => btn('vPreset' + i, n))
   .join('')}</div>
 <div class="vknobs">${Object.entries(vocalLabels)
   .map(
     ([id, n]) =>
       `<label>${n}<output id="o${id}"></output><input type="range" id="r${id}" min="${id === 'shift' ? -12 : 0}" max="${id === 'shift' ? 12 : id === 'speed' ? 200 : 100}" step="${id === 'shift' ? 0.1 : 1}"></label>`,
   )
   .join('')}</div>
 <div class="vask"><input type="text" maxlength="500" id="vBrief" aria-label="Ask agent for a vocal chain" placeholder="Try “T-Pain tuning in F minor, tight and bright”">${btn('vDesign', 'Ask ' + (provider === 'local' ? 'Local AI' : provider === 'codex' ? 'Codex' : 'Claude'))}</div>
 <small id="vStatus" role="status"></small></div>`,
    'voicePanel',
  );
  const footer = document.createElement('div');
  footer.className = 'vfoot';
  footer.innerHTML = editing
    ? `<label><input id="vMix" type="checkbox" ${session.tracks.length > 1 ? 'checked' : 'disabled'}> With song</label>${btn('vPreview', 'Hear FX')}${btn('vDry', 'Hear dry')}${btn('vStop', 'Stop')}${btn('vApply', 'Apply to layer', 'light')}`
    : `<label>Length <select id="vBars"><option value="0">Free · 5 min max</option><option value="1">1 bar</option><option value="2">2 bars</option><option value="4">4 bars</option><option value="8">8 bars</option><option value="16">16 bars</option></select></label>${song.tracks.length ? btn('vRehearse', 'Rehearse', 'outline', 'Play backing without recording') : '<small>Dry audio preserved</small>'}${btn('vCommit', 'Record', 'recBtn')}`;
  dialog.appendChild(footer);
  const say = (message) => {
    if (!leaving) $('vStatus').textContent = message;
  };
  const caught = (e) => say(e.message || String(e));
  const params = () => ({
    ...rackSettings(v),
    monitor: !!$('vMonitor')?.checked,
    volume: +($('vGain')?.value || 0) / 100,
  });
  function stopPreview() {
    clearTimeout(rehearsalTimer);
    preview?.stop();
    if (!armed && !backing) releasePreview('voice');
    preview = null;
    revision++;
  }
  function update() {
    if (editing) stopPreview();
    $('vScale').value = v.scale;
    $('vRoot').value = v.root;
    $('vRoot').disabled = v.scale === 'chromatic';
    for (const k in vocalLabels) {
      let factor = ['speed', 'shift'].includes(k) ? 1 : 100;
      $('r' + k).value = v[k] * factor;
      $('o' + k).textContent =
        +(v[k] * factor).toFixed(1) +
        (k === 'shift' ? ' st' : k === 'speed' ? ' ms' : '%');
    }
    Object.keys(rackPresets).forEach((label, i) => {
      const p = vocalPatch(label, v);
      $('vPreset' + i).classList.toggle(
        'selected',
        Object.keys(p).every((k) => p[k] === v[k]),
      );
    });
    if (stream) io('micSettings', '', params()).catch(caught);
  }
  for (let k in vocalLabels)
    $('r' + k).oninput = (e) => {
      v[k] = +e.target.value / (['shift', 'speed'].includes(k) ? 1 : 100);
      update();
    };
  $('vScale').onchange = (e) => {
    v.scale = e.target.value;
    update();
  };
  $('vRoot').onchange = (e) => {
    v.root = +e.target.value;
    update();
  };
  if (guessed)
    on('vGuess', () => {
      v.root = guessed.root;
      v.scale = guessed.scale;
      update();
    });
  Object.keys(rackPresets).forEach((key, i) =>
    on('vPreset' + i, () => {
      v = vocalPatch(key, v);
      update();
    }),
  );
  const draw = () => {
    if (leaving || editing) return;
    $('vConnect').textContent = stream ? 'Input off' : 'Check input';
    $('vCommit').textContent = saving
      ? 'Saving…'
      : commitRef
        ? 'Retry insert'
        : armed
          ? 'Stop & keep take'
          : 'Record';
    if ($('vRehearse')) $('vRehearse').disabled = armed || saving || working || !!commitRef;
    $('vCommit').disabled = working || saving || agentBusy;
    $('vConnect').disabled = armed || saving || working || !!commitRef;
    $('vMonitor').disabled = working || saving || !!commitRef;
    $('vGain').disabled = !$('vMonitor').checked;
    $('vDesign').disabled = armed || agentBusy || working || saving;
    document
      .querySelectorAll('.vsetup input,.vsetup select,#vBars')
      .forEach(
        (el) =>
          (el.disabled =
            armed ||
            working ||
            saving ||
            (el.id === 'vBacking' && !song.tracks.length)),
      );
    dialog.classList.toggle('capturing', armed);
    $('close').disabled = armed || saving;
  };
  $('vBrief').value = brief;
  on('vDesign', async () => {
    const q = $('vBrief').value.trim();
    if (!q || agentBusy || armed) return;
    if (!status[provider]) {
      say('Connect your agent in Settings → Agents first.');
      return;
    }
    agentBusy = true;
    draw();
    $('vDesign').disabled = true;
    say('Designing a chain from your text and settings…');
    try {
      const result = decodePlan(
        await bridge(
          'agent',
          'Return only JSON {"vocal":{...},"message":"one short explanation"} for a single microphone vocal chain. ' +
            vocalInstructions +
            ' Current settings: ' +
            JSON.stringify(v) +
            ' Estimated backing key: ' +
            JSON.stringify(guessed) +
            ' Request: ' +
            q,
          { provider, kind: 'Vocal chain' },
        ),
      );
      if (leaving) return;
      const patch = validateVocal(result.vocal);
      check(Object.keys(patch).length, 'No vocal controls returned.');
      v = { ...v, ...patch };
      update();
      say(String(result.message || 'Chain updated.').slice(0, 220));
    } catch (e) {
      caught(e);
    } finally {
      agentBusy = false;
      if (!leaving) {
        $('vDesign').disabled = false;
        draw();
      }
    }
  });
  $('vBrief').onkeydown = (e) => {
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      $('vDesign').click();
    }
  };
  dialog.oncancel = (e) => {
    if (armed || saving) {
      e.preventDefault();
      say('Stop to keep this take. You can undo the new layer afterward.');
    }
  };
  dialog.onclose = () => {
    if (dialog.open) return;
    leaving = true;
    revision++;
    clearTimeout(timer);
    backing?.stop();
    backing = null;
    stopPreview();
    footer.remove();
    $('close').disabled = false;
    if (!editing) {
      clearTimeout(rehearsalTimer);
      io('micCancel').catch(() => {});
      localStorage.vocalChain = JSON.stringify(v);
    }
  };
  update();
  if (editing) {
    say(
      'Audition the selected layer from the playhead. Use chat for edits confined to selected clips.',
    );
    on('vStop', stopPreview);
    $('vMix').onchange = stopPreview;
    async function hear(dry) {
      stopPreview();
      const id = revision;
      try {
        const ctx = previewContext('voice');
        await ctx.resume();
        let t = clone(original);
        if (dry) delete t.vocal;
        else t.vocal = clone(v);
        const b = await sound(t, song.bpm);
        if (leaving || revision !== id) return;
        const from = t.clips.some(([a, n]) => a <= start && a + n > start)
          ? start
          : (selectedClip()?.[0] ?? t.clips[0]?.[0] ?? 0);
        const mix = $('vMix').checked;
        const [score, sources] = auditionMix(session, buffers, selectedIndex, t, b, mix);
        preview = graph(
          ctx,
          score,
          sources,
          from,
          Math.min(song.bars * 4, from + 24),
          ctx.currentTime + 0.03,
        );
        rehearsalTimer = setTimeout(stopPreview, 60 +
          (Math.min(song.bars * 4, from + 24) - from) * 60000 / song.bpm);
        say((dry ? 'Dry take' : 'Vocal FX') + (mix ? ' with song.' : ' solo.') + ' Track mix retained.');
      } catch (e) {
        if (revision === id) {
          stopPreview();
          caught(e);
        }
      }
    }
    on('vPreview', () => hear(false));
    on('vDry', () => hear(true));
    on('vApply', async () => {
      if (working || agentBusy) return;
      working = true;
      stopPreview();
      const ok = await edit((s) => {
        let t = s.tracks[selectedIndex];
        if (
          v.blend === 0 ||
          !['amount', 'shift', 'gate', 'squeeze', 'air', 'deess', 'space'].some(
            (k) => v[k],
          )
        )
          delete t.vocal;
        else t.vocal = clone(v);
      });
      if (ok) {
        dialog.close();
        $('recordVoice').focus();
      } else say('Could not apply this chain. Check the selected layer.');
      working = false;
    });
    return;
  }
  say(
    matched
      ? 'Preset ready. Confirm the key and enable monitoring to hear it.'
      : brief
        ? 'Press Ask to design this chain. Recording starts only when you press Record.'
        : 'Use wired headphones. Monitor starts off to prevent feedback.',
  );
  draw();
  async function poll() {
    if (!stream || leaving || saving) return;
    try {
      let m = await io('micMeter');
      if (!stream || leaving || saving) return;
      const db = 20 * Math.log10(Math.max(1e-5, m.peak));
      $('vLevel').style.width = clamp(((db + 60) / 60) * 100, 0, 100) + '%';
      $('vPeak').textContent =
        (db < -80 ? '−∞' : db.toFixed(1)) +
        ' dBFS' +
        (m.clipped ? ' · clipped' : '');
      $('vPeak').classList.toggle('warn', !!m.clipped || db > -1);
      $('vTime').textContent =
        m.time < 0
          ? 'In ' + Math.ceil((-m.time * song.bpm) / 60)
          : clock(m.time);
      $('vNote').textContent = m.note
        ? vocalNote(m.note) + ' → ' + vocalNote(m.target)
        : 'Pitch —';
      if (m.interrupted || m.full) {
        if (armed) return finishTake();
        await disconnect();
        say('Input stopped. Check your audio device and reconnect.');
        return;
      }
      timer = setTimeout(poll, 55);
    } catch (e) {
      if (!saving && !leaving) {
        if (armed) return finishTake();
        await disconnect();
        if (!backing && !preview) releasePreview('voice');
        caught(e);
      }
    }
  }
  async function connect() {
    if (stream) return;
    say('Opening system input…');
    const info = await io('micBegin', '', params());
    if (leaving) return;
    stream = true;
    $('vDevice').textContent = info.input;
    $('vInfo').textContent =
      info.rate / 1000 + ' kHz · ~' + info.latency + ' ms reported path';
    say('Check levels before recording. Aim for peaks around −12 dBFS.');
    draw();
    poll();
  }
  async function disconnect() {
    stream = false;
    clearTimeout(timer);
    await io('micCancel');
    if (leaving) return;
    $('vMonitor').checked = false;
    $('vPeak').textContent = 'Input off';
    $('vLevel').style.width = '0';
    $('vNote').textContent = 'Pitch —';
    draw();
  }
  async function task(job) {
    if (working || saving) return;
    working = true;
    draw();
    try {
      await job();
    } catch (e) {
      if (!leaving) {
        await disconnect();
        if (!backing && !preview) releasePreview('voice');
        caught(e);
      }
    } finally {
      working = false;
      draw();
    }
  }
  function stopRehearsal() {
    clearTimeout(rehearsalTimer);
    stopPreview();
    if (!leaving && $('vRehearse')) $('vRehearse').textContent = 'Rehearse';
  }
  if ($('vRehearse')) on('vRehearse', async () => {
    if (preview) {
      stopRehearsal();
      say('Rehearsal stopped. No take saved.');
      return;
    }
    stopRehearsal();
    const id = revision;
    try {
      const end = session.bars * 4;
      if (start >= end) return say('Move the playhead inside the song to rehearse.');
      const ctx = previewContext('voice');
      await ctx.resume();
      if (leaving || revision !== id || armed || working) return;
      preview = graph(ctx, session, buffers, start, end, ctx.currentTime + 0.04);
      $('vRehearse').textContent = 'Stop rehearsal';
      say('Backing only. Use headphones before enabling Monitor. Nothing is being recorded.');
      rehearsalTimer = setTimeout(stopRehearsal, 50 + (end - start) * 60000 / session.bpm);
    } catch (e) {
      stopRehearsal();
      caught(e);
    }
  });
  on('vConnect', () => task(() => (stream ? disconnect() : connect())));
  $('vMonitor').onchange = () =>
    task(async () => {
      if ($('vMonitor').checked) await connect();
      if (stream) await io('micSettings', '', params());
    });
  $('vGain').oninput = update;
  async function finishTake() {
    if (saving) return;
    saving = true;
    stream = false;
    clearTimeout(timer);
    backing?.stop();
    backing = null;
    releasePreview('voice');
    draw();
    try {
      if (!commitRef) commitRef = await io('micEnd');
      armed = false;
      say('Analyzing your dry take…');
      const t = await audioLayer(commitRef, session.tracks.length);
      t.name =
        'Vocal ' +
        (session.tracks.filter((x) => x.name.startsWith('Vocal ')).length + 1);
      const next = clone(session);
      placeTake(next, t, start, clamp(+$('vOffset').value, -250, 250), v);
      if (!(await commit(next)))
        throw Error('Can’t insert take. Try the Dry preset, then retry.');
      idx = song.tracks.length - 1;
      ci = 0;
      view = 'arrange';
      cycle = false;
      head = start;
      setTargets([{ track: idx, clip: null }], { track: idx, clip: null });
      dialog.close();
      $('recordVoice').focus();
      toast(
        commitRef.clipped
          ? 'Take saved with clipped peaks. Reduce input gain before retaking.'
          : t.analysis.peak < 0.002
            ? 'Very quiet take. Check System Settings → Sound → Input.'
            : 'Take added. Choose Voice FX or ask chat to shape it.',
      );
    } catch (e) {
      armed = false;
      if (!leaving) {
        $('vMonitor').checked = false;
        caught(e);
      }
    } finally {
      saving = false;
      draw();
    }
  }
  on('vCommit', () =>
    armed || commitRef
      ? finishTake()
      : task(async () => {
          stopRehearsal();
          await connect();
          if (leaving) return;
          const ctx = $('vBacking').checked && start < song.bars * 4
            ? previewContext('voice') : null;
          if (ctx) await ctx.resume();
          if (leaving) return;

          const count = +$('vLead').value;
          const when = ctx?.currentTime;
          const info = await io('micArm', '', {
            bpm: song.bpm,
            count,
            click: $('vClick').checked,
            limit: Math.min(
              300,
              ((+$('vBars').value || 512) * 240) / song.bpm,
              ((2048 - start) * 60) / song.bpm,
            ),
          });
          if (leaving) return;
          armed = true;
          if (ctx)
            backing = graph(
              ctx,
              song,
              buffers,
              start,
              song.bars * 4,
              Math.max(
                ctx.currentTime,
                (when + ctx.currentTime) / 2 + info.lead,
              ),
            );
          say(
            'Recording dry audio. The final chain stays editable on the new layer.',
          );
        }),
  );
}
async function voiceCheck(wait) {
  const savedLang = localStorage.speechLang;
  localStorage.speechLang = 'en-US';
  const draft = $('prompt'),
    priorText = draft.value;
  const testSpeech = async (op) =>
    op === 'micDictate'
      ? { engine: 'Fixture' }
      : { text: 'high hats', peak: 0.4 };
  draft.value = 'Add kick now';
  draft.setSelectionRange(4, 8);
  await dictate(testSpeech);
  await wait();
  check(
    draft.readOnly && draft.value === 'Add high hats now',
    'Speech preview failed',
  );
  await endDictation(false);
  check(
    !draft.readOnly && draft.value === 'Add hi-hats now',
    'Speech cleanup failed',
  );
  $('speechRaw').click();
  check(draft.value === 'Add high hats now', 'Original words failed');
  $('speechRestore').click();
  check(draft.value === 'Add kick now', 'Draft undo failed');
  await dictate(testSpeech);
  await endDictation(true);
  check(draft.value === 'Add kick now', 'Speech cancel failed');
  if (savedLang === undefined) localStorage.removeItem('speechLang');
  else localStorage.speechLang = savedLang;
  draft.value = priorText;
  toast('');

  voicePanel();
  $('vPreset2').click();
  check(
    $('ramount').value === '100' && $('rspeed').value === '0',
    'Hard tuning controls',
  );
  check(!$('vMonitor').checked, 'Monitoring must default off');
  await wait();
  check(
    $('vCommit') && $('vCommit').offsetWidth > 0,
    'Recording control missing',
  );
  await bridge('shot', 'vocals');
  if (window.voiceAgents) {
    const oldProvider = provider;
    for (const cli of ['codex', 'claude']) {
      provider = cli;
      $('vPreset1').click();
      $('vBrief').value =
        'Set T-Pain hard tuning in F minor. Use amount 1, speed 0, human 0. Keep the microphone off.';
      await $('vDesign').onclick();
      check(
        $('vRoot').value === '5' &&
          $('vScale').value === 'minor' &&
          $('ramount').value === '100' &&
          $('rspeed').value === '0' &&
          !$('vMonitor').checked,
        cli + ' voice chain failed: ' + $('vStatus').textContent,
      );
    }
    provider = oldProvider;
  }
  $('modal').close();
  await wait();
  const old = clone(song),
    oldHead = head,
    prior = before.slice(),
    redo = after.slice();
  let limit;
  const fake = async (op, _, settings) => {
    if (op === 'micBegin')
      return { input: 'Synthetic', rate: 48000, latency: 16 };
    if (op === 'micArm') {
      limit = settings.limit;
      return { lead: 0 };
    }
    if (op === 'micMeter')
      return { time: 0.2, peak: 0.25, note: 58, target: 57 };
    if (op === 'micEnd') return bridge('testVoice');
    return true;
  };
  head = 4;
  voicePanel(false, 'Hard tune in A major', fake);
  await $('vRehearse').onclick();
  check($('vRehearse').textContent === 'Stop rehearsal' && limit === undefined,
    'Rehearsal must play without arming a take');
  $('vBacking').checked = false;
  $('vBars').value = '2';
  $('vCommit').click();
  await wait();
  check(
    limit === 480 / song.bpm && $('vCommit').textContent.includes('Stop'),
    'Capture never armed',
  );
  $('vCommit').click();
  for (let i = 0; i < 16 && $('modal').open; i++) await wait();
  check(
    song.tracks.length === old.tracks.length + 1 &&
      track().clips[0][0] === 4 &&
      track().vocal.root === 9,
    'Missing recorded layer: ' + $('vStatus').textContent,
  );
  const key = track().asset,
    tuned = buffers[idx];
  check(
    tuned.duration > 0.99 && tuned.duration < 1.01,
    'Processed length changed',
  );
  voicePanel(true);
  check($('vMix').checked, 'Voice preview should include backing');
  await $('vPreview').onclick();
  check($('vStatus').textContent.includes('Vocal FX with song'), 'FX preview failed');
  await $('vDry').onclick();
  check($('vStatus').textContent.includes('Dry take with song'), 'Dry preview failed');
  $('vStop').click();
  $('vPreset0').click();
  $('vApply').click();
  for (let i = 0; i < 10 && $('modal').open; i++) await wait();
  check(
    !track().vocal && track().asset === key && buffers[idx] !== tuned,
    'Cannot restore dry source',
  );
  await historyStep(false);
  check(
    track().vocal?.root === 9 && track().asset === key,
    'Vocal undo failed',
  );
  await studioCommand('recoverTake');
  check(
    track().asset === key &&
      !track().vocal &&
      song.tracks.length === old.tracks.length + 2,
    'Dry recovery failed',
  );
  await commit(old, song, false);
  before = prior;
  after = redo;
  idx = ci = 0;
  head = oldHead;
  focus = null;
  panel = '';
  paint();
  await wait();
  localStorage.removeItem('vocalChain');
}
if (typeof module !== 'undefined')
  module.exports = { vocalStyle, placeTake, inferVocalKey };

let timer;
function toast(message, ms = 4200) {
  clearTimeout(timer);
  $('toast').textContent = message;
  if (ms) timer = setTimeout(() => ($('toast').textContent = ''), ms);
}
function fail(e) {
  toast(e.message || String(e), 8000);
}
window.addEventListener('unhandledrejection', (e) => fail(e.reason));
function modal(title, html, style = '') {
  dismissMenu();
  $('modal').className = style;
  $('modal').onclose = null;
  $('modal').oncancel = null;
  $('heading').textContent = title;
  $('contents').innerHTML = html;
  $('modal').showModal();
}
function menu(title, items, note = '') {
  anchoredMenu(title, items, note);
}
function ask(title, value, done) {
  modal(
    title,
    '<input id="answer" maxlength="90" value="' +
      esc(value) +
      '">' +
      btn('ok', 'Apply'),
  );
  $('answer').select();
  on('ok', () => {
    let v = $('answer').value.trim();
    if (v) {
      $('modal').close();
      done(v);
    }
  });
  $('answer').onkeydown = (e) => {
    if (e.key === 'Enter') $('ok').click();
  };
}
function fit(s) {
  s.bars = Math.max(
    s.bars,
    ...s.tracks.flatMap((t) =>
      t.clips.map((c) => Math.ceil((c[0] + c[1]) / 4)),
    ),
  );
}
function locked() {
  if (dictation) {
    toast('Finish dictation with ⇧⌘D or cancel with Escape.');
    return true;
  }
  if (pending || busy || waiting) {
    toast(
      pending
        ? 'Keep or discard the proposed take first.'
        : 'Wait for the current operation to finish.',
    );
    return true;
  }
  return false;
}
function persist() {
  return bridge('autosave', snapshot());
}
function snapshot() {
  if (!pending) return JSON.stringify(song);
  // Never serialize AudioBuffers or include local recovery state in exported projects.
  const { a, b, ...take } = pending;
  return JSON.stringify({ recovery: 1, take });
}
async function recover(saved) {
  const data = JSON.parse(saved);
  if (data.recovery !== 1) {
    song = valid(data);
    buffers = await prepare(song);
    return;
  }
  const take = data.take;
  const old = valid(take.old);
  const a = await prepare(old);
  try {
    const next = valid(take.next),
      b = await prepare(next, a);
    pending = { ...take, a, b };
    song = take.new ? next : old;
    buffers = take.new ? b : a;
    focus = take.new ? take.nextFocus : take.oldFocus;
    const item = targets(focus)[0];
    idx = item?.track ?? 0;
    ci = item?.clip ?? 0;
    head = clamp(take.start || 0, 0, song.bars * 4);
  } catch (e) {
    pending = null;
    focus = null;
    song = old;
    buffers = a;
    fail(e);
  }
}
async function commit(next, previous = song, remember = true) {
  if (locked()) return false;
  busy = true;
  try {
    valid(next);
    let b = await prepare(next);
    const resume = playing;
    halt();
    if (remember) {
      before.push(previous);
      if (before.length > 80) before.shift();
      after = [];
    }
    song = next;
    buffers = b;
    idx = clamp(idx, 0, Math.max(0, song.tracks.length - 1));
    ci = clamp(ci, 0, Math.max(0, (track()?.clips.length || 0) - 1));
    if (
      !remember ||
      previous.tracks.length !== song.tracks.length ||
      targets(focus).some(
        (x) =>
          !song.tracks[x.track] ||
          (x.clip !== null && !song.tracks[x.track].clips[x.clip]),
      )
    ) {
      focus = null;
      anchor = null;
      if (!remember) panel = '';
      else if (
        song.tracks.length > previous.tracks.length &&
        idx >= previous.tracks.length
      )
        focus = [{ track: idx, clip: null }];
    }
    head = clamp(head, 0, song.bars * 4);
    paint();
    if (resume) play();
    await persist();
    return true;
  } catch (e) {
    if (song !== next) song = previous;
    fail(e);
    paint();
    return false;
  } finally {
    busy = false;
  }
}
// Live controls already changed the DSP. Releasing the mouse is a history
// and persistence boundary only, including while the transport is paused.
function finishFader(previous) {
  before.push(previous);
  if (before.length > 80) before.shift();
  after = [];
  $('undo').disabled = false;
  $('redo').disabled = true;
  return persist().catch(fail);
}
// Keep the existing track objects bound to the faders. Auditioning must not
// stop playback, rebuild the audio graph or redraw the waveform canvases.
function toggleAudition(index, key, exclusive = false) {
  const tracks = song.tracks;
  const target = tracks[index];
  if (!target || locked()) return;
  before.push(clone(song));
  if (before.length > 80) before.shift();
  after = [];
  const wasAudible = tracks.map((t) => audible(t, song));
  if (exclusive && key === 'solo') {
    const only = target.solo && !tracks.some((t) => t !== target && t.solo);
    for (const t of tracks) t.solo = t === target && !only;
  } else {
    target[key] = !target[key];
  }
  const now = output?.currentTime;
  tracks.forEach((t, i) => {
    const heard = audible(t, song);
    if (heard !== wasAudible[i]) {
      for (const graph of active)
        graph.nodes[i].gain.gain.setTargetAtTime(heard ? t.gain : 0, now, 0.004);
    }
    $('m' + i)?.classList.toggle('muted', t.mute);
    $('s' + i)?.classList.toggle('solo', t.solo);
    $('track' + i)?.closest('.lane')?.classList.toggle('silent', !heard);
  });
  $('undo').disabled = false;
  $('redo').disabled = true;
  return persist().catch(fail);
}
async function edit(change) {
  if (locked()) {
    paint();
    return;
  }
  let next = clone(song);
  change(next);
  return commit(next);
}
async function historyStep(redo) {
  if (document.activeElement.matches('textarea,input[type=text]'))
    return document.execCommand(redo ? 'redo' : 'undo');
  if (locked()) return;
  let from = redo ? after : before,
    to = redo ? before : after;
  if (!from.length) return;
  let old = song;
  if (await commit(from.at(-1), song, false)) {
    from.pop();
    to.push(old);
    paintTransport();
  }
}
function seek(at) {
  browseTimeline = false;
  head = clamp(at, 0, song.bars * 4);
  if (playing) play();
  position();
}
function toggleChat() {
  if (dictation) return toast('Finish dictation first.');
  document.body.classList.toggle('closed');
}
function replace(s) {
  if (locked()) return;
  window.stopStudioLink?.();
  halt();
  head = 0;
  panel = '';
  focus = null;
  idx = ci = 0;
  view = 'arrange';
  cycle = false;
  zoom = defaultZoom(s);
  browseTimeline = false;
  $('board').scrollLeft = 0;
  signInNeeded = '';
  activitySession = crypto.randomUUID();
  return commit(s);
}
function fresh() {
  switchSession(blank());
}
async function saveSong() {
  if (locked()) return;
  if (await bridge('save', JSON.stringify(song), { name: song.title }))
    toast('Project saved with audio.');
}
async function openSong() {
  if (locked()) return;
  let data = await bridge('open');
  if (data) switchSession(valid(JSON.parse(data)));
}
function newLayer() {
  if (locked()) return;
  menu('Add a layer', [
    ['Import audio…', addAudio],
    [window.tempuWindows ? 'Browse loops' : 'Browse Apple Loops', browse],
    ...voices.map((v) => [
      (Object.hasOwn(programs, v) ? (window.tempuWindows ? 'Synth · ' : 'Apple sampler · ') : 'Synth · ') + v,
      () => {
        idx = song.tracks.length;
        ci = 0;
        panel = 'Notes';
        view = 'arrange';
        edit((s) =>
          s.tracks.push(
            layer(
              v[0].toUpperCase() + v.slice(1),
              v,
              [],
              4,
              [[0, 4, 0]],
              idx % 8,
            ),
          ),
        );
      },
    ]),
  ]);
}
async function audioLayer(ref, color) {
  let t = layer(ref.name, 'audio', [], 4, [], color % 8, 0.75);
  t.asset = ref.asset;
  let b = await sound(t, song.bpm);
  t.period = (b.duration * song.bpm) / 60;
  t.clips = [[0, t.period, 0]];
  t.tone = 1;
  let data = b.getChannelData(0),
    power = 0,
    peak = 0,
    steps = [],
    last = 0;
  for (let i = 0; i < data.length; i += 512) {
    let sum = 0;
    for (let j = i; j < Math.min(data.length, i + 512); j++) {
      peak = Math.max(peak, Math.abs(data[j]));
      sum += data[j] ** 2;
    }
    power += sum;
    let level = Math.sqrt(sum / 512);
    steps.push(Math.max(0, level - last));
    last = level;
  }
  let best = 0,
    bpm = 0;
  for (let n = 70; n <= 175; n++) {
    let lag = Math.round((60 * sr) / (512 * n)),
      score = 0;
    for (let i = lag; i < steps.length; i++) score += steps[i] * steps[i - lag];
    if (score > best) {
      best = score;
      bpm = Math.round((60 * sr) / (512 * lag));
    }
  }
  t.analysis = {
    ...evidence(data, steps, sr),
    profile: fingerprint(data, b.getChannelData(b.numberOfChannels - 1), sr),
    seconds: +b.duration.toFixed(3),
    estimatedBpm: bpm,
    peak: +peak.toFixed(3),
    rms: +Math.sqrt(power / data.length).toFixed(3),
  };
  return t;
}
async function addAudio(path) {
  if (locked()) return;
  busy = true;
  try {
    let ref =
      typeof path === 'string'
        ? await bridge('loop', path)
        : await bridge('import');
    if (!ref) return;
    let t = await audioLayer(ref, song.tracks.length);
    if (path && typeof path === 'string' && t.period < 128) {
      const beats = 2 ** Math.round(Math.log2(t.period));
      if (beats >= 1 && beats <= 128) {
        t.rate = t.period / beats;
        t.clips[0][1] = beats;
      }
    }
    idx = song.tracks.length;
    ci = 0;
    panel = 'Region';
    view = 'arrange';
    busy = false;
    await edit((s) => {
      s.tracks.push(t);
      fit(s);
    });
  } catch (e) {
    fail(e);
  } finally {
    busy = false;
  }
}
let catalog;
async function browse() {
  catalog ??= await bridge('loops');
  modal(
    'Apple Loops',
    '<input type="search" placeholder="Search ' +
      catalog.length +
      ' local loops" id="query"><div id="loopsList"></div>',
  );
  function results() {
    const items = catalog
      .filter((x) => x.toLowerCase().includes($('query').value.toLowerCase()))
      .slice(0, 80);
    $('loopsList').innerHTML =
      items
        .map((x, i) => btn('loop' + i, esc(x.replace(/\.caf$/, ''))))
        .join('') || '<p>No matching CAF loops found in the Apple library.</p>';
    items.forEach((path, i) =>
      on('loop' + i, () => {
        $('modal').close();
        addAudio(path);
      }),
    );
  }
  $('query').oninput = results;
  results();
  $('query').focus();
}
async function separate() {
  if (locked()) return;
  if (!status.split)
    return toast(
      'Configure the optional HTDemucs environment in the README first.',
    );
  busy = true;
  toast(
    'Separating audio locally. Longer recordings can take several minutes…',
    0,
  );
  try {
    const sourceIndex = idx,
      refs = await bridge('split', track().asset);
    let next = clone(song),
      src = next.tracks[sourceIndex];
    for (let ref of refs) {
      let t = await audioLayer(ref, next.tracks.length);
      t.clips = clone(src.clips);
      t.rate = src.rate;
      t.reverse = src.reverse;
      t.gain = src.gain;
      t.solo = src.solo;
      next.tracks.push(t);
    }
    src.mute = true;
    src.solo = false;
    busy = false;
    toast('Original muted · four layers added');
    await commit(next);
  } catch (e) {
    fail(e);
  } finally {
    busy = false;
  }
}
function extractNotes() {
  if (locked()) return;
  const t = track(),
    a = t.analysis?.approxPitchSecondsMidi;
  if (!a?.length || t.reverse)
    return toast('Use a forward, pitched recording with a clear melody.');
  const notes = a.map(([sec, n], i) => {
    const from = (sec * song.bpm) / 60;
    return [
      from,
      n,
      Math.max(
        0.05,
        Math.min(1, (((a[i + 1]?.[0] ?? sec + 0.25) - sec) * song.bpm) / 60),
      ),
      0.68,
    ];
  });
  let period = Math.min(t.period, (24 * song.bpm) / 60);
  const next = layer(
    t.name + ' · Sketch',
    'pluck',
    notes,
    period,
    [[0, period, 0]],
    (t.color + 1) % 8,
  );
  const original = idx;
  idx = song.tracks.length;
  ci = 0;
  panel = 'Notes';
  edit((s) => {
    s.tracks[original].mute = true;
    s.tracks.push(next);
    fit(s);
  });
  toast('Approximate melody from the first 24 seconds. Original muted.');
}
function layerMenu() {
  let t = track();
  menu(
    t.name,
    [
      [
        'Rename…',
        () =>
          ask('Layer name', t.name, (name) =>
            edit((s) => (s.tracks[idx].name = name)),
          ),
      ],
      [
        t.solo ? 'Unsolo' : 'Solo',
        () => toggleAudition(idx, 'solo'),
      ],
      [
        'Duplicate layer',
        () =>
          edit((s) =>
            s.tracks.splice(idx + 1, 0, {
              ...clone(t),
              name: t.name + ' copy',
              color: (t.color + 1) % 8,
            }),
          ),
      ],
      [
        'Add region at playhead',
        () =>
          edit((s) => {
            s.tracks[idx].clips.push([head, t.period, 0]);
            fit(s);
          }),
      ],
      ['Render layer to Crate', () => bounceToCrate(idx)],
      ...(t.asset
        ? [
            ['Slice into pads…', chops],
            ['Extract notes…', extractNotes],
            ['Separate into four stems', separate],
            [
              'Fit to bars…',
              () =>
                ask(
                  'Length in bars (changes pitch)',
                  Math.max(1, Math.round(t.period / 4)),
                  (v) =>
                    edit((s) => {
                      let a = s.tracks[idx];
                      a.rate = t.period / (4 * Number(v));
                      a.clips = [[0, 4 * Number(v), 0]];
                      fit(s);
                    }),
                ),
            ],
          ]
        : [
            [
              'Pattern length…',
              () =>
                ask('Pattern length in beats', t.period, (v) =>
                  edit((s) => (s.tracks[idx].period = Number(v))),
                ),
            ],
          ]),
      ...(t.asset ? [['Use as reference', () => studyJob([t])]] : []),
      ['Export isolated WAV…', () => exportStudio('single')],
      ['Delete layer', () => edit((s) => s.tracks.splice(idx, 1))],
    ],
    t.asset
      ? '<p>' +
          esc(t.analysis?.seconds) +
          ' s · Estimated ' +
          esc(t.analysis?.estimatedBpm) +
          ' BPM · Peak ' +
          esc(t.analysis?.peak) +
          '</p>'
      : '',
  );
}
let signInNeeded = '';
function chat() {
  let el = $('conversation');
  const ideas =
    focus === null
      ? [
          song.tracks.length
            ? 'Recreate a song by title'
            : 'Start from Long Take',
          'Generate a record to sample',
          song.tracks.length
            ? 'Break down this arrangement'
            : 'Build a bass-led groove',
        ]
      : [
          'Warm up the selection',
          'Add a variation at the end',
          'Explain how this part works',
        ];
  el.innerHTML = song.chat.length
    ? song.chat
        .map(
          (m) =>
            '<div class="message ' +
            (m.me ? 'mine' : '') +
            '">' +
            esc(displayedReply(m)) +
            '</div>',
        )
        .join('')
    : `<div class="welcome"><div class="aurora" aria-hidden="true">${sequence(45, (i) => '<b style="height:' + Math.round(6 + 47 * Math.pow(Math.sin(i * 0.205), 2) * (0.34 + 0.66 * Math.sin(i * 0.74) ** 2)) + 'px"></b>').join('')}</div><h2>${focus === null ? 'What are we making?' : 'Shape your selection'}</h2><p>${focus === null ? 'Describe a track or point to clips in the timeline. Preview the result before keeping it.' : 'Only the highlighted parts can change. The rest of the mix gives the agent context.'}</p>${ideas.map((v, i) => btn('idea' + i, icon(['album', 'disc', 'layers'][i], 17) + esc(v) + '<span>↗</span>', 'suggest')).join('')}</div>`;
  if (!song.chat.length)
    ideas.forEach((v, i) =>
      on('idea' + i, () => {
        $('prompt').value =
          v === 'Start from Long Take'
            ? leadExample
            : v === 'Build a bass-led groove'
              ? grooveExample
              : v === 'Recreate a song by title'
                ? 'Recreate [song] by [artist]'
                : v;
        if (v === 'Recreate a song by title')
          $('prompt').setSelectionRange(9, 15);
        $('prompt').focus();
      }),
    );
  if (waiting)
    el.innerHTML +=
      '<p class="progress" role="status">Building a preview with ' +
      (provider === 'local' ? 'Local AI' : provider === 'codex' ? 'Codex' : 'Claude') +
      '…</p>';
  if (signInNeeded && !waiting && signInNeeded === provider) {
    el.insertAdjacentHTML('beforeend',btn('chatLogin','Sign in to '+agentNames[provider]+'…','outline'));
    on('chatLogin',async () => {
      if (!await bridge('login',provider)) return toast('Open Settings → Agents to sign in.');
      toast('Finish sign-in in Terminal, then resend your request.');
    });
  }
  el.scrollTop = el.scrollHeight;
  renderScope();
  $('refs').textContent =
    'References' +
    (song.references?.length ? ' · ' + song.references.length : '');
  $('studyLink').innerHTML = song.study
    ? btn(
        'openStudy',
        icon('keys') +
          ' ' +
          esc(song.study.subject) +
          ' · ' +
          song.study.tracks.length +
          ' sources  ↗',
      )
    : '';
  if (song.study) on('openStudy', () => showStudy(song.study));
  renderModel();
  $('send').disabled = waiting || !!pending;
  $('listen').disabled = listeningPass ? stopListening : $('send').disabled;
  $('proposal').innerHTML = pending
    ? '<strong>' +
      esc(pending.summary) +
      '</strong><div class="row">' +
      btn('ab', pending.new ? 'Hear original' : 'Hear edit', 'outline') +
      btn('discard', 'Discard') +
      btn('keep', 'Keep', 'light') +
      '</div>'
    : '';
  if (pending) {
    on('ab', () => audition(!pending.new, true));
    on('discard', () => finish(false));
    on('keep', () => finish(true));
  }
}
function audition(useNew, listen = false) {
  let resume = playing;
  halt();
  if (listen && pending.start !== undefined) head = pending.start;
  pending.new = useNew;
  if (
    !pending.old.tracks.length &&
    song !== (useNew ? pending.next : pending.old)
  ) {
    zoom = defaultZoom(useNew ? pending.next : pending.old);
    browseTimeline = false;
  }
  song = useNew ? pending.next : pending.old;
  buffers = useNew ? pending.b : pending.a;
  idx = clamp(idx, 0, Math.max(0, song.tracks.length - 1));
  focus = useNew ? pending.nextFocus : pending.oldFocus;
  anchor = null;
  const first = targets(focus)[0];
  if (first) {
    idx = first.track;
    ci = first.clip ?? 0;
  }
  if (pending.reference) {
    head = 0;
    cycle = false;
    panel = '';
    idx = ci = 0;
  }
  head = Math.min(head, song.bars * 4);
  paint();
  if (resume || listen) play();
  if (listen) persist().catch(fail);
}
async function finish(keep) {
  let p = pending;
  audition(keep);
  pending = null;
  if (keep) {
    before.push(p.old);
    after = [];
  }
  window.rememberDecision?.(song, p, keep);
  song.chat.push({ me: false, text: keep ? 'Take kept.' : 'Edit discarded.' });
  paint();
  await persist();
  await rememberTake(p, keep);
}
async function send(crated = null) {
  if (locked()) return;
  let q = $('prompt').value.trim();
  $('speechRestore').hidden = $('speechRaw').hidden = true;
  if (q && !crated?.source && window.performRequest?.(q)) return;
  if (q && !crated?.source && inputVoiceRequest(q)) return;
  if (!q) return;
  if (!crated?.source && song.tracks.length && listenIntent(q))
    return reviewSession(q, listenIntent(q));
  const composing = !crated?.source && songBrief(q, focus, song);
  if (!composing && !crated?.source && crateIntent(q))
    return composeRecord(q, null, true);
  if (!status[provider]) return providers();
  signInNeeded = '';
  let target = clone(focus),
    input = composing
      ? ''
      : productionPrompt(song, target, q, +head.toFixed(2)),
    reference = referenceRequest(q, target);
  waiting = true;
  song.chat.push({ me: true, text: q });
  $('prompt').value = '';
  chat();
  try {
    await reloadTaste();
    const context = crated?.source
      ? { samples: [crated.source], wantsCuts: true, bounds: crated.bounds }
      : await productionContext(q, target, composing);
    let plan, next, prepared;
    if (composing) {
      ({ plan, next, prepared } = await produceSong(q, context));
      const develop =
        localStorage.autoDevelop === 'true' || listenIntent(q) === 3;
      if (
        plan.edits.length &&
        status.listener &&
        (develop || localStorage.autoListen === 'true')
      ) {
        try {
          listenControl(true);
          const heard = await hearMix(
            next,
            prepared,
            'your first draft',
            develop,
          );
          plan.message += '\n\nLocal listen · ' + heard.critique;
          const result = develop
            ? await developSong(next, prepared, q, heard)
            : await refineMix(next, prepared, q, heard, true);
          next = result.best;
          prepared = result.audio;
          plan.message += '\n' + result.text;
        } catch (error) {
          plan.message +=
            '\nDraft preserved. Review stopped. ' +
            (error.message || String(error));
        } finally {
          listenControl(false);
        }
      }
    } else {
      input += '\n' + producerInstructions(context) + tasteContext();
      const direction = keptDirection(song.chat);
      if (direction.length)
        input +=
          '\nEarlier briefs kept in this project, for context only. The latest request and current selection take priority. ' +
          JSON.stringify(direction);
      progress('Building an editable preview…');
      const emptyLocal =
        provider === 'local' &&
        !song.tracks.length &&
        !context.samples.length &&
        !reference;
      const rhythm = provider === 'local' && localPercussion(q, song, target, context);
      if (rhythm) input = rhythm.prompt;
      else if (emptyLocal) {
        const period = localPatternBeats(q);
        input = `You are a music producer. The session is empty. For questions return {"message":"answer","edits":[]}. For new instruments return JSON like {"message":"...","edits":[{"track":"new","name":"...","voice":"bass","period":${period || 8},"notes":[[0,40,0.75,0.85],[${(period || 8) - 1},43,0.5,0.7]]}]}. Write original notes. Each track must use "new". Available voices: ${voices.join(', ')}. Period is in beats, 4 beats per bar. Each note is [start beat from 0 strictly less than period, integer MIDI pitch 0..127, duration in beats, velocity 0.1..1.0]. Use at most 16 notes per pattern. ${tasteContext()} Request: ${q}. ${period ? "Write across the full " + period + " beats. Set period to " + period + "." : ""}`;
      }
      for (let attempt = 0; ; attempt++) {
        const raw = await bridge('agent', input, { provider, kind: attempt ? 'Plan correction' : 'Studio chat' });
        try {
          plan = decodePlan(raw);
          if (rhythm) plan = percussionPlan(rhythm,plan);
          next = await realize(song, plan, target, q, context);
          break;
        } catch (error) {
          if (provider !== 'local' || attempt || context.wantsCuts || context.bounds) throw error;
          progress('Correcting the pattern with Qwen…');
          input +=
            '\nCorrect this invalid proposal: ' +
            raw.slice(0, 5000) +
            '\nValidation error: ' +
            error.message +
            '. Return the complete corrected JSON.' +
            (rhythm ? '' : ' Each note must be [beat, integer MIDI pitch 0..127, duration in beats 0.01..128, velocity 0..1]. Set period in beats beyond the last note start.');
        }
      }
    }
    if (provider !== 'local') status[provider+'Auth'] = true;
    if (context.warning) plan.message = context.warning + ' ' + plan.message;
    if (context.study) song.study = context.study;
    if (plan.edits.length) {
      let b = prepared || (await prepare(next));
      song.chat.push({ me: false, text: plan.message });
      next.chat = clone(song.chat);
      let changed = next.tracks
        .filter((t, i) => JSON.stringify(t) !== JSON.stringify(song.tracks[i]))
        .map((t) => t.name);
      let nextFocus = target;
      if (reference) nextFocus = null;
      else if (next.tracks.length > song.tracks.length && target !== null) {
        nextFocus = next.tracks
          .slice(song.tracks.length)
          .map((_, i) => ({ track: song.tracks.length + i, clip: null }));
      }
      pending = {
        oldFocus: target,
        nextFocus,
        reference,
        start:
          target !== null && regions().length
            ? Math.min(...regions().map((x) => region(song, x)[0]))
            : head,
        old: song,
        next,
        a: buffers,
        b,
        new: true,
        summary: changed.length
          ? (reference ? 'Instrumental study · ' : 'Preview · ') +
            changed.slice(0, 3).join(', ') +
            (changed.length > 3 ? ' + ' + (changed.length - 3) : '')
          : 'Song preview',
      };
      audition(true);
    } else song.chat.push({ me: false, text: plan.message });
  } catch (e) {
    const reason = e.message || String(e);
    if (reason.includes('needs a fresh sign-in')) {
      signInNeeded = provider;
      status[provider+'Auth'] = false;
    }
    const message = reason.includes('Check note timing, pitch and velocity')
      ? 'The proposed notes fell outside the playable range. Try specifying a shorter pattern.'
      : e instanceof SyntaxError ? 'The agent returned an unreadable plan. Try again.' : reason;
    song.chat.push({
      me:false,
      text:'No changes applied. ' + message + (composing ? ' Your brief is still in the composer.' : ''),
    });
    if (!$('prompt').value) $('prompt').value = q;
  } finally {
    waiting = false;
    chat();
    await persist();
  }
}
async function refreshAuth() {
  for (const p of ['codex', 'claude'])
    if (status[p]) {
      try {
        status[p + 'Auth'] = await bridge('auth', p);
      } catch {
        status[p + 'Auth'] = false;
      }
    }
  chat();
}
function providers() {
  settingsView('agents');
}
function setup() {
  for (let k of Object.keys(paths))
    if ($(k))
      $(k).innerHTML =
        icon(k, k === 'mark' ? 24 : 16) + $(k).textContent.trim();
  setupSpeech();
  on('recordVoice', () => voicePanel(false));

  setupTools();
  on('play', () => {
    if (playing) pauseTransport();
    else play();
  });
  on('cycle', () => {
    cycle = !cycle;
    if (playing) play();
    paintTransport();
  });
  on('rewind', () => seek(cycle ? range()[0] : 0));
  on('save', saveSong);
  on('export', () => exportStudio());
  setupExperience();
  on('undo', () => historyStep(false));
  on('redo', () => historyStep(true));
  on('dock', toggleChat);
  setupTimeline();
  on('length', () =>
    ask('Song length in bars', song.bars, (n) => edit((s) => (s.bars = +n))),
  );
  $('bpm').onchange = (e) =>
    edit((s) => {
      setTempo(s, +e.target.value);
    });
  on('refs', shelf);
  on('loops', browse);
  on('import', () => addAudio());
  on('add', newLayer);
  for (let key of ['arrange', 'mix'])
    on(key, () => {
      view = key;

      paint();
    });
  on('clearFocus', clearSelection);
  on('clear', () =>
    menu('New conversation', [
      ['Clear chat and keep song', () => edit((s) => { s.chat = []; signInNeeded = ''; activitySession = crypto.randomUUID(); })],
    ]),
  );
  on('listen', listenPanel);
  on('send', () => send());
  on('provider', modelPicker);
  on('activity', activityView);
  on('close', () => $('modal').close());
  $('prompt').onkeydown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      if (!e.repeat) send();
    }
  };
  document.onkeydown = (e) => {
    if ($('modal').open || e.target.matches('textarea,select,input:not([type=range])')) return;
    if (e.target.matches('input[type=range]') && e.code !== 'Space') return;
    if (
      e.target.matches('button') &&
      ['Enter', ' '].includes(e.key) &&
      e.target.closest('.pop')
    )
      return;
    if (view === 'arrange' && toolKey(e)) return;
    if (e.code === 'Space') {
      e.preventDefault();
      if (!e.repeat) $('play').click();
    }
    if (e.key === 'Escape') {
      chooseTool('pointer');
      clearSelection();
    }
  };
  $('divider').onpointerdown = (e) => {
    const d = $('divider');
    d.setPointerCapture(e.pointerId);
    d.onpointermove = (ev) =>
      document.documentElement.style.setProperty(
        '--chat',
        clamp(innerWidth - ev.clientX, 305, Math.min(550, innerWidth - 640)) +
          'px',
      );
    d.onpointerup = () => (d.onpointermove = null);
  };
  new ResizeObserver(() => {
    if (view === 'arrange' && buffers.length === song.tracks.length) board();
  }).observe($('board'));
}
async function start() {
  if (window.rendering) {
    const project = valid(JSON.parse(await bridge('inputProject')));
    const mix = await render(project, await prepare(project));
    await bridge('outputMix', encode(wav(mix)));
    await bridge('finish', 'PASS ' + mix.length + ' stereo frames');
    return;
  }
  let saved = await bridge('restore');
  status = await bridge('status');
  await loadModels();
  await reloadTaste();
  try {
    if (saved) await recover(saved);
    else {
      if (window.songwriting) song = blank();
      buffers = await prepare(song);
    }
  } catch (e) {
    fail(e);
    song = window.songwriting ? blank() : demo();
    buffers = await prepare(song);
  }
  zoom = defaultZoom(song);
  setup();
  try {
    await setupCrate();
  } catch (e) {
    fail(e);
  }
  paint();
  tick();
  startUpdateChecks();
  if (window.checking) await refreshAuth();
  else refreshAuth().then(repaintAgents);
  if (window.checking) await testApp();
  else if (!saved && !window.reviewBuild && !window.songwriting && !localStorage.welcomed)
    welcome(true);
}
async function testApp() {
  const wait = () => new Promise((resolve) => setTimeout(resolve, 350));
  await wait();
  if (window.localRhythm) {
    provider = 'local';
    const base = clone(song.tracks);
    $('prompt').value = 'Make me a new layer for a hi hat at fast pace';
    const response = send();
    await wait();
    const progressLine = $('conversation').querySelector('.progress');
    check(progressLine, 'Missing active status');
    if (matchMedia('(prefers-reduced-motion: no-preference) and (forced-colors: none)').matches)
      check(getComputedStyle(progressLine).animationName === 'studioGlint', 'Missing status animation');
    document.body.classList.add('calm');
    check(getComputedStyle(progressLine).animationName === 'none', 'Reduce motion failed');
    document.body.classList.remove('calm');
    await response;
    check(pending && song.tracks.at(-1).voice === 'hat' &&
      song.tracks.at(-1).notes.length && JSON.stringify(song.tracks.slice(0,-1)) === JSON.stringify(base),
      'Hi-hat preview failed: '+song.chat.at(-1)?.text);
    check(!$('conversation').querySelector('.progress'), 'Status outlived request');
    await finish(false);
    check(JSON.stringify(song.tracks) === JSON.stringify(base),'Discard changed the original');
    return bridge('finish','PASS live Qwen hi-hat, progress motion and discard');
  }
  await bridge('shot', 'studio');
  await testActivity(wait);
  const viewport = $('board');
  const lane = $('times').getBoundingClientRect();
  const pointer = lane.left + lane.width * 0.5;
  pinchTimeline(pointer, lane.top + 10, Math.log(2) / 1.8);
  check(
    Math.abs(zoom - 2) < 0.01 &&
      Math.abs(viewport.scrollLeft - lane.width / 2) < 3,
    'Pinch anchor',
  );
  const left = viewport.scrollLeft;
  viewport.dispatchEvent(
    new WheelEvent('wheel', { shiftKey: true, deltaY: 50, cancelable: true }),
  );
  check(viewport.scrollLeft > left, 'Horizontal navigation');
  viewport.dispatchEvent(
    new WheelEvent('wheel', { deltaX: -20, cancelable: true }),
  );
  check(browseTimeline, 'Manual pan must not snap back');
  $('fitSong').click();
  commitZoom();
  check(zoom === 1 && viewport.scrollLeft < 2, 'Fit timeline');
  await experienceCheck(wait);

  check(
    !$('full') && !$('scope') && !$('expand') && $('pickRow').hidden,
    'Unexpected chat scope controls',
  );
  check(
    $('close').querySelectorAll('svg').length === 1 &&
      !$('close').textContent.trim(),
    'Duplicate close icon',
  );
  exportStudio();
  await wait();
  await bridge('shot', 'export');
  $('rate').value = '48000';
  $('normalize').checked = true;
  $('writeMix').click();
  while (busy) await wait();
  for (const id of ['stems', 'midi', 'single']) {
    exportStudio(id);
    if (id === 'single') {
      $('rate').value = '48000';
      $('depth').value = '16';
    }
    $('writeMix').click();
    while (busy) await wait();
    check(!$('modal').open, 'Export failed: ' + $('exportInfo').textContent);
  }
  const exports = await bridge('inspectExports');
  check(
    exports.midi &&
      exports.files === 8 &&
      exports.rates.includes(48000) &&
      exports.lengths.every((n) => n > 0),
    'Invalid exported audio or MIDI',
  );
  status.exports = exports;
  await window.testPerformance(wait);
  await window.testLink(wait);
  await voiceCheck(wait);
  await checkCrate(wait);
  toast('');
  pick(1, null);
  await wait();
  await bridge('shot', 'sound');
  for (let [label, patch] of Object.entries(patches)) {
    const voice = { ...track(), ...patch };
    const rendered = await sound(voice, song.bpm);
    check(
      rendered.getChannelData(0).every(Number.isFinite),
      'Invalid preset ' + label,
    );
  }
  clearSelection();
  pick(0, null);
  pick(1, null, { metaKey: true });
  check(
    targets(focus).length === 2 && $('picks').children.length === 2,
    'Layer selection',
  );
  pick(0, 1);
  pick(1, 1, { shiftKey: true });
  check(targets(focus).length === 4, 'Clip range');
  clearSelection();
  pick(0, null);
  $('Notes').click();
  await wait();
  await bridge('shot', 'editor');
  clearSelection();
  idx = ci = 0;
  let out = await render(song, buffers),
    a = out.getChannelData(0),
    peak = 0,
    power = 0;
  for (let sample of a) {
    peak = Math.max(peak, Math.abs(sample));
    power += sample * sample;
  }
  check(
    peak > 0.1 && peak < 1.1 && wav(out).length === out.length * 4 + 44,
    'Mix failure ' + peak,
  );
  const [piano, reed, strings] = await Promise.all(
    ['piano', 'reed', 'strings'].map((voice) =>
      sound({ ...track(), voice }, song.bpm),
    ),
  );
  for (const instrument of [reed, strings])
    check(
      instrument.getChannelData(0).some((x) => Math.abs(x) > 0.001),
      'Silent multi-instrument render',
    );
  check(
    piano.getChannelData(0).some((x) => Math.abs(x) > 0.001),
    'Silent sampler',
  );
  play();
  for (let attempt = 0; attempt < 12 && head === 0; attempt++) await wait();
  check(head > 0, 'Playhead stopped: ' + output?.state + ' ' + output?.currentTime);
  halt();
  await edit((s) => (s.tracks[0].mute = true));
  check(track().mute);
  await historyStep(false);
  check(!track().mute);
  const take = clone(song);
  take.tracks[0].gain = 0.31;
  pending = {
    old: song,
    next: take,
    a: buffers,
    b: buffers,
    oldFocus: null,
    nextFocus: [{ track: 0, clip: null }],
    new: true,
    start: 4,
    summary: 'Preview',
  };
  await recover(snapshot());
  check(
    pending &&
      song.tracks[0].gain === 0.31 &&
      head === 4 &&
      focus[0].track === 0,
    'Preview recovery',
  );
  audition(false);
  check(track().gain === 0.52, 'Recovery lost original');
  pending = null;
  head = 0;
  paint();
  const muteTest = clone(song);
  muteTest.tracks.forEach((t) => (t.mute = true));
  const silent = await render(muteTest, buffers);
  check(
    !silent.getChannelData(0).some((x) => Math.abs(x) > 0.0001),
    'Mute failed',
  );
  const automationTest = clone(song);
  automationTest.tracks[0].volume = [
    [0, 0],
    [16, 0],
  ];
  const automated = await render(automationTest, buffers, 0);
  check(
    !automated.getChannelData(0).some((x) => Math.abs(x) > 0.0001),
    'Automation ignored',
  );
  const soloTest = clone(song);
  soloTest.tracks[1].solo = true;
  const solo = await render(soloTest, buffers),
    isolated = await render(song, buffers, 1);
  const stem = isolated.getChannelData(0);
  check(
    solo.getChannelData(0).every((x, i) => Math.abs(x - stem[i]) < 0.0001),
    'Solo differs from stem',
  );
  if (window.integration || window.samplerShot) {
    const loops = await bridge('loops');
    check(loops.length > 0, 'No installed Apple Loops');
    const ref = await bridge(
      'loop',
      loops.find((x) => x.endsWith('/Afloat Beat.caf')) || loops[0],
    );
    const audio = await audioLayer(ref, 0),
      session = blank();
    session.tracks.push(audio);
    session.references = [clone(audio)];
    const copy = valid(
      JSON.parse(await bridge('roundtrip', JSON.stringify(session))),
    );
    check(
      copy.tracks[0].asset === copy.references[0].asset &&
        copy.tracks[0].asset !== ref.asset &&
        (await sound(copy.tracks[0], 102)).length ===
          (await sound(audio, 102)).length,
      'Portable project failed',
    );
    const original = song;
    await commit(copy);
    idx = 0;
    ci = 0;
    panel = 'Sound';
    chops();
    $('cut3').click();
    $('step0').click();
    $('semi').value = -3;
    $('semi').onchange({ target: $('semi') });
    $('reversePad').click();
    await wait();
    await bridge('shot', 'sampler');
    if (!window.integration)
      return bridge('finish', 'PASS sampler and portable project');
    $('write').click();
    while (busy) await wait();
    check(
      song.tracks.length === 2 &&
        song.tracks[0].mute &&
        song.tracks[1].clips[0][2] > 0 &&
        song.tracks[1].clips[0][6] === -3 &&
        song.tracks[1].clips[0][7],
      'Chop write failed',
    );
    provider = 'codex';
    focus = null;
    $('prompt').value =
      'Add a new sample flip using sample 0. Write four cuts with different start times, one reversed, repeated every four beats. Use the cuts field.';
    await send();
    check(
      pending &&
        song.tracks.at(-1).asset === copy.references[0].asset &&
        song.tracks.at(-1).clips.some((c) => c[7]),
      'Sample proposal: ' + song.chat.at(-1).text,
    );
    await finish(false);
    await commit(original);
    idx = 0;
    focus = null;
    const stems = await bridge('split', ref.asset);
    check(stems.length === 4, 'Stem count');
    for (let file of stems)
      check(
        (await audioLayer(file, 0)).analysis.seconds === audio.analysis.seconds,
        'Stem duration',
      );
    for (const cli of ['codex', 'claude']) {
      provider = cli;
      focus = idx = 1;
      const old = track().gain;
      $('prompt').value =
        'Reduce just the gain to 0.42 and change nothing else.';
      await send();
      check(
        pending && track().gain === 0.42,
        cli + ' failed: ' + song.chat.at(-1).text,
      );
      audition(false);
      check(track().gain === old);
      audition(true);
      await finish(true);
      check(track().gain === 0.42);
      await historyStep(false);
      check(track().gain === old);
    }
    provider = 'codex';
    pick(0, 1);
    pick(1, 0, { metaKey: true });
    $('prompt').value =
      'Set the gain to 0.37 on both selected clips only. Do not change any other field.';
    await send();
    check(
      pending &&
        song.tracks.length === 9 &&
        song.tracks
          .slice(7)
          .every((t) => t.gain === 0.37 && t.clips.length === 1),
      'Multi-clip focus: ' + song.chat.at(-1).text,
    );
    await finish(false);
    clearSelection();
    provider = 'codex';
    focus = null;
    $('prompt').value =
      'Add one new pluck layer with a four beat phrase that answers the keys, only from bar 5 to 8. No other changes.';
    await send();
    check(
      pending && song.tracks.length === 8 && song.tracks.at(-1).notes.length,
      'Generation: ' + song.chat.at(-1).text,
    );
    await finish(false);
    check(song.tracks.length === 7);
    const [brief] = await planRecords(
      'A sparse minor soul record with a repeating guitar hook for sampling',
      1,
      'local',
    );
    check(brief.motif?.length, 'Missing agent-composed notes');
    const sketch = await recordLocal({
      ...brief,
      engine: 'local',
      date: Date.now(),
      seed: 32,
    });
    await addRecord(sketch);
    sketch.start = 0;
    sketch.end = 8;
    await flipRecord(
      sketch,
      'Write four cuts from this passage, repeat them every four beats. Only add the sample layer.',
    );
    check(
      pending && song.tracks.at(-1).asset === sketch.asset,
      'Agent Crate flip: ' + song.chat.at(-1).text,
    );
    await finish(false);
    status.integration = {
      crateFlip: true,
      loops: loops.length,
      stems: stems.map((t) => t.name),
      seconds: audio.analysis.seconds,
      generation: true,
    };
  }
  await bridge(
    'finish',
    'PASS ' +
      JSON.stringify({
        peak,
        rms: Math.sqrt(power / a.length),
        frames: a.length,
        apple: piano.length,
        status,
        head,
      }),
  );
}
start().catch((e) =>
  window.checking ? bridge('finish', 'FAIL ' + e + ' ' + e.stack) : fail(e),
);

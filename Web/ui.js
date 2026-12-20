const $ = (id) => document.getElementById(id);
const paths = {
  crate: 'M3 8h18v12H3z M5 8V5h14v3 M8 5V2h8v3 M9 12h6',
  mark: 'M3 10v4 M7 6v12 M11 2v20 M15 7v10 M19 4v16 M23 9v6',
  down: 'm6 9 6 6 6-6',
  play: 'M7 4 20 12 7 20Z',
  pause: 'M7 5h3v14H7z M15 5h3v14h-3z',
  rewind: 'M5 5v14 M19 5 8 12l11 7Z',
  cycle:
    'M4 10V8a3 3 0 0 1 3-3h13m-3-3 3 3-3 3 M20 14v2a3 3 0 0 1-3 3H4m3 3-3-3 3-3',
  undo: 'M9 5 4 10l5 5 M4 10h10a6 6 0 0 1 6 6v3',
  redo: 'm15 5 5 5-5 5 M20 10H10a6 6 0 0 0-6 6v3',
  save: 'M12 3v12m-5-5 5 5 5-5 M4 15v5h16v-5',
  export: 'M12 16V3m-5 5 5-5 5 5 M4 15v5h16v-5',
  dock: 'M3 4h18v16H3z M14 4v16',
  arrange: 'M3 5h11v4H3z M9 14h12v4H9z',
  mix: 'M5 3v7m0 4v7 M12 3v12m0 4v2 M19 3v2m0 4v12 M3 10h4v4H3z M10 15h4v4h-4z M17 5h4v4h-4z',
  loops: 'M9 18a4 4 0 1 1-4-4h4V5l11-2v12a4 4 0 1 1-4-4h4',
  import: 'M3 6h7l2 3h9v11H3z',
  add: 'M12 4v16M4 12h16',
  clear: 'M14 5H4v15h15v-9 M11 14l1-4 8-8 3 3-8 8z',
  dictate:'M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0z M5 10v1a7 7 0 0 0 14 0v-1 M12 18v4 M9 22h6',
  recordVoice:'M12 5a7 7 0 1 0 0 14a7 7 0 1 0 0-14',
  send: 'M12 20V4m-7 7 7-7 7 7',
  keys: 'M2 5h20v14H2zM7 5v8m5-8v8m5-8v8M9 13v6m6-6v6',
  wave: 'M2 12h3l3-8 5 16 4-12 2 4h3',
  drum: 'M3 10q9 4 18 0v8q-9 5-18 0zM6 2l5 6m9-6-6 6',
  target:
    'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  close: 'M6 6l12 12M6 18 18 6',
  star: 'M12 2q0 10 10 10-10 0-10 10 0-10-10-10Q12 12 12 2Z',
};
function icon(k, size = 16) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" stroke="currentColor" stroke-width="${k === 'mark' ? 2.6 : 1.7}" stroke-linecap="round" stroke-linejoin="round" fill="${['play', 'pause', 'rewind'].includes(k) ? 'currentColor' : 'none'}" aria-hidden="true"><path d="${paths[k]}"/></svg>`;
}
const esc = (x) =>
  String(x)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const btn = (id, text, cls = '', title = '') =>
  `<button id="${id}" class="${cls}" title="${esc(title)}">${text}</button>`;
const on = (id, f) => ($(id).onclick = f);
const voiceIcon = (t) =>
  ['kick', 'snare', 'hat'].includes(t.voice)
    ? 'drum'
    : ['bass', 'sine', 'saw', 'audio', 'noise'].includes(t.voice)
      ? 'wave'
      : 'keys';
let song = demo(),
  idx = 0,
  ci = 0,
  view = 'arrange',
  panel = '',
  zoom = 1,
  focus = null,
  provider = ['local', 'claude'].includes(localStorage.provider) ? localStorage.provider : 'codex',
  status = {},
  waiting = false,
  pending = null,
  before = [],
  after = [],
  busy = false;
const track = () => song.tracks[idx],
  selectedClip = () => track()?.clips[ci];
function paintTransport() {
  $('play').innerHTML = icon(playing ? 'pause' : 'play', 16);
  if ($('previewTour'))
    $('previewTour').innerHTML =
      icon(playing ? 'pause' : 'play') +
      (playing ? 'Pause' : 'Listen to ' + esc(song.title));
  $('cycle').classList.toggle('active', cycle);
  $('undo').disabled = !before.length || !!pending;
  $('redo').disabled = !after.length || !!pending;
  $('bpm').value = song.bpm;
  $('project').innerHTML =
    '<span>' + esc(song.title) + '</span>' + icon('down', 12);
}
function clock(sec) {
  return [Math.floor(sec / 60), Math.floor(sec % 60)]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
}
function position() {
  const sec = (head * 60) / song.bpm;
  $('time').textContent =
    clock(sec) + '.' + String(Math.floor(sec * 100) % 100).padStart(2, '0');
  if ($('needle')) {
    const rail = $('corner').offsetWidth,
      x = rail + (head * ($('lanes').offsetWidth - rail)) / (song.bars * 4);
    $('needle').style.left = x + 'px';
    const b = $('board');
    if (
      playing &&
      !browseTimeline &&
      zoom > 1 &&
      (x > b.scrollLeft + b.clientWidth || x < b.scrollLeft + rail - 1)
    )
      b.scrollLeft = x - rail;
  }
  const peak = new Float32Array(256);
  song.tracks.forEach((t, i) => {
    let m = $('meter' + i);
    if (!m) return;
    peak.fill(0);
    if (active[0]) active[0].nodes[i]?.meter.getFloatTimeDomainData(peak);
    const amp = Math.max(Math.max(...peak), -Math.min(...peak));
    const percent =
      (playing
        ? view === 'mix'
          ? clamp(((20 * Math.log10(amp || 0.000001) + 48) * 100) / 51, 0, 100)
          : Math.min(100, amp * 155)
        : 0) + '%';
    if (view === 'mix') m.style.height = percent;
    else m.style.width = percent;
  });
}
function draw(c, t, b, clip) {
  const w = c.clientWidth,
    h = c.clientHeight;
  c.width = Math.min(8192, w * 2);
  c.height = h * 2;
  if (!w || !h) return;
  const g = c.getContext('2d');
  g.scale(c.width / w, 2);
  const [start, len, offset] = clip,
    color = palette[t.color],
    beat = 60 / song.bpm;
  g.fillStyle = color;
  if (t.asset || ['kick', 'snare', 'hat', 'noise'].includes(t.voice)) {
    const a = (clip[7] ? backwards(b) : b).getChannelData(0),
      stride = (len * beat * sr * clipSpeed(t, clip)) / w;
    for (let x = 0; x < w; x += 1.5) {
      let peak = 0,
        at = Math.floor(offset * beat * sr + x * stride);
      for (
        let j = 0;
        j < stride * 1.5;
        j += Math.max(1, Math.floor(stride / 80))
      )
        peak = Math.max(peak, Math.abs(a[(at + j) % a.length]));
      const v = Math.max(0.7, Math.sqrt(peak) * (h - 24) * 0.49);
      g.fillRect(x, (h + 14) / 2 - v, 1.2, v * 2);
    }
  } else {
    let pitches = t.notes.map((n) => n[1]),
      lo = Math.min(...pitches),
      hi = Math.max(...pitches);
    for (
      let p = -(offset % t.period), r = 0;
      p < len * t.rate && r < 1024;
      p += t.period, r++
    ) {
      for (const [pos, n, d, v] of t.notes) {
        let x = ((p + pos) * w) / len / t.rate;
        g.globalAlpha = 0.46 + 0.54 * v;
        g.fillRect(
          x,
          19 + ((hi - n) / Math.max(1, hi - lo)) * (h - 29),
          Math.max(2, (d * w) / len / t.rate - 1),
          3,
        );
      }
    }
  }
}
function buttons(t, i) {
  return (
    btn('m' + i, 'M', 'ms ' + (t.mute ? 'muted' : ''), 'Mute') +
    btn('s' + i, 'S', 'ms ' + (t.solo ? 'solo' : ''), 'Solo · Option-click to solo only this layer')
  );
}
function slider(k, t, i, cls = '') {
  let [a, b] = bounds[k];
  return `<input class="${cls}" id="${k + i}" type="range" aria-label="${esc(t.name)} ${k}" min="${a}" max="${b}" step=".001" value="${t[k]}">`;
}
function decibels(v) {
  return v ? (20 * Math.log10(v)).toFixed(1) + ' dB' : '−∞ dB';
}
function bindSlider(k, t, i) {
  let el = $(k + i),
    old;
  el.oninput = () => {
    if (pending || busy || waiting) {
      el.value = t[k];
      return;
    }
    old ??= clone(song);
    t[k] = +el.value;
    liveMix(i, k);
    if ($('out' + k + i))
      $('out' + k + i).textContent =
        view === 'mix' && k === 'gain' ? decibels(t[k]) : t[k].toFixed(2);
  };
  el.onchange = () => {
    if (!old) return;
    let prev = old;
    old = null;
    if (liveControls.has(k)) finishFader(prev);
    else commit(clone(song), prev);
  };
}
function board() {
  clearHover();
  const el = $('board'),
    y = el.scrollTop,
    x = el.scrollLeft;
  $('summary').textContent =
    song.tracks.length +
    ' layers   ·   ' +
    clock((song.bars * 240) / song.bpm);
  zoomReadout();
  $('length').textContent = song.bars + ' bars';
  if (!song.tracks.length) {
    el.innerHTML =
      '<div class="empty"><h2>Start with a sound</h2><p>Ask for a groove in chat, import a recording, or add a layer.</p>' +
      btn('first', 'Add a layer', 'light') +
      '</div>';
    on('first', newLayer);
    return;
  }
  if (view === 'mix') {
    el.innerHTML =
      '<div class="channels">' +
      song.tracks
        .map(
          (t, i) =>
            `<div class="channel" style="--c:${palette[t.color]}"><span class="instrument">${icon(voiceIcon(t), 18)}</span><strong class="name">${esc(t.name)}</strong><div class="row">${buttons(t, i)}</div><small>Pan</small>${slider('pan', t, i)}<div class="fader">${slider('gain', t, i, 'vertical')}<div class="db"><em id="meter${i}"></em></div><div class="scale"><span>+3</span><span>−9</span><span>−22</span><span>−35</span><span>−48</span></div></div><span class="small" id="outgain${i}">${decibels(t.gain)}</span>${btn('inspect' + i, 'Edit', 'outline')}</div>`,
        )
        .join('') +
      '</div>';
  } else {
    const rail = parseInt(
        getComputedStyle(document.documentElement).getPropertyValue('--rail'),
      ),
      w = (el.clientWidth - rail) * zoom,
      bar = w / song.bars,
      step = Math.max(1, 2 ** Math.ceil(Math.log2(32 / bar)));
    el.innerHTML = `<div id="lanes" style="width:${w + rail}px;--bar:${bar}px;--height:${clamp((el.clientHeight - 36) / song.tracks.length, 67, 104)}px">
<div class="ruler"><div id="corner" class="corner">Layers <span>${song.tracks.length}</span></div><div class="times" id="times">${sequence(Math.ceil(song.bars / step), (i) => `<span style="left:calc(var(--bar) * ${i * step})">${i * step + 1}</span>`).join('')}</div></div>
${song.tracks
  .map(
    (
      t,
      i,
    ) => `<div class="lane ${targets(focus).some((x) => x.track === i) ? 'chosen' : ''} ${audible(t, song) ? '' : 'silent'}" style="--c:${palette[t.color]}">
<div class="track" id="track${i}"><div class="trackTop"><span class="instrument">${icon(voiceIcon(t))}</span><span class="name">${esc(t.name)}</span><span class="number">${String(i + 1).padStart(2, '0')}</span></div>
<div class="trackBottom">${buttons(t, i)}${slider('gain', t, i)}<span class="meter"><em id="meter${i}"></em></span></div></div>
<div class="regions" id="lane${i}">${t.clips.map(([a, n], j) => `<div title="Drag to move · Drag right edge to trim · Click to edit" id="clip${i}_${j}" class="clip ${selected(i, j) ? 'selected' : ''}" style="left:calc(var(--bar) * ${a / 4});width:max(2px,calc(var(--bar) * ${n / 4} - 3px))"><canvas></canvas><span>${esc(t.name)}</span><em class="fadeIn"></em><em class="fadeOut"></em><b class="leftEdge"></b><b></b></div>`).join('')}</div></div>`,
  )
  .join('')}<div id="needle"></div></div>`;
    const liveBar = () => $('times').getBoundingClientRect().width / song.bars;
    on('times', (e) =>
      seek(
        ((e.clientX - $('times').getBoundingClientRect().left) * 4) / liveBar(),
      ),
    );
    song.tracks.forEach((t, i) => {
      wireTarget($('track' + i), i, null);
      $('lane' + i).onpointerdown = (e) => {
        if (e.target === $('lane' + i) && tool === 'marquee' && !locked())
          marquee(e, i, liveBar());
      };
      on('track' + i, (e) => {
        if (e.target.closest('button,input')) return;
        pick(i, null, e);
      });
      wireRecordDrop($('lane' + i), bar);
      $('lane' + i).ondblclick = (e) => {
        if (tool !== 'pointer' || e.target !== $('lane' + i)) return;
        let a = Math.floor(e.offsetX / liveBar()) * 4;
        ci = t.clips.length;
        idx = i;
        edit((s) =>
          s.tracks[i].clips.push([a, Math.min(t.period, song.bars * 4 - a), 0]),
        );
      };
      t.clips.forEach((c, j) => {
        const box = $('clip' + i + '_' + j);
        draw(box.firstChild, t, buffers[i], c);
        box.style.setProperty('--in', ((c[4] ?? 0) * 100) / c[1] + '%');
        box.style.setProperty('--out', ((c[5] ?? 0) * 100) / c[1] + '%');
        if (c[3] === 0) box.classList.add('off');
        wireTarget(box, i, j);
        box.onpointerdown = (e) => dragRegion(e, i, j, liveBar());
      });
    });
  }
  song.tracks.forEach((t, i) => {
    on('m' + i, () => toggleAudition(i, 'mute'));
    on('s' + i, (e) => toggleAudition(i, 'solo', e.altKey));
    bindSlider('gain', t, i);
    if (view === 'mix') {
      bindSlider('pan', t, i);
      on('inspect' + i, () => {
        view = 'arrange';
        pick(i, null);
      });
    }
  });
  el.scrollTop = y;
  el.scrollLeft = x;
  position();
}
function choose(i, j, p) {
  idx = i;
  ci = j;
  panel = p;

  if (cycle && playing) play();
  paint();
}
function detail() {
  let t = track(),
    el = $('detail'),
    c = selectedClip();
  if (!panel || !t || view !== 'arrange') {
    el.innerHTML = '';
    return;
  }
  if ((t.asset && panel === 'Notes') || (!c && panel === 'Region'))
    panel = 'Sound';
  let tabs = [
    'Sound',
    ...(t.asset ? [] : ['Notes']),
    ...(c ? ['Region'] : []),
    'Automation',
  ];
  el.innerHTML = `<div class="tabs"><strong class="name" style="color:${palette[t.color]}">${esc(t.name)}</strong><i></i>${tabs.map((p) => btn(p, p, p === panel ? 'active' : '')).join('')}<div class="right">${btn('target', icon('target', 14) + ' Ask', focus !== null ? 'active' : '')}${t.asset?btn('vocalEdit','Voice FX','','Tune the selected audio'):''}${btn('more', '•••')}${btn('hide', icon('close'), '', 'Close inspector')}</div></div><div id="tools"></div>`;
  for (let p of tabs)
    on(p, () => {
      if (p === 'Region' && selected(idx, null)) return pick(idx, ci);
      panel = p;
      paint();
    });
  on('hide', () => {
    panel = '';
    paint();
  });
  if(t.asset)on('vocalEdit',()=>voicePanel(true));
  on('more', layerMenu);
  on('target', () => {
    if (focus === null) pick(idx, panel === 'Region' ? ci : null);
    document.body.classList.remove('closed');
    $('prompt').focus();
  });
  if (panel === 'Sound') {
    designer(t);
  } else if (panel === 'Region') {
    $('tools').innerHTML =
      '<div class="cliptools">' +
      ['Start', 'Beats', 'Offset', 'Gain', 'Fade in', 'Fade out']
        .map(
          (k, j) =>
            `<label>${k} <input type="number" step=".25" value="${+(c[j] ?? (j === 3 ? 1 : 0)).toFixed(3)}" id="field${j}"></label>`,
        )
        .join('') +
      btn('split', 'Split here', 'outline') +
      btn('dup', 'Repeat', 'outline') +
      btn('remove', 'Delete') +
      btn('isolate', 'Detach') +
      '</div>';
    for (let j = 0; j < 6; j++)
      $('field' + j).onchange = (e) =>
        edit((s) => {
          const q = s.tracks[idx].clips[ci];
          if (j > 2 && q.length === 3) q.push(1, 0, 0);
          q[j] = +e.target.value;
          fit(s);
        });
    on('dup', duplicateSelection);
    on('split', () => cutAt([head]));
    on('remove', () => removeSelected());
    on('isolate', detach);
  } else if (panel === 'Automation') automation(t);
  else roll(t);
}
function roll(t) {
  $('tools').innerHTML =
    '<div class="noteTools"><button id="quantize">Quantize</button><button id="swing">Swing 58%</button><button id="downNote">− Semitone</button><button id="upNote">+ Semitone</button><span>Drag to move · Right edge to resize · ⌥ drag to copy</span></div><div id="roll"><canvas id="grid" title="Click to add or remove · Drag to set length · Option-click to change velocity"></canvas></div>';
  for (const k of ['quantize', 'swing'])
    on(k, () =>
      edit(
        (s) =>
          (s.tracks[idx].notes = quantizeNotes(
            t.notes,
            k === 'swing' ? 0.5 : snap || 0.25,
            t.period,
            1,
            k === 'swing' ? 0.16 : 0,
          )),
      ),
    );
  for (const k of ['downNote', 'upNote'])
    on(k, () =>
      edit((s) =>
        s.tracks[idx].notes.forEach(
          (n) => (n[1] = clamp(n[1] + (k === 'downNote' ? -1 : 1), 0, 127)),
        ),
      ),
    );
  const el = $('grid'),
    w = Math.min(
      8100,
      Math.max($('roll').clientWidth - 45, Math.round(t.period * 58)),
    ),
    h = 128 * 14;
  el.width = w + 44;
  el.height = h;
  let g = el.getContext('2d');
  for (let i = 0; i < 128; i++) {
    let n = 127 - i,
      y = i * 14;
    g.fillStyle = [1, 3, 6, 8, 10].includes(n % 12) ? '#101115' : '#1c1e24';
    g.fillRect(0, y, w + 44, 13);
    g.fillStyle = '#abb1bb';
    g.fillText(
      ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'][
        n % 12
      ] +
        (Math.floor(n / 12) - 1),
      7,
      y + 11,
    );
  }
  for (let i = 0; i < t.period * 4; i++) {
    g.fillStyle = i % 4 ? '#ffffff0b' : '#ffffff29';
    g.fillRect(44 + (i * w) / t.period / 4, 0, 1, h);
  }
  for (let [x, n, d, v] of t.notes) {
    g.globalAlpha = 0.35 + 0.65 * v;
    g.fillStyle = palette[t.color];
    g.fillRect(
      44 + (x * w) / t.period,
      (127 - n) * 14 + 1,
      Math.max(2, (d * w) / t.period - 1),
      11,
    );
  }
  $('roll').scrollTop = (127 - (t.notes[0]?.[1] ?? 60)) * 14 - 66;
  el.onpointerdown = (e) => {
    if (e.offsetX < 44) return;
    let x = ((e.offsetX - 44) * t.period) / w,
      n = 127 - Math.floor(e.offsetY / 14),
      a = clamp(snapBeat(x, e.ctrlKey), 0, t.period - 0.001);
    const j = t.notes.findIndex(([p, k, d]) => k === n && p <= x && p + d > x);
    el.setPointerCapture(e.pointerId);
    el.onpointerup = (end) => {
      const dx = ((end.clientX - e.clientX) * t.period) / w,
        dy = Math.round((end.clientY - e.clientY) / 14);
      let length = clamp(snapBeat(dx, end.ctrlKey), snap || 0.02, 128);
      const scroll = [$('roll').scrollLeft, $('roll').scrollTop];
      edit((s) => {
        let notes = s.tracks[idx].notes;
        if (j < 0) notes.push([a, n, Math.min(128, length), 0.72]);
        else if (Math.abs(end.clientX - e.clientX) > 3 || dy) {
          const original = notes[j],
            n = e.altKey ? original.slice() : original;
          if (e.altKey) notes.push(n);
          if (((original[0] + original[2] - x) * w) / t.period < 7 && !dy)
            n[2] = clamp(snapBeat(original[2] + dx, end.ctrlKey), 0.01, 128);
          else {
            n[0] = clamp(snapBeat(n[0] + dx, end.ctrlKey), 0, t.period - 0.001);
            n[1] = clamp(n[1] - dy, 0, 127);
          }
        } else if (e.altKey)
          notes[j][3] =
            notes[j][3] >= 0.8 ? 0.3 : Math.min(1, notes[j][3] + 0.2);
        else notes.splice(j, 1);
      }).then(() => $('roll')?.scrollTo(...scroll));
    };
  };
}
function paint() {
  $('toolbar').hidden = view !== 'arrange';

  for (let key of ['mix', 'arrange'])
    $(key).classList.toggle('active', view === key);
  paintTransport();
  detail();
  board();
  chat();
}

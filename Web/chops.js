// Each cut points into the original PCM. Writing a sequence creates an independent layer.
function chops(external = null) {
  const sourceIndex = idx,
    source = external?.t ?? track(),
    b = external?.b ?? buffers[idx],
    beat = 60 / song.bpm,
    period = b.duration / beat;
  let start = external?.range?.[0] / beat || 0,
    span = external?.range
      ? (external.range[1] - external.range[0]) / beat
      : Math.min(period, 8 * source.rate),
    chosen = 0,
    pattern = [0, 1, 2, 1, 0, 3, 4, 5],
    preview,
    transients = false;
  const pitches = Array(8).fill(0),
    reverse = Array(8).fill(false);
  function attacksInRange() {
    return (source.analysis?.onsetsSeconds || [])
      .map((sec) => sec / beat)
      .filter((a) => a >= start && a < start + span - 0.01);
  }
  function slices() {
    const attacks = attacksInRange();
    if (transients && attacks.length >= 8)
      return [...attacks.slice(0, 8), attacks[8] ?? start + span];
    return sequence(9, (i) => start + (span * i) / 8);
  }
  function cut(i) {
    const times = slices(),
      speed = source.rate * 2 ** (pitches[i] / 12);
    const length = Math.min(1, (times[i + 1] - times[i]) / speed);
    return {
      length,
      speed,
      offset: reverse[i]
        ? Math.max(0, period - times[i] - length * speed)
        : times[i],
    };
  }
  modal(
    'Slice ' + source.name,
    `<p>Drag across the waveform to choose eight cuts. Play a pad, then click a beat to write it. Click the same letter to clear it.</p>
<canvas id="cuts" width="740" height="164"></canvas><div class="caption" id="marks"></div><div id="pads" class="pads"></div><div class="padEdit"><label>Pitch <input type="number" min="-24" max="24" id="semi" step="1"/> st</label><button id="reversePad" class="outline">Reverse</button><button class="outline" id="attackPads">Use attacks</button><button id="resetPads">Reset</button></div><p style="margin:14px 0 4px">Two bars · one cut per beat</p><div id="steps" class="pads"></div>
<div class="row">${btn('hear', 'Play pattern', 'outline')}${btn('write', 'Add as layer', 'light')}</div>`,
    'sampler',
  );
  const canvas = $('cuts'),
    g = canvas.getContext('2d'),
    samples = b.getChannelData(0);
  function stop() {
    if (preview) {
      preview.forEach((n) => n.stop());
      preview = null;
    }
  }
  let ctx;
  $('modal').onclose = () => {
    stop();
    releasePreview('pads');
  };
  function auditionPad(i, at) {
    if (i === null) return;
    const src = ctx.createBufferSource(),
      gain = ctx.createGain(),
      length = cut(i).length * beat;
    src.buffer = reverse[i] ? backwards(b) : b;
    src.playbackRate.value = cut(i).speed;
    src.connect(gain).connect(ctx.destination);
    gain.gain.setValueAtTime(0.5, at);
    gain.gain.linearRampToValueAtTime(0.5, at + length * 0.93);
    gain.gain.linearRampToValueAtTime(0, at + length);
    src.start(at, cut(i).offset * beat);
    src.stop(at + length);
    preview.push(src);
    src.onended = () => {
      if (!preview?.includes(src)) return;
      preview.splice(preview.indexOf(src), 1);
      if (!preview.length) releasePreview('pads');
    };
  }
  function refresh() {
    $('semi').value = pitches[chosen];
    $('reversePad').classList.toggle('active', reverse[chosen]);
    const enough = attacksInRange().length >= 8;
    if (!enough) transients = false;
    $('attackPads').disabled = !enough;
    $('attackPads').title = enough
      ? 'Slice at eight detected attacks'
      : 'Select a passage with at least eight attacks';
    $('attackPads').classList.toggle('active', transients);
    const times = slices();
    g.clearRect(0, 0, 740, 164);
    g.fillStyle = '#555b69';
    for (let i = 0; i < 740; i++) {
      let peak = 0;
      for (let j = 0; j < 100; j++)
        peak = Math.max(
          peak,
          Math.abs(samples[Math.floor(((i + j / 100) * samples.length) / 740)]),
        );
      g.fillRect(i, 82 - peak * 78, 1, 1 + peak * 156);
    }
    for (let i = 0; i < 8; i++) {
      g.fillStyle = i === chosen ? '#af98ff99' : '#af98ff33';
      g.fillRect(
        (times[i] * 740) / period,
        0,
        ((times[i + 1] - times[i]) * 740) / period - 1,
        164,
      );
    }
    $('marks').textContent =
      (start * beat).toFixed(2) +
      ' s – ' +
      ((start + span) * beat).toFixed(2) +
      ' s';
    $('pads').innerHTML = sequence(8, (i) =>
      btn(
        'cut' + i,
        'ABCDEFGH'[i] +
          '<small>' +
          (reverse[i] ? '↶ ' : '') +
          (pitches[i] > 0 ? '+' : '') +
          pitches[i] +
          '</small>',
        chosen === i ? 'active' : 'outline',
      ),
    ).join('');
    $('steps').innerHTML = pattern
      .map((n, i) =>
        btn(
          'step' + i,
          n === null ? '–' : 'ABCDEFGH'[n],
          n === null ? 'outline' : 'active',
        ),
      )
      .join('');
    for (let i = 0; i < 8; i++) {
      on('cut' + i, () => {
        ctx = previewContext('pads');
        ctx.resume();
        stop();
        preview = [];
        chosen = i;
        auditionPad(i, ctx.currentTime + 0.015);
        refresh();
      });
      on('step' + i, () => {
        pattern[i] = pattern[i] === chosen ? null : chosen;
        refresh();
      });
    }
  }
  $('semi').onchange = (e) => {
    pitches[chosen] = clamp(+e.target.value, -24, 24);
    refresh();
    $('cut' + chosen).click();
  };
  on('reversePad', () => {
    reverse[chosen] = !reverse[chosen];
    refresh();
    $('cut' + chosen).click();
  });
  on('resetPads', () => {
    pitches.fill(0);
    reverse.fill(false);
    transients = false;
    refresh();
  });
  on('attackPads', () => {
    transients = !transients;
    refresh();
  });
  canvas.onpointerdown = (e) => {
    let anchor = clamp(e.offsetX / canvas.clientWidth, 0, 1) * period;
    canvas.setPointerCapture(e.pointerId);
    canvas.onpointermove = (ev) => {
      let pos = clamp(ev.offsetX / canvas.clientWidth, 0, 1) * period;
      if (Math.abs(anchor - pos) < 0.25) return;
      start = Math.min(anchor, pos);
      span = Math.abs(anchor - pos);
      refresh();
    };
    canvas.onpointerup = () => (canvas.onpointermove = null);
  };
  on('hear', () => {
    ctx = previewContext('pads');
    ctx.resume();
    stop();
    preview = [];
    const now = ctx.currentTime + 0.025;
    pattern.forEach((i, j) => auditionPad(i, now + j * beat));
    if (!preview.length) releasePreview('pads');
  });
  on('write', () => {
    if (locked() || !pattern.some((n) => n !== null)) return;
    let at = Math.floor(head / 4) * 4,
      cuts = clone(source);
    cuts.name += ' · Cuts';
    cuts.color = (cuts.color + 1) % 8;
    cuts.mute = false;
    cuts.solo = false;
    cuts.clips = pattern.flatMap((n, i) =>
      n === null
        ? []
        : [
            [
              at + i,
              cut(n).length,
              cut(n).offset,
              1,
              0,
              Math.min(0.024, cut(n).length / 3),
              pitches[n],
              reverse[n],
            ],
          ],
    );
    $('modal').close();
    idx = song.tracks.length;
    ci = 0;
    panel = 'Region';
    edit((s) => {
      if (!external?.t) {
        s.tracks[sourceIndex].mute = true;
        s.tracks[sourceIndex].solo = false;
      }
      s.tracks.push(cuts);
      fit(s);
    });
  });
  refresh();
}

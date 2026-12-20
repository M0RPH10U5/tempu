let records = [],
  record,
  cratePlayer,
  crateEpoch = 0,
  crateFilter = 'All',
  crateQuery = '',
  crateRun = false,
  stopBatch = false,
  crateStatus = '',
  cloud,
  crateSource,
  crateMode = 'local',
  crateSeed = Date.now() % 10000;
const recordColors = ['#e4ac78', '#ac98fc', '#76cbb9', '#e596aa', '#91bce0'];
function cover(r) {
  const hue =
    recordColors[
      Array.from(r.asset).reduce((n, c) => n + c.charCodeAt(0), 0) % 5
    ];
  return '<span class="sleeve" style="--vinyl:' + hue + '"><i></i></span>';
}
function stopCrate() {
  crateEpoch++;
  releasePreview('crate');
  if (cratePlayer) {
    cratePlayer.onended = null;
    cratePlayer.stop();
    cratePlayer.disconnect();
    cratePlayer = null;
  }
  if ($('listenRecord')) $('listenRecord').innerHTML = icon('play');
}
async function listenRecord() {
  if (cratePlayer) return stopCrate();
  const r = record,
    token = ++crateEpoch;
  let b = await sound({ asset: r.asset, reverse: false }, song.bpm);
  if (token !== crateEpoch) return;
  const ctx = previewContext('crate');
  try {
    await ctx.resume();
  } catch (error) {
    if (token === crateEpoch) { stopCrate(); fail(error); }
    return;
  }
  if (token !== crateEpoch) return;
  const [a, z] = recordRange(r);
  const node = ctx.createBufferSource();
  cratePlayer = node;
  node.buffer = b;
  node.connect(ctx.destination);
  node.onended = () => {
    if (node === cratePlayer) stopCrate();
  };
  node.start(0, a, z - a);
  const time = ctx.currentTime;
  $('listenRecord').innerHTML = icon('pause');
  function cursor() {
    if (token !== crateEpoch || !$('crateWave')) return;
    drawCrate(r, a + ctx.currentTime - time);
    requestAnimationFrame(cursor);
  }
  cursor();
}
function drawCrate(r, now) {
  const c = $('crateWave'),
    g = c.getContext('2d'),
    len = r.analysis.seconds,
    [a, z] = recordRange(r),
    peaks = r.peaks;
  g.clearRect(0, 0, c.width, c.height);
  g.fillStyle = '#bea8ff18';
  g.fillRect((a / len) * c.width, 0, ((z - a) / len) * c.width, c.height);
  peaks.forEach((v, i) => {
    const t = (i * len) / peaks.length;
    g.fillStyle =
      t >= a && t < z ? (t < now ? '#fcfaff' : '#c1abff') : '#575664';
    const h = Math.max(2, v * 86);
    g.fillRect(i * 4, 48 - h / 2, 2.8, h);
  });
  for (const t of [a, z, now])
    if (Number.isFinite(t)) {
      g.fillStyle = '#f3eaff';
      g.fillRect(clamp((t / len) * c.width, 0, c.width - 2), 0, 2, 96);
    }
  $('rangeTimes').textContent = a.toFixed(2) + ' – ' + z.toFixed(2) + ' s';
}
async function saveRecord(r) {
  await bridge('crateUpdate', '', { record: r });
}
async function indexRecord(r) {
  if (!r.peaks) {
    const t = await audioLayer(r, 0),
      b = await sound(t, song.bpm),
      data = b.getChannelData(0);
    r.analysis = t.analysis;
    r.key = r.info.key || keyHint(r.analysis);
    r.peaks = sequence(320, (i) => {
      let max = 0;
      for (
        let j = Math.floor((i * data.length) / 320);
        j < ((i + 1) * data.length) / 320;
        j += 8
      )
        max = Math.max(max, Math.abs(data[j]));
      return +Math.sqrt(max).toFixed(3);
    });
    await saveRecord(r);
  }
  return r;
}
async function addRecord(r) {
  await indexRecord(r);
  records = [r, ...records.filter((x) => x.asset !== r.asset)];
  crateFilter = 'All';
  crateQuery = '';
  $('findRecord').value = '';
  selectRecord(r);
}
function showCrate(open) {
  $('cratePane').hidden = !open;
  $('crate').classList.toggle('active', open);
  if (!open) stopCrate();
  else {
    if (panel) {
      panel = '';
      detail();
    }
    paintCrate();
  }
}
function selectRecord(r) {
  stopCrate();
  record = r;
  paintCrate();
}
function paintCrate() {
  if ($('cratePane').hidden) return;
  const list = records.filter(
    (r) =>
      (crateFilter === 'All'
        ? !r.archived
        : crateFilter === 'Saved'
          ? r.liked && !r.archived
          : crateFilter === 'Hidden'
            ? r.archived
            : r.info.engine === crateFilter && !r.archived) &&
      [
        r.name,
        r.info.prompt,
        ...(r.info.tags || []),
        r.key,
        r.analysis.estimatedBpm,
      ]
        .join(' ')
        .toLowerCase()
        .includes(crateQuery.toLowerCase()),
  );
  if (!list.includes(record)) {
    stopCrate();
    record = list[0];
  }
  $('crateFilter').value = crateFilter;
  $('recordCount').textContent = records.filter((x) => !x.archived).length;
  $('crateState').textContent = crateStatus;
  $('newRecord').disabled = crateRun;
  $('stopBatch').hidden = !crateRun;
  const pane = $('recordList'),
    scroll = pane.scrollTop;
  pane.innerHTML =
    list
      .map(
        (r, i) =>
          '<button class="disc ' +
          (record === r ? 'highlight' : '') +
          '" draggable="true" id="disc' +
          i +
          '">' +
          cover(r) +
          '<span><strong>' +
          esc(r.name) +
          '</strong><small>' +
          esc(engineLabel(r.info.engine)) +
          ' · ' +
          clock(r.analysis.seconds) +
          '</small></span>' +
          (r.liked ? '♥' : '') +
          '</button>',
      )
      .join('') || '<p>No matching recordings</p>';
  pane.scrollTop = scroll;
  list.forEach((r, i) => {
    const node = $('disc' + i);
    node.onclick = () => selectRecord(r);
    node.ondblclick = listenRecord;
    node.ondragstart = (e) => {
      e.dataTransfer.setData('application/x-studio-record', r.asset);
      e.dataTransfer.effectAllowed = 'copy';
    };
  });
  const r = record;
  if (!r) {
    $('deck').innerHTML =
      '<div class="crateEmpty">' +
      icon('loops', 27) +
      '<strong>Make a record to sample</strong><span>Generate a take or bring in your own audio.</span>' +
      btn('firstRecord', 'Create a recording', 'light') +
      '</div>';
    on('firstRecord', () => composeRecord());
    return;
  }
  const info = r.info;
  $('deck').innerHTML =
    '<div class="deckTitle">' +
    btn(
      'listenRecord',
      icon(cratePlayer ? 'pause' : 'play'),
      'audition',
      'Audition the highlighted section',
    ) +
    '<div><strong>' +
    esc(r.name) +
    '</strong><small>' +
    esc(
      (info.bpm && info.engine === 'local'
        ? info.bpm
        : '~' + (r.analysis.estimatedBpm || '–')) +
        ' BPM   ·   ' +
        r.key +
        '   ·   ' +
        (info.tags || []).slice(0, 3).join(' / '),
    ) +
    '</small></div>' +
    btn(
      'heart',
      r.liked ? '♥' : '♡',
      r.liked ? 'loved' : '',
      'Save to favorites',
    ) +
    btn('recordInfo', '•••', '', 'History, taste and stems') +
    '</div><canvas id="crateWave" width="1280" height="96" title="Drag to select a passage"></canvas><div class="crateRow"><span id="rangeTimes"></span>' +
    btn('hook', 'Find hook') +
    btn('entire', 'Full') +
    btn('pinCut', r.pin ? 'Recall ★' : 'Save ★', '', 'Keep this passage') +
    '</div><div class="crateRow actions">' +
    btn('layerRecord', '+ Layer', 'light') +
    btn('sliceRecord', icon('wave', 14) + 'Slice', 'outline') +
    btn('flipRecord', 'Agent flip', 'outline') +
    btn('varyRecord', 'Variation', 'outline') +
    '</div>';
  drawCrate(r);
  const canvas = $('crateWave'),
    length = r.analysis.seconds;
  canvas.onpointerdown = (e) => {
    stopCrate();
    const at = (ev) =>
      clamp(
        (ev.clientX - canvas.getBoundingClientRect().left) / canvas.clientWidth,
        0,
        1,
      ) * length;
    const a = at(e);
    canvas.setPointerCapture(e.pointerId);
    canvas.onpointermove = (ev) => {
      const b = at(ev);
      r.start = Math.min(a, b);
      r.end = Math.max(a, b);
      drawCrate(r);
    };
    canvas.onpointercancel = canvas.onpointerup = (ev) => {
      canvas.onpointermove = null;
      if (Math.abs(at(ev) - a) < 0.05) {
        r.start = a;
        r.end = length;
      }
      drawCrate(r);
      saveRecord(r);
    };
  };
  on('listenRecord', listenRecord);
  on('heart', async () => {
    r.liked = !r.liked;
    if (r.liked) r.disliked = false;
    await saveRecord(r);
    paintCrate();
  });
  on('recordInfo', () => recordInfo(r));
  function change(a, z) {
    stopCrate();
    r.start = a;
    r.end = z;
    drawCrate(r);
    saveRecord(r);
  }
  on('hook', () => {
    const a = groove(r.analysis);
    change(
      a,
      Math.min(
        length,
        a + Math.max(3.1, 480 / (r.analysis.estimatedBpm || song.bpm)),
      ),
    );
  });
  on('entire', () => change(0, length));
  on('pinCut', () => {
    if (r.pin) change(...r.pin);
    else {
      r.pin = recordRange(r);
      saveRecord(r);
      paintCrate();
    }
  });
  on('layerRecord', () => placeRecord(r, head));
  on('sliceRecord', async () => {
    if (locked()) return;
    stopCrate();
    const t = recordTrack(r);
    chops({ t, b: await sound(t, song.bpm), range: recordRange(r) });
  });
  on('flipRecord', () => flipRecord(r));
  on('varyRecord', () => composeRecord('', r));
}
function recordTrack(r) {
  const [a, z] = recordRange(r),
    beat = song.bpm / 60;
  return {
    ...layer(
      r.name,
      'audio',
      [],
      r.analysis.seconds * beat,
      [[0, (z - a) * beat, a * beat]],
      song.tracks.length % 8,
      0.75,
    ),
    asset: r.asset,
    tone: 1,
    analysis: r.analysis,
  };
}
async function placeRecord(r, at) {
  if (locked()) return;
  stopCrate();
  const t = recordTrack(r);
  t.clips[0][0] = at;
  idx = song.tracks.length;
  ci = 0;
  view = 'arrange';
  panel = '';
  if (
    await edit((s) => {
      s.tracks.push(t);
      fit(s);
    })
  ) {
    $('board').scrollTop = $('board').scrollHeight;
    toast('Added ' + r.name + ' at bar ' + (1 + Math.floor(at / 4)));
  }
}
function wireRecordDrop(lane, bar) {
  lane.ondragover = (e) => {
    if (e.dataTransfer.types.includes('application/x-studio-record')) {
      e.preventDefault();
      lane.classList.add('dropRecord');
    }
  };
  lane.ondragleave = () => lane.classList.remove('dropRecord');
  lane.ondrop = (e) => {
    e.preventDefault();
    lane.classList.remove('dropRecord');
    const r = records.find(
      (x) => x.asset === e.dataTransfer.getData('application/x-studio-record'),
    );
    if (r)
      placeRecord(
        r,
        Math.max(
          0,
          Math.floor((e.clientX - lane.getBoundingClientRect().left) / bar) * 4,
        ),
      );
  };
}
function recordInfo(r) {
  const m = r.info;
  modal(
    'Recording details',
    '<p>' +
      esc(
        [
          engineLabel(m.engine),
          new Date(m.date).toLocaleString(),
          m.parent ? 'From ' + m.parent : '',
        ]
          .filter(Boolean)
          .join(' · '),
      ) +
      '</p><p class="originText">' +
      esc(m.prompt || 'Local recording') +
      '</p><p>' +
      esc(m.notes || '') +
      '</p><label>Remember what you like about this sound<input id="taste" maxlength="220" placeholder="Loose snare, muted keys, wide chorus"></label>' +
      btn('saveTaste', 'Save preference', 'light') +
      btn('skipTaste', r.disliked ? 'Remove dislike' : 'Less like this') +
      (m.engine === 'local' && m.motif?.length
        ? btn('replayNotes', 'Render again from saved notes')
        : '') +
      btn('refRecord', 'Use as a project reference') +
      (status.split
        ? btn('splitRecord', 'Separate into four Crate stems')
        : '') +
      btn('exportRecord', 'Save highlighted WAV…') +
      (r.hasMaster ? btn('master', 'Save original Lyria WAV · 48 kHz…') : '') +
      (r.pin ? btn('unpinRecord', 'Forget saved passage') : '') +
      btn('hideRecord', r.archived ? 'Restore recording' : 'Hide recording'),
    'crateDialog',
  );
  if (r.hasMaster)
    on('master', async () => {
      if (await bridge('masterWav', r.asset, { name: r.name }))
        $('modal').close();
    });
  if ($('replayNotes'))
    on('replayNotes', async () => {
      if (crateRun) return;
      $('modal').close();
      await runBatch(async () =>
        addRecord(
          await recordLocal({
            ...m,
            name: r.name + ' · Reprise',
            date: Date.now(),
            parent: r.name,
          }),
        ),
      );
    });
  $('taste').value = r.taste || '';
  const update = async () => {
    await saveRecord(r);
    $('modal').close();
    paintCrate();
  };
  on('saveTaste', () => {
    r.taste = $('taste').value;
    update();
  });
  on('skipTaste', () => {
    r.disliked = !r.disliked;
    if (r.disliked) r.liked = false;
    update();
  });
  on('hideRecord', () => {
    r.archived = !r.archived;
    update();
  });
  if (r.pin)
    on('unpinRecord', () => {
      delete r.pin;
      update();
    });
  on('refRecord', () => {
    $('modal').close();
    stopCrate();
    studyJob([recordTrack(r)]);
  });
  on('exportRecord', async () => {
    const t = recordTrack(r),
      [a, z] = recordRange(r),
      b = await sound(t, song.bpm);
    const clip = ctx.createBuffer(
      2,
      Math.min(b.length - Math.floor(a * sr), Math.round((z - a) * sr)),
      sr,
    );
    for (let ch = 0; ch < 2; ch++)
      clip.copyToChannel(b.getChannelData(ch).subarray(Math.floor(a * sr)), ch);
    if (await bridge('export', encode(wav(clip)), { name: r.name }))
      $('modal').close();
  });
  if (status.split)
    on('splitRecord', () => {
      $('modal').close();
      runBatch(async () => {
        crateStatus = 'Separating four stems locally…';
        paintCrate();
        for (const f of await bridge('split', r.asset))
          await addRecord({
            ...f,
            name: (r.name + ' · ' + f.name).slice(0, 90),
            info: {
              engine: 'stem',
              parent: r.name,
              date: Date.now(),
              tags: [f.name],
            },
          });
      });
    });
}

async function checkCrate(wait) {
  toast('');
  showCrate(true);
  const original = JSON.stringify(song);
  for (const [i, name] of [
    'Gospel after hours',
    'Orchard strings',
    'Dust on the keys',
  ].entries()) {
    const item = await recordLocal({
      name,
      engine: 'local',
      date: Date.now(),
      bpm: 82 + i * 5,
      seed: i + 3,
      tags: ['Soul', 'Keys'],
      prompt: i === 1 ? 'Dark strings' : 'Jazz keys with drums',
    });
    await addRecord(item);
  }
  $('heart').click();
  $('hook').click();
  $('pinCut').click();
  await wait();
  const rows = await bridge('crate');
  check(
    rows.length === 3 &&
      rows[0].liked &&
      rows[0].pin &&
      record.analysis.rms > 0.001 &&
      record.peaks.length === 320,
    'Crate indexing or favorites',
  );
  check(await bridge('checkLyria', record.asset), 'Lyria API contract');
  check((await referenceBytes(record)).length > 10000, 'Reference clip failed');
  await bridge('shot', 'crate');
  await composeRecord('Use Lyria for a new instrumental', record);
  cloud.configured = true; // Simulate a configured UI. Test hosts always block real requests.
  $('sourceMode').value = 'audio';
  $('createBatch').click();
  check(
    $('confirmBatch') &&
      $('confirmBatch').textContent.includes('0.10') &&
      $('contents').textContent.includes('Also sends'),
    'Cloud consent preview',
  );
  $('modal').close();
  crateMode = 'local';
  await listenRecord();
  await wait();
  stopCrate();
  $('sliceRecord').click();
  await wait();
  check($('modal').open && $('write'), 'Crate slice view missing');
  $('modal').close();
  check(JSON.stringify(song) === original, 'Audition changed the arrangement');
  await composeRecord('Create two soul samples', record);
  check($('takes').value === '2', 'Batch size');
  $('example0').click();
  $('createBatch').click();
  while (crateRun) await wait();
  check(
    records.length === 5 && record.key === 'F min',
    'Local batch or key failed: ' + crateStatus,
  );
  await bounceToCrate(0);
  check(
    record.info.engine === 'bounce' && record.analysis.rms > 0,
    'Printing a layer failed',
  );
  await musicSettings();
  check($('connectGemini') && $('cap').value === '10', 'Music settings');
  $('modal').close();
  selectRecord(records[3]);
  await placeRecord(record, 4);
  check(
    song.tracks.at(-1).clips[0][0] === 4 &&
      song.tracks.at(-1).asset === record.asset,
    'Crate placement',
  );
  await historyStep(false);
  clearSelection();
  check(JSON.stringify(song) === original, 'Crate undo');
  showCrate(false);
  idx = 0;
  ci = 0;
}

async function bounceToCrate(i) {
  if (locked() || crateRun) return;
  const track = song.tracks[i];
  const selected = regions()
    .filter((x) => x.track === i)
    .map((x) => region(song, x));
  const clips = selected.length ? selected : track.clips;
  if (!clips.length) return toast('Choose a layer with audio or notes.');
  const a = Math.min(...clips.map((c) => c[0])),
    z = Math.min(song.bars * 4, Math.max(...clips.map((c) => c[0] + c[1])));
  showCrate(true);
  await runBatch(async () => {
    crateStatus = 'Rendering ' + track.name + '…';
    paintCrate();
    const wave = await makeWave(
      {
        a,
        z,
        seconds: ((z - a) * 60) / song.bpm,
        rate: sr,
        depth: 16,
        normalize: false,
      },
      i,
    );
    const item = await bridge('localRecord', encode(wave), {
      info: {
        engine: 'bounce',
        date: Date.now(),
        name: track.name + ' · Print',
        tags: [track.voice],
        parent: track.name,
      },
    });
    await addRecord(item);
  });
}

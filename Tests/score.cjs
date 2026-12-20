const test = require('node:test'),
  assert = require('node:assert/strict');
const { demo, blank, valid, prompt, applyPlan } = require('../Web/song.js');
const midi = require('../Web/midi.js');
const plan = (...edits) => ({ message: 'test', edits });
test('demo and blank sessions validate after a JSON round trip', () => {
  for (let s of [demo(), blank()])
    assert.deepEqual(valid(JSON.parse(JSON.stringify(s))), s);
});
test('agent edits are atomic and cannot escape focus', () => {
  const s = demo();
  for (let track of ['new', 'song', 0, -1, '1'])
    assert.throws(() =>
      applyPlan(s, plan({ track: 1, gain: 0 }, { track }), 1),
    );
  assert.equal(s.tracks[1].gain, 0.58);
  let next = applyPlan(
    s,
    plan({ track: 1, pan: 0.55, asset: 'fake', script: 'bad' }),
    1,
  );
  assert.equal(next.tracks[1].pan, 0.55);
  assert.equal(next.tracks[1].asset, undefined);
  assert.deepEqual(next.tracks[0], s.tracks[0]);
  assert.equal(next.tracks[1].script, undefined);
});
test('invalid notes, gain, tempo, clip timing and references are rejected', () => {
  for (const patch of [
    { notes: [[0, 155, 1, 1]] },
    { notes: [[1, 40, -1, 0.4]] },
    { gain: 9 },
    { pan: NaN },
    { clips: [[-2, 4, 0]] },
    { voice: 'constructor' },
    { period: 0 },
    { reverse: 1 },
  ]) {
    assert.throws(() => applyPlan(demo(), plan({ track: 0, ...patch }), null));
  }
  assert.throws(() => applyPlan(demo(), plan({ track: 'song', bpm: 0 }), null));
  assert.throws(() => applyPlan(demo(), plan({ track: 99 }), null));
});
test('build a new song, retain existing tracks and make changes to one layer', () => {
  const s = applyPlan(
    blank(),
    plan(
      { track: 'song', bpm: 95, bars: 8 },
      { track: 'new', notes: [[0, 60, 1, 0.7]] },
    ),
    null,
  );
  assert.equal(s.bpm, 95);
  assert.deepEqual(s.tracks[0].clips, [[0, 32, 0]]);
  assert.equal(
    applyPlan(s, plan({ track: 0, voice: 'pad' }), 0).tracks[0].voice,
    'pad',
  );
});
test('prompt excludes audio references and older chat', () => {
  const s = demo();
  s.tracks[0].asset = 'secret';
  s.chat = [
    { me: true, text: 'oldest' },
    ...Array(8).fill({ me: false, text: 'recent' }),
  ];
  let q = prompt(s, 2, 'test', 1);
  assert.doesNotMatch(q, /secret|oldest/);
  assert.match(q, /ONLY track 2/);
  assert.match(q, /recent/);
});
test('standard MIDI chunks include tempo and one track per instrument', () => {
  let s = demo(),
    data = Buffer.from(midi(s));
  assert.equal(data.toString('ascii', 0, 4), 'MThd');
  assert.equal(data.readUInt16BE(10), 8);
  assert.equal(data.readUInt16BE(12), 480);
  let i = 14,
    n = 0;
  while (i < data.length) {
    assert.equal(data.toString('ascii', i, i + 4), 'MTrk');
    i += 8 + data.readUInt32BE(i + 4);
    assert.deepEqual([...data.subarray(i - 3, i)], [255, 47, 0]);
    n++;
  }
  assert.equal(n, 8);
  assert.equal(i, data.length);
  assert.throws(() => midi(blank()));
});

test('analysis identifies A4, ignores silence and spaces transients', () => {
  const { pitchAt, evidence } = require('../Web/analysis.js');
  const tone = Float32Array.from(
    { length: 44100 },
    (_, i) => 0.4 * Math.sin((i * 2 * Math.PI * 440) / 44100),
  );
  assert.equal(pitchAt(tone, 0, 44100), 69);
  assert.equal(pitchAt(new Float32Array(12000), 0, 44100), null);
  const steps = Array(90).fill(0);
  steps[12] = 1;
  steps[14] = 0.5;
  steps[60] = 1;
  const e = evidence(tone, steps, 44100);
  assert.deepEqual(e.frequentMidi, [69]);
  assert.equal(e.onsetsSeconds.length, 2);
  assert.equal(e.sectionRms.length, 16);
});

const {
  targets,
  proposal,
  productionPrompt,
  referenceRequest,
} = require('../Web/song.js');
const {
  trimRegion,
  shiftRegions,
  divide,
  removeRegions,
  touched,
  quantizeNotes,
  gainAt,
  levelAt,
} = require('../Web/regions.js');
test('focus protects other layers and detaches only selected repetitions', () => {
  const s = demo(),
    scope = [
      { track: 0, clip: 1 },
      { track: 0, clip: 3 },
      { track: 1, clip: null },
    ];
  const next = applyPlan(
    s,
    plan(
      { track: 0, gain: 0.23 },
      { track: 1, tone: 0.24 },
      { track: 0, echo: 0.1 },
    ),
    scope,
  );
  assert.equal(next.tracks.length, 8);
  assert.deepEqual(
    next.tracks[0].clips.map((c) => c[0]),
    [0, 32],
  );
  assert.deepEqual(
    next.tracks[7].clips.map((c) => c[0]),
    [16, 48],
  );
  assert.equal(next.tracks[7].gain, 0.23);
  assert.equal(next.tracks[7].echo, 0.1);
  assert.equal(next.tracks[1].tone, 0.24);
  assert.deepEqual(next.tracks[2], s.tracks[2]);
  assert.deepEqual(s, demo());
  for (let edit of [
    { track: 2 },
    { track: 'song' },
    { track: 'new' },
    { track: 0, clips: [[15, 2, 0]] },
    { track: 0, solo: true },
  ])
    assert.throws(() => applyPlan(s, plan(edit), scope));
  assert.match(productionPrompt(s, scope, 'adjust these', 0), /track 0 clip 3/);
});
test('reference requests produce independent studies and leave previous take untouched', () => {
  const q = 'recreate stronger by kanye west';
  assert.equal(referenceRequest(q, null), true);
  assert.equal(referenceRequest(q, [{ track: 0, clip: 0 }]), false);
  const s = demo(),
    p = plan(
      { track: 'song', title: 'Study', bpm: 104 },
      ...Array.from({ length: 5 }, () => ({
        track: 'new',
        notes: [[0, 44, 1, 0.4]],
      })),
    );
  assert.equal(proposal(s, p, null, q).tracks.length, 5);
  assert.doesNotMatch(productionPrompt(s, null, q, 0), /Violet Hour/);
  assert.deepEqual(s, demo());
});
test('multi-lane marquee retains pre/post audio offsets, including speed and wrap', () => {
  const s = demo();
  s.tracks[0].rate = 1.5;
  const { splits, next } = divide(
    s,
    targets(0).concat(targets(1)),
    [18, 28],
    true,
  );
  assert.equal(splits, 4);
  assert.deepEqual(next, [
    { track: 0, clip: 2 },
    { track: 1, clip: 1 },
  ]);
  assert.deepEqual(s.tracks[0].clips.slice(1, 4), [
    [16, 2, 0],
    [18, 10, 3],
    [28, 4, 2],
  ]);
  assert.deepEqual(trimRegion([10, 4, 0], 9, 14, s.tracks[0]), [9, 5, 14.5]);
  valid(s);
});
test('group copy, move and removal preserve source clips', () => {
  const s = demo(),
    src = touched(s, [
      { track: 0, clip: 0 },
      { track: 1, clip: 0 },
    ]);
  const added = shiftRegions(s, src, 4, true);
  shiftRegions(s, added, 2, false);
  assert.deepEqual(
    added.map((x) => s.tracks[x.track].clips[x.clip][0]),
    [6, 22],
  );
  removeRegions(s, added);
  assert.deepEqual(s, demo());
});
test('gain curves, fades and swing use beat units and validate bounds', () => {
  const c = [0, 4, 0, 0.8, 1, 1];
  assert.deepEqual(
    [0, 0.5, 2, 3.5, 4].map((x) => gainAt(c, x)),
    [0, 0.4, 0.8, 0.4, 0],
  );
  assert.equal(
    levelAt(
      [
        [2, 1],
        [4, 0],
      ],
      3,
    ),
    0.5,
  );
  assert.equal(levelAt([], 3), 1);
  const s = demo();
  s.tracks[0].clips = [c];
  s.tracks[0].volume = [
    [0, 0.5],
    [4, 0.9],
  ];
  valid(s);
  c[5] = 3;
  assert.throws(() => valid(s));
  assert.equal(
    quantizeNotes([[0.46, 60, 1, 0.7]], 0.5, 4, 1, 0.16)[0][0],
    0.58,
  );
});

const production = require('node:vm').runInNewContext(
  ['song', 'research']
    .map((name) =>
      require('node:fs').readFileSync(
        require.resolve('../Web/' + name + '.js'),
        'utf8',
      ),
    )
    .join('\n') +
    '\n;({researchTopic,parseStudy,makeCuts,referenceRequest,realize,layer})',
  { URL },
);
test('artist search isolates a subject and respects existing targets', () => {
  const q = 'Create a beat like Big Sean with my private demo';
  assert.equal(production.researchTopic(q), 'Big Sean');
  assert.equal(
    production.researchTopic('Make a The Weeknd type beat'),
    'The Weeknd',
  );
  assert.equal(
    production.researchTopic('Recreate Stronger by Kanye West'),
    'Stronger by Kanye West',
  );
  assert.equal(
    production.researchTopic('Sample this like my private demo'),
    '',
  );
  assert.equal(production.referenceRequest(q, null), true);
  assert.equal(production.referenceRequest(q, 0), false);
});
test('study filters duplicate, uncredited and unsafe links', () => {
  const item = { title: 'Song', fact: 'Credit', source: 'https://example.org' };
  const tracks = [
    { ...item, source: 'file:///private' },
    { ...item, source: 'https://user@example.org' },
    { ...item, fact: '' },
  ];
  assert.throws(() => production.parseStudy(JSON.stringify({ tracks })));
  tracks.push(item, item);
  assert.equal(
    production.parseStudy(JSON.stringify({ tracks })).tracks.length,
    1,
  );
});
function fixtureAudio() {
  return {
    ...production.layer('Loop', 'audio', [], 8, [[0, 4, 2]], 0),
    asset: 'A'.repeat(36),
    analysis: { seconds: 4 },
  };
}
test('pitch, reverse, phrase repeats and loop boundaries use source seconds', () => {
  const clip = production.makeCuts(
    [[0, 1, 8, 12, true]],
    fixtureAudio(),
    120,
    2,
    4,
  );
  assert.equal(clip.length, 2);
  assert.equal(clip[1][0], 4);
  assert.equal(clip[0][1], 3);
  assert.equal(clip[0][2], 0);
  for (const invalid of [
    [0, 4, 1],
    [0, -1, 1],
    [0, 1, 2, 25],
    [0, 1, 2, 0, 1],
  ])
    assert.throws(() => production.makeCuts([invalid], fixtureAudio(), 120, 2));
});
test('sample edits need explicit intent and cannot add layers while focused', async () => {
  const song = demo(),
    ctx = { samples: [fixtureAudio()], wantsCuts: true },
    request = plan({ track: 'new', sample: 0, cuts: [[0, 0, 1, -7, true]] });
  await assert.rejects(production.realize(song, request, 0, 'sample', ctx));
  await assert.rejects(
    production.realize(song, request, null, 'compose', {
      ...ctx,
      wantsCuts: false,
    }),
  );
  const result = await production.realize(song, request, null, 'sample', ctx);
  assert.equal(result.tracks.at(-1).clips[0][6], -7);
  assert.equal(result.tracks.length, song.tracks.length + 1);
});
test('tempo edits keep referenced source seconds and playback speed aligned', () => {
  const s = demo();
  s.bpm = 120;
  s.references = [fixtureAudio()];
  s.tracks.push(fixtureAudio());
  const next = applyPlan(s, plan({ track: 'song', bpm: 90 }), null);
  for (const t of [next.references[0], next.tracks.at(-1)]) {
    assert.equal(t.clips[0][2], 1.5);
    assert.equal(t.period, 6);
    assert.equal(t.rate, 0.75);
  }
});
test('spectral measurements distinguish bass and treble and handle silence', () => {
  const { fingerprint } = require('../Web/analysis.js');
  function profile(hz) {
    const a = Float32Array.from({ length: 16000 }, (_, i) =>
      Math.sin((2 * Math.PI * hz * i) / 16000),
    );
    return fingerprint(a, a, 16000);
  }
  assert.equal(profile(0).width, 0);
  assert.ok(
    profile(50).bandPercentSubBassMidPresenceAir[0] >
      profile(6000).bandPercentSubBassMidPresenceAir[0],
  );
});

const crateTools = require('node:vm').runInNewContext(
  ['song', 'research', 'engines']
    .map((name) =>
      require('node:fs').readFileSync(
        require.resolve('../Web/' + name + '.js'),
        'utf8',
      ),
    )
    .join('\n') +
    '\n;({crateIntent,crateCount,cratePlan,localScore,keyHint,groove,recordRange,realize})',
  { URL },
);
test('route source requests without hijacking normal edits or research', () => {
  for (const q of [
    'Generate me ten obscure-sounding soul records to sample',
    'Create three guitar recordings',
    'Use Lyria 4 for a new hook',
    'Generate a piano break and flip it',
  ])
    assert.ok(crateTools.crateIntent(q), q);
  for (const q of [
    'Make this sample warmer',
    'Create a beat like Big Sean and compare three records',
    'What does Lyria cost?',
    'Flip the selected sample',
  ])
    assert.equal(crateTools.crateIntent(q), false, q);
  assert.equal(
    crateTools.crateCount('Generate ten obscure-sounding soul records'),
    10,
  );
  assert.equal(crateTools.crateCount('Make 99 versions'), 10);
  assert.equal(crateTools.crateCount('Create an instrumental at 90 BPM'), 1);
});
test('local composer validates motifs and discards untrusted plan fields', () => {
  const raw = JSON.stringify({
    records: [
      {
        title: 'Theme',
        prompt: 'minor keys',
        motif: [
          [1, 75, 0.25, 0.4],
          [0, 160, 1, 1],
        ],
        asset: 'fake',
        bpm: 400,
      },
    ],
  });
  const [meta] = crateTools.cratePlan(raw, 1);
  assert.equal(meta.motif.length, 1);
  assert.equal(meta.asset, undefined);
  assert.equal(meta.bpm, 160);
  assert.throws(() => crateTools.cratePlan(raw, 2));
  assert.equal(crateTools.localScore(meta, 2).tracks[2].notes[0][1], 75);
  for (let i = 0; i < 12; i++)
    assert.equal(
      crateTools.localScore({ prompt: 'F minor soul keys with drums' }, i)
        .tracks[0].notes[0][1],
      53,
    );
});
test('agent melodies transpose from C alongside chords and bass', () => {
  const meta = { prompt: 'F minor soul', motif: [[1, 75, 0.25, 0.4]] };
  const tracks = crateTools.localScore(meta, 2).tracks;
  assert.deepEqual(
    Array.from(tracks, (t) => t.notes[0][1]),
    [53, 41, 80],
  );
  assert.equal(tracks[0].notes[1][1], 56);
  const major = crateTools.localScore(
    { ...meta, prompt: 'E♭ major soul' },
    2,
  ).tracks;
  assert.equal(major[0].notes[1][1], 55);
  assert.equal(major[2].notes[0][1], 78);
});
test('render the written eight-bar progression using the requested chord roots', () => {
  const score = crateTools.localScore(
    { prompt: 'F minor soul. Chords: Fm, Bbm, Eb, Ab, Db, Bbm, Cm, Fm.' },
    4,
  );
  assert.deepEqual(
    Array.from(
      score.tracks[1].notes.filter((n) => n[0] % 4 === 0),
      (n) => n[1],
    ),
    [41, 46, 39, 44, 37, 46, 36, 41],
  );
});
test('Crate hook picks leave enough source for a three-second instrumental reference', () => {
  const a = {
    seconds: 20,
    estimatedBpm: 174,
    sectionRms: [0.1, 0.1, 0.2, 1],
    onsetsSeconds: [18, 19],
  };
  assert.ok(crateTools.groove(a) <= 17);
  assert.equal(crateTools.keyHint(a), 'Unknown');
  assert.deepEqual(
    Array.from(crateTools.recordRange({ analysis: a, start: -2, end: 55 })),
    [0, 20],
  );
});
test('agent flips cannot read outside a highlighted time range', async () => {
  const song = demo(),
    ctx = { samples: [fixtureAudio()], wantsCuts: true, bounds: [1, 2] };
  const cut = (start) =>
    plan({ track: 'new', sample: 0, cuts: [[0, start, 4, 12, false]] });
  await assert.rejects(crateTools.realize(song, cut(0.5), null, 'flip', ctx));
  const result = await crateTools.realize(song, cut(1), null, 'flip', ctx);
  assert.equal(result.tracks.at(-1).clips[0][1], song.bpm / 120);
});
test('preparing large sessions decodes one track at a time in mixer order', async () => {
  const vm = require('node:vm');
  const fs = require('node:fs');
  const context = vm.createContext({
    OfflineAudioContext: class {},
    setInterval() {},
  });
  vm.runInContext(
    fs.readFileSync(require.resolve('../Web/audio.js'), 'utf8'),
    context,
  );
  let loading = 0;
  context.sound = async (track, bpm) => {
    assert.equal(++loading, 1);
    assert.equal(bpm, 101);
    await new Promise((resolve) => setImmediate(resolve));
    loading--;
    return track.name;
  };
  const tracks = Array.from({ length: 16 }, (_, i) => ({ name: 'Stem ' + i }));
  const buffers = await context.prepare({ tracks, bpm: 101 });
  assert.deepEqual(
    Array.from(buffers),
    tracks.map((t) => t.name),
  );
});

function producerFixture(extra = {}) {
  const vm = require('node:vm');
  const source = ['song', 'research', 'taste', 'develop', 'producer']
    .map((name) =>
      require('node:fs').readFileSync(
        require.resolve('../Web/' + name + '.js'),
        'utf8',
      ),
    )
    .join('\n');
  return vm.runInNewContext(
    source +
      '\n;({localPatternBeats,localBandPlan,productionContext,longTakeMode,compileBand,wantsChops,sessionDirection,songBrief,samplePolicy,shortlist,arrangeProduction,expandRuns,measurePerformance,produceSong,leadExample,stageFader,keptDirection})',
    { ...extra },
  );
}
test('blank briefs, edits, Crate requests and sample opt-outs stay distinct', () => {
  const p = producerFixture();
  for (const q of [
    p.leadExample,
    'Something funky at 95 BPM',
    'A full song with jazz guitar and two drops',
  ])
    assert.ok(p.songBrief(q, null, blank()));
  for (const q of [
    'How does Heat Mirage work?',
    'Generate a soul record to sample',
    'Use Lyria for a new song',
    'Just a bass riff at 90 BPM',
  ])
    assert.ok(!p.songBrief(q, null, blank()));
  assert.equal(p.songBrief(p.leadExample, null, demo()), false);
  assert.equal(p.songBrief(p.leadExample, 0, blank()), false);
  assert.equal(p.samplePolicy('Make a song without samples'), 'none');
  assert.equal(
    p.samplePolicy('Make a song with my references only'),
    'references',
  );
});
test('catalog uses distinct families and prioritizes requested instruments', () => {
  const p = producerFixture();
  const pool = Array.from(
    { length: 200 },
    (_, i) => 'Music/Keys ' + i + '.caf',
  );
  const bank = p.shortlist(
    [...pool, 'Tom Misch/Listen Up Picked Guitar 01.caf', 'Kit/Dry Kick.caf'],
    p.leadExample,
  );
  assert.equal(bank.length, 3);
  assert.match(bank[0], /Picked Guitar/);
});
test('repeat a phrase only inside its bars, preserving offsets and reverse direction', () => {
  const p = producerFixture();
  const layer = {
    runs: [
      [2, 3],
      [6, 6, 0.5],
    ],
    chops: [
      [0, 1, 1, 12, true],
      [2, 3, 1],
    ],
  };
  const clips = p.expandRuns(layer, 6, 4, { period: 8 });
  assert.deepEqual(
    Array.from(clips, (c) => c[0]),
    [4, 6, 8, 10, 20, 22],
  );
  assert.equal(clips[0][2], 5);
  assert.equal(clips[0][7], true);
  assert.equal(clips[5][3], 0.5);
  assert.throws(() =>
    p.expandRuns({ ...layer, runs: [[1, 7]] }, 6, 4, { period: 8 }),
  );
  assert.throws(() =>
    p.expandRuns({ ...layer, chops: [[0, -1, 1]] }, 6, 4, { period: 8 }),
  );
});
test('an editable full song combines selected audio and notes without mutating the blank session', async () => {
  const p = producerFixture();
  const s = blank(),
    context = {
      samples: [
        {
          name: 'Saved riff',
          period: 8,
          asset: 'A'.repeat(36),
          analysis: { seconds: 4.7 },
        },
      ],
    };
  const plan = {
    message: 'Test',
    edits: [
      { track: 'song', bpm: 102, bars: 72, title: 'Example' },
      {
        track: 'new',
        name: 'Lead',
        sample: 0,
        runs: [
          [1, 8],
          [64, 72],
        ],
      },
      {
        track: 'new',
        name: 'Sub',
        voice: 'bass',
        notes: [[0, 38, 0.75, 0.72]],
        period: 4,
        runs: [[3, 16]],
      },
    ],
  };
  const result = await p.arrangeProduction(s, plan, context);
  assert.equal(s.tracks.length, 0);
  assert.equal(result.tracks[0].sourceName, 'Saved riff');
  assert.equal(result.tracks[1].notes[0][1], 38);
  assert.equal(result.tracks[0].clips[1][0], 252);
  plan.edits[1].sample = 1;
  await assert.rejects(p.arrangeProduction(s, plan, context), /Unknown sample/);
  plan.edits[1].sample = 0;
  plan.edits[2].period = 0;
  await assert.rejects(
    p.arrangeProduction(s, plan, context),
    /Invalid instrument/,
  );
});
test('Long Take uses available recordings and respects a different sampling brief', () => {
  const p = producerFixture();
  const sources = [{ grid: { beats: 16 } }];
  for (const q of [
    p.leadExample,
    'Make it like Heat Mirage',
    'jazz guitar and sax',
  ]) {
    assert.ok(p.longTakeMode(q, sources));
    assert.match(p.sessionDirection(q, sources), /"sections"/);
  }
  assert.ok(!p.longTakeMode('Heat Mirage chopped guitar', sources));
  assert.ok(!p.longTakeMode('Make something like Long Take', []));
  assert.ok(!p.longTakeMode('A techno beat', sources));
});
test('the band keeps a continuous pocket, makes space for the reply and recalls the theme', () => {
  const p = producerFixture();
  const input = {
    bars: 16,
    bpm: 101,
    message: 'band',
    title: 'new',
    parts: [
      { id: 'g', role: 'theme', sample: 0 },
      { id: 's', role: 'reply', sample: 1 },
      { id: 'b', role: 'bass', sample: 2 },
      { id: 'd', role: 'break', sample: 3 },
    ],
    sections: [['g'], ['g', 'b', 'd'], ['s', 'b', 'd'], ['g', 'b', 'd']].map(
      (play) => ({ bars: 4, play }),
    ),
  };
  const { edits } = p.compileBand(input);
  assert.equal(JSON.stringify(edits[1].runs), '[[1,8],[13,16]]');
  assert.equal(JSON.stringify(edits[3].runs), '[[5,16]]');
  assert.equal(edits[4].gain, 0.65);
  assert.ok(edits[2].gain < edits[1].gain);
  assert.throws(() => p.compileBand({ ...input, bars: 20 }), /add up/);
  for (const id of ['s', 'g', 'missing']) {
    const bad = structuredClone(input);
    bad.sections[0].play.push(id);
    assert.throws(() => p.compileBand(bad));
  }
});
test('the Heat Mirage preset keeps performances continuous unless slicing is requested', () => {
  const p = producerFixture();
  for (const brief of [
    p.leadExample,
    'Use a guitar sample',
    'No chopped guitar',
    'Keep the sax intact',
    'Avoid slicing up the loop',
  ])
    assert.equal(p.wantsChops(brief), false);
  for (const brief of ['chop the sample', 'sliced guitar', 'stutter the hook'])
    assert.equal(p.wantsChops(brief), true);
  assert.doesNotMatch(
    p.sessionDirection(p.leadExample, [{ grid: { beats: 16 } }]),
    /cut the picked|"chops":/,
  );
});
test('unsolicited chops cannot turn whole runs into fractions or start mid-note', async () => {
  const p = producerFixture();
  const context = {
    wholePhrases: true,
    samples: [{ name: 'Guitar', asset: 'A'.repeat(36), period: 16 }],
  };
  const edits = [
    { track: 'song', bars: 16, bpm: 102 },
    {
      track: 'new',
      sample: 0,
      name: 'Hook',
      period: 4,
      chops: [[0, 1, 0.25]],
      runs: [
        [1, 8, 0.8, 3],
        [13, 16, 0.7],
      ],
    },
  ];
  const song = await p.arrangeProduction(blank(), plan(...edits), context);
  assert.deepEqual(
    Array.from(song.tracks[0].clips, (c) => Array.from(c.slice(0, 4))),
    [
      [0, 32, 0, 0.8],
      [48, 16, 0, 0.7],
    ],
  );
  assert.ok(song.tracks[0].clips.every((c) => c[5] > 0));
  context.wholePhrases = false;
  const sliced = await p.arrangeProduction(blank(), plan(...edits), context);
  assert.ok(sliced.tracks[0].clips.length > 2);
});

test('preview inspects both channels, silent bars and invalid renders', () => {
  const p = producerFixture();
  const mix = {
    length: 4,
    getChannelData: (i) => (i ? [0.5, 0, 0, -0.8] : [0, 0, 0, 0]),
  };
  const stats = p.measurePerformance(mix, 4);
  assert.equal(stats.peak, 0.8);
  assert.equal(stats.longest, 2);
  assert.throws(
    () =>
      p.measurePerformance({ ...mix, getChannelData: () => [0, 0, 0, 0] }, 4),
    /silent/,
  );
});
test('retains only accepted direction across long sessions', () => {
  const p = producerFixture();
  const chat = [
    { me: true, text: 'Keep the picked guitar' },
    { me: false, text: 'Take kept.' },
    { me: true, text: 'Add a choir' },
    { me: false, text: 'Edit discarded.' },
  ];
  for (let i = 0; i < 8; i++)
    chat.push(
      { me: true, text: 'variation ' + i },
      { me: false, text: 'Take kept.' },
    );
  const requests = Array.from(p.keptDirection(chat));
  assert.equal(requests.length, 6);
  assert.equal(requests[0], 'Keep the picked guitar');
  assert.ok(!requests.includes('Add a choir'));
  assert.equal(requests.at(-1), 'variation 7');
});
test('initial levels protect silence and rein in louder sources', () => {
  const p = producerFixture();
  const run = (v, gain = 0.4) =>
    p.stageFader(
      { gain, voice: 'audio' },
      {
        length: 80,
        sampleRate: 1000,
        getChannelData: () => new Float32Array(80).fill(v),
      },
    );
  assert.equal(run(0), 0.4);
  assert.equal(run(0.1, 0), 0);
  assert.ok(run(0.02) > 0.4 && run(0.02) <= 1.45);
  assert.ok(run(0.6) < 0.4);
});

test('out-of-range numeric controls fit the mixer, invalid data still fails', async () => {
  const p = producerFixture();
  const plan = {
    message: 'Test',
    edits: [
      { track: 'song', bpm: 106, bars: 8 },
      {
        track: 'new',
        name: 'Shaker',
        voice: 'hat',
        period: 4,
        notes: [[0, 54, 0.125, 0.7]],
        runs: [[1, 8]],
        highpass: 6500,
      },
    ],
  };
  const copy = await p.arrangeProduction(blank(), plan, { samples: [] });
  assert.equal(copy.tracks[0].highpass, 4000);
  assert.match(plan.message, /Adjusted highpass/);
  plan.edits[1].highpass = 'unsafe';
  await assert.rejects(
    p.arrangeProduction(blank(), plan, { samples: [] }),
    /numeric highpass/,
  );
});

function listening(extra = {}) {
  const vm = require('node:vm');
  const context = vm.createContext(extra);
  const sendToAgent = context.bridge;
  context.bridge = (op, ...args) =>
    op === 'tasteRead' ? '[]' : sendToAgent(op, ...args);
  for (const name of [
    'song',
    'research',
    'taste',
    'develop',
    'producer',
    'listen',
  ])
    vm.runInContext(
      require('node:fs').readFileSync(
        require.resolve('../Web/' + name + '.js'),
        'utf8',
      ),
      context,
    );
  return context;
}
test('listen intent distinguishes feedback, production and unrelated prompts', () => {
  const { listenIntent } = listening();
  assert.equal(listenIntent('listen back and keep improving it'), 2);
  assert.equal(
    listenIntent('listen to this and tell me what should change'),
    1,
  );
  assert.equal(listenIntent('critique but do not edit'), 1);
  assert.equal(listenIntent('write a song called Listen Up'), 0);
});
test('listener protects the arrangement, levels and original take', () => {
  const { listenEdits, compareGuard } = listening();
  const s = demo(),
    original = JSON.stringify(s);
  for (const change of [
    { track: 'new' },
    { track: 0, notes: [] },
    { track: 0, mute: true },
    { track: 0, gain: 5 },
  ])
    assert.throws(() => listenEdits(s, plan(change)));
  const a = { peak: 0.8, rms: 0.1, quietBars: 0 };
  for (const delta of [
    { peak: 1 },
    { rms: 0.01 },
    { rms: 0.4 },
    { quietBars: 3 },
  ])
    assert.ok(compareGuard(a, { ...a, ...delta }));
  assert.equal(compareGuard(a, a), '');
  assert.equal(JSON.stringify(s), original);
});
test('a better listen pass reaches audition, stops on a tie and leaves A intact', async () => {
  const song = demo(),
    original = JSON.stringify(song.tracks);
  let calls = 0,
    listens = 0,
    previews = 0;
  const c = listening({
    song,
    buffers: [],
    status: { listener: true, codex: true },
    provider: 'codex',
    locked: () => false,
    focus: null,
    head: 0,
    waiting: false,
    pending: null,
    $: () => ({}),
    chat() {},
    progress() {},
    persist() {},
    audition() {
      previews++;
    },
    prepare: async () => [],
    bridge: async () =>
      JSON.stringify(
        [
          plan({ track: 0, gain: 0.321 }),
          { pick: 'B', why: 'clearer' },
          plan({ track: 0, gain: 0.28 }),
          { pick: 'A', why: 'tie' },
        ][calls++],
      ),
  });
  c.progress = () => {};
  c.hearMix = async () => ({
    peak: 0.8,
    rms: 0.1,
    quietBars: 0,
    critique: 'review ' + ++listens,
  });
  await c.reviewSession('listen back and keep improving', 2);
  assert.equal(previews, 1, JSON.stringify(song.chat.slice(-1)));
  assert.equal(c.pending.next.tracks[0].gain, 0.321);
  assert.equal(JSON.stringify(c.pending.old.tracks), original);
  assert.equal(listens, 3);
  assert.equal(calls, 4);
  assert.equal(c.waiting, false);
});

test('song development has a distinct route and respects feedback-only requests', () => {
  const { listenIntent } = listening();
  assert.equal(listenIntent('Develop this song'), 3);
  assert.equal(
    listenIntent('Listen back and keep improving this mix. Keep the hook.'),
    2,
  );
  assert.equal(listenIntent('listen and rewrite the melody'), 3);
  assert.equal(
    listenIntent('listen back and improve the song until it works'),
    3,
  );
  assert.equal(listenIntent('listen to my song and improve the mix only'), 2);
  assert.equal(
    listenIntent("listen and critique my hook but don't change anything"),
    1,
  );
});
test('development rewrites instruments, notes and sections without touching the source', () => {
  const { developmentEdits, musicalScore } = listening();
  const s = demo(),
    original = JSON.stringify(s);
  const notes = [
    [0, 60, 1, 0.6],
    [1.5, 65, 0.5, 0.5],
  ];
  const b = developmentEdits(
    s,
    plan(
      { track: 0, voice: 'guitar', notes, clips: [[4, 12, 0]] },
      {
        track: 'new',
        name: 'reply',
        voice: 'reed',
        notes,
        period: 4,
        clips: [[16, 8, 0]],
      },
    ),
  );
  assert.equal(b.tracks[0].voice, 'guitar');
  assert.deepEqual(b.tracks[0].notes, notes);
  assert.equal(b.tracks.at(-1).voice, 'reed');
  assert.equal(JSON.stringify(s), original);
  for (const change of [
    { track: 0, asset: 'other' },
    { track: 0, clips: [[64, 10, 0]] },
    { track: 0, solo: true },
    { track: 0, period: 1, notes },
    { track: 'song', bars: 200 },
  ])
    assert.throws(() => developmentEdits(s, plan(change)));
  Object.assign(s.tracks[0], {
    asset: '12345678-1234-1234-1234-123456789012',
    voice: 'audio',
    notes: [],
  });
  assert.throws(() => developmentEdits(s, plan({ track: 0, notes })));
  assert.ok(!JSON.stringify(musicalScore(s)).includes(s.tracks[0].asset));
  assert.equal(
    developmentEdits(
      s,
      plan({ track: 0, clips: [[0, 4, 0, 0.8, 0, 0, -3, false]] }),
    ).tracks[0].clips[0][6],
    -3,
  );
});
test('phrase evidence distinguishes a changed rhythm from a louder repeat', () => {
  const { phraseEvidence } = listening();
  const a = Float32Array.from([
    1,
    ...Array(15).fill(0),
    2,
    ...Array(15).fill(0),
    0,
    1,
    ...Array(14).fill(0),
  ]);
  const rows = phraseEvidence({ length: a.length, getChannelData: () => a }, 3);
  assert.equal(rows[0][2], 1);
  assert.equal(rows[1][2], 0);
});
test('two misses stop development, with rejected parts excluded and best take preserved', async () => {
  const original = demo(),
    calls = [],
    heard = [];
  const report = { peak: 0.7, rms: 0.1, quietBars: 0, critique: 'steady' };
  const c = listening({
    provider: 'codex',
    prepare: async (s) => s.tracks.map((t) => t.voice),
    bridge: async (op, text) => {
      calls.push(text);
      return JSON.stringify(
        [
          plan({ track: 0, voice: 'guitar' }),
          { pick: 'tie', why: 'same feel' },
          plan({ track: 0, voice: 'reed' }),
          { pick: 'A', why: 'clearer phrasing' },
          plan({ track: 0, voice: 'organ' }),
          { pick: 'A', why: 'less space' },
          plan({ track: 0, voice: 'brass' }),
          { pick: 'B', why: 'too busy' },
        ][calls.length - 1],
      );
    },
  });
  c.progress = () => {};
  c.hearMix = async (s) => {
    heard.push(s.tracks[0].voice);
    return report;
  };
  const r = await c.developSong(original, [], 'keep improving', report);
  assert.deepEqual(heard, ['guitar', 'reed', 'organ', 'brass']);
  assert.equal(r.best.tracks[0].voice, 'reed');
  assert.equal(r.audio[0], 'reed');
  assert.doesNotMatch(calls[1], /weakness, bars/);
  assert.match(calls[2], /same feel/);
  assert.notEqual(original.tracks[0].voice, 'reed');
});
test('a later listener failure preserves the previous preferred take', async () => {
  let i = 0;
  const c = listening({
    provider: 'claude',
    prepare: async () => [],
    bridge: async () =>
      JSON.stringify(
        [
          plan({ track: 0, voice: 'reed' }),
          { pick: 'B', why: 'answers the keys' },
          plan({ track: 0, voice: 'brass' }),
        ][i++],
      ),
  });
  c.progress = () => {};
  c.hearMix = async () => {
    if (i === 3) throw Error('offline');
    return { peak: 0.6, rms: 0.08, quietBars: 0 };
  };
  const r = await c.developSong(demo(), [], 'improve', {
    peak: 0.7,
    rms: 0.1,
    quietBars: 0,
  });
  assert.equal(r.best.tracks[0].voice, 'reed');
  assert.match(r.text, /offline/);
});

test('development cannot pass off cosmetic edits as songwriting', () => {
  const { developmentEdits } = listening();
  const song = demo();
  for (const change of [{ name: 'hook' }, { pan: 0.5 }, { gain: 0.05 }])
    assert.throws(
      () => developmentEdits(song, plan({ track: 0, ...change })),
      /musical change/,
    );
});
test('an approved melody reaches A/B, leaving the starting song and buffers intact', async () => {
  const song = demo(),
    original = JSON.stringify(song.tracks),
    buffers = ['old'];
  const c = listening({
    song,
    buffers,
    status: { listener: true, codex: true },
    provider: 'codex',
    locked: () => false,
    focus: null,
    head: 0,
    waiting: false,
    pending: null,
    $: () => ({}),
    chat() {},
    persist() {},
    audition() {},
    prepare: async () => ['new'],
    bridge: async (op, instruction) =>
      JSON.stringify(
        instruction.startsWith('Independently')
          ? { pick: 'B', finished: true, why: 'better cadence in bar four' }
          : plan({ track: 0, notes: [[0, 54, 1, 0.65]] }),
      ),
  });
  c.progress = () => {};
  c.hearMix = async (s, b, label, musical) => {
    assert.equal(musical, true);
    return {
      peak: 0.7,
      rms: 0.08,
      quietBars: 0,
      critique: 'guitar answers keys',
    };
  };
  await c.reviewSession('Develop this song', 3);
  assert.equal(c.pending.next.tracks[0].notes[0][1], 54);
  assert.equal(c.pending.a, buffers);
  assert.equal(c.pending.b[0], 'new');
  assert.equal(JSON.stringify(song.tracks), original);
  assert.equal(c.waiting, false);
});

test('taste follows user choices between projects and omits private details', async () => {
  const votes = [];
  const open = () => {
    const app = listening({ localStorage: {} });
    app.bridge = async (op, raw) => {
      if (op === 'tasteVote') votes.push(JSON.parse(raw));
      return JSON.stringify(votes);
    };
    return app;
  };
  const first = open(),
    next = demo();
  next.title = 'private project';
  next.chat.push({ me: true, text: 'private prompt' });
  next.tracks[0].name = 'private layer';
  await first.rememberTake({ old: blank(), next }, true);
  const second = open();
  await second.reloadTaste();
  assert.match(second.tasteContext(), /added/);
  assert.doesNotMatch(JSON.stringify(votes), /private/);
  const edit = structuredClone(next);
  edit.tracks[0].gain = 0.01;
  await second.rememberTake({ old: next, next: edit }, false);
  assert.equal(votes.length, 2);
  assert.deepEqual(votes[1].traits, [next.tracks[0].voice + ' less gain']);
  assert.equal(votes[1].kept, false);
  assert.match(second.tasteContext(), /"rejected":1/);
  second.localStorage.learnTaste = 'off';
  await second.rememberTake({ old: blank(), next }, true);
  assert.equal(votes.length, 2);
  assert.equal(second.tasteContext(), '');
});
test('equal evidence cancels, duplicate tags count once and embeddings stay local', () => {
  const c = listening();
  const yes = {
    kept: true,
    traits: ['sample chops', 'sample chops'],
    vector: [1, 0],
  };
  const no = { kept: false, traits: ['sample chops'], vector: [0, 1] };
  assert.equal(c.tasteSummary([yes, no]).length, 0);
  const stats = c.affinity([1, 0], [yes, no]);
  assert.equal(stats.kept.meanCosine, 1);
  assert.equal(stats.rejected.meanCosine, 0);
  assert.doesNotMatch(JSON.stringify(stats), /vector/);
});
test('review sends pitch timing and section comparisons without sending raw vectors', async () => {
  const c = listening({ localStorage: {}, audible: () => true });
  c.excerpts = async () => 'pcm';
  const vector = Array(768).fill(0);
  let vote;
  c.bridge = async (op, raw, extra) => {
    if (op === 'tasteVote') {
      vote = JSON.parse(raw);
      return '[]';
    }
    assert.equal(extra.part, 'pcm');
    return JSON.stringify({
      vector,
      notes: [[0, 60, 1]],
      activeSections: [0, 1, 2],
      sectionCosines: [[1]],
    });
  };
  const s = demo();
  s.tracks[0].asset = 'test';
  s.tracks[0].name = 'Guitar';
  const report = await c.modelEvidence(s, [{ duration: 5 }], { duration: 100 });
  assert.equal(report.basicPitch.track, 0);
  assert.equal(report.basicPitch.sourceSecondsMidiDuration[0][1], 60);
  assert.doesNotMatch(JSON.stringify(report), /vector|pcm/);
  assert.equal(vote, undefined);
  await c.rememberTake({ old: blank(), next: s }, false);
  assert.equal(vote.vector.length, 768);
});

test('local role plans retain continuous backing across lead changes', () => {
  const p = producerFixture();
  assert.equal(p.localPatternBeats('a four-bar bass line'), 16);
  assert.equal(p.localPatternBeats('8 bars'), 32);
  assert.equal(p.localPatternBeats('at 124 BPM'), null);
  const sources = ['Guitar', 'Bass', 'Sax'].map((name) => ({ name }));
  const plan = {
    cast: { theme: 0, bass: 1, reply: 2 },
    sections: ['theme bass', 'reply bass', 'theme bass'],
  };
  const compile = (x) => p.compileBand(p.localBandPlan(x, sources));
  const { edits } = compile(plan);
  assert.equal(edits[0].bars, 12);
  assert.equal(edits[2].name, 'Bass');
  assert.deepEqual(JSON.parse(JSON.stringify(edits[2].runs)), [[1, 12]]);
  assert.throws(
    () => compile({ ...plan, sections: ['theme reply'] }),
    /competing/,
  );
  assert.throws(
    () => compile({ ...plan, sections: ['air'] }),
    /Missing source/,
  );
});

test('local artist requests skip research', async () => {
  const calls = [];
  const p = producerFixture({
    provider: 'local',
    song: { tracks: [] },
    progress: () => {},
    bridge: async (op) => {
      calls.push(op);
      return [];
    },
  });
  await p.productionContext(
    'Something like Tame Impala. MIDI only.',
    null,
    true,
  );
  await p.productionContext('Write a bass line. MIDI only, no samples.', null);
  assert.deepEqual(calls, []);
});

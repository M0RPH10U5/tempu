const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

function fixture() {
  const engines = [], messages = [];
  class AudioContext {
    constructor() {
      engines.push(this);
      this.state = 'running';
      this.currentTime = 0;
    }
    async close() { this.state = 'closed'; }
    async suspend() { this.state = 'suspended'; }
    async resume() { this.state = 'running'; }
  }
  const context = vm.createContext({
    AudioContext, OfflineAudioContext: class { currentTime = 0; }, setInterval() {}, setTimeout, clearTimeout,
    dictation: false, paintTransport() {}, toast: msg => messages.push(msg),
    song: { bpm: 120, bars: 32, tracks: [{ gain: 1, rate: 1, clips: [[0, 128, 0]] }] },
    pcm: new Float32Array([1, 1]),
  });
  const run = code => vm.runInContext(code, context);
  for (const file of ['regions', 'audio'])
    run(fs.readFileSync(require.resolve('../Web/' + file + '.js'), 'utf8'));
  run(`
    buffers = [{numberOfChannels: 1, sampleRate: 44100, length: 2, getChannelData: () => pcm}];
    graph = () => ({stop() {}, meters: [{getFloatTimeDomainData: data => data.fill(0)}]});
    head = 16;
  `);
  const poll = (advance = true) => {
    for (let i = 0; i < 6; i++) {
      if (advance) run('output.currentTime += .25');
      run('updateTransport(); checkOutput()');
    }
  };
  return { run, engines, messages, poll };
}

test('pause invalidates late resume and next play creates a fresh stream', async () => {
  const { run, engines } = fixture();
  run("output = new AudioContext(); output.state = 'suspended'; output.resume = () => new Promise(r => globalThis.finish = r)");
  const pending = run('play()');
  run('updateTransport(); halt(); finish()');
  await pending;
  assert.equal(run('active.length'), 0);
  assert.equal(run('head'), 16);
  await run('play()');
  assert.equal(engines[0].state, 'closed');
  assert.equal(run('active.length'), 1);
  assert.equal(engines.length, 2);
});

test('interrupted clock recovers at the playhead without affecting preview context', async () => {
  const { run, poll, engines } = fixture();
  await run('play()');
  run('output.currentTime = 2.04; updateTransport()');
  poll(false);
  assert.equal(run('head'), 20);
  assert.equal(run('previewEngine'), null);
  assert.equal(engines[0].state, 'closed');
  assert.equal(run('playing'), true);
  await run('restartAudio()');
  assert.equal(run('head'), 20);
  assert.equal(engines[1].state, 'closed');
});

test('clock moving with silent output retries once then stops with feedback', async () => {
  const { run, poll, engines, messages } = fixture();
  await run('play()');
  poll();
  assert.equal(engines.length, 2);
  assert.equal(run('head'), 16);
  poll();
  assert.equal(engines.length, 2);
  assert.equal(run('playing'), false);
  assert.match(messages.at(-1), /No audio signal/);
});

test('muted clips, automation, gaps, silent PCM and healthy output never reset playback', async () => {
  const { run, poll, engines } = fixture();
  await run('play()');
  for (const change of [
    'song.tracks[0].mute = true',
    'song.tracks[0].mute = false; song.tracks[0].volume = [[0,0]]',
    'song.tracks[0].volume = []; pcm.fill(0)',
    'pcm.fill(1); song.tracks[0].clips = []',
    'song.tracks[0].clips = [[0,128,0]]; active[0].meters.push({getFloatTimeDomainData: d => d.fill(.25)})',
  ]) {
    run(change);
    poll();
  }
  assert.equal(engines.length, 1);
});

test('rejected resume retries with a working output at the same beat', async () => {
  const { run, engines } = fixture();
  run("output = new AudioContext(); output.state = 'suspended'; output.resume = () => Promise.reject(new Error('Interrupted'))");
  await run('play()');
  assert.equal(engines[0].state, 'closed');
  assert.equal(run('active.length'), 1);
  assert.equal(run('head'), 16);
  assert.equal(run('output.state'), 'running');
});

test('50 long stems survive mute, solo and reorder without decoding twice', async () => {
  const { run } = fixture();
  await run(`(async () => {
    globalThis.reads = 0;
    globalThis.window = { webkit: { messageHandlers: { tempu: {
      postMessage: () => { reads++; return ''; }
    } } } };
    globalThis.atob = s => s;
    ctx.decodeAudioData = async () => ({
      numberOfChannels: 2, length: 6000000, getChannelData: () => new Float32Array(1)
    });
    song.tracks = Array.from({length: 50}, (_, i) => ({asset: 'stem' + i}));
    buffers = await prepare(song);
    globalThis.first = buffers[0];
    song.tracks[0].mute = true;
    song.tracks[2].solo = true;
    song.tracks.reverse();
    buffers = await prepare(song);
  })()`);
  assert.equal(run('reads'), 50);
  assert.equal(run('buffers[49] === first'), true);
  await run('song.tracks[49].reverse = true; prepare(song)');
  assert.equal(run('reads'), 51);
  await run("song.tracks[49].asset = 'replacement'; prepare(song)");
  assert.equal(run('reads'), 52);
});

test('live mute and solo keep playback and queued loops running across rapid switches', async () => {
  const { run } = fixture();
  const actions = fs.readFileSync(require.resolve('../Web/actions.js'), 'utf8');
  run(actions.slice(actions.indexOf('function toggleAudition'), actions.indexOf('async function edit(change)')));
  run(`
    const clone = structured => JSON.parse(JSON.stringify(structured));
    const before = [], saved = [], classes = {};
    let after = [1], blocked = false;
    const locked = () => blocked;
    const persist = async () => saved.push(clone(song));
    const fail = e => { throw e; };
    const $ = id => ({closest: () => $(id), classList: {
      toggle: (key, value) => classes[id + key] = value
    }});
    song.tracks = Array.from({length: 50}, () => ({gain: .6, mute: false, solo: false}));
    const original = song.tracks[0];
    output = { currentTime: 12 };
    playing = true;
    active = [0, 1].map(() => ({nodes: song.tracks.map(() => ({
      gain: {gain: {setTargetAtTime(...args) { this.args = args; }}}
    }))}));
    const start = active[0];
    toggleAudition(0, 'mute');
    toggleAudition(1, 'solo');
    toggleAudition(2, 'solo');
    toggleAudition(3, 'solo', true);
  `);
  assert.equal(run('active.every(g => g.nodes[3].gain.gain.args.join() === "0.6,12,0.004" && g.nodes[1].gain.gain.args[0] === 0)'), true);
  assert.equal(run('classes.s3solo && !classes.s1solo && classes.m0muted && classes.track2silent'), true);
  await run("toggleAudition(3, 'solo', true)");
  assert.equal(run('active.every(g => g.nodes[0].gain.gain.args[0] === 0 && g.nodes[49].gain.gain.args[0] === .6)'), true);
  assert.equal(run('playing && active[0] === start && original === song.tracks[0] && head === 16'), true);
  assert.equal(run('!before[0].tracks[0].mute && before[4].tracks[3].solo && !after.length'), true);
  run("blocked = true; toggleAudition(0, 'mute')");
  assert.equal(run('saved.length === 5 && saved[4].tracks[0].mute && song.tracks[0].mute'), true);
});

test('pause reads the device clock and fast resume does not rewind or reopen output', async () => {
  const { run, engines } = fixture();
  await run('play()');
  run('output.currentTime = 2.04; updateTransport(); output.currentTime = 2.49; pauseTransport()');
  assert.equal(run('head'), 20.9);
  assert.equal(run('playing'), false);
  await run('play()');
  run('updateTransport()');
  assert.equal(run('head'), 20.9);
  assert.equal(engines.length, 1);
  run('halt()');
});

test('live clip queue bounds startup work, handles an out-of-order score and cancels on stop', () => {
  const { run } = fixture();
  run(`
    let pump, queued = [];
    setInterval = f => { pump = f; return 1; };
    globalThis.clearInterval = id => { if (id === 1) pump = null; };
    const events = Array.from({length:690}, (_,i) => ({
      time: i/5, schedule: now => queued.push(i)
    })).reverse();
    const cancel = clipQueue(ctx,events,true);
  `);
  assert.equal(run('queued.length'), 13);
  run('ctx.currentTime = 3; pump(); pump()');
  assert.equal(run('queued.join() === Array.from({length:28},(_,i)=>i).join()'), true);
  run('cancel()');
  assert.equal(run('pump'), null);
  run('queued = []; clipQueue(ctx,events,false)');
  assert.equal(run('queued.length'), 690);
});


test('pause preserves the graph and never schedules a device close on idle', async () => {
  const {run, engines} = fixture();
  await run('play()');
  run('const firstGraph = active[0]; output.currentTime = 1.04; pauseTransport()');
  assert.equal(engines[0].state, 'suspended');
  assert.equal(run('head'), 18);
  await run('play()');
  assert.equal(run('active[0] === firstGraph && playing && !parked'), true);
  assert.equal(engines[0].state, 'running');
  run('pauseTransport(); head = 24');
  await run('play()');
  assert.equal(run('active[0] !== firstGraph && head === 24'), true);
  assert.equal(engines[0].state, 'closed');
});

test('a rapid second pause cancels resume while the first suspend is unresolved', async () => {
  const {run} = fixture();
  await run('play()');
  run('output.suspend = () => new Promise(resolve => globalThis.finish = resolve); pauseTransport()');
  const resuming = run('play()');
  run('pauseTransport(); finish()');
  await resuming;
  assert.equal(run('!playing && !parked && !active.length && output === null'), true);
});

test('resume waits for asynchronous suspension and keeps the original stream', async () => {
  const {run, engines} = fixture();
  await run('play()');
  run(`
    const first = active[0];
    output.suspend = () => new Promise(resolve => globalThis.finish = () => {
      output.state = 'suspended'; resolve();
    });
    pauseTransport();
  `);
  const resuming = run('play()');
  run('finish()');
  await resuming;
  assert.equal(engines.length, 1);
  assert.equal(run("playing && active[0] === first && output.state === 'running'"), true);
});

test('a contiguous edit is one playback run and cannot erase a transient', () => {
  const {run} = fixture();
  run(`
    const regions = [[0,4,0],[4,4,4],[8,4,8]];
    const runs = playbackRegions({rate:1, clips:regions});
  `);
  assert.equal(run('runs.length'), 1);
  assert.equal(run('runs[0][1]'), 12);
  assert.equal(run('JSON.stringify(regions)'), '[[0,4,0],[4,4,4],[8,4,8]]');
  for (const clip of [[4,4,0],[5,4,4],[4,4,4,.2],[4,4,4,1,.1],[4,4,4,1,0,0,1],[4,4,4,1,0,0,0,true]])
    assert.equal(run('playbackRegions({rate:1,clips:[[0,4,0],'+JSON.stringify(clip)+']}).length'), 2);
  assert.equal(run('playbackRegions({rate:1,clips:[[0,4,0,1,0,.2],[4,4,4]]}).length'), 2);
  assert.equal(run('playbackRegions({rate:2,clips:[[0,4,0,1,.1],[4,4,8,1,0,.2]]})[0][5]'), .2);
});

test('device format changes reconnect once at the same beat and invalidate paused audio without playing', async () => {
  const {run, engines, messages} = fixture();
  run('const $ = () => null; outputRouteChanged(7,44100,2,true)');
  await run('play()');
  run('output.currentTime=2.04; updateTransport()');
  await run('outputRouteChanged(7,16000,1,true)');
  assert.equal(run('head'), 20);
  assert.equal(engines[0].state, 'closed');
  assert.equal(run('playing'), true);
  assert.match(messages.at(-1), /16 kHz.*Mono.*microphone/);
  run('outputRouteChanged(7,16000,1,true)');
  assert.equal(engines.length, 2);
  run('pauseTransport(); outputRouteChanged(7,44100,2,true)');
  assert.equal(run('!playing && !parked && !output && head===20'), true);
  assert.equal(engines.length, 2);
  await run('play()');
  await run('outputRouteChanged(8,44100,2,false)');
  assert.equal(engines.length, 4);
  assert.equal(run('head'), 20);
});

test('fader release keeps the same transport, schedules only the edited parameter and saves undo', async () => {
  const {run} = fixture();
  const ui = fs.readFileSync(require.resolve('../Web/ui.js'), 'utf8');
  const actions = fs.readFileSync(require.resolve('../Web/actions.js'), 'utf8');
  run(ui.slice(ui.indexOf('function bindSlider'), ui.indexOf('function board()')));
  run(actions.slice(actions.indexOf('function finishFader'), actions.indexOf('function toggleAudition')));
  await run('play()');
  run(`
    const first = active[0], calls = [], slider = {value:'.42'};
    const $ = id => id === 'gain0' ? slider : id === 'outgain0' ? null : {};
    const before=[], pending=false,busy=false,waiting=false,clone=structured=>JSON.parse(JSON.stringify(structured));
    let after=[1], saved;
    const persist=async()=>{saved=song.tracks[0].gain},fail=e=>{throw e};
    const param={setTargetAtTime(...args){calls.push(args)}};
    first.nodes=[{gain:{gain:param},pan:{pan:param},filter:{frequency:param}}];
    bindSlider('gain',song.tracks[0],0);
    slider.oninput(); slider.onchange();
  `);
  assert.equal(run('first===active[0] && playing && calls.length===1 && calls[0][0]===.42'), true);
  assert.equal(run('before[0].tracks[0].gain===1 && saved===.42 && !after.length'), true);
});

test('loading needs no device and the last preview releases its stream independently of the song', async () => {
  const {run, engines, poll} = fixture();
  assert.equal(engines.length, 0);
  await run('play()');
  assert.equal(engines.length, 1);
  run("const audition = previewContext('crate')");
  assert.equal(run("audition === previewContext('pads') && audition !== output"), true);
  poll(false);
  assert.equal(engines[0].state, 'closed');
  assert.equal(engines[1].state, 'running');
  run("releasePreview('crate'); releasePreview('crate')");
  assert.equal(engines[1].state, 'running');
  run("releasePreview('pads')");
  assert.equal(engines[1].state, 'closed');
  assert.equal(run('playing && !previewEngine && output.state === "running"'), true);
});

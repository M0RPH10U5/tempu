const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  blank,
  valid,
  applyPlan,
  prompt,
  vocalDefaults,
  rackSettings,
  validateVocal,
} = require('../Web/song.js');
const { polishSpeech, spokenDraft } = require('../Web/dictation.js');
const vm = require('node:vm');
const fs = require('node:fs');
const env = { module: {}, console };
for (const file of ['song', 'voice'])
  vm.runInNewContext(
    fs.readFileSync(__dirname + '/../Web/' + file + '.js', 'utf8'),
    env,
  );
const { vocalStyle, placeTake, inferVocalKey } = env.module.exports;
function session() {
  const s = blank();
  s.bpm = 120;
  const t = vm.runInNewContext(
    "layer('Vocals','audio',[],4,[[0,2,0],[2,2,2]],0)",
    env,
  );
  t.asset = 'CE644285-3674-4E83-95DE-99DC67B2419E';
  s.tracks.push(t);
  return valid(s);
}
test('music vocabulary, Unicode and substitutions retain negatives and numbers', () => {
  assert.equal(
    polishSpeech(
      'At a warm baseline in F sharp minor at 102 beats per minute. Keep the drums dry.',
      'en-US',
    ),
    'Add a warm bass line in F# minor at 102 BPM. Keep the drums dry.',
  );
  assert.equal(
    polishSpeech('Double the high hats and side chain the pad.', 'en'),
    'Double the hi-hats and sidechain the pad.',
  );
  assert.equal(
    polishSpeech(
      'Use Heart Auto Tune. Do not touch the eight oh eight.',
      'en-US',
    ),
    'Use hard Auto-Tune. Do not touch the 808.',
  );
  assert.equal(
    polishSpeech('t pain, bass lab, C++ and beat.', 'en', [
      'bass lab => BassLab',
      'C++',
      'eat',
    ]),
    'T-Pain, BassLab, C++ and beat.',
  );
  assert.equal(polishSpeech('Um baixo e voz', 'pt-BR'), 'Um baixo e voz');
});
test('insert at caret, replace only selection, and cancel without erasing the draft', () => {
  assert.equal(spokenDraft('turn up drums', 5, 7, 'down'), 'turn down drums');
  assert.equal(spokenDraft('add drums', 4, 4, 'warm'), 'add warm drums');
  assert.equal(spokenDraft('keep it', 0, 7, ''), 'keep it');
});
test('hard tune and note mask use the requested key', () => {
  const v = vocalStyle('T-Pain hard tune in B flat minor', vocalDefaults);
  assert.equal(v.root, 10);
  assert.equal(v.speed, 0);
  assert.equal(v.amount, 1);
  assert.equal(
    rackSettings(v).mask,
    [10, 0, 1, 3, 5, 6, 8].reduce((a, b) => a | (1 << b), 0),
  );
  assert.equal(inferVocalKey(session()), null);
});
test('agent can edit just one selected clip and preserve the original asset and source', () => {
  const s = session();
  const next = applyPlan(
    s,
    { message: 'tune', edits: [{ track: 0, vocal: { amount: 1, speed: 0 } }] },
    [{ track: 0, clip: 1 }],
  );
  assert.equal(next.tracks.length, 2);
  assert.equal(next.tracks[0].clips.length, 1);
  assert.equal(next.tracks[1].asset, s.tracks[0].asset);
  assert.equal(next.tracks[1].vocal.speed, 0);
  assert.equal(s.tracks[0].clips.length, 2);
  assert.ok(!next.tracks[0].vocal);
  assert.ok(!prompt(next, null, 'Tune', 0).includes(s.tracks[0].asset));
  assert.match(prompt(next, null, 'Tune', 0), /speed 0/);
  const reset = applyPlan(
    next,
    { message: 'dry', edits: [{ track: 1, vocal: null }] },
    1,
  );
  assert.ok(!reset.tracks[1].vocal);
});
test('untrusted projects and agent proposals cannot start the microphone or set unsafe controls', () => {
  for (const vocal of [
    { monitor: true },
    { speed: -1 },
    { blend: 2 },
    { amount: NaN },
    { shift: 13 },
    { root: 0.25 },
    { scale: 'constructor' },
    { mask: 2 },
    { record: true },
    [],
  ]) {
    assert.throws(() => validateVocal(vocal));
    assert.throws(() =>
      applyPlan(session(), { message: 'bad', edits: [{ track: 0, vocal }] }, 0),
    );
  }
});
test('timing correction trims or delays without rewriting audio', () => {
  for (const offset of [-50, 50]) {
    const s = session(),
      t = s.tracks.pop();
    placeTake(s, t, 63, offset, vocalDefaults);
    valid(s);
    assert.equal(t.clips[0][0], offset < 0 ? 63.1 : 63);
    assert.equal(t.clips[0][2], offset > 0 ? 0.1 : 0);
    assert.equal(s.bars, 17);
    assert.ok(!t.vocal);
  }
});

test('audio key hint follows edited clip pitches and skips vocals, percussion and silence', () => {
  const ctx = vm.createContext({});
  for (const file of ['song', 'analysis', 'regions', 'voice', 'audio']) {
    ctx.OfflineAudioContext = class {};
    ctx.setInterval = () => {};
    vm.runInContext(fs.readFileSync(__dirname + '/../Web/' + file + '.js', 'utf8'), ctx);
  }
  const rate = 44100;
  const tones = [57, 60, 64, 57];
  const samples = Float32Array.from({ length: rate * 4 }, (_, i) =>
    Math.sin(2 * Math.PI * 440 * 2 ** ((tones[Math.floor(i/rate)] - 69) / 12) * i / rate));
  const audio = [{ sampleRate: rate, getChannelData: () => samples, length: samples.length }];
  const t = { name: 'Bass', notes: [], asset: 'test', gain: 1, rate: 1, clips: [[0, 8, 0]] };
  const s = { tracks: [t], bpm: 120 };
  const hint = () => ctx.inferVocalKey(s, audio);
  assert.equal(hint().root, 9);
  assert.equal(hint().scale, 'minor');
  assert.equal(hint().source, 'audio');
  t.clips[0] = [0, 8, 0, 1, 0, 0, 1];
  assert.equal(hint().root, 10);
  assert.equal(ctx.inferVocalKey(s, audio, 0), null);
  for (const name of ['Vocal 1', 'Kick']) {
    t.name = name;
    assert.equal(hint(), null);
  }
  t.name = 'Keys';
  samples.fill(0);
  assert.equal(hint(), null);
});

test('in-mix preview replaces the dry lane exactly once and respects backing solos', () => {
  const ctx = vm.createContext({ audible: t => t.solo && !t.mute });
  vm.runInContext(fs.readFileSync(__dirname + '/../Web/voice.js', 'utf8'), ctx);
  const s = { tracks: [{solo:true}, {mute:true}, {}] }, audio = ['piano','dry','drums'];
  const [preview, sources] = ctx.auditionMix(s, audio, 1, s.tracks[1], 'wet', true);
  assert.deepEqual(sources, ['piano','wet','drums']);
  assert.deepEqual(preview.tracks.map(t => t.mute), [false,false,true]);
  assert.equal(s.tracks[1].mute, true);
  assert.equal(audio[1], 'dry');
  assert.equal(ctx.auditionMix(s, audio, 1, s.tracks[1], 'wet', false)[1].length, 1);
});

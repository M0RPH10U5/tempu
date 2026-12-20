const { test } = require('node:test'),
  assert = require('node:assert/strict');
const {
  humNotes,
  midiGate,
  pinLabel,
  performanceTake,
} = require('../Web/perform');
const { pitchAt } = require('../Web/analysis');
const { valid, demo } = require('../Web/song');
test('hum preserves silence, repeated pitches and timing', () => {
  const rate = 44100;
  const audio = Float32Array.from({ length: rate * 2 }, (_, i) => {
    const f = [220, 0, 220, 329.63][Math.floor((i * 2) / rate)];
    return 0.18 * Math.sin((2 * Math.PI * f * i) / rate);
  });
  const notes = humNotes(audio, rate, 120, pitchAt);
  assert.deepEqual(
    notes.map((n) => n[1]),
    [57, 57, 64],
  );
  assert.ok(Math.abs(notes[1][0] - 2) < 0.2);
  assert.deepEqual(humNotes(new Float32Array(rate), rate, 144, pitchAt), []);
});
test('MIDI velocity zero, retriggers, pedal, disconnect and panic release only intended keys', () => {
  const released = [],
    gate = midiGate(
      (ch, n, v) => [ch, n, v],
      (v) => released.push(v),
    );
  gate.receive([3, 9, 1, 61, 100]);
  gate.receive([3, 9, 1, 61, 95]);
  gate.receive([3, 11, 1, 64, 127]);
  gate.receive([3, 9, 1, 61, 0]);
  gate.receive([4, 9, 1, 61, 70]);
  assert.deepEqual(released, [[1, 61, 100 / 127]]);
  gate.receive([3, 11, 1, 64, 0]);
  assert.equal(released.length, 2);
  gate.panic('3/');
  assert.equal(released.length, 2);
  gate.panic('4/');
  assert.equal(released.length, 3);
  gate.receive([3, 9, 1, 60, 127]);
  gate.receive([3, 11, 1, 123, 0]);
  assert.equal(released.length, 4);
});
test('sampler records reversible regions at playhead without changing source', () => {
  const s = demo(),
    track = {
      ...s.tracks[0],
      asset: 'A'.repeat(36),
      voice: 'audio',
      notes: [],
    };
  const sound = { index: 0, root: 60, level: 0.5, length: 1, offset: 0.25 };
  const e = { sound, beat: 1, pitch: 72, velocity: 0.7, duration: 4 };
  const [melody, pad] = performanceTake(
    [e, { ...e, sound: { ...sound, pad: true } }],
    128,
    120,
    [track],
  );
  assert.deepEqual(melody.clips[0].slice(0, 4), [129, 1, 0.5, 0.7]);
  assert.equal(melody.clips[0][6], 12);
  assert.equal(pad.clips[0][1], 2);
  assert.notEqual(melody.clips, track.clips);
  valid({ ...s, bars: 64, tracks: [melody, pad] });
});
test('timeline pin uses arrangement time', () =>
  assert.match(
    pinLabel('Rainfall', 160, 144),
    /Rainfall at bar 41, beat 1.00 \(66.67s\)/,
  ));

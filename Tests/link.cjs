const { test } = require('node:test');
const assert = require('node:assert/strict');
const { demo, applyPlan } = require('../Web/song');
const { linkProposal, rememberDecision, projectStory } = require('../Web/link');
const plan = {
  session: 'local',
  revision: 'one',
  message: 'Try a softer lead',
  edits: [{ track: 1, gain: 0.17 }],
};
test('link proposals leave the original song intact and identify changed tracks', () => {
  const s = demo(),
    before = JSON.stringify(s);
  const { next, changes } = linkProposal(s, plan, 'local', 'one', applyPlan);
  assert.deepEqual(changes, [1]);
  assert.equal(next.tracks[1].gain, 0.17);
  assert.equal(JSON.stringify(s), before);
});
test('stale, nonmusical, malformed and out-of-bounds edits cannot be previewed', () => {
  for (const change of [
    { session: 'different' },
    { revision: 'stale' },
    { start: -2 },
    { edits: [{ track: 0, asset: 'bad' }] },
    { edits: [{ track: 0, command: 'example' }] },
    { edits: [{ track: 98, gain: 0.5 }] },
    { edits: [{ track: 0, gain: 9 }] },
    { edits: [{ track: 0 }] },
  ]) {
    assert.throws(() =>
      linkProposal(demo(), { ...plan, ...change }, 'local', 'one', applyPlan),
    );
  }
});
test('accepted and rejected decisions are bounded, independent of chat and project-specific', () => {
  const s = demo();
  s.memory = { brief: 'Keep the pulse' };
  const next = applyPlan(s, plan, null);
  for (let i = 0; i < 30; i++)
    rememberDecision(s, { old: s, next, linkMessage: plan.message }, i % 2);
  s.chat = [];
  const memory = projectStory(JSON.parse(JSON.stringify(s)));
  assert.equal(memory.brief, 'Keep the pulse');
  assert.equal(memory.history.length, 24);
  assert.match(memory.history[22], /Rejected .*gain/);
  assert.match(memory.history[23], /Kept .*gain/);
  assert.equal(projectStory(demo()).history.length, 0);
});

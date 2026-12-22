const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {projectCodec} = require('../Windows/projects.cjs');
const pitch = require('../Web/windows-pitch.js');

test('portable projects preserve and deduplicate audio references', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'tempu-test-'));
  try {
    const asset = id => path.join(dir,id + '.wav');
    const {archive,unpack} = projectCodec({asset,write:fs.writeFile});
    const id = randomUUID(), audio = Buffer.from('RIFFtest');
    await fs.writeFile(asset(id),audio);
    const song = {tracks:[{asset:id},{asset:id}],references:[{asset:id}]};
    const file = path.join(dir,'project.tempu');
    await fs.writeFile(file,await archive(JSON.stringify(song)));
    const restored = JSON.parse(await unpack(file));
    assert.notEqual(restored.tracks[0].asset,id);
    assert.equal(restored.tracks[0].asset,restored.references[0].asset);
    assert.equal(restored.tracks[0].asset,restored.tracks[1].asset);
    assert.deepEqual(await fs.readFile(asset(restored.tracks[0].asset)),audio);
    await fs.writeFile(file,JSON.stringify({song,audio:{}}));
    await assert.rejects(unpack(file),/Missing audio/);
  } finally { await fs.rm(dir,{recursive:true,force:true}); }
});
test('Windows pitch processing preserves dry audio and finite stereo output', () => {
  const rate = 44100;
  const a = Float32Array.from({length:rate},(_,i) => .2*Math.sin(2*Math.PI*445*i/rate));
  assert.equal(pitch([a],rate,{amount:0})[0],a);
  const [left,right] = pitch([a,a],rate,{amount:1,mask:4095,speed:0,shift:0});
  assert.deepEqual(left,right);
  assert.ok(left.every(Number.isFinite));
  assert.notDeepEqual(left,a);
});

const fs = require('node:fs/promises');
const { randomUUID } = require('node:crypto');

// Both hosts use the same portable JSON container.
function projectCodec({asset, write}) {
  async function archive(json) {
    const song = JSON.parse(json), audio = {};
    if (!Array.isArray(song.tracks)) throw Error('Invalid project.');
    for (const t of [...song.tracks, ...(song.references || [])]) {
      if (t.asset && !audio[t.asset]) audio[t.asset] = (await fs.readFile(asset(t.asset))).toString('base64');
    }
    return JSON.stringify({song, audio});
  }
  async function unpack(file) {
    const {song, audio} = JSON.parse(await fs.readFile(file,'utf8'));
    if (!Array.isArray(song?.tracks) || !audio) throw Error('Invalid project.');
    const ids = new Map();
    for (const t of [...song.tracks, ...(song.references || [])]) {
      if (!t.asset) continue;
      if (!ids.has(t.asset)) {
        const bytes = Buffer.from(audio[t.asset] || '', 'base64');
        if (bytes.subarray(0,4).toString() !== 'RIFF') throw Error('Missing audio.');
        const id = randomUUID();
        await write(asset(id),bytes);
        ids.set(t.asset,id);
      }
      t.asset = ids.get(t.asset);
    }
    return JSON.stringify(song);
  }
  return {archive, unpack};
}
module.exports = {projectCodec};

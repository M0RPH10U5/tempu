// A vote is a human Keep/Discard, never an agent's preference in a comparison.
let tasteVotes = [];
const heardVectors = new WeakMap();
function tasteEnabled() {
  return localStorage.learnTaste !== 'off';
}
function tasteTraits(a, b) {
  const tags = new Set();
  const fresh = !a.tracks.length;
  if (fresh || a.bpm !== b.bpm)
    tags.add(Math.round(b.bpm / 10) * 10 + ' BPM range');
  if (fresh)
    tags.add(
      b.tracks.length < 7
        ? 'sparse palette'
        : b.tracks.length > 12
          ? 'large palette'
          : 'medium palette',
    );
  if (!fresh && b.bars !== a.bars)
    tags.add(b.bars > a.bars ? 'longer form' : 'shorter form');
  for (const [i, t] of b.tracks.entries()) {
    const old = a.tracks[i];
    const kind = t.asset
      ? [
          'guitar',
          'sax',
          'piano',
          'bass',
          'vocal',
          'drum',
          'brass',
          'strings',
        ].find((k) => t.name.toLowerCase().includes(k)) || 'recording'
      : t.voice;
    if (!old || old.voice !== t.voice || old.asset !== t.asset) {
      tags.add('added ' + kind);
      if (t.asset) tags.add('sampled audio');
    }
    if (!old || JSON.stringify(t.notes) !== JSON.stringify(old.notes)) {
      if (t.notes.length) {
        tags.add(
          kind +
            (t.notes.length / t.period >= 1.5
              ? ' dense phrasing'
              : ' spaced phrasing'),
        );
        if (
          t.notes.some((n) => Math.abs(n[0] * 4 - Math.round(n[0] * 4)) > 0.02)
        )
          tags.add('off-grid timing');
      }
    }
    if (!old || JSON.stringify(t.clips) !== JSON.stringify(old.clips)) {
      if (t.asset && t.clips.some((c) => c[1] < t.period))
        tags.add('sample chops');
      if (t.clips.length > 1) tags.add('section changes');
      if (t.clips[0]?.[0] >= 16) tags.add('delayed entrances');
    }
    if (old) {
      if (t.mute !== old.mute)
        tags.add((t.mute ? 'muted ' : 'restored ') + kind);
      if (t.reverse !== old.reverse)
        tags.add(kind + (t.reverse ? ' reversed' : ' forward'));
      if (t.period !== old.period)
        tags.add(
          kind +
            (t.period > old.period ? ' longer pattern' : ' shorter pattern'),
        );
      if (JSON.stringify(t.volume) !== JSON.stringify(old.volume))
        tags.add(kind + ' automation');
      if (JSON.stringify(t.clips) !== JSON.stringify(old.clips))
        tags.add(kind + ' region edits');
    }
    if (old)
      for (const k of [
        'gain',
        'echo',
        'drive',
        'room',
        'tone',
        'pan',
        'rate',
        'attack',
        'release',
        'compress',
        'high',
        'low',
        'sub',
        'glide',
      ]) {
        if (Math.abs((t[k] || 0) - (old[k] || 0)) > 0.025)
          tags.add(kind + (t[k] > (old[k] || 0) ? ' more ' : ' less ') + k);
      }
  }
  return [...tags].slice(0, 64);
}
function tasteSummary(votes) {
  const stats = new Map();
  for (const vote of votes) {
    for (const trait of new Set(vote.traits)) {
      const row = stats.get(trait) || { trait, kept: 0, rejected: 0 };
      row[vote.kept ? 'kept' : 'rejected']++;
      stats.set(trait, row);
    }
  }
  const score = (r) => (r.kept - r.rejected) / (r.kept + r.rejected + 3);
  const ranked = [...stats.values()]
    .filter((r) => r.kept !== r.rejected)
    .sort((a, b) => Math.abs(score(b)) - Math.abs(score(a)));
  // Give both positive and negative examples a place even after a large first draft.
  const balanced = [];
  const positive = ranked.filter((x) => score(x) > 0);
  const negative = ranked.filter((x) => score(x) < 0);
  for (let i = 0; i < 14; i++) {
    if (positive[i]) balanced.push(positive[i]);
    if (negative[i]) balanced.push(negative[i]);
  }
  return balanced.slice(0, 14);
}
function tasteContext() {
  const memory = typeof window !== 'undefined' ? window.studioMemory?.() || '' : '';
  if (!tasteVotes.length || !tasteEnabled()) return memory;
  return (
    '\nCross-project musical tendencies, weak evidence only. Each vote concerns an entire proposed take. Do not assume every trait caused it. Honor the current brief first. ' +
    JSON.stringify(tasteSummary(tasteVotes)) + memory
  );
}
async function reloadTaste() {
  try {
    tasteVotes = JSON.parse(await bridge('tasteRead'));
  } catch {
    tasteVotes = [];
    toast('Taste history unavailable. You can still produce music.');
  }
}
async function rememberTake(p, kept) {
  if (!tasteEnabled()) return;
  const traits = tasteTraits(p.old, p.next);
  const vector = heardVectors.get(p.next);
  if (!traits.length && !vector) traits.push('other edits');
  try {
    tasteVotes = JSON.parse(
      await bridge('tasteVote', JSON.stringify({ kept, traits, vector })),
    );
  } catch {
    toast('Project saved, but the taste update failed.');
  }
}
function affinity(vector, votes) {
  const result = {};
  for (const kept of [true, false]) {
    const matches = votes.filter(
      (x) => x.kept === kept && x.vector?.length === vector.length,
    );
    if (matches.length) {
      const dots = matches.map((x) =>
        x.vector.reduce((sum, v, i) => sum + v * vector[i], 0),
      );
      result[kept ? 'kept' : 'rejected'] = {
        examples: dots.length,
        meanCosine: +(dots.reduce((a, b) => a + b) / dots.length).toFixed(5),
      };
    }
  }
  return result;
}
async function excerpts(buffer, starts, seconds) {
  const off = new OfflineAudioContext(
    2,
    24000 * seconds * starts.length,
    24000,
  );
  starts.forEach((start, i) => {
    const source = off.createBufferSource();
    source.buffer = buffer;
    source.connect(off.destination);
    source.start(i * seconds, start, seconds);
  });
  return encode(wav(await off.startRendering()));
}
async function modelEvidence(s, bufs, mix) {
  const starts = [0.12, 0.5, 0.82].map((x) =>
    Math.max(0, Math.min(mix.duration - 5, x * mix.duration)),
  );
  let index = s.tracks.findIndex(
    (t) =>
      t.asset &&
      audible(t, s) &&
      /guitar|keys|sax|piano|riff|melody|lead|vocal|pluck/i.test(t.name),
  );
  if (index < 0)
    index = s.tracks.findIndex(
      (t) =>
        t.asset &&
        audible(t, s) &&
        !/drum|kick|snare|perc|clap|hat|break/i.test(t.name),
    );
  const part =
    index < 0
      ? undefined
      : await excerpts(bufs[index], [0], Math.min(12, bufs[index].duration));
  const response = JSON.parse(
    await bridge('musicAnalysis', await excerpts(mix, starts, 5), { part }),
  );
  const { vector, notes, sectionCosines, activeSections } = response;
  heardVectors.set(s, vector);
  return {
    MERT: {
      windowSeconds: 5,
      interpretation:
        'Cosines describe timbre in these short windows only. Never infer a repeated melody, quality or whole-section equivalence from them.',
      sectionSeconds: activeSections.map((i) => +starts[i].toFixed(2)),
      sectionCosines,
      ...(tasteEnabled()
        ? { similarityToReviewedTakes: affinity(vector, tasteVotes) }
        : {}),
    },
    ...(part
      ? { basicPitch: { track: index, sourceSecondsMidiDuration: notes } }
      : {}),
  };
}
function tastePanel() {
  const counts = tasteVotes.filter((v) => v.kept).length;
  return (
    '<label class="prefRow">Learn across projects<input id="learnTaste" type="checkbox" ' +
    (tasteEnabled() ? 'checked' : '') +
    '></label><p>' +
    counts +
    ' kept · ' +
    (tasteVotes.length - counts) +
    ' discarded · ' +
    (status.musicModels
      ? 'Basic Pitch and MERT ready'
      : 'Run setup-music.sh to add audio models') +
    '</p><p>Stores the last 120 musical decisions on this Mac. Your agent receives aggregate preferences. Raw audio and vectors stay local.</p><p>' +
    tasteSummary(tasteVotes)
      .slice(0, 5)
      .map(
        (r) =>
          esc(r.trait) +
          ' · ' +
          r.kept +
          ' kept / ' +
          r.rejected +
          ' discarded',
      )
      .join('<br>') +
    '</p>' +
    btn('clearTaste', 'Reset taste…')
  );
}
function bindTaste() {
  $('learnTaste').onchange = (e) =>
    (localStorage.learnTaste = e.target.checked ? 'on' : 'off');
  $('clearTaste').onclick = () => {
    modal(
      'Reset musical taste?',
      '<p>Forget these decisions across projects. Your songs stay intact.</p>' +
        btn('confirmTaste', 'Forget decisions'),
    );
    $('confirmTaste').onclick = async () => {
      try {
        await bridge('tasteReset');
        localStorage.removeItem('studioPreferences');
        tasteVotes = [];
        $('modal').close();
        toast('Taste history cleared.');
      } catch (e) {
        fail(e);
      }
    };
  };
}
function modelSummary(facts) {
  if (facts.modelIssue) return '\n' + facts.modelIssue;
  if (!facts.models) return '';
  const { MERT, basicPitch } = facts.models;
  const times = MERT.sectionSeconds.map((t) => t.toFixed(1) + 's');
  const summary =
    '\nMERT sampled five-second windows at ' + times.join(', ') + '.';
  if (!basicPitch) return summary;
  const names = [
    'C',
    'C♯',
    'D',
    'E♭',
    'E',
    'F',
    'F♯',
    'G',
    'A♭',
    'A',
    'B♭',
    'B',
  ];
  const notes = basicPitch.sourceSecondsMidiDuration;
  const preview = notes
    .slice(0, 8)
    .map(([, midi]) => names[midi % 12] + (Math.floor(midi / 12) - 1));
  return (
    summary +
    ' Basic Pitch estimated ' +
    notes.length +
    ' notes on source layer ' +
    (basicPitch.track + 1) +
    ' before edits.' +
    (preview.length ? ' Opening pitches · ' + preview.join(' ') : '')
  );
}

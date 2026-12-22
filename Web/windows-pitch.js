// Offline, time-preserving granular pitch adjustment for the Windows host.
// The same pitch estimate is used for both channels to preserve stereo phase.
function windowsPitch(channels, rate, settings) {
  const length = channels[0].length;
  if (!settings.amount && !settings.shift) return channels;
  const mono = new Float32Array(length);
  for (const c of channels) for (let i=0; i<length; i++) mono[i] += c[i] / channels.length;
  const hop = 1024, windowSize = Math.round(rate * .045);
  const low = Math.max(2,Math.floor(rate / 4 / 1000));
  const high = Math.min(220,Math.ceil(rate / 4 / 65));
  const correlations = new Float32Array(high + 1);
  function estimate(at) {
    if (at + (256 + high) * 4 >= length) return null;
    let energy = 0;
    for (let j=0; j<256; j++) energy += mono[at+j*4] ** 2;
    if (energy < .002) return null;
    let best = 0;
    for (let lag=low; lag<=high; lag++) {
      let cross = 0, other = 0;
      for (let j=0; j<256; j++) {
        const a = mono[at+j*4], b = mono[at+(j+lag)*4];
        cross += a*b; other += b*b;
      }
      correlations[lag] = cross / Math.sqrt(energy*other + 1e-12);
      best = Math.max(best, correlations[lag]);
    }
    if (best < .65) return null;
    for (let lag=low+1; lag<high; lag++) {
      const a = correlations[lag-1], b = correlations[lag], c = correlations[lag+1];
      if (b >= best * .93 && b >= a && b > c) {
        const period = lag + .5 * (a-c) / (a-2*b+c);
        return 69 + 12 * Math.log2(rate / 4 / period / 440);
      }
    }
    return null;
  }
  const out = channels.map(() => new Float32Array(length));
  let phase = 0, semitones = settings.shift || 0, target = semitones;
  const smoothing = settings.speed ? Math.exp(-1 / (rate * settings.speed / 1000)) : 0;
  const mask = settings.mask || 4095;
  function sample(c, pos) {
    const a = Math.floor(pos), f = pos - a;
    return (c[a] || 0) * (1-f) + (c[a+1] || 0) * f;
  }
  for (let i=0; i<length; i++) {
    if (i % hop === 0) {
      const note = estimate(i);
      let correction = 0;
      if (note !== null) {
        let nearest = Math.round(note), distance = Infinity;
        for (let n=Math.round(note)-6; n<=Math.round(note)+6; n++) {
          if ((mask & (1 << ((n+120)%12))) && Math.abs(n-note) < distance) {
            nearest = n; distance = Math.abs(n-note);
          }
        }
        correction = (nearest-note) * (settings.amount || 0) * (1 - .65 * (settings.human || 0));
      }
      target = (settings.shift || 0) + correction;
    }
    semitones = target + (semitones-target)*smoothing;
    const ratio = 2 ** (semitones/12);
    phase = (phase + (1-ratio)/windowSize + 2) % 1;
    if (Math.abs(semitones) < .001) {
      for (let ch=0; ch<channels.length; ch++) out[ch][i] = channels[ch][i];
      continue;
    }
    const p2 = (phase + .5) % 1, w = Math.sin(Math.PI*phase) ** 2;
    for (let ch=0; ch<channels.length; ch++) {
      const c = channels[ch], base = i + windowSize/2;
      out[ch][i] = sample(c,base-phase*windowSize)*w + sample(c,base-p2*windowSize)*(1-w);
    }
  }
  return out;
}
if (typeof module !== 'undefined') module.exports = windowsPitch;

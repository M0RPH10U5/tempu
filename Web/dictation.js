const speechTerms = [
  'TEMPU',
  '808',
  'BPM',
  'hi-hats',
  'ADSR',
  'Lyria',
  'arpeggiator',
  'sidechain',
  'MIDI',
  'Ableton',
  'T-Pain',
  'Auto-Tune',
  'four on the floor',
  'synth',
  'sub bass',
  'bass line',
  'drum fill',
  'reverb',
  'kick drum',
  'Codex',
  'Claude Code',
  'DAW',
  'EQ',
  'lo-fi',
  'drum bus',
  'a cappella',
  'vocoder',
  'Heat Mirage',
];
function polishSpeech(text, language, terms = []) {
  let s = text.trim().replace(/\s+/g, ' ');
  if (!language || /^en\b/i.test(language)) {
    s = s
      .replace(
        /\b(?:eight oh eight|eight o eight|8 0 8|8 oh 8)(s?)\b/gi,
        '808$1',
      )
      .replace(
        /\b(\d{2,3})\s*(?:beats per minute|b\.?\s*p\.?\s*m)\b/gi,
        '$1 BPM',
      )
      .replace(/\bhigh hats?\b/gi, (m) =>
        m.endsWith('s') ? 'hi-hats' : 'hi-hat',
      )
      .replace(
        /\bAt a (warm|deep|punchy|slow|heavy|driving|new|soft|wide|simple|second) (baseline|bass line|kick|snare|pad|synth|layer|beat|melody)\b/g,
        'Add a $1 $2',
      )
      .replace(
        /\bbaseline\b(?= (?:in [a-g]\b|under |to the (?:drop|chorus|verse)))/gi,
        'bass line',
      )
      .replace(/\b(?:t pain|tea pain)\b/gi, 'T-Pain')
      .replace(/\bheart (?=auto[ -]?tune\b)/gi, 'hard ')
      .replace(
        /\b(808|bass|snare|kick|pad|vocals?) and after (?=\d+ bars?\b)/gi,
        '$1 in after ',
      )
      .replace(/\bauto tune\b/gi, 'Auto-Tune')
      .replace(/\bside chain\b/gi, 'sidechain')
      .replace(
        /\b([a-g]) (sharp|flat) (major|minor)\b/gi,
        (_, a, b, c) =>
          a.toUpperCase() +
          (b.toLowerCase() === 'sharp' ? '#' : '♭') +
          ' ' +
          c.toLowerCase(),
      )
      .replace(/\b(?:um+|uh+),?\s+/gi, '')
      .replace(/\s+([.?!,])/g, '$1');
  }
  for (const entry of terms.filter((x) => x.length > 1)) {
    const [t, replacement = t] = entry.split('=>').map((x) => x.trim());
    if (!t || !replacement) continue;
    const re = new RegExp(
      '(^|[^\\p{L}\\p{N}])' +
        t.replace(/[.*+?^{}$()|[\]\\]/g, '\\$&') +
        '(?=$|[^\\p{L}\\p{N}])',
      'giu',
    );
    s = s.replace(re, (_, prefix) => prefix + replacement);
  }
  return s.trim();
}
function spokenDraft(original, a, b, words) {
  if (!words) return original;
  const left = original.slice(0, a),
    right = original.slice(b);
  return (
    left +
    (/\S$/.test(left) && !/^[,.!?]/.test(words) ? ' ' : '') +
    words +
    (/^[\p{L}\p{N}]/u.test(right) ? ' ' : '') +
    right
  );
}
if (typeof module !== 'undefined')
  module.exports = { polishSpeech, spokenDraft };
let dictation = null;
function speechPreferences() {
  modal(
    'Dictation',
    '<div class="vstack"><label>Recognition language<select id="speechLang">' +
      Object.entries({
        '': 'Mac language',
        'en-US': 'English (US)',
        'en-GB': 'English (UK)',
        'en-AU': 'English (Australia)',
        'es-ES': 'Spanish',
        'fr-FR': 'French',
        'de-DE': 'German',
        'it-IT': 'Italian',
        'pt-BR': 'Portuguese',
        'ja-JP': 'Japanese',
        'ko-KR': 'Korean',
        'zh-CN': 'Mandarin',
      })
        .map(([v, name]) => '<option value="' + v + '">' + name + '</option>')
        .join('') +
      '</select></label><label>Custom words<textarea maxlength="1200" id="lexicon" rows="3" placeholder="Artist names, instruments, plug-ins…"></textarea></label><small>Separate words with commas. For corrections, use heard phrase =&gt; preferred spelling. Project and layer names are included automatically.</small><label><input id="speechClean" type="checkbox"> Clean up English music terms and hesitations</label><small>Audio stays on this Mac. Review your text before sending. ⇧⌘D starts and stops dictation. Escape cancels.</small>' +
      btn('saveSpeech', 'Save', 'light') +
      '</div>',
  );
  $('speechLang').value = localStorage.speechLang || '';
  $('lexicon').value = localStorage.lexicon || '';
  $('speechClean').checked = localStorage.speechClean !== 'false';
  on('saveSpeech', () => {
    for (const k of ['speechLang', 'lexicon']) localStorage[k] = $(k).value;
    localStorage.speechClean = $('speechClean').checked;
    $('modal').close();
  });
}
async function dictate(io = bridge) {
  if (dictation) return endDictation(false);
  if ($('modal').open || locked()) return;
  document.body.classList.remove('closed');
  if (playing) {
    halt();
    paintTransport();
  }
  let field = $('prompt'),
    d = (dictation = {
      io,
      original: field.value,
      a: field.selectionStart,
      b: field.selectionEnd,
      lang: localStorage.speechLang || navigator.language,
      terms: [
        ...(localStorage.lexicon || '').split(/[,\n]/),
        ...speechTerms,
        song.title,
        ...song.tracks.map((t) => t.name),
      ]
        .map((t) => t.trim().slice(0, 64))
        .filter(Boolean)
        .slice(0, 80),
    });
  $('speechBar').hidden = false;
  $('speechState').textContent = 'Starting on-device dictation…';
  $('speechRestore').hidden = true;
  $('speechRaw').hidden = true;
  $('dictate').classList.add('hot');
  $('dictate').setAttribute('aria-pressed', 'true');
  $('dictate').title = 'Finish dictation · ⇧⌘D';
  field.readOnly = true;
  field.focus();
  try {
    const info = await io('micDictate', '', {
      terms: d.terms.map((t) => t.split('=>').at(-1).trim()).filter(Boolean),
      locale: d.lang,
    });
    if (dictation !== d || d.closing) return;
    d.started = Date.now();
    window.startPins?.(d);
    const poll = async () => {
      if (dictation !== d || d.closing) return;
      try {
        const state = await io('micMeter');
        if (dictation !== d || d.closing) return;
        const seconds = (Date.now() - d.started) / 1000;
        $('speechState').textContent = clock(seconds) + ' · ' + info.engine;
        $('speechLevel').value = Math.sqrt(state.peak || 0);
        if (state.text) {
          d.text = state.text;
          field.value = spokenDraft(d.original, d.a, d.b, d.text);
          field.scrollTop = field.scrollHeight;
        }
        if (state.done || seconds >= 120) return endDictation(false);
        d.timer = setTimeout(poll, 90);
      } catch (e) {
        if (dictation === d && !d.closing) {
          await endDictation(true);
          fail(e);
        }
      }
    };
    poll();
  } catch (e) {
    if (dictation === d && !d.closing) {
      await endDictation(true);
      fail(e);
    }
  }
}
async function endDictation(cancel) {
  const d = dictation;
  if (!d || d.closing) return;
  d.closing = true;
  clearTimeout(d.timer);
  $('speechState').textContent = 'Finishing…';
  const field = $('prompt');
  let result = {};
  try {
    result = await d.io(cancel || !d.started ? 'micCancel' : 'micEnd');
  } catch (e) {
    result = { error: e.message };
  }
  const raw = cancel ? '' : result.text || d.text || '';
  const pins = window.endPins?.(d, cancel) || '';
  const words =
    localStorage.speechClean === 'false'
      ? raw
      : polishSpeech(raw, d.lang, d.terms);
  field.value = spokenDraft(d.original, d.a, d.b, words + pins);
  field.readOnly = false;
  field.focus();
  const pos = words ? field.value.length - (d.original.length - d.b) : d.a;
  field.setSelectionRange(pos, words ? pos : d.b);
  $('speechBar').hidden = true;
  $('dictate').classList.remove('hot');
  $('dictate').setAttribute('aria-pressed', 'false');
  $('dictate').title = 'Dictate · ⇧⌘D · Click the timeline while speaking to pin a moment';
  dictation = null;
  if (!cancel && d.started && (!words || result.error))
    toast(
      result.error || 'No speech detected. Check your input and try again.',
    );
  if (words) {
    let draft = field.value;
    const rawText = spokenDraft(d.original, d.a, d.b, raw + pins);
    const polished = field.value;
    $('speechRaw').hidden = rawText === polished;
    $('speechRaw').textContent = 'Original words';
    on('speechRaw', () => {
      if (field.value !== draft) return;
      draft = draft === polished ? rawText : polished;
      field.value = draft;
      $('speechRaw').textContent =
        draft === polished ? 'Original words' : 'Cleaned text';
      field.focus();
    });
    $('speechRestore').hidden = false;
    on('speechRestore', () => {
      if (field.value === draft) {
        field.value = d.original;
        field.focus();
        field.setSelectionRange(d.a, d.b);
      }
      $('speechRestore').hidden = true;
      $('speechRaw').hidden = true;
    });
  }
}
function setupSpeech() {
  on('dictate', () => dictate());
  on('cancelSpeech', () => endDictation(true));
  $('dictate').oncontextmenu = (e) => {
    e.preventDefault();
    if (!dictation) speechPreferences();
  };
  $('prompt').addEventListener('input', () => {
    $('speechRestore').hidden = true;
    $('speechRaw').hidden = true;
  });
  document.addEventListener(
    'keydown',
    (e) => {
      if (!dictation) return;
      if (e.key === 'Escape' || e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) endDictation(e.key === 'Escape');
      }
    },
    true,
  );
}

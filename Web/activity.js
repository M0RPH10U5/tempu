// Model selection stays on this Mac. Opening a project cannot override it.
paths.activity = 'M3 12a9 9 0 1 0 3-6.7L3 8m0-5v5h5m4-1v5l3 2';
const agentNames = { codex: 'Codex', claude: 'Claude', local: 'Local AI' };
const modelDefaults = {
  codex: 'gpt-6.3-astra',
  claude: 'default',
  local: 'qwen3:8b',
};
const modelChoices = {
  codex: [],
  claude: [],
  local: [{ id: 'qwen3:8b', efforts: [] }],
};
let activitySession = crypto.randomUUID();
const validModel = (id) =>
  typeof id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,95}$/.test(id);
async function loadModels() {
  const list = await bridge('modelList');
  modelChoices.codex = list.codex;
  modelChoices.claude = list.claude;
  // Don't hold up the editor on older CLIs or a slow sign-in.
  if (status.claude && !window.checking) {
    const snapshot = status;
    bridge('claudeModels').then((models) => {
      if (status !== snapshot) return;
      modelChoices.claude = models;
      renderModel();
      repaintAgents();
      activeMenu?.node.refreshClaude?.();
    }, () => {}); // Built-in aliases and exact IDs remain usable.
  }
}
function modelLabel(id) {
  const version = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?$/.exec(id);
  if (version) {
    const [, family, major, minor] = version;
    return family[0].toUpperCase() + family.slice(1) + ' ' + major +
      (minor === undefined ? '' : '.' + minor);
  }
  const names = {
    default: 'CLI default',
    opus: 'Opus',
    sonnet: 'Sonnet',
    haiku: 'Haiku',
    fable: 'Fable',
    'qwen3:8b': 'Qwen3 8B',
  };
  return Object.hasOwn(names, id)
    ? names[id]
    : id
        .replace(/^gpt-/, 'GPT ')
        .replace(
          /-(astra|sol|luna|terra)$/i,
          (_, n) => ' ' + n[0].toUpperCase() + n.slice(1),
        );
}
function modelFor(p) {
  const saved = localStorage['model.' + p];
  return p !== 'local' && validModel(saved) ? saved : modelDefaults[p];
}
function effortsFor(p, id) {
  return modelChoices[p].find((m) => m.id === id)?.efforts || [];
}
function effortFor(p, id) {
  const val = localStorage['effort.' + p + '.' + id];
  return effortsFor(p, id).includes(val) ? val : '';
}
function agentContext(p) {
  const model = modelFor(p);
  return {
    model,
    effort: effortFor(p, model),
    session: activitySession,
    project: song.title,
    recordActivity: localStorage.activity !== 'off',
  };
}
// Only current selections use the CLI catalog. Historical requests must
// never inherit today's alias resolution.
function modelInfo(p, id) {
  const entry = modelChoices[p].find((m) => m.id === id);
  const name = modelLabel(id);
  if (p !== 'claude' || id === 'default') return { name, mode: '', hint: id };
  if (entry?.fixed || id.startsWith('claude-'))
    return { name, mode: 'Fixed', hint: 'Request ' + id };
  if (!entry) return { name, mode: '', hint: id };
  const resolved = entry.resolved;
  const label = resolved ? modelLabel(resolved) : name;
  return {
    name: label, mode: 'Auto',
    hint: 'Follow Claude Code’s ' + name + ' selection · ' +
      (resolved || 'Version unknown'),
  };
}

function selectionLabel({ name, mode }) {
  return name + (mode ? ' · ' + mode : '');
}
let lastClaude;
function agentResult(request, result) {
  if (request.provider === 'claude' && request.session === activitySession) {
    lastClaude = { session: request.session, model: request.model, actual: result.actual };
    renderReceipt();
  }
  return result.text;
}
function renderReceipt() {
  const note = $('modelReceipt');
  note.hidden = provider !== 'claude' || lastClaude?.session !== activitySession ||
    lastClaude.model !== modelFor(provider);
  if (note.hidden) return;
  const { actual, model } = lastClaude;
  const ids = actual ? actual.split(', ').map((id) => id.replace(/\[1m\]$/i, '')) : [];
  const mismatch = model.startsWith('claude-') && ids.length && !ids.includes(model);
  note.textContent = (mismatch ? 'Requested ' + modelLabel(model) + ' · Reported ' :
    'Last Claude request · ') +
    (ids.length ? ids.map(modelLabel).join(', ') : 'Version not reported');
  note.title = actual || '';
}
function renderModel() {
  renderReceipt();
  const b = $('provider'),
    id = modelFor(provider),
    effort = effortFor(provider, id);
  const info = modelInfo(provider, id);
  const { name, mode, hint } = info;
  const label = mode === 'Auto' ? selectionLabel(info) : name;
  const detail = [agentNames[provider], name, mode, mode && hint, effort || 'default effort']
    .filter(Boolean).join(' · ');
  b.title = detail + ' · Choose model';
  b.setAttribute('aria-label', 'Choose model. ' + detail);
  b.innerHTML =
    '<i class="connection ' +
    (status[provider + 'Auth'] ? 'online' : '') +
    '"></i><span>' +
    esc(provider === 'claude' && id === 'default' ? 'Claude default' : label) +
    '</span>' +
    icon('down', 12);
}
function applyModel(p, id, effort) {
  if (waiting || busy)
    return toast('Wait for the current operation to finish.');
  if (!validModel(id)) return;
  provider = p;
  localStorage.provider = p;
  localStorage['model.' + p] = id;
  if (effort !== undefined)
    localStorage['effort.' + p + '.' + id] = effortsFor(p, id).includes(effort)
      ? effort
      : '';
  dismissMenu();
  chat();
  $('prompt').focus();
}
function modelPicker() {
  if (waiting || busy)
    return toast('Wait for the current operation to finish.');
  if (activeMenu?.owner === $('provider')) return dismissMenu(true);
  document.body.classList.remove('closed');
  let tab = provider;
  function draw() {
    const id = modelFor(tab),
      current = effortFor(tab, id),
      levels = effortsFor(tab, id);
    const models = [...modelChoices[tab]];
    if (!models.some((m) => m.id === id)) models.unshift({ id });
    const node = popover(
      $('provider'),
      'Choose a model',
      '<div class="modelTabs">' +
        Object.keys(agentNames)
          .map((p) =>
            btn('provider-' + p, agentNames[p], p === tab ? 'chosen' : ''),
          )
          .join('') +
        '</div>' +
        '<div class="modelState"><i class="connection ' +
        (status[tab + 'Auth'] ? 'online' : '') +
        '"></i>' +
        (status[tab + 'Auth']
          ? tab === 'local'
            ? 'On this Mac'
            : 'Signed in'
          : status[tab]
            ? 'Sign-in needed'
            : 'Setup needed') +
        (tab === 'local' ? ' · Offline' : '') +
        '</div>' +
        (tab === 'claude'
          ? '<p class="modelGuide">Auto follows Claude Code on this Mac. Fixed requests the version shown.</p>'
          : '') +
        '<div class="modelList">' +
        models
          .map((m, i) => {
            const { name, mode, hint } = modelInfo(tab, m.id);
            return btn(
              'model-' + i,
              '<span>' + esc(name) + '</span>' +
                (mode ? '<span class="modelMode">' + mode + '</span>' : '') +
                (m.id === id ? icon('check', 14) : ''),
              m.id === id ? 'selectedModel' : '',
              hint,
            );
          })
          .join('') +
        '</div>' +
        (levels.length
          ? '<hr><div class="effortRow"><label for="effort">Reasoning</label><select id="effort">' +
            ['', ...levels]
              .map(
                (v) =>
                  '<option value="' +
                  v +
                  '" ' +
                  (current === v ? 'selected' : '') +
                  '>' +
                  esc(v ? v[0].toUpperCase() + v.slice(1) : 'Default') +
                  '</option>',
              )
              .join('') +
            '</select></div>'
          : '') +
        (tab === 'local' ? '' : btn('customModel', 'Other model ID…')) +
        '<hr>' +
        btn('agentSetup', icon('gear', 15) + 'Manage agents…') +
        btn(
          'usageShortcut',
          icon('activity', 15) + 'Sessions & Usage<kbd>⌘U</kbd>',
        ),
    );
    if (tab === 'claude') {
      node.refreshClaude = () => {
        const focus = document.activeElement?.id;
        draw();
        if (focus) $(focus)?.focus({ preventScroll: true });
      };
    }
    node.classList.add('modelPicker');
    node.style.left =
      Math.min(
        $('provider').getBoundingClientRect().left,
        innerWidth - node.offsetWidth - 12,
      ) + 'px';
    node.querySelector('.selectedModel')?.scrollIntoView({ block: 'nearest' });
    node.style.top =
      Math.max(
        8,
        $('provider').getBoundingClientRect().top - node.offsetHeight - 8,
      ) + 'px';
    Object.keys(agentNames).forEach((p) =>
      on('provider-' + p, () => {
        tab = p;
        draw();
      }),
    );
    models.forEach((m, i) => on('model-' + i, () => applyModel(tab, m.id)));
    if ($('effort'))
      $('effort').onchange = (e) => applyModel(tab, id, e.target.value);
    if ($('customModel'))
      on('customModel', () => {
        modal(
          'Use a ' + agentNames[tab] + ' model',
          '<p>Enter the exact model ID supported by your CLI and plan. This only affects TEMPU.</p><input id="modelID" type="text" maxlength="96" aria-label="Model ID"><p id="modelError" role="alert"></p>' +
            btn('useCustom', 'Use model', 'light'),
        );
        $('modelID').focus();
        $('modelID').onkeydown = (e) => {
          if (e.key === 'Enter') $('useCustom').click();
        };
        on('useCustom', () => {
          const value = $('modelID').value.trim();
          if (!validModel(value))
            return ($('modelError').textContent =
              'Use letters, numbers, dots, underscores, colons or hyphens.');
          $('modal').close();
          applyModel(tab, value);
        });
      });
    on('agentSetup', providers);
    on('usageShortcut', activityView);
    node.querySelector('.selectedModel')?.focus({ preventScroll: true });
  }
  draw();
}

// Each row represents one actual CLI turn, including retries and research.
function activityTotals(rows) {
  const sum = (k) => rows.reduce((s, r) => s + (r[k] || 0), 0);
  const input = sum('input'),
    output = sum('output');
  return {
    input,
    output,
    tokens: input + output,
    cached: sum('cached'),
    written: sum('written'),
    reasoning: sum('reasoning'),
    seconds: sum('seconds'),
    cost: sum('usd'),
    priced: rows.filter((r) => Number.isFinite(r.usd)).length,
    metered: rows.filter(
      (r) => Number.isFinite(r.input) && Number.isFinite(r.output),
    ).length,
    failed: rows.filter((r) => !r.ok).length,
    sessions: new Set(rows.map((r) => r.session)).size,
  };
}
const amount = (n) => n.toLocaleString('en-US');
const elapsed = (n) =>
  n < 60
    ? n.toFixed(1) + 's'
    : Math.floor(n / 60) + 'm ' + Math.floor(n % 60) + 's';
const stamp = (n) =>
  new Date(n).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
const shownModel = (row) => row.actual || modelLabel(row.model);
const tokenText = (t) => (t.metered ? amount(t.tokens) : '—');
function sampleActivity() {
  const titles = [
    'Violet Hour',
    'Heat Mirage III',
    'After Hours',
    'Silver Coast',
    'Tape Garden',
  ];
  return Array.from({ length: 36 }, (_, i) => {
    const group = Math.floor(i / 3),
      p = ['codex', 'claude', 'codex', 'local'][group % 4];
    const row = {
      provider: p,
      model: p === 'claude' ? 'sonnet' : modelDefaults[p],
      session: 'sample' + group,
      title: titles[group % titles.length],
      kind: ['Mix review', 'Composition', 'Studio chat'][i % 3],
      input: 1482 + ((i * 1931) % 6300),
      output: 419 + ((i * 784) % 1791),
      cached: p === 'local' ? 0 : 1120,
      start: Date.now() - (group ** 1.5 * 43000000 + i * 150000 + 160000),
      seconds: 7 + (i % 15),
      ok: i !== 8,
      effort: p === 'codex' ? 'medium' : '',
    };
    if (p === 'claude') row.usd = 0.041;
    return row;
  });
}
async function activityView() {
  const [history, lyria] = await Promise.all([
    bridge('agentHistory'),
    bridge('lyriaStatus').catch(() => null),
  ]);
  let example = false,
    tab = 'sessions',
    period = 0,
    filter = '',
    search = '',
    selected = '';
  modal(
    'Sessions & Usage',
    `<div class="activityTools">
    <div class="segments">${btn('sessionsTab', 'Sessions')}${btn('usageTab', 'Usage')}</div>
    <input id="activitySearch" type="search" aria-label="Search sessions" placeholder="Search projects or models">
    <select aria-label="Provider" id="activityAgent"><option value="">All agents</option><option value="codex">Codex</option><option value="claude">Claude</option><option value="local">Local AI</option></select>
    <select aria-label="Period" id="activityPeriod"><option value="0">All time</option><option value="1">Last 24 hours</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option></select></div>
    <div id="exampleNote"></div><div id="activityBody"></div>
    <div class="activityFoot"><label><input id="trackActivity" type="checkbox"> Save activity on this Mac</label>
    <span>Last 5,000 requests · No prompts or audio</span>
    ${window.reviewBuild || window.checking ? btn('sampleLog', 'View example') : ''}${btn('clearLog', 'Clear history…')}</div>`,
    'activityView',
  );
  const groups = (rows, by) => {
    const table = new Map();
    for (const row of rows) {
      const k = by(row);
      if (!table.has(k)) table.set(k, []);
      table.get(k).push(row);
    }
    return [...table.values()];
  };
  const metric = (label, value, detail = '') =>
    `<div><small>${label}</small><strong>${value}</strong><small>${detail}</small></div>`;
  const label = (p) => `<i class="agentDot ${p}"></i>${agentNames[p]}`;
  function render() {
    const rows = (example ? sampleActivity() : history)
      .filter(
        (r) =>
          (!filter || filter === r.provider) &&
          (!period || r.start >= Date.now() - period * 86400000) &&
          [r.title, r.kind, r.model, shownModel(r), agentNames[r.provider],
            ...(r.actual || '').split(', ').map(modelLabel)]
            .join(' ')
            .toLowerCase()
            .includes(search),
      )
      .sort((a, b) => b.start - a.start);
    const body = $('activityBody');
    $('sessionsTab').classList.toggle('chosen', tab === 'sessions');
    $('usageTab').classList.toggle('chosen', tab === 'usage');
    $('exampleNote').textContent = example
      ? 'Example data · These requests are fictional and excluded from your totals.'
      : '';
    $('clearLog').disabled = !history.length || example || waiting || busy;
    if ($('sampleLog'))
      $('sampleLog').textContent = example ? 'My activity' : 'View example';
    if (!rows.length) {
      body.innerHTML =
        '<div class="noActivity">' +
        icon('activity', 34) +
        '<h2>' +
        (history.length || example
          ? 'No matches'
          : 'Your first session starts in chat') +
        '</h2><p>' +
        (history.length || example
          ? 'Try a different date, model or project.'
          : 'Ask your agent to work on a track. Each session will show its requests, model and reported token usage here.') +
        '</p>' +
        (!history.length && !example
          ? btn('startChat', 'Back to chat', 'light')
          : '') +
        '</div>';
      if ($('startChat'))
        on('startChat', () => {
          $('modal').close();
          document.body.classList.remove('closed');
          $('prompt').focus();
        });
      if (tab === 'sessions' || history.length || example) return;
    }
    if (tab === 'usage') {
      const t = activityTotals(rows);
      const models = groups(rows, (r) => r.provider + ':' + shownModel(r)).sort(
        (a, b) => activityTotals(b).tokens - activityTotals(a).tokens,
      );
      body.innerHTML = `<div class="usageSummary"><section class="metrics">
        ${metric('Total tokens', tokenText(t), t.metered + ' of ' + rows.length + ' measured')}
        ${metric('Requests', amount(rows.length), t.sessions + ' sessions · ' + t.failed + ' failed')}
        ${metric('Agent time', elapsed(t.seconds), 'Combined runtime')}
        ${metric('API equivalent', t.priced ? '$' + t.cost.toFixed(2) : '—', t.priced + ' requests priced')}
        </section><h4>Token breakdown</h4>
        <div class="usageBand">${[t.input - t.cached - t.written, t.cached, t.written, t.output].map((v, i) => '<span class="band' + i + '" style="width:' + (100 * Math.max(v, 0)) / (t.tokens || 1) + '%"></span>').join('')}</div>
        <div class="bandLegend">${['New input', 'Cache reads', 'Cache writes', 'Output'].map((name, i) => '<span><i class="band' + i + '"></i>' + name + ' <b>' + (t.metered ? amount([t.input - t.cached - t.written, t.cached, t.written, t.output][i]) : '—') + '</b></span>').join('')}</div>
        <h4>By model</h4><div class="byModel">
        <div><small>Model</small><small>Requests</small><small>Input</small><small>Output</small><small>Total tokens</small></div>
        ${models
          .map((g) => {
            const n = activityTotals(g);
            return `<div><span>${label(g[0].provider)} · ${esc(shownModel(g[0]))}</span><span>${g.length}</span><span>${n.metered ? amount(n.input) : '—'}</span><span>${n.metered ? amount(n.output) : '—'}</span><b>${tokenText(n)}</b></div>`;
          })
          .join('')}</div>
        <p>Input includes cached tokens. Output includes reasoning. Missing usage is excluded. API equivalents come from Claude Code and do not represent subscription charges.</p>
        ${!example && lyria ? '<p>Lyria 4 · ' + lyria.usage.count + ' of ' + lyria.usage.limit + ' requests today (UTC), separate from agent tokens.</p>' : ''}
        </div>`;
      return;
    }
    const sessions = groups(rows, (r) => r.session);
    const current =
      sessions.find((g) => g[0].session === selected) || sessions[0];
    selected = current[0].session;
    const t = activityTotals(current);
    const first = current[0];
    body.innerHTML = `<div class="sessionGrid"><div id="sessionList">${sessions.map((g, i) => `<button data-session="${i}" class="${current === g ? 'selected' : ''}"><strong>${esc(g[0].title)}</strong><small>${stamp(g[0].start)} · ${g.length} ${g.length === 1 ? 'request' : 'requests'}</small><span>${label(g[0].provider)} · ${esc(shownModel(g[0]))}</span></button>`).join('')}</div>
      <div class="sessionInfo"><div class="sessionTop"><h2>${esc(first.title)}</h2>${!example ? btn('reuseModel', 'Use last model', 'outline') : ''}</div>
      <p>${stamp(current.at(-1).start)} · ${selected.toLowerCase() === activitySession.toLowerCase() ? 'Current session' : 'Session history'}</p>
      <section class="metrics">${metric('Requests', current.length)}${metric('Tokens', tokenText(t))}${metric('Agent time', elapsed(t.seconds))}</section>
      <h4>Requests · newest first</h4>
      ${current.map((r) => `<div class="request"><div><b>${esc(r.kind)}${r.ok ? '' : ' · Failed'}</b><small>${label(r.provider)} · ${esc(shownModel(r))}${r.effort ? ' · ' + esc(r.effort) : ''}</small></div><div><span>${Number.isFinite(r.input) ? amount(r.input) + ' in · ' + amount(r.output) + ' out' : 'Usage unavailable'}</span><small>${stamp(r.start)} · ${elapsed(r.seconds)}</small></div></div>`).join('')}
      </div></div>`;
    const list = $('sessionList');
    for (const b of list.querySelectorAll('button'))
      b.onclick = () => {
        const pos = list.scrollTop;
        selected = sessions[+b.dataset.session][0].session;
        render();
        $('sessionList').scrollTop = pos;
        $('sessionList')
          .querySelector('.selected')
          .focus({ preventScroll: true });
      };
    if ($('reuseModel')) {
      $('reuseModel').disabled = waiting || busy;
      on('reuseModel', () => {
        $('modal').close();
        applyModel(first.provider, first.model, first.effort);
        toast('Using ' + modelLabel(first.model) + ' for the next request.');
      });
    }
  }
  on('sessionsTab', () => {
    tab = 'sessions';
    render();
  });
  on('usageTab', () => {
    tab = 'usage';
    render();
  });
  $('activitySearch').oninput = (e) => {
    search = e.target.value.trim().toLowerCase();
    render();
  };
  $('activityAgent').onchange = (e) => {
    filter = e.target.value;
    render();
  };
  $('activityPeriod').onchange = (e) => {
    period = +e.target.value;
    render();
  };
  $('trackActivity').checked = localStorage.activity !== 'off';
  $('trackActivity').onchange = (e) =>
    (localStorage.activity = e.target.checked ? 'on' : 'off');
  if ($('sampleLog'))
    on('sampleLog', () => {
      example = !example;
      render();
    });
  on('clearLog', () => {
    modal(
      'Clear activity on this Mac?',
      '<p>This permanently removes TEMPU’s request history. Your songs, chats and provider accounts stay unchanged.</p>' +
        btn('eraseLog', 'Clear history') +
        btn('cancelLog', 'Cancel', 'light'),
    );
    on('cancelLog', activityView);
    on('eraseLog', async () => {
      await bridge('clearAgentHistory');
      await activityView();
    });
  });
  render();
}
async function testActivity(wait) {
  await bridge('checkActivity');
  const savedProvider = provider;
  modelPicker();
  check($('model-0') && $('customModel'), 'Missing model controls');
  await wait();
  if (!activeMenu) modelPicker();
  $('provider-claude').click();
  const original = modelChoices.claude;
  modelChoices.claude = original.map((m) => ['opus', 'sonnet', 'haiku'].includes(m.id)
    ? { ...m, resolved: 'claude-' + m.id + '-5-5' } : m);
  modelChoices.claude.push({ id: 'fable', resolved: 'claude-fable-5-2', efforts: [] });
  $('model-1').click();
  check(agentContext(provider).model === 'opus', 'Claude choice');
  modelPicker();
  $('effort').value = 'high';
  $('effort').dispatchEvent(new Event('change'));
  check(agentContext('claude').effort === 'high', 'Effort selection');
  check($('provider').textContent.includes('Opus 5.5 · Auto'), 'Claude auto version');
  modelPicker();
  check($('model-2').textContent.includes('Opus 5.6'), 'Missing pinned Opus');
  $('model-2').click();
  const request = agentContext('claude');
  check(request.model === 'claude-opus-5-6' && request.effort === '', 'Pinned Claude choice');
  check($('provider').textContent.includes('Opus 5.6'), 'Pinned version hidden');
  modelPicker();
  await wait();
  await bridge('shot', 'modelPicker');
  dismissMenu();
  const reply = agentResult({ ...request, provider: 'claude' },
    { text: 'music', actual: 'claude-opus-5-6' });
  check(reply === 'music' && !$('modelReceipt').hidden &&
    $('modelReceipt').textContent.includes('Opus 5.6'), 'Claude reported model missing');
  lastClaude = undefined;
  modelChoices.claude = original;
  applyModel(savedProvider, modelDefaults[savedProvider]);
  await activityView();
  check($('startChat'), 'Activity must start empty');
  $('sampleLog').click();
  await wait();
  check($('sessionList').children.length === 12, 'Session grouping');
  await bridge('shot', 'sessions');
  $('usageTab').click();
  await wait();
  check(
    document.querySelectorAll('.byModel>div').length === 4,
    'Model grouping',
  );
  await bridge('shot', 'activity');
  $('activityAgent').value = 'claude';
  $('activityAgent').dispatchEvent(new Event('change'));
  check(
    document.querySelectorAll('.byModel>div').length === 2,
    'Provider filter',
  );
  $('activitySearch').value = 'absent';
  $('activitySearch').dispatchEvent(new Event('input'));
  check(document.querySelector('.noActivity'), 'Empty results');
  check((await bridge('agentHistory')).length === 0, 'Sample persisted');
  $('modal').close();
}

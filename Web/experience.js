Object.assign(paths, {
  settings:
    'M12 9a3 3 0 1 0 .01 0M9 4l1-2h4l1 2 2 1 2.3-.2 2 3.5L20 10v4l1.3 1.7-2 3.5L17 19l-2 1-1 2h-4l-1-2-2-1-2.3.2-2-3.5L4 14v-4L2.7 8.3l2-3.5L7 5Z',
  disc: 'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 0 1 19 0M14.5 12a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M6 12a6 6 0 0 1 6-6',
  album: 'M3 4h10v16H3zM16 6v12m3-10v8M6 15v-4m4 4V8',
  layers: 'M3 7l9-4 9 4-9 4zM3 12l9 4 9-4M3 17l9 4 9-4',
  rename: 'M4 20l4-1L21 6l-3-3L5 16zM14 7l3 3',
  check: 'M5 12l5 5L20 6',
  folder: 'M2 7V4h7l3 3h10v13H2z',
  gear: 'M4 5h16M4 12h16M4 19h16M9 3v4m7 3v4m-8 3v4',
});
const repo = 'https://github.com/ethanplusai/tempu';
let trigger, activeMenu;
function dismissMenu(returnFocus = false) {
  if (!activeMenu) return;
  const { node, owner } = activeMenu;
  activeMenu = null;
  node.remove();
  owner.setAttribute('aria-expanded', 'false');
  if (returnFocus) owner.focus();
}
function popover(owner, title, html) {
  dismissMenu();
  const node = document.createElement('div');
  node.className = 'pop';
  node.role = 'menu';
  node.setAttribute('aria-label', title);
  owner.setAttribute('aria-expanded', 'true');
  activeMenu = { node, owner };
  node.innerHTML = html;
  document.body.append(node);
  const pos = owner.getBoundingClientRect();
  node.style.left =
    clamp(pos.left, 10, innerWidth - node.offsetWidth - 10) + 'px';
  const top = pos.bottom + 6;
  node.style.top =
    (top + node.offsetHeight < innerHeight - 8
      ? top
      : Math.max(8, pos.top - node.offsetHeight - 6)) + 'px';
  const entries = [...node.querySelectorAll('button:not(:disabled)')];
  for (const item of entries) item.role = 'menuitem';
  entries[0]?.focus({ preventScroll: true });
  return node;
}
function anchoredMenu(title, items, note) {
  const owner =
    title === 'Add a layer'
      ? $('add')
      : title === 'Edit regions'
        ? $('ops')
        : trigger?.isConnected
          ? trigger
          : $('project');
  const root = popover(
    owner,
    title,
    '<small>' +
      esc(title) +
      '</small>' +
      items.map(([name], i) => btn('item' + i, esc(name))).join('') +
      note,
  );
  items.forEach(([, action], i) =>
    on('item' + i, () => {
      dismissMenu();
      action();
    }),
  );
}
function renameProject() {
  const owner = $('project');
  const root = popover(
    owner,
    'Rename project',
    '<label>Project name<input maxlength="90" id="projectName"></label>' +
      btn('applyTitle', 'Rename', 'light'),
  );
  root.role = 'group';
  const input = $('projectName');
  input.value = song.title;
  input.select();
  function apply() {
    const name = input.value.trim();
    if (!name) return;
    dismissMenu(true);
    edit((s) => (s.title = name));
  }
  on('applyTitle', apply);
  input.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.isComposing) apply();
  };
}
async function switchSession(next) {
  if (locked()) return;
  stopCrate();
  showCrate(false);
  const previous = JSON.stringify(song);
  busy = true;
  try {
    await bridge('autosave', previous, { previous });
  } finally {
    busy = false;
  }
  if (await replace(next))
    toast('Previous session available in the project menu.');
}
function projectMenu() {
  if (activeMenu?.owner === $('project')) return dismissMenu(true);
  const actions = [
    ['add', 'New blank session', '⌘N', fresh],
    ['folder', 'Open project…', '⌘O', openSong],
    ['save', 'Save as…', '⌘S', saveSong],
    ['rename', 'Rename project', '', renameProject],
    [
      'undo',
      'Restore previous session',
      '',
      async () => {
        const data = await bridge('previous');
        if (data) await switchSession(valid(JSON.parse(data)));
        else toast('No previous session yet.');
      },
    ],
    ['disc', 'Open Violet Hour demo', '', () => switchSession(demo())],
    ['export', 'Export…', '⌘E', () => exportStudio()],
  ];
  popover(
    $('project'),
    'Project',
    actions
      .map(
        ([key, text, kbd], i) =>
          ([3, 6].includes(i) ? '<hr>' : '') +
          btn('project' + i, icon(key) + text + '<kbd>' + kbd + '</kbd>'),
      )
      .join(''),
  );
  actions.forEach((a, i) =>
    on('project' + i, () => {
      dismissMenu();
      a[3]();
    }),
  );
}
function setupExperience() {
  on('project', projectMenu);
  on('settings', () => settingsView());
  for (const id of ['project', 'ops', 'add', 'clear'])
    $(id).setAttribute('aria-haspopup', 'menu');
  document.addEventListener(
    'pointerdown',
    (e) => {
      trigger = e.target.closest('button');
      if (
        activeMenu &&
        !activeMenu.node.contains(e.target) &&
        !activeMenu.owner.contains(e.target)
      )
        dismissMenu();
    },
    true,
  );
  document.addEventListener(
    'click',
    (e) => {
      trigger = e.target.closest('button');
    },
    true,
  );
  window.addEventListener('blur', () => dismissMenu());
  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Enter' && document.activeElement.matches('#project'))
        trigger = $('project');
    },
    true,
  );
  window.addEventListener('resize', () => dismissMenu());
  document.addEventListener(
    'keydown',
    (e) => {
      if (!activeMenu) return;
      if (e.target.matches('input') && e.key !== 'Escape') return;
      if (activeMenu.node.classList.contains('modelPicker')) {
        if (e.key === 'Tab') {
          const items = [...activeMenu.node.querySelectorAll('button:enabled,select')];
          e.preventDefault();
          e.stopPropagation();
          items[(items.indexOf(e.target) + (e.shiftKey ? -1 : 1) + items.length) % items.length].focus();
          return;
        }
        if (e.target.matches('select') && e.key !== 'Escape') {
          e.stopPropagation();
          return;
        }
      }
      e.stopPropagation();
      if (e.key === 'Escape' || e.key === 'Tab') {
        e.preventDefault();
        dismissMenu(true);
        return;
      }
      const entries = [...activeMenu.node.querySelectorAll('button:enabled')];
      const i = entries.indexOf(document.activeElement);
      const key = {
        ArrowDown: i + 1,
        ArrowUp: i - 1,
        Home: 0,
        End: entries.length - 1,
      }[e.key];
      if (key !== undefined) {
        e.preventDefault();
        entries[(key + entries.length) % entries.length].focus();
      }
    },
    true,
  );
  document.body.classList.toggle(
    'highContrast',
    localStorage.studioContrast === 'true',
  );
  document.body.classList.toggle('calm', localStorage.studioMotion === 'true');
}
function agentPanel() {
  return (
    '<div class="agentRow"><div><strong>Local AI · Qwen3 8B</strong><small>' +
    (status.local ? 'Ready on this Mac' : 'Setup required') +
    ' · No AI subscription or API key</small></div>' +
    btn(
      'agentlocal',
      provider === 'local' ? icon('check') + 'Selected' : 'Select',
      provider === 'local' ? 'active' : 'outline',
    ) +
    (status.local ? '' : btn('getOllama', 'Get Ollama ↗')) +
    '</div>' +
    (status.local
      ? ''
      : '<p>Open Ollama, run <code>ollama pull qwen3:8b</code> in Terminal (about 5 GB), then refresh status below.</p>') +
    '<p>Local AI runs on this Mac without web search. For cloud chat, use your command-line sign-in. Your provider’s plan and usage limits apply.</p>' +
    ['codex', 'claude']
      .map(
        (p) =>
          '<div class="agentRow"><div><strong>' +
          esc(agentNames[p] + ' · ' + modelLabel(modelFor(p))) +
          '</strong><small>' +
          (status[p + 'Auth']
            ? 'Signed in'
            : status[p]
              ? 'Sign-in needed'
              : 'CLI not found') +
          '</small></div>' +
          btn(
            'agent' + p,
            provider === p ? icon('check') + 'Selected' : 'Select',
            provider === p ? 'active' : 'outline',
          ) +
          btn(
            'login' + p,
            status[p + 'Auth']
              ? 'Account ↗'
              : status[p]
                ? 'Sign in…'
                : 'Install ↗',
          ) +
          '</div>',
      )
      .join('') +
    '<div class="prefRow">' +
    btn('retryAuth', 'Refresh status', 'outline') +
    '<small id="checkingAuth"></small></div>'
  );
}
function wireAgents() {
  if ($('getOllama'))
    on('getOllama', () =>
      bridge('citation', 'https://ollama.com/download/mac'),
    );
  for (const p of ['local', 'codex', 'claude']) {
    on('agent' + p, () => {
      if (waiting || busy) return;
      provider = p;
      localStorage.provider = p;
      chat();
      repaintAgents();
    });
    if (p === 'local') continue;
    on('login' + p, () =>
      status[p + 'Auth']
        ? bridge(
            'citation',
            p === 'codex'
              ? 'https://chatgpt.com/codex/settings/usage'
              : 'https://claude.ai/settings/usage',
          )
        : status[p]
          ? bridge('login', p)
          : bridge(
              'citation',
              p === 'codex'
                ? 'https://developers.openai.com/codex/cli/'
                : 'https://code.claude.com/docs/en/quickstart',
            ),
    );
  }
  on('retryAuth', async () => {
    const task = $('checkingAuth');
    task.textContent = 'Checking…';
    $('retryAuth').disabled = true;
    try {
      status = await bridge('status');
      await loadModels();
      await refreshAuth();
    } finally {
      if (task.isConnected) repaintAgents();
    }
  });
}
function repaintAgents() {
  if (!$('agentsPanel')) return;
  $('agentsPanel').innerHTML = agentPanel();
  wireAgents();
}
function settingsView(page = 'general') {
  const tabs = {
    general: 'General',
    agents: 'Agents',
    sound: 'Audio',
    updates: 'Updates',
  };
  const toggle = (id, label) =>
    '<label class="prefRow">' +
    label +
    '<input type="checkbox" id="' +
    id +
    '" ' +
    (localStorage[id] === 'true' ? 'checked' : '') +
    '></label>';
  const panels = {
    general:
      toggle('studioContrast', 'Increase control contrast') +
      toggle('studioMotion', 'Reduce animation') +
      '<p>TEMPU also follows your Mac’s motion setting.</p>' +
      btn('walk', 'Welcome tour', 'outline') +
      btn('keysHelp', 'Keyboard shortcuts') + btn('speechPrefs','Dictation…','outline'),
    agents:
      '<div class="prefRow">' + btn('settingsModels', 'Choose model…', 'outline') +
      btn('settingsUsage', 'Sessions & Usage', 'outline') + '</div>' +
      '<div id="agentsPanel"></div><p>Chat sends your score, recent messages, listening notes and audio measurements to the selected agent. Cloud agents may use web search. Your recordings stay local unless you approve an instrumental reference for Google.</p>' +
      tastePanel(),
    sound:
      '<div class="prefRow"><div><strong>Playback</strong><small><span id="soundFormat">' + (deviceRoute?.label ?? 'Checking output…') + '</span> · 44.1 kHz mixer</small></div>' +
      btn('restartAudio', 'Restart audio', 'outline') + '</div>' +
      '<div class="prefRow"><div><strong>Music generation</strong><small>Local synth and optional Google Lyria 4</small></div>' +
      btn('musicSetup', 'Configure…', 'outline') +
      '</div><div class="prefRow"><div><strong>Stem separation</strong><small>' +
      (status.split
        ? 'Local environment detected'
        : 'Optional local setup required') +
      '</small></div>' +
      btn('stemHelp', 'Setup guide ↗') +
      '</div><p>Playback uses your Mac’s output device. The editor works at 44.1 kHz. Choose 44.1 or 48 kHz when exporting.</p>',
    updates:
      '<div class="prefRow"><strong id="versionLabel">TEMPU</strong>' +
      btn('checkUpdates', 'Check now', 'outline') +
      '</div><p role="status" id="releaseNote">Check for a newer signed build. No background downloads.</p>' +
      btn('versions', 'View releases ↗'),
  };
  modal(
    'Settings',
    '<div class="prefsNav">' +
      Object.entries(tabs)
        .map(([k, label]) => btn('tab' + k, label, page === k ? 'active' : ''))
        .join('') +
      '</div><section class="prefsBody">' +
      panels[page] +
      '</section>',
    'prefs',
  );
  for (const k of Object.keys(tabs)) {
    const b = $('tab' + k);
    b.setAttribute('aria-pressed', page === k);
    b.onclick = () => {
      settingsView(k);
      $('tab' + k).focus();
    };
  }
  if (page === 'general') {
    for (const [id, cls] of [
      ['studioContrast', 'highContrast'],
      ['studioMotion', 'calm'],
    ])
      $(id).onchange = (e) => {
        localStorage[id] = e.target.checked;
        document.body.classList.toggle(cls, e.target.checked);
      };
    on('walk', () => welcome(false));
    on('keysHelp', shortcuts);
    on('speechPrefs',speechPreferences);
  }
  if (page === 'agents') {
    on('settingsModels', () => { $('modal').close(); modelPicker(); });
    on('settingsUsage', activityView);
    repaintAgents();
    bindTaste();
  }
  if (page === 'sound') {
    on('restartAudio', restartAudio);
    on('musicSetup', musicSettings);
    on('stemHelp', () =>
      bridge('citation', repo + '#optional-stem-separation'),
    );
  }
  if (page === 'updates') {
    const label = $('versionLabel');
    bridge('version').then((v) => (label.textContent += ' · ' + v));
    const versions = $('versions'), note = $('releaseNote'), check = $('checkUpdates');
    versions.disabled = check.disabled = true;
    bridge('officialBuild').then((official) => {
      if (!note.isConnected) return;
      versions.disabled = false;
      check.disabled = !official;
      if (!official) {
        versions.textContent = 'View source ↗';
        note.textContent = 'Source build. Get updates from the MIT repository and rebuild locally.';
      }
      versions.onclick = () => bridge('citation', official ? 'https://www.tempu.app/releases/' : repo);
    });
    on('checkUpdates', async () => {
      const b = $('checkUpdates'),
        msg = $('releaseNote');
      b.disabled = true;
      msg.textContent = 'Checking for updates…';
      try {
        const tag = await bridge('release');
        msg.textContent = !tag
          ? 'Signed downloads are currently unavailable.'
          : tag === 'current'
            ? 'You have the latest version.'
            : 'TEMPU ' +
              tag +
              ' is available. Open releases to download it.';
      } catch (e) {
        msg.textContent = e.message || String(e);
      } finally {
        b.disabled = false;
      }
    });
  }
}
function shortcuts() {
  modal(
    'Keyboard shortcuts',
    '<div class="prefsBody">' +
      [
        ['Dictate / Record audio','⇧⌘D   ⌘R'],
        ['Play or pause', 'Space'],
        ['New session / Open / Save as', '⌘N   ⌘O   ⌘S'],
        ['Arrange / Mixer / Crate', '⌘1   ⌘2   ⌘3'],
        ['Focus chat / Toggle chat', '⌘L   ⌘J'],
        ['Pointer / Marquee / Scissors', 'V   R   T'],
        ['Fades / Eraser', 'F   E'],
        ['Split / Repeat', '⌘T   ⌘D'],
        ['Export', '⌘E'],
        ['Settings', '⌘,'],
      ]
        .map(
          ([label, k]) =>
            '<div class="prefRow">' + label + '<kbd>' + k + '</kbd></div>',
        )
        .join('') +
      '</div>',
    'prefs',
  );
}
function welcome(first, step = 0) {
  const pages = [
    [
      'Welcome to TEMPU',
      '<div class="waveIntro">' +
        sequence(
          61,
          (i) =>
            '<i style="height:' +
            Math.round(
              7 + Math.abs(Math.sin(i * 0.22) * Math.cos(i * 0.41)) * 58,
            ) +
            'px"></i>',
        ).join('') +
        '</div><h2>Start with a sound.</h2><p>Use Space to play or pause. Select a layer to shape it, or drag across a passage with the marquee tool to work on several parts together.</p>',
    ],
    [
      'Choose your producer',
      '<div id="agentsPanel"></div><p>You can skip this and work locally. Change your agent later in Settings. Chat shares score and conversation context with your chosen provider.</p>',
    ],
    [
      'Your first session',
      '<h2>Make it yours.</h2><p>Open Crate to make a recording to sample. Drag it into a song, or ask your agent to flip the highlight. Listen to the proposed take before keeping it.</p><p>Your current session autosaves on this Mac. Use ⌘S to save a portable copy with its audio.</p>',
    ],
  ];
  const [title, body] = pages[step];
  modal(
    title,
    '<section class="introBody">' +
      body +
      (step === 0 && song.tracks.length
        ? btn(
            'previewTour',
            icon(playing ? 'pause' : 'play') +
              (playing ? 'Pause' : 'Listen to ' + esc(song.title)),
            'outline',
          )
        : '') +
      '</section><div class="footNav">' +
      btn('backIntro', step ? 'Back' : 'Skip tour') +
      '<small>' +
      (step + 1) +
      ' of 3</small>' +
      (step === 2 && first ? btn('emptyIntro', 'Start blank', 'outline') : '') +
      btn(
        'nextIntro',
        step === 2 ? (first ? 'Explore demo' : 'Return to studio') : 'Continue',
        'light',
      ) +
      '</div>',
    'prefs intro',
  );
  if (step === 1) repaintAgents();
  if ($('previewTour'))
    on('previewTour', () => {
      $('play').click();
    });
  function end() {
    localStorage.welcomed = '1';
    $('modal').close();
  }
  $('modal').onclose = () => (localStorage.welcomed = '1');
  on('backIntro', () => (step ? welcome(first, step - 1) : end()));
  on('nextIntro', () => (step === 2 ? end() : welcome(first, step + 1)));
  if ($('emptyIntro'))
    on('emptyIntro', () => {
      end();
      fresh();
    });
}
function studioCommand(id) {
  if ($('modal').open) {
    if (id === 'activity' && $('modal').classList.contains('activityView')) $('modal').close();
    return;
  }
  dismissMenu();
  if (['bounce', 'join', 'detach', 'transients'].includes(id) && locked())
    return;
  if (['join', 'detach', 'transients'].includes(id) && !regions().length)
    return toast('Select a region first.');
  if (id === 'bounce' && !track()) return toast('Add a layer first.');
  const commands = {
    recoverTake,
    speechPreferences,
    settings: () => settingsView(),
    updates: () => {
      settingsView('updates');
      $('checkUpdates').click();
    },
    agents: providers,
    activity: activityView,
    chooseModel: modelPicker,
    music: musicSettings,
    create: () => composeRecord(),
    rename: renameProject,
    demo: () => switchSession(demo()),
    focus: () => {
      document.body.classList.remove('closed');
      $('prompt').focus();
    },
    shortcuts,
    welcome: () => welcome(false),
    guide: () => bridge('citation', repo),
    issue: () => bridge('citation', repo + '/issues'),
    bounce: () => track() && bounceToCrate(idx),
    join: joinSelected,
    detach,
    transients: sliceTransients,
  };
  if (commands[id]) return commands[id]();
  $(id)?.click();
}
async function experienceCheck(wait) {
  projectMenu();
  check(!$('modal').open && $('project0'), 'Project should be a dropdown');
  await wait();
  await bridge('shot', 'project');
  $('project0').dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
  );
  check(!activeMenu, 'Menu dismissal');
  renameProject();
  $('projectName').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  check(!activeMenu, 'Return should confirm inline rename');
  $('project').blur();
  welcome(true);
  await wait();
  await bridge('shot', 'welcome');
  $('nextIntro').click();
  check($('agentcodex') && $('agentlocal'), 'Missing agent setup');
  $('nextIntro').click();
  $('nextIntro').click();
  settingsView('agents');
  await wait();
  check($('learnTaste') && $('clearTaste'), 'Missing taste settings');
  await bridge('shot', 'settings');
  for (const id of ['general', 'sound', 'updates']) $('tab' + id).click();
  $('modal').close();
  $('mix').click();
  await wait();
  await bridge('shot', 'mixer');
  check(
    $('meter0') && $('outgain0').textContent.includes('dB'),
    'Mixer meter missing',
  );
  $('arrange').click();
  renameProject();
  $('projectName').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  check(!activeMenu, 'Return should confirm inline rename');
  $('project').blur();
  await composeRecord();
  await wait();
  await bridge('shot', 'create');
  $('modal').close();
  showCrate(false);
}

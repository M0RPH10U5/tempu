// The native bridge owns the session grant, release validation and app swap.
// These requests never include the score, chat, audio or license file.
const customerRequest = (op, payload = {}) => bridge(op, '', { payload });
const supportURL = 'https://www.tempu.app/feedback/';
const accountURL = 'https://www.tempu.app/account/';
let updateTag = '', updateCheck, connecting = false, restarting = false;
const autoCheck = () => localStorage.autoCheck !== 'false';

function feedbackView() {
  modal('Send Feedback',
    '<form class="customerForm" id="feedbackForm">' +
    '<p>Send a private note to the TEMPU team. No GitHub account needed.</p>' +
    '<label>Topic<select id="feedbackKind"><option value="general">General feedback</option><option value="idea">Feature idea</option><option value="bug">Report a bug</option></select></label>' +
    '<label>Message<textarea id="feedbackMessage" required maxlength="4000" rows="5" placeholder="What happened, or what would you like to change?"></textarea></label>' +
    '<label>Reply email · Optional<input id="feedbackEmail" type="email" maxlength="254" placeholder="you@example.com"></label>' +
    '<label class="customerCheck"><input type="checkbox" id="feedbackVersion">Include TEMPU and macOS versions</label>' +
    '<small>Only these fields are sent. Leave out codes, payment details and private project information.</small>' +
    '<p id="feedbackStatus" role="status"></p><div class="footNav"><button type="button" id="webFeedback">Web form ↗</button><button class="light" id="sendFeedback">Send privately</button></div></form>', 'prefs');
  const form = $('feedbackForm'), note = $('feedbackStatus'), button = $('sendFeedback');
  on('webFeedback', () => bridge('citation', supportURL));
  form.onsubmit = async e => {
    e.preventDefault();
    const message = $('feedbackMessage').value.trim();
    if (!message) { note.textContent = 'Write a message first.'; return; }
    if (button.disabled) return;
    const payload = { message, email: $('feedbackEmail').value.trim(), kind: $('feedbackKind').value,
      includeVersion: $('feedbackVersion').checked ? 'yes' : 'no' };
    button.disabled = true;
    note.textContent = 'Sending…';
    try {
      await customerRequest('feedback', payload);
      if (!form.isConnected || !$('modal').open) return;
      form.innerHTML = '<p role="status">Thanks, your feedback was sent privately.</p>' + btn('finishFeedback', 'Done', 'light');
      on('finishFeedback', () => $('modal').close());
      $('finishFeedback').focus();
    } catch (error) {
      note.textContent = error.message || String(error);
      button.disabled = false;
    }
  };
  $('feedbackMessage').focus();
}

function updatesPanel() {
  return '<div class="prefRow"><strong id="versionLabel">TEMPU</strong>' +
    '<button id="checkUpdates" class="outline" disabled>Check now</button></div>' +
    '<p role="status" id="releaseNote">Checking this edition…</p>' +
    '<div id="updateOptions" hidden>' +
    '<label class="customerCheck"><input type="checkbox" id="autoCheck">Check at launch and every six hours</label>' +
    '<section id="devicePanel" class="customerForm"></section></div>' +
    '<div class="footNav">' + btn('versions', 'View releases ↗') + btn('feedbackLink', 'Send feedback…') + '</div>';
}

function devicePanel(connected) {
  const panel = $('devicePanel');
  if (!panel) return;
  $('updateNotice')?.remove();
  if (connected) {
    panel.innerHTML = '<div class="prefRow"><strong>Purchase connected</strong>' +
      btn('disconnectMac', 'Disconnect') + '</div>' +
      (updateTag ? '<small>Save any drafts. TEMPU will save this session, verify the app and restart.</small>' +
        btn('installUpdate', 'Install &amp; Restart', 'light') : '<small>This Mac is ready for one-click updates.</small>');
    if (updateTag) {
      const displayed = updateTag;
      on('installUpdate', () => installUpdate(displayed));
    }
    on('disconnectMac', async () => {
      const b = $('disconnectMac');
      b.disabled = true;
      const install = $('installUpdate');
      if (install) install.disabled = true;
      try {
        await customerRequest('disconnectMac');
        if (b.isConnected) devicePanel(false);
      } catch (error) {
        b.disabled = false;
        if (install) install.disabled = false;
        if (b.isConnected) $('releaseNote').textContent = error.message || String(error);
      }
    });
    return;
  }
  panel.innerHTML = '<small>Connect once with your purchase email to install updates here. Access is saved in Mac Keychain.</small>' +
    btn('connectPurchase', 'Connect purchase', 'light');
  on('connectPurchase', () => {
    panel.innerHTML = '<form id="connectForm"><label>Purchase email<input id="purchaseEmail" type="email" maxlength="254" required></label>' +
      '<label hidden id="codeRow">Six-digit code<input id="purchaseCode" inputmode="numeric" maxlength="6" autocomplete="one-time-code" pattern="[0-9]{6}"></label>' +
      '<small id="connectStatus" role="status">We’ll email you a code. No new payment.</small>' +
      '<div class="footNav"><button id="resendCode" type="button" hidden>Resend code</button>' +
      '<button id="connectSubmit" class="light">Email me a code</button></div></form>';
    const form = $('connectForm'), email = $('purchaseEmail'), code = $('purchaseCode'),
      submit = $('connectSubmit'), resend = $('resendCode'), status = $('connectStatus');
    const reset = () => {
      $('codeRow').hidden = resend.hidden = true;
      code.required = false;
      code.value = '';
      submit.textContent = 'Email me a code';
      status.textContent = 'Use the email on your TEMPU purchase.';
    };
    email.oninput = reset;
    const act = async verify => {
      if (connecting) return;
      connecting = true;
      submit.disabled = resend.disabled = email.disabled = code.disabled = true;
      status.textContent = verify ? 'Checking your purchase…' : 'Sending code…';
      try {
        await customerRequest(verify ? 'connectMac' : 'requestCode',
          { email:email.value.trim(), code:verify ? code.value : '' });
        if (!form.isConnected) return;
        if (verify) { devicePanel(true); return; }
        $('codeRow').hidden = resend.hidden = false;
        code.value = '';
        code.required = true;
        submit.textContent = 'Connect this Mac';
        status.textContent = 'Enter the newest Mac code within 10 minutes.';
      } catch (error) { status.textContent = error.message || String(error); }
      finally {
        connecting = false;
        submit.disabled = resend.disabled = email.disabled = code.disabled = false;
        if (code.required) code.focus();
      }
    };
    form.onsubmit = e => { e.preventDefault(); act(code.required); };
    resend.onclick = () => act(false);
    email.focus();
  });
}

function fetchUpdate() {
  if (!updateCheck) updateCheck = bridge('release').then(tag => {
    updateTag = tag === 'current' ? '' : tag;
    return updateTag;
  }).finally(() => { updateCheck = null; });
  return updateCheck;
}

async function bindUpdates(checkOnOpen, connect = false) {
  const note = $('releaseNote'), check = $('checkUpdates'), versions = $('versions');
  on('feedbackLink', feedbackView);
  try {
    const [version, official, connected] = await Promise.all([
      bridge('version'), bridge('officialBuild'), bridge('macConnected')]);
    if (!note.isConnected) return;
    $('versionLabel').textContent = 'TEMPU · ' + version;
    versions.onclick = () => bridge('citation', official ? 'https://www.tempu.app/releases/' : repo);
    if (!official) {
      versions.textContent = 'View source ↗';
      note.textContent = 'Source build. Get updates from the MIT repository and rebuild locally.';
      return;
    }
    $('updateOptions').hidden = false;
    $('autoCheck').checked = autoCheck();
    $('autoCheck').onchange = e => {
      localStorage.autoCheck = String(e.target.checked);
      if (!e.target.checked) $('updateNotice')?.remove();
    };
    devicePanel(connected);
    if (connect && !connected) $('connectPurchase').click();
    note.textContent = updateTag ? 'TEMPU ' + updateTag + ' is available.' : 'Check for a newer signed build.';
    check.disabled = false;
    check.onclick = async () => {
      if (check.disabled || restarting) return;
      check.disabled = true;
      note.textContent = 'Checking for updates…';
      try {
        const tag = await fetchUpdate();
        if (!note.isConnected) return;
        note.textContent = tag ? 'TEMPU ' + tag + ' is available.' : 'You have the latest version.';
        if (!$('connectForm') && !restarting) {
          const paired = await bridge('macConnected');
          if (note.isConnected && !$('connectForm') && !restarting) devicePanel(paired);
        }
      } catch (error) { note.textContent = error.message || String(error); }
      finally { check.disabled = false; }
    };
    // Wait until the real click handler exists. The previous menu shortcut
    // clicked a disabled control before the official-build check returned.
    if (checkOnOpen) await check.onclick();
  } catch (error) { note.textContent = error.message || String(error); }
}

function canRestart() {
  return !dictation && !pending && !busy && !waiting && !crateRun &&
    !$('prompt').value.trim() && !$('close').disabled;
}
window.readyToRestart = async () => {
  if (!restarting || !$('modal').open || !$('installProgress') || !canRestart()) return false;
  await persist();
  return canRestart();
};
async function installUpdate(tag) {
  if (!tag || restarting) return;
  if (!canRestart()) {
    const reason = 'Finish your current work and clear or save the chat draft before updating.';
    if ($('releaseNote')?.isConnected && $('modal').open) $('releaseNote').textContent = reason;
    else toast(reason, 7000);
    return;
  }
  restarting = true;
  halt();
  modal('Updating TEMPU', '<p id="installProgress" role="status">Saving your session and verifying TEMPU ' +
    esc(tag) + ' before restarting…</p>', 'prefs customerForm');
  $('close').hidden = true;
  $('modal').oncancel = e => e.preventDefault();
  try {
    await persist();
    await customerRequest('installUpdate', {version:tag});
  } catch (error) {
    restarting = false;
    $('close').hidden = false;
    modal('Update paused', '<div class="customerForm"><p role="alert">' + esc(error.message || String(error)) +
      '</p><div class="footNav">' + btn('manualUpdate','Download from account ↗') +
      btn('retryUpdate','Updates','light') + '</div></div>', 'prefs');
    on('manualUpdate', () => bridge('citation', accountURL));
    on('retryUpdate', () => settingsView('updates', true));
  }
}

async function scheduledCheck() {
  if (!autoCheck() || restarting || window.checking || window.reviewBuild) return;
  try {
    if (!await bridge('officialBuild')) return;
    const tag = await fetchUpdate();
    if (!autoCheck() || restarting) return;
    if (!tag) { $('updateNotice')?.remove(); return; }
    if (Number(localStorage['later-' + tag]) > Date.now()) return;
    const connected = await bridge('macConnected');
    if (!autoCheck() || restarting || ($('modal').open && $('devicePanel'))) return;
    $('updateNotice')?.remove();
    const notice = document.createElement('div');
    notice.id = 'updateNotice';
    notice.setAttribute('role','status');
    notice.innerHTML = '<strong>TEMPU ' + esc(tag) + ' is ready</strong>' +
      btn('laterUpdate', 'Later') + btn('acceptUpdate', connected ? 'Install &amp; Restart' : 'Connect purchase', 'light');
    document.body.append(notice);
    on('laterUpdate', () => {
      localStorage['later-' + tag] = String(Date.now() + 24 * 3600000);
      notice.remove();
    });
    on('acceptUpdate', () => {
      if ($('modal').open) return;
      notice.remove();
      if (connected && canRestart()) installUpdate(tag);
      else settingsView('updates', true, !connected);
    });
  } catch { /* Transient errors belong in the manual check, never over a session. */ }
}
function startUpdateChecks() {
  if (window.checking || window.reviewBuild) return;
  scheduledCheck();
  setInterval(scheduledCheck, 6 * 3600000);
}

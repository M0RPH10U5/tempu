const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');

function studio(models) {
  const requests = [];
  const provider = { setAttribute(key, value) { this[key] = value; } };
  const nodes = { provider, modelReceipt: {} };
  const stored = { 'model.claude': 'opus', 'effort.claude.opus': 'high', activity: 'off' };
  const ctx = {
    provider: 'claude', paths: {}, status: { claude: true }, song: { title: 'Session' },
    localStorage: stored, activeMenu: null, repaintAgents() {}, crypto: require('node:crypto'),
    OfflineAudioContext: class {}, setInterval() {}, icon: () => '', esc: String,
    $: (id) => nodes[id],
    window: { webkit: { messageHandlers: { tempu: { async postMessage(request) {
      if (request.op === 'modelList') return {
        codex: [], claude: [{ id: 'default' }, { id: 'opus', efforts: ['high'] },
          { id: 'claude-opus-5-6', fixed: true, efforts: ['high'] }],
      };
      if (request.op === 'claudeModels') {
        if (!models) throw new Error('Old CLI');
        return models;
      }
      requests.push(request);
      return { text: 'music', actual: ctx.actual };
    } } } } },
  };
  runInNewContext(readFileSync('Web/audio.js','utf8') + '\n' +
    readFileSync('Web/activity.js','utf8') +
    '\nthis.call = bridge; this.historyLabel = shownModel; this.newSession = () => activitySession = crypto.randomUUID();', ctx);
  return { ctx, provider, stored, receipt: nodes.modelReceipt, requests };
}

test('Claude Auto follows discovery without rewriting the alias or past activity', async () => {
  const { ctx, provider, stored, requests, receipt } = studio([
    { id: 'opus', resolved: 'claude-opus-5-5', efforts: ['high', 'max'] },
    { id: 'fable', resolved: 'claude-fable-5-2', efforts: ['high'] },
  ]);
  await ctx.loadModels();
  assert.match(provider.innerHTML, /Opus 5\.5 · Auto/);
  assert.equal(ctx.modelInfo('claude', 'fable').name, 'Fable 5.2');
  assert.equal(ctx.historyLabel({ model: 'opus' }), 'Opus');
  assert.equal(ctx.historyLabel({ model: 'opus', actual: 'claude-opus-5' }), 'claude-opus-5');
  assert.equal(stored['model.claude'], 'opus');
  ctx.actual = 'claude-opus-5-6';
  assert.equal(await ctx.call('agent', 'test', { provider: 'claude' }), 'music');
  assert.equal(requests[0].model, 'opus');
  assert.equal(requests[0].effort, 'high');
  assert.equal(requests[0].recordActivity, false);
  assert.match(receipt.textContent, /Opus 5\.6/);
  assert.equal(receipt.title, ctx.actual);
  ctx.newSession();
  ctx.renderModel();
  assert.equal(receipt.hidden, true);
});

test('a missing catalog never implies a version and fixed IDs work for chat and research', async () => {
  const { ctx, provider, stored, requests, receipt } = studio();
  await ctx.loadModels();
  ctx.renderModel();
  assert.doesNotMatch(provider.innerHTML, /5\.6/);
  assert.match(provider.title, /Version unknown/);
  stored['model.claude'] = 'claude-opus-5-6';
  ctx.renderModel();
  assert.match(provider.innerHTML, /Opus 5\.6/);
  assert.match(provider.title, /Fixed/);
  ctx.actual = 'claude-opus-5-5';
  for (const op of ['agent', 'research']) {
    assert.equal(await ctx.call(op, 'test', { provider: 'claude' }), 'music');
    assert.equal(requests.at(-1).model, 'claude-opus-5-6');
    assert.equal(requests.at(-1).effort, '');
    assert.match(receipt.textContent, /Requested Opus 5\.6 · Reported Opus 5\.5/);
  }
  ctx.actual = 'claude-opus-5-6[1m]';
  await ctx.call('agent', 'test', { provider: 'claude' });
  assert.equal(receipt.textContent, 'Last Claude request · Opus 5.6');
  assert.equal(receipt.title, ctx.actual);
  ctx.actual = 'claude-haiku-5-5, claude-opus-5-6';
  await ctx.call('agent', 'test', { provider: 'claude' });
  assert.match(receipt.textContent, /Haiku 5\.5, Opus 5\.6/);
  ctx.actual = '';
  await ctx.call('agent', 'test', { provider: 'claude' });
  assert.match(receipt.textContent, /Version not reported/);
  ctx.provider = 'codex';
  ctx.renderModel();
  assert.equal(receipt.hidden, true);
  assert.equal(await ctx.call('agent', 'test', { provider: 'codex' }), 'music');
});

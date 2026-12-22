const { app, BrowserWindow, ipcMain, dialog, shell, session } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const root = path.resolve(__dirname, '..');
const page = path.join(root, 'Web', 'index.html');
const smoke = process.argv.includes('--smoke');
const support = smoke
  ? path.join(os.tmpdir(), 'tempu-smoke-' + randomUUID())
  : path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'TEMPU');
let win, linkSession = null, stemFolder = null;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const asset = (id) => {
  if (typeof id !== 'string' || !uuid.test(id)) throw Error('Invalid audio reference.');
  return path.join(support, id + '.wav');
};
const safeName = (s) => String(s || 'Mix').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/g, '').slice(0, 100) || 'Mix';
const readJson = async (file, fallback) => {
  try { return JSON.parse(await fs.readFile(file, 'utf8')); }
  catch (e) { if (e.code === 'ENOENT') return fallback; throw e; }
};
async function write(file, bytes) {
  const temp = file + '.' + randomUUID() + '.tmp';
  try { await fs.writeFile(temp, bytes); await fs.rename(temp, file); }
  finally { await fs.rm(temp, {force:true}).catch(() => {}); }
}
function decode(s, magic) {
  if (typeof s !== 'string') throw Error('Invalid data.');
  const b = Buffer.from(s, 'base64');
  if (magic && b.subarray(0, 4).toString() !== magic) throw Error('Invalid file format.');
  return b;
}
const {archive, unpack} = require('./projects.cjs').projectCodec({asset,write});
function processRun(exe, args, input = '', timeout = 180000) {
  return new Promise((resolve, reject) => {
    const p = spawn(exe, args, {windowsHide:true, stdio:['pipe','pipe','pipe']});
    const out = [], err = [];
    let size = 0;
    const timer = setTimeout(() => { p.kill(); reject(Error('Process timed out.')); }, timeout);
    p.stdout.on('data', b => { size += b.length; if (size > 16e6) { p.kill(); reject(Error('Process output too large.')); } else out.push(b); });
    p.stderr.on('data', b => { if (err.length < 100) err.push(b); });
    p.on('error', e => { clearTimeout(timer); reject(e); });
    p.on('close', code => {
      clearTimeout(timer);
      if (code === 0) resolve(Buffer.concat(out).toString('utf8'));
      else reject(Error('Process failed. Check the installed tool and its sign-in status.'));
    });
    p.stdin.on('error', () => {});
    p.stdin.end(input);
  });
}
async function findCli(name) {
  if (!['codex','claude','ollama'].includes(name)) return null;
  const dirs = (process.env.PATH || '').split(path.delimiter);
  for (const dir of dirs) for (const ext of ['.exe','.cmd']) {
    const file = path.join(dir.replace(/^"|"$/g, ''), name + ext);
    try { if ((await fs.stat(file)).isFile()) return file; } catch {}
  }
  return null;
}
async function cli(name, args, input, timeout) {
  const file = await findCli(name);
  if (!file) throw Error('Install ' + name + ' and refresh Agents.');
  if (file.endsWith('.cmd')) {
    // cmd.exe expands metacharacters even inside arguments. Accept only known safe CLI arguments.
    if (args.some(a => !/^[a-zA-Z0-9_ .:=,{}"\\/-]*$/.test(a))) throw Error('Unsupported CLI argument.');
    const escaped = args.map(a => '"' + a.replace(/"/g, '\\"') + '"').join(' ');
    return processRun(process.env.ComSpec || 'cmd.exe', ['/d','/s','/c', '""' + file + '" ' + escaped + '"'], input, timeout);
  }
  return processRun(file, args, input, timeout);
}
async function localRequest(route, body) {
  const res = await fetch('http://127.0.0.1:11434/api/' + route, {
    method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(body),
    signal:AbortSignal.timeout(route === 'chat' ? 300000 : 3000),
  });
  if (!res.ok) throw Error('Check Ollama and refresh Agents.');
  return res.json();
}
async function localReady() {
  try {
    const r = await localRequest('show', {model:'qwen3:8b'});
    return !r.remote_host && !r.remote_model && r.details?.family === 'qwen3' && r.details?.format === 'gguf';
  } catch { return false; }
}
async function importAudio(file) {
  const id = randomUUID();
  let ffmpeg = require('ffmpeg-static');
  if (app.isPackaged) ffmpeg = ffmpeg.replace('app.asar', 'app.asar.unpacked');
  await processRun(ffmpeg, ['-v','error','-nostdin','-i',file,'-t','900','-ar','44100','-ac','2','-c:a','pcm_s16le','-y',asset(id)]);
  return {name:path.parse(file).name, asset:id};
}
async function store(bytes, name = 'Vocal') {
  if (bytes.subarray(0,4).toString() !== 'RIFF') throw Error('Expected WAV audio.');
  const id = randomUUID();
  await write(asset(id), bytes);
  return {asset:id, name};
}
const separatorPython = path.join(support,'venv','Scripts','python.exe');
async function hasSeparator() {
  try { await fs.access(separatorPython); return true; } catch { return false; }
}
const linkDir = path.join(support, 'Studio Link');
let speech = null;
function stopSpeech() {
  if (!speech) return;
  const s = speech;
  speech = null;
  s.process.stdin.end('\n');
  setTimeout(() => { if (!s.closed) s.process.kill(); }, 5000).unref();
}
async function startSpeech(culture) {
  if (speech) throw Error('Finish the current dictation first.');
  if (culture && !/^[a-zA-Z]{2,3}(-[a-zA-Z]{2,4})?$/.test(culture)) throw Error('Invalid speech language.');
  const exe = path.join(process.env.SystemRoot || 'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
  const child = spawn(exe,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',
    path.join(__dirname,'dictation.ps1'),'-Culture',culture || ''],{windowsHide:true});
  const s = speech = {process:child,text:'',peak:0,closed:false,lines:''};
  return new Promise((resolve,reject) => {
    let ready = false;
    const timer = setTimeout(() => { child.kill(); reject(Error('Speech recognition did not start.')); }, 20000);
    child.stdout.on('data', b => {
      s.lines += b.toString('utf8');
      const lines = s.lines.split(/\r?\n/); s.lines = lines.pop();
      for (const line of lines) {
        if (line === 'READY') { ready = true; clearTimeout(timer); resolve({engine:'Windows Speech'}); }
        else if (line.startsWith('TEXT ')) s.text += (s.text ? ' ' : '') + Buffer.from(line.slice(5),'base64').toString('utf8');
        else if (line.startsWith('LEVEL ')) s.peak = Number(line.slice(6)) / 100;
      }
    });
    child.stderr.on('data', () => {});
    child.on('error', e => { clearTimeout(timer); if (speech === s) speech = null; reject(e); });
    child.on('close', () => {
      s.closed = true; clearTimeout(timer);
      if (speech === s && !ready) speech = null;
      if (!ready) reject(Error('Install a Windows desktop speech language pack to use local dictation.'));
    });
  });
}
async function clearLink() {
  for (const name of ['state.json','score.json','proposal.json','receipt.json','hum.wav','excerpt.wav'])
    await fs.rm(path.join(linkDir,name), {force:true});
}
async function handle(d) {
  const {op, value = ''} = d;
  const sessionId = d.session;
  const fileDialog = async (options) => dialog.showOpenDialog(win, options);
  const saveDialog = async (ext, name) => dialog.showSaveDialog(win, {
    defaultPath:safeName(name) + '.' + ext, filters:[{name:ext.toUpperCase(), extensions:[ext]}],
  });
  switch (op) {
    case 'smokeAudio': {
      if (!smoke) throw Error('Test operation unavailable.');
      const source = path.join(support,'test.wav');
      await fs.writeFile(source,decode(value,'RIFF'));
      const ref = await importAudio(source);
      const project = path.join(support,'test.tempu');
      await fs.writeFile(project,await archive(JSON.stringify({tracks:[ref],references:[ref]})));
      const restored = JSON.parse(await unpack(project));
      if (restored.tracks[0].asset !== restored.references[0].asset) throw Error('Project audio mismatch.');
      const bytes = await fs.readFile(asset(restored.tracks[0].asset));
      if (bytes.subarray(0,4).toString() !== 'RIFF') throw Error('Audio conversion failed.');
      return true;
    }
    case 'speechStart': return startSpeech(d.locale);
    case 'speechPoll':
      if (!speech || speech.closed) throw Error('Speech recognition stopped.');
      return {text:speech.text,peak:speech.peak};
    case 'speechStop': {
      if (!speech) return {text:''};
      const s = speech;
      stopSpeech();
      if (!s.closed) await new Promise(resolve => {
        s.process.once('close',resolve);
        setTimeout(resolve,5000).unref();
      });
      return {text:s.text};
    }
    case 'restore': return fs.readFile(path.join(support,'Session.json'),'utf8').catch(e => { if (e.code === 'ENOENT') return ''; throw e; });
    case 'previous': return fs.readFile(path.join(support,'SessionPrevious.json'),'utf8').catch(e => { if (e.code === 'ENOENT') return ''; throw e; });
    case 'autosave':
      if (typeof d.previous === 'string') await write(path.join(support,'SessionPrevious.json'), d.previous);
      await write(path.join(support,'Session.json'), value); return true;
    case 'save': {
      const r = await saveDialog('tempu', d.name);
      if (r.canceled) return false;
      await write(r.filePath, await archive(value)); return true;
    }
    case 'open': {
      const r = await fileDialog({properties:['openFile'], filters:[{name:'TEMPU projects', extensions:['tempu','relay']}]});
      return r.canceled ? false : unpack(r.filePaths[0]);
    }
    case 'import': case 'references': {
      const r = await fileDialog({properties:op === 'references' ? ['openFile','multiSelections'] : ['openFile'],
        filters:[{name:'Audio', extensions:['wav','mp3','flac','m4a','aac','ogg','aiff','aif','wma','opus']}]});
      if (r.canceled) return false;
      if (r.filePaths.length > 4) throw Error('Choose up to four references.');
      const refs = [];
      for (const f of r.filePaths) refs.push(await importAudio(f));
      return op === 'references' ? refs : refs[0];
    }
    case 'export': case 'midi': case 'masterWav': {
      const ext = op === 'midi' ? 'mid' : 'wav', r = await saveDialog(ext, d.name);
      if (r.canceled) return false;
      const bytes = op === 'masterWav' ? await fs.readFile(asset(value) + '.master') : decode(value, op === 'midi' ? 'MThd' : 'RIFF');
      await write(r.filePath, bytes); return true;
    }
    case 'stemFolder': {
      const r = await fileDialog({properties:['openDirectory','createDirectory']});
      if (r.canceled) return false;
      const token = randomUUID(), dir = path.join(r.filePaths[0], safeName(value) + ' Stems ' + token.slice(0,5));
      await fs.mkdir(dir); stemFolder = {token, dir}; return token;
    }
    case 'stemFile':
      if (!stemFolder || d.token !== stemFolder.token) throw Error('Choose a stem destination first.');
      await fs.writeFile(path.join(stemFolder.dir,safeName(d.name)+'.wav'), decode(value,'RIFF'), {flag:'wx'}); return true;
    case 'read': return (await fs.readFile(asset(value))).toString('base64');
    case 'storeTake': {
      const r = await store(decode(value,'RIFF'));
      await write(path.join(support,'LastTake.txt'), r.asset); return r;
    }
    case 'lastTake': return {name:'Recovered vocal', asset:await fs.readFile(path.join(support,'LastTake.txt'),'utf8')};
    case 'crate': return readJson(path.join(support,'Crate.json'), []);
    case 'crateUpdate': {
      const record = d.record; await fs.access(asset(record?.asset));
      const file = path.join(support,'Crate.json'), rows = await readJson(file, []);
      const i = rows.findIndex(r => r.asset === record.asset);
      if (i < 0) rows.unshift(record); else rows[i] = record;
      await write(file, JSON.stringify(rows)); return true;
    }
    case 'localRecord': {
      const r = await store(decode(value,'RIFF'), String(d.info?.name || 'Untitled').slice(0,80));
      r.info = d.info || {};
      await handle({op:'crateUpdate',record:r}); return r;
    }
    case 'status': {
      const local = await localReady();
      return {local, localAuth:local, codex:!!await findCli('codex'), claude:!!await findCli('claude'),
        listener:false, musicModels:false, split:await hasSeparator()};
    }
    case 'split': {
      if (!await hasSeparator()) throw Error('Set up the optional stem separator first.');
      const dir = await fs.mkdtemp(path.join(os.tmpdir(),'tempu-stems-'));
      try {
        await processRun(separatorPython,[path.join(root,'separate.py'),asset(value),dir],'',1200000);
        const refs = [];
        for (const name of ['Drums','Bass','Other','Vocals']) {
          const r = await importAudio(path.join(dir,name + '.wav')); r.name = name; refs.push(r);
        }
        return refs;
      } finally { await fs.rm(dir,{recursive:true,force:true}); }
    }
    case 'auth':
      if (!['codex','claude'].includes(value)) throw Error('Unknown agent.');
      await cli(value, value === 'codex' ? ['login','status'] : ['auth','status'], '', 15000); return true;
    case 'agent': case 'research': {
      const provider = d.provider, model = d.model || (provider === 'local' ? 'qwen3:8b' : 'default');
      const effort = d.effort || '';
      if (!/^[a-zA-Z0-9_.:[\]-]{1,100}$/.test(model) || !/^(|low|medium|high|xhigh|max)$/.test(effort)) throw Error('Invalid agent settings.');
      if (provider === 'local') {
        if (op === 'research' || !await localReady()) throw Error('Local AI is unavailable for this request.');
        const r = await localRequest('chat', {model:'qwen3:8b', stream:false, think:false, format:'json',
          options:{num_ctx:16384,num_predict:4096,temperature:0.25},
          messages:[{role:'system',content:'You are a music producer. Return only JSON.'},{role:'user',content:value}]});
        if (!r.done || !r.message?.content) throw Error('Incomplete local response.');
        return {text:r.message.content,actual:''};
      }
      if (!['codex','claude'].includes(provider)) throw Error('Unknown agent.');
      const research = op === 'research';
      const args = provider === 'codex'
        ? ['exec','--json','--ignore-user-config','--ignore-rules','--ephemeral','--skip-git-repo-check','--sandbox','read-only','--disable','shell_tool','--disable','multi_agent','-c', 'web_search=' + (research ? '"live"' : '"disabled"')]
        : ['-p','--tools',research ? 'WebSearch' : '', '--strict-mcp-config','--mcp-config','{"mcpServers":{}}','--no-session-persistence','--disable-slash-commands','--output-format',research ? 'stream-json' : 'json'];
      if (model !== 'default') args.push('--model',model);
      if (effort) args.push(...(provider === 'codex' ? ['-c','model_reasoning_effort="' + effort + '"'] : ['--effort',effort]));
      if (provider === 'codex') args.push('-');
      else if (research) args.push('--allowedTools','WebSearch','--verbose');
      const raw = await cli(provider,args,value,research ? 240000 : 180000);
      let events;
      try { events = [JSON.parse(raw)]; } catch { events = raw.split(/\r?\n/).flatMap(s => { try { return [JSON.parse(s)]; } catch { return []; } }); }
      if (provider === 'codex') {
        const items = events.map(e => e.item).filter(Boolean);
        if (research && !items.some(i => i.type === 'web_search')) throw Error('No web search confirmed.');
        const msg = items.findLast(i => i.type === 'agent_message');
        if (typeof msg?.text !== 'string') throw Error('No final agent message.');
        return {text:msg.text,actual:''};
      }
      if (research) {
        const content = events.flatMap(e => e.message?.content || []);
        const ids = new Set(content.filter(c => c.name === 'WebSearch').map(c => c.id));
        if (!content.some(c => ids.has(c.tool_use_id) && !c.is_error)) throw Error('No web search confirmed.');
      }
      const result = events.findLast(e => e.type === 'result');
      if (!result || result.is_error) throw Error('Claude could not complete the request.');
      return {text:result.result,actual:Object.keys(result.modelUsage || {}).join(', ')};
    }
    case 'modelList': {
      let cache;
      try { cache = await readJson(path.join(os.homedir(),'.codex','models_cache.json'), {}); } catch { cache = {}; }
      const codex = (cache.models || []).filter(m => m.visibility === 'list' && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,95}$/.test(m.slug))
        .map(m => ({id:m.slug,efforts:(m.supported_reasoning_levels || []).map(e => e.effort)
          .filter(e => ['low','medium','high','xhigh','max'].includes(e))}));
      if (!codex.length) codex.push({id:'gpt-6.3-astra',efforts:[]});
      return {codex,claude:['default','opus','sonnet','haiku'].map(id => ({id,efforts:[]}))};
    }
    case 'claudeModels': return [{id:'default',efforts:[]}];
    case 'agentHistory': return readJson(path.join(support,'AgentHistory.json'), []);
    case 'clearAgentHistory': await write(path.join(support,'AgentHistory.json'),'[]'); return true;
    case 'loops': return [];
    case 'loopInfo': return [];
    case 'tasteRead': return JSON.stringify(await readJson(path.join(support,'Taste.json'), []));
    case 'tasteVote': case 'tasteReset': {
      const file = path.join(support,'Taste.json');
      const rows = op === 'tasteReset' ? [] : await readJson(file, []);
      if (op === 'tasteVote') {
        const v = JSON.parse(value);
        if (typeof v.kept !== 'boolean' || !Array.isArray(v.traits) || v.traits.length > 64 ||
            !v.traits.every(t => typeof t === 'string' && /^[A-Za-z0-9 +.-]{1,48}$/.test(t)) ||
            v.vector && (!Array.isArray(v.vector) || v.vector.length !== 768 || !v.vector.every(n => Number.isFinite(n) && Math.abs(n) <= 1)))
          throw Error('Invalid taste data.');
        rows.push(v);
      }
      const saved = rows.slice(-120); await write(file,JSON.stringify(saved)); return JSON.stringify(saved);
    }
    case 'officialBuild': case 'macConnected': return false;
    case 'version': return '0.3.0-windows-dev';
    case 'lyriaStatus': return {configured:false, usage:{count:0,limit:0}};
    case 'release': return '';
    case 'citation': {
      const url = new URL(value);
      if (url.protocol !== 'https:' || url.username || url.password) throw Error('Invalid link.');
      await shell.openExternal(url.href); return true;
    }
    case 'login': {
      if (!['codex','claude'].includes(value)) throw Error('Unknown agent.');
      const file = await findCli(value);
      if (!file) throw Error('Install the CLI first.');
      // The command is fixed and selected from the allowlist above.
      const cmd = value === 'codex' ? 'codex login' : 'claude auth login';
      const terminal = spawn(process.env.ComSpec || 'cmd.exe',['/d','/k',cmd],{detached:true,stdio:'ignore',windowsHide:false});
      terminal.unref();
      return true;
    }
    case 'linkStart':
      await fs.mkdir(linkDir,{recursive:true}); await clearLink(); linkSession = randomUUID(); return linkSession;
    case 'linkStop': case 'linkTick': case 'linkAudio': case 'linkLayer': case 'linkClear': case 'linkReceipt':
      if (!linkSession || sessionId !== linkSession) throw Error('Studio Link is disconnected.');
      if (op === 'linkStop') { linkSession = null; await clearLink(); return true; }
      if (op === 'linkClear') {
        for (const n of ['hum.wav','excerpt.wav']) await fs.rm(path.join(linkDir,n),{force:true});
      }
      if (op === 'linkAudio') await write(path.join(linkDir,d.hum ? 'hum.wav' : 'excerpt.wav'), decode(value,'RIFF'));
      if (op === 'linkLayer') return store(decode(value,'RIFF'),'Studio Link');
      if (op === 'linkReceipt') await write(path.join(linkDir,'receipt.json'),value);
      if (op === 'linkTick') {
        if (d.score) await write(path.join(linkDir,'score.json'),d.score);
        if (value) await write(path.join(linkDir,'state.json'),value);
        if (d.ready) {
          const p = path.join(linkDir,'proposal.json');
          try {
            const stat = await fs.lstat(p);
            if (!stat.isFile() || stat.size > 8000000) { await fs.rm(p); return 'invalid proposal'; }
            const text = await fs.readFile(p,'utf8'); await fs.rm(p); return text;
          } catch (e) { if (e.code !== 'ENOENT') throw e; }
        }
        return '';
      }
      return true;
    default: throw Error('This feature is unavailable in the Windows development build.');
  }
}
let logQueue = Promise.resolve();
async function recordedRequest(d) {
  if (!['agent','research'].includes(d.op)) return handle(d);
  const start = Date.now();
  let ok = false;
  try { const result = await handle(d); ok = true; return result; }
  finally {
    if (d.recordActivity !== false) {
      const row = {provider:d.provider,model:d.model || 'default',effort:d.effort || '',
        start,seconds:(Date.now()-start)/1000,session:d.session || randomUUID(),
        title:String(d.project || 'Untitled session').slice(0,120),
        kind:d.op === 'research' ? 'Research' : d.kind || 'Studio chat',ok};
      logQueue = logQueue.then(async () => {
        const file = path.join(support,'AgentHistory.json');
        const rows = await readJson(file, []); rows.push(row);
        await write(file,JSON.stringify(rows.slice(-5000)));
      }).catch(() => {});
      await logQueue;
    }
  }
}
app.whenReady().then(async () => {
  await fs.mkdir(support,{recursive:true});
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    const trusted = contents === win?.webContents && contents.getURL() === pathToFileURL(page).href;
    callback(trusted && (permission === 'media' && (!details.mediaTypes || details.mediaTypes.every(t => t === 'audio')) || permission === 'midi'));
  });
  ipcMain.handle('tempu:request', (event, d) => {
    if (event.sender !== win?.webContents || event.senderFrame !== event.sender.mainFrame ||
        event.senderFrame.url !== pathToFileURL(page).href || !d || typeof d.op !== 'string') throw Error('Invalid request.');
    return recordedRequest(d);
  });
  win = new BrowserWindow({width:1440,height:900,minWidth:980,minHeight:630,backgroundColor:'#0e0f12',
    webPreferences:{preload:path.join(__dirname,'preload.cjs'), contextIsolation:true, nodeIntegration:false, sandbox:true}});
  win.webContents.setWindowOpenHandler(() => ({action:'deny'}));
  win.webContents.on('will-navigate', e => e.preventDefault());
  if (process.argv.includes('--smoke')) {
    win.webContents.once('did-finish-load', async () => {
      try {
        const result = await win.webContents.executeJavaScript(`
          (async () => {
            for (let i=0; i<200 && (typeof buffers === 'undefined' || !buffers.length); i++)
              await new Promise(r => setTimeout(r,100));
            if (!window.tempuWindows || !buffers.length) throw Error('Editor failed to initialize');
            const b = await render(song, buffers);
            if (!b.length || !b.getChannelData(0).some(x => Math.abs(x) > .0001))
              throw Error('Silent render');
            const short = ctx.createBuffer(1,4410,44100);
            short.copyToChannel(b.getChannelData(0).subarray(0,4410),0);
            await window.tempuHost.request({op:'smokeAudio',value:encode(wav(short))});
            return {title:document.title, tracks:song.tracks.length, frames:b.length};
          })()
        `);
        console.log('PASS Windows smoke', JSON.stringify(result));
        await fs.rm(support,{recursive:true,force:true});
        app.exit(0);
      } catch (e) {
        console.error('FAIL Windows smoke', e);
        await fs.rm(support,{recursive:true,force:true}).catch(() => {});
        app.exit(1);
      }
    });
    setTimeout(() => { console.error('FAIL Windows smoke timed out'); app.exit(1); }, 60000).unref();
  }
  win.loadFile(page);
});
app.on('before-quit', () => {
  stopSpeech();
  if (linkSession) { linkSession = null; clearLink().catch(() => {}); }
});
app.on('window-all-closed', () => app.quit());

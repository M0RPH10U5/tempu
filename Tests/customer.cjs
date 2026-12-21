const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runInNewContext } = require('node:vm');
const { readFileSync } = require('node:fs');

function editor({ official = true, connected = true, tag = 'v0.4.0' } = {}) {
  const calls = [], nodes = {};
  function node() {
    return { set innerHTML(value) { this.content=value; html(value) }, get innerHTML(){return this.content}, value: '', disabled: false, isConnected: true, setAttribute() {}, focus() {},
      remove() { delete nodes[this.id]; } };
  }
  const $ = id => nodes[id] || null;
  function html(s) {
    for (const [,id] of s.matchAll(/id="([a-zA-Z]+)"/g)) nodes[id] = node();
  }
  const ctx = {
    $, window:{}, localStorage:{}, dictation:false, pending:false, busy:false, waiting:false,
    crateRun:false, halt(){}, persist:async()=>calls.push(['saved']), toast(){},
    document:{createElement:node,body:{append(el){nodes[el.id]=el; html(el.innerHTML)}}},
    on:(id,fn)=>$(id).onclick=fn, esc:String, btn:(id,text)=>'<button id="'+id+'">'+text+'</button>',
    modal:(_,s)=>{html(s); $('modal').open=true;},
    bridge:async(op,_,data)=>{
      calls.push([op,data?.payload]);
      return {version:'0.3.0', officialBuild:official, macConnected:connected, release:tag, feedback:true}[op];
    }
  };
  runInNewContext(readFileSync('Web/customer.js','utf8'),ctx);
  for (const id of ['close','modal','prompt']) nodes[id]=node();
  html(ctx.updatesPanel());
  return {ctx,calls,$,ops:()=>calls.map(c=>c[0])};
}

test('menu waits for edition and checks once, while source builds never poll', async () => {
  const signed=editor({connected:false});
  await signed.ctx.bindUpdates(true);
  assert.match(signed.$('releaseNote').textContent,/v0.4.0/);
  assert.equal(signed.ops().filter(x=>x==='release').length,1);
  assert.match(signed.$('devicePanel').innerHTML,/Connect purchase/);
  const source=editor({official:false});
  await source.ctx.bindUpdates(true);
  await source.ctx.scheduledCheck();
  assert(!source.ops().includes('release'));
  assert.match(source.$('releaseNote').textContent,/Source build/);
});

test('update checks notify without installing, can be disabled, snoozed and are silent if current',async()=>{
  const {ctx,ops,$}=editor();
  ctx.localStorage.autoCheck='false';
  await ctx.scheduledCheck();
  assert.deepEqual(ops(),[]);
  ctx.localStorage.autoCheck='true';
  await ctx.scheduledCheck();
  assert.match($('updateNotice').innerHTML,/Install &amp; Restart/);
  $('laterUpdate').onclick();
  await ctx.scheduledCheck();
  assert.equal($('updateNotice'),null);
  assert(!ops().includes('installUpdate'));
  const current=editor({tag:'current'});
  await current.ctx.scheduledCheck();
  assert.equal(current.$('updateNotice'),null);
});

test('one click saves before requesting only the displayed release and saves again before restart', async()=>{
  const {ctx,calls,$,ops}=editor();
  await ctx.scheduledCheck();
  $('acceptUpdate').onclick();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(ops().slice(-2),['saved','installUpdate']);
  assert.equal(calls.at(-1)[1].version,'v0.4.0');
  assert.equal(await ctx.window.readyToRestart(),true);
  assert.equal(ops().at(-1),'saved');
  ctx.busy=true;
  assert.equal(await ctx.window.readyToRestart(),false);
});
test('in-progress work, unsent prompts and save failures block installation',async()=>{
  for(const flag of ['busy','waiting','pending','dictation','crateRun','draft','save']){
    const {ctx,ops,$}=editor();
    if(flag==='draft') $('prompt').value='Keep this';
    else if(flag==='save') ctx.persist=async()=>{throw Error('Save failed')};
    else ctx[flag]=true;
    await ctx.installUpdate('v0.4.0');
    assert(!ops().includes('installUpdate'),flag);
    assert(!$('close').hidden);
  }
});
test('private feedback includes only explicit fields and no project or version by default',async()=>{
  const {ctx,calls,$}=editor();
  ctx.feedbackView();
  $('feedbackMessage').value='  Make this easier  ';
  $('feedbackKind').value='idea';
  await $('feedbackForm').onsubmit({preventDefault(){}});
  assert.deepEqual(JSON.parse(JSON.stringify(calls)),[['feedback',{kind:'idea',message:'Make this easier',email:'',includeVersion:'no'}]]);
});

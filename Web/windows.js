// The Windows host uses browser audio and MIDI permissions. The Mac host keeps
// its existing native bridge.
if (window.tempuWindows) {
  document.addEventListener('keydown', e => {
    if (!e.ctrlKey || e.altKey || e.isComposing) return;
    const key = e.key.toLowerCase();
    if (e.target.matches('textarea,input,select,[contenteditable=true]')) return;
    if (document.querySelector('dialog[open]')) return;
    const commands = e.shiftKey
      ? {z:() => historyStep(true), d:() => dictate()}
      : {n:() => fresh(), o:() => openSong(), s:() => saveSong(),
         i:() => addAudio(), e:() => exportStudio(), z:() => historyStep(false),
         j:() => toggleChat(), r:() => voicePanel(false), ',':() => settingsView(),
         u:() => activityView()};
    if (commands[key]) {
      e.preventDefault(); e.stopImmediatePropagation();
      if (!e.repeat) commands[key]();
    }
  }, true);
  let input = null, midiAccess = null;
  let dictating = false;
  const closeInput = async () => {
    if (!input) return;
    const i = input;
    input = null;
    i.stream.getTracks().forEach(t => t.stop());
    i.processor.disconnect();
    await i.context.close();
  };
  async function openInput(settings) {
    if (input) throw Error('Finish the current microphone session first.');
    const stream = await navigator.mediaDevices.getUserMedia({audio:{
      echoCancellation:false, noiseSuppression:false, autoGainControl:false
    }});
    let context;
    try {
      context = new AudioContext();
      await context.resume();
      const source = context.createMediaStreamSource(stream);
      const processor = context.createScriptProcessor(2048, 1, 1);
      const monitor = context.createGain();
      const compressor = context.createDynamicsCompressor();
      monitor.gain.value = settings.monitor ? Math.min(.85, settings.volume ?? .35) : 0;
      source.connect(processor);
      source.connect(compressor);
      compressor.connect(monitor).connect(context.destination);
      const silent = context.createGain();
      silent.gain.value = 0;
      processor.connect(silent).connect(context.destination);
      const i = input = {stream, context, processor, monitor, chunks:[], peak:0, frames:0,
        armed:false, start:0, limit:0, clipped:false, note:null, target:null,
        settings, history:new Float32Array(8192), blocks:0};
      processor.onaudioprocess = e => {
        const a = e.inputBuffer.getChannelData(0);
        i.history.copyWithin(0,a.length);
        i.history.set(a,i.history.length-a.length);
        if (++i.blocks % 3 === 0) {
          i.note = pitchAt(i.history,0,context.sampleRate);
          if (i.note !== null) {
            let best = Infinity;
            for (let n=i.note-6; n<=i.note+6; n++)
              if (((i.settings.mask || 4095) & (1 << ((n+120)%12))) && Math.abs(n-i.note) < best) {
                best = Math.abs(n-i.note); i.target = n;
              }
          } else i.target = null;
        }
        let peak = 0;
        for (const x of a) peak = Math.max(peak, Math.abs(x));
        i.peak = peak;
        i.clipped ||= peak >= .999;
        if (i.armed && context.currentTime >= i.start && i.frames < i.limit) {
          const n = Math.min(a.length, i.limit - i.frames);
          i.chunks.push(a.slice(0,n)); i.frames += n;
        }
      };
      return {input:stream.getAudioTracks()[0].label || 'Windows input',
        rate:context.sampleRate, latency:Math.round((context.baseLatency || .02)*1000)};
    } catch (e) {
      stream.getTracks().forEach(t => t.stop());
      if (context) await context.close();
      throw e;
    }
  }
  async function finishInput() {
    const i = input;
    if (!i || !i.armed || i.frames < i.context.sampleRate * .1) {
      await closeInput();
      throw Error('Stopped before a take was captured.');
    }
    const buffer = i.context.createBuffer(1, i.frames, i.context.sampleRate);
    let offset = 0;
    for (const c of i.chunks) { buffer.copyToChannel(c,0,offset); offset += c.length; }
    const data = encode(wav(buffer, 16));
    await closeInput();
    const ref = await window.tempuHost.request({op:'storeTake',value:data});
    return {...ref, clipped:i.clipped};
  }
  function midiEvents(port, event) {
    const [status, a, b] = event.data;
    const kind = status >> 4, channel = status & 15;
    if ([8,9].includes(kind) || kind === 11 && [64,120,123].includes(a))
      window.performanceInput?.('events', [[port.id,kind,channel,a,b]]);
  }
  function updateMidi() {
    const ports = [...midiAccess.inputs.values()].filter(p => p.state === 'connected');
    for (const p of ports) p.onmidimessage = e => midiEvents(p,e);
    window.performanceInput?.('devices',ports.map(p => p.name || 'MIDI input'));
    return ports.map(p => p.name || 'MIDI input');
  }
  async function vocalRender(id, settings) {
    // Windows provides a basic offline effects chain. Pitch correction is not
    // available in this host yet.
    const raw = await window.tempuHost.request({op:'read',value:id});
    let source = await ctx.decodeAudioData(bytes(raw).buffer);
    if (settings.amount || settings.shift) {
      const channels = Array.from({length:source.numberOfChannels}, (_, i) => source.getChannelData(i));
      const shifted = windowsPitch(channels,source.sampleRate,settings);
      const pitched = ctx.createBuffer(source.numberOfChannels,source.length,source.sampleRate);
      shifted.forEach((c,i) => pitched.copyToChannel(c,i));
      source = pitched;
    }
    const offline = new OfflineAudioContext(source.numberOfChannels, source.length, source.sampleRate);
    const src = offline.createBufferSource(); src.buffer = source;
    const comp = offline.createDynamicsCompressor();
    comp.threshold.value = -12 - 24 * (settings.squeeze || 0);
    comp.ratio.value = 1 + 7 * (settings.squeeze || 0);
    const air = offline.createBiquadFilter(); air.type = 'highshelf';
    air.frequency.value = 6500; air.gain.value = 8 * (settings.air || 0) - 6 * (settings.deess || 0);
    const wet = offline.createGain(), dry = offline.createGain();
    wet.gain.value = settings.blend ?? 1; dry.gain.value = 1 - wet.gain.value;
    src.connect(dry).connect(offline.destination);
    src.connect(comp).connect(air).connect(wet).connect(offline.destination);
    if (settings.space) {
      const delay = offline.createDelay(), gain = offline.createGain();
      delay.delayTime.value = .08; gain.gain.value = .35 * settings.space;
      air.connect(delay).connect(gain).connect(offline.destination);
    }
    src.start();
    return encode(wav(await offline.startRendering(),24));
  }
  window.tempuBrowserRequest = async d => {
    const settings = d;
    switch (d.op) {
      case 'micBegin': return openInput(settings);
      case 'micSettings':
        if (!input) throw Error('Microphone disconnected.');
        input.settings = settings;
        input.monitor.gain.value = settings.monitor ? Math.min(.85, settings.volume ?? .35) : 0;
        return true;
      case 'micArm': {
        if (!input || input.armed) throw Error('Reconnect the microphone first.');
        const lead = Math.min(8,Math.max(0,d.count || 0)) * 60 / Math.max(40,d.bpm || 120);
        input.start = input.context.currentTime + lead;
        input.limit = Math.round(Math.min(300,Math.max(.25,d.limit || 300)) * input.context.sampleRate);
        input.armed = true;
        if (d.click) {
          const c = input.context, beat = 60 / Math.max(40,d.bpm || 120);
          const first = input.start - lead;
          for (let t=first, n=0; t<input.start + input.limit/c.sampleRate; t+=beat, n++) {
            const osc = c.createOscillator(), g = c.createGain();
            osc.frequency.value = n%4 ? 850 : 1250;
            g.gain.setValueAtTime(.08,t); g.gain.exponentialRampToValueAtTime(.0001,t+.035);
            osc.connect(g).connect(c.destination); osc.start(t); osc.stop(t+.04);
          }
        }
        return {lead};
      }
      case 'micMeter':
        if (dictating) return window.tempuHost.request({op:'speechPoll'});
        if (!input) throw Error('Microphone disconnected.');
        return {peak:input.peak,clipped:input.clipped,note:input.note,target:input.target,
          time:input.context.currentTime - input.start,
          full:input.armed && input.frames >= input.limit,
          interrupted:input.stream.getTracks().some(t => t.readyState === 'ended')};
      case 'micEnd':
        if (dictating) {
          dictating = false;
          return window.tempuHost.request({op:'speechStop'});
        }
        return finishInput();
      case 'micCancel':
        if (dictating) { dictating = false; await window.tempuHost.request({op:'speechStop'}); }
        await closeInput(); return true;
      case 'micDictate': {
        const r = await window.tempuHost.request({op:'speechStart',locale:d.locale});
        dictating = true; return r;
      }
      case 'midiOpen':
        if (!navigator.requestMIDIAccess) throw Error('Web MIDI is unavailable.');
        midiAccess = await navigator.requestMIDIAccess({sysex:false});
        midiAccess.onstatechange = updateMidi;
        return updateMidi();
      case 'midiClose':
        if (midiAccess) {
          midiAccess.onstatechange = null;
          for (const p of midiAccess.inputs.values()) p.onmidimessage = null;
          midiAccess = null;
        }
        return true;
      case 'vocalRender': return vocalRender(d.value, d);
      default: return window.tempuHost.request(d);
    }
  };
}

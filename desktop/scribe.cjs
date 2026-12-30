// Turns the sound of a meeting into text. Runs only while a meeting is on, in its own process, so its memory is free
// again afterwards. The model knows 25 European languages, such as English and German. Sound is never written to disk.
const fs = require('node:fs'), path = require('node:path'), RATE = 16000, WINDOW = 512;
class Scribe {
  constructor({ models, libs, send, now = Date.now }) { this.now = now; this.t0 = null;
    this.lib = require(libs ? path.join(libs, 'sherpa-onnx-node') : 'sherpa-onnx-node'); this.send = send; const m = (...p) => path.join(models, ...p), a = (f) => m('sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8', f);
    this.asr = new this.lib.OfflineRecognizer({ featConfig: { sampleRate: RATE, featureDim: 80 }, modelConfig: { transducer: { encoder: a('encoder.int8.onnx'), decoder: a('decoder.int8.onnx'), joiner: a('joiner.int8.onnx') }, tokens: a('tokens.txt'), numThreads: 2, provider: fs.existsSync(path.join(models, 'less-memory.config')) ? `cpu:${path.join(models, 'less-memory.config')}` : 'cpu', modelType: 'nemo_transducer', debug: 0 } });
    this.side = {}; for (const who of ['me', 'them']) this.side[who] = { vad: new this.lib.Vad({ sileroVad: { model: m('silero_vad.onnx'), threshold: 0.5, minSpeechDuration: 0.25, minSilenceDuration: 0.7, windowSize: WINDOW, maxSpeechDuration: 24 }, sampleRate: RATE, numThreads: 1, provider: 'cpu', debug: 0 }, 60), rest: new Float32Array(0), got: 0 };
    this.line = []; this.busy = false;
  }
  audio(who, pcm) {
    const s = this.side[who]; if (!s) return; this.t0 ??= this.now(); s.got += pcm.length; const all = new Float32Array(s.rest.length + pcm.length); all.set(s.rest); all.set(pcm, s.rest.length); let i = 0; for (; i + WINDOW <= all.length; i += WINDOW) s.vad.acceptWaveform(all.slice(i, i + WINDOW)); s.rest = all.slice(i); this.take(who);
  }
  take(who) { const { vad, got } = this.side[who], late = Math.max(0, (this.now() - this.t0) / 1000 - got / RATE); // Both sides on one clock, also if one had a gap.
    while (!vad.isEmpty()) { const g = vad.front(false); vad.pop(); this.line.push({ who, at: g.start / RATE + late, len: g.samples.length / RATE, pcm: Float32Array.from(g.samples) }); } this.work(); }
  async work() {
    if (this.busy) return; this.busy = true;
    try { while (this.line.length) { const j = this.line.shift(), st = this.asr.createStream(); st.acceptWaveform({ samples: j.pcm, sampleRate: RATE }); const r = await this.asr.decodeAsync(st), text = String(r.text || '').trim(); if (text && !/^(uh|um|mm+|hmm+|mhm|ah|oh)[.,!?]*$/i.test(text)) this.send({ t: 'line', line: { who: j.who, at: +j.at.toFixed(1), len: +j.len.toFixed(1), text } }); } } finally { this.busy = false; }
  }
  async end() { for (const who of ['me', 'them']) { this.side[who].vad.flush(); this.take(who); } while (this.busy || this.line.length) await new Promise((ok) => setTimeout(ok, 50)); this.send({ t: 'end' }); }
}
module.exports = { Scribe };
if (process.parentPort) {
  let s = null; const early = [], send = (m) => process.parentPort.postMessage(m), hear = (m) => { if (!s) { if (early.length < 4000) early.push(m); } else s.audio(m.who, m.pcm); };
  process.parentPort.on('message', ({ data, ports }) => {
    if (ports?.length) { ports[0].on('message', (e) => hear(e.data)); ports[0].start(); }
    if (data.t === 'load') try { const x = new Scribe({ ...data, send }); s = x; for (const m of early.splice(0)) hear(m); send({ t: 'ready' }); } catch (e) { send({ t: 'error', text: e.message }); }
    if (data.t === 'end') if (s) s.end().catch((e) => { send({ t: 'error', text: e.message }); send({ t: 'end' }); }); else send({ t: 'end' });
  });
}

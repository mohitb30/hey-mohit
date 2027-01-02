// The speech engine. Runs in its own process so the app never stutters.
// Everything here works offline: voice detection, speech to text, text to speech, voice ID.
const fs = require('node:fs'), path = require('node:path'), { pathToFileURL } = require('node:url');
const { VoiceId, voiced, CALL, LONG, FOLLOW, STRICT, YESLINE, SHORT, FIRST } = require('./voiceid.cjs');
const RATE = 16000, WINDOW = 512;
// Said to stop it. That works for everybody, also when it otherwise answers only to you.
const HALT = /\b(stop|quiet|shut up|enough|wait|hold on|cancel|go away|pause)\b/i;
// Scores of the wake network. Above CALLED twice in a row it is the wake phrase. Above MAYBE the text decides.
// The words must look like the name too: closely for a score near CALLED, a little when the network is SURE.
const CALLED = 0.5, SURE = 0.9, MAYBE = 0.2, CLOSE = 2.5, ROUGH = 3.5;
// The app's American voices: name to speaker number in the Kokoro model.
const SPEAKERS = { heart: 3, bella: 2, sarah: 9, nova: 7, michael: 16, fenrir: 14, puck: 18 };
// The same names in the quick voice (Supertonic). It needs about a quarter of the time and a third of the memory.
const QUICK = { heart: 4, bella: 1, sarah: 0, nova: 3, michael: 8, fenrir: 9, puck: 6 };
// It reads some short forms letter by letter, so they are written out.
const UNITS = { GB: 'gigabytes', MB: 'megabytes', KB: 'kilobytes', TB: 'terabytes', km: 'kilometers', kg: 'kilograms', min: 'minutes' };
// It also leaves up to half a second of silence around short lines and is a little quiet.
function trimmed(x, rate) { let top = 0; for (const v of x) top = Math.max(top, Math.abs(v)); if (!top) return x; let a = 0, b = x.length - 1; while (Math.abs(x[a]) < top * 0.03) a++; while (Math.abs(x[b]) < top * 0.03) b--; const o = Float32Array.from(x.subarray(Math.max(0, a - Math.round(rate * 0.03)), Math.min(x.length, b + Math.round(rate * 0.12)))), g = Math.min(3, 0.45 / top); if (g > 1) for (let i = 0; i < o.length; i++) o[i] *= g; return o; }
const spelled = (t) => t.replace(/(\d)\s?(GB|MB|KB|TB|km|kg|min)\b/g, (_, n, u) => `${n} ${UNITS[u]}`);

// The small wake model, and the ways the wake phrase can sound to it.
const KWS = 'sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01', SOUNDS = ['hey mohit', 'hey moheet', 'hey mo hit', 'hey more hit', 'hey mo heat', 'hey more heat', 'hey mohid', 'hey mo he', 'hey more it', 'hey mow it', 'hey muhit', 'hey mohi', 'a mohit', 'hey moheed', 'hey mo', 'hi mohit', 'hi mo hit', 'high mo hit', 'okay mohit', 'okay mo hit', 'hey mohip', 'hey mohith', 'hey mo hi', 'hey more he', 'hey mo hid', 'hey mo ate', 'hey mo eat', 'hey moe hit', 'high moe he', 'hay mow he'], WEAK = /^hey mo(re)?( he)?$|^a mohit$/i;
// Splits words into the pieces the model was trained with.
function pieces(text, vocab) { const p = text.toUpperCase().split(/\s+/).flatMap((w) => [...`\u2581${w}`]); for (;;) { let b = -1, r = 1e9; for (let i = 0; i + 1 < p.length; i++) { const v = p[i + 1].startsWith('\u2581') ? undefined : vocab.get(p[i] + p[i + 1]); if (v !== undefined && v < r) { r = v; b = i; } } if (b < 0) return p.join(' '); p.splice(b, 2, p[b] + p[b + 1]); } }

// Turns a quiet recording up, by its louder parts.
function louder(x) { const l = []; for (let i = 0; i + 160 <= x.length; i += 160) { let p = 0; for (let j = i; j < i + 160; j++) p += x[j] * x[j]; l.push(p / 160); } l.sort((a, b) => b - a); const r = Math.sqrt(l[Math.floor(l.length / 10)] || 0), g = r > 0 ? Math.min(60, 0.12 / r, 0.98 / Math.max(1e-4, x.reduce((m, v) => Math.max(m, Math.abs(v)), 0))) : 1; return g > 1.3 ? x.map((v) => Math.max(-1, Math.min(1, v * g))) : x; }

// The words after the wake phrase. at: the moment the wake network was sure, which is up to half a second after the phrase.
const GREETING = /^(hey|hay|hei|hi|hai|high|he|a|ok|okay|they|hello)$/i, ONE = /^(emo|heymo|hemo|remo|haymo|amo)\w*$/i, TAIL = /^(h?it|heat|hid|hate|hated|at|hits?)$/i;
function after(r, at) {
  const w = []; r.tokens.forEach((t, i) => { if (/^[ \u2581]/.test(t) || !w.length) w.push({ t: '', at: r.timestamps[i] }); w.at(-1).t += t.replace(/\u2581/g, ' '); }); if (!w.length) return ''; const bare = (x) => x.t.replace(/[^\p{L}]/gu, '');
  let from = w.findIndex((x) => x.at >= at - 0.45); const g = w.findIndex((x) => x.at >= at - 1.5 && x.at <= at - 0.3 && (GREETING.test(bare(x)) || ONE.test(bare(x))));
  if (g >= 0) { from = ONE.test(bare(w[g])) ? g + 1 : g + 2; if (w[from] && w[from].at < at + 0.25 && TAIL.test(bare(w[from]))) from++; if (from >= w.length) from = -1; }
  // Without a greeting only the end of the phrase was heard. Then a word or two around that moment is a rest of the name.
  if (g < 0 && w.length - from <= 2 && w.at(-1).at < at + 0.1) return '';
  if (from < 0) return ''; return w.slice(from).map((x) => x.t).join('').replace(/^[\s,.!?]+/, '').trim().replace(/^./, (c) => c.toUpperCase());
}

class Speech {
  constructor({ models, libs, send, state = {} }) {
    this.send = send; this.models = models; this.libs = libs; this.state = { mode: 'off', wake: 'Hey Mohit', me: null, onlyMe: false, ...state };
    // The large files stay on disk and are read from there as needed. macOS can let go of them again, so it needs less than half the memory.
    this.cpu = 'cpu'; try { const f = path.join(models, 'less-memory.config'); if (!fs.existsSync(f)) fs.writeFileSync(f, 'SessionConfig.session.disable_prepacking=1\n'); this.cpu = `cpu:${f}`; } catch {}
    this.lib = require(libs ? path.join(libs, 'sherpa-onnx-node') : 'sherpa-onnx-node');
    this.pre = []; this.seg = null; this.rest = new Float32Array(0); this.near = []; this.barge = null; this.echo = { mic: [], edge: 1.3, refs: [], first: [], floor: 0.003, gain: 0, hot: 0, rest: 0 }; this.jobs = []; this.dead = new Set(); this.learning = null;
  }
  async load() {
    const m = (...p) => path.join(this.models, ...p), threads = Math.min(4, Math.max(2, require('node:os').cpus().length >> 1)), { lib } = this;
    const v = await import(pathToFileURL(path.join(__dirname, '../web/voice.js'))); this.findWake = v.findWake; this.heardAs = v.heardAs; this.callDistance = v.callDistance; this.other = v.other; this.setOwn = v.setOwn; v.setOwn(this.state.own);
    this.vad = new lib.Vad({ sileroVad: { model: m('silero_vad.onnx'), threshold: 0.5, minSpeechDuration: 0.12, minSilenceDuration: 0.32, windowSize: WINDOW, maxSpeechDuration: 30 }, sampleRate: RATE, numThreads: 1, provider: 'cpu', debug: 0 }, 40);
    const a = (f) => m('sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8', f);
    this.asr = new lib.OfflineRecognizer({ featConfig: { sampleRate: RATE, featureDim: 80 }, modelConfig: { transducer: { encoder: a('encoder.int8.onnx'), decoder: a('decoder.int8.onnx'), joiner: a('joiner.int8.onnx') }, tokens: a('tokens.txt'), numThreads: threads, provider: this.cpu, modelType: 'nemo_transducer', debug: 0 } });
    // A tiny model (5 MB) waits for the wake phrase, so the big one can rest while you are not talking to it.
    this.vid = new VoiceId(lib, this.models, this.cpu);
    if (!this.state.plainWake) try { const { Wake } = require('./wake.cjs'); this.wake = await new Wake(this.libs).load(); } catch (e) { this.wake = null; this.send({ t: 'note', text: `wake network: ${e.message}` }); }
    if (fs.existsSync(m(KWS, 'tokens.txt'))) try { this.setWake(); } catch (e) { this.spot = null; }
    this.warm(); this.send({ t: 'ready', part: 'ears' });
    this.threads = threads; if (!(this.state.quick && this.quickVoice(this.state.quick))) this.oldVoice();
    this.send({ t: 'ready', part: 'voice' }); this.say({ id: 0, text: 'On it.', speaker: this.state.speaker, speed: this.state.speed, test: true });
  }
  oldVoice() {
    const k = (f) => path.join(this.models, 'kokoro-multi-lang-v1_0', f), { threads } = this; this.isQuick = false; this.kept = new Map();
    this.tts = new this.lib.OfflineTts({ model: { kokoro: { model: k('model.onnx'), voices: k('voices.bin'), tokens: k('tokens.txt'), dataDir: k('espeak-ng-data'), dictDir: k('dict'), lexicon: k('lexicon-us-en.txt') }, numThreads: threads, provider: 'cpu', debug: 0 }, maxNumSentences: 1 });
  }
  quickVoice(d) {
    const q = (f) => path.join(d, f); try {
      this.tts = new this.lib.OfflineTts({ model: { supertonic: { durationPredictor: q('duration_predictor.int8.onnx'), textEncoder: q('text_encoder.int8.onnx'), vectorEstimator: q('vector_estimator.int8.onnx'), vocoder: q('vocoder.int8.onnx'), ttsJson: q('tts.json'), unicodeIndexer: q('unicode_indexer.bin'), voiceStyle: q('voice.bin') }, numThreads: this.threads, provider: this.cpu, debug: 0 }, maxNumSentences: 1 });
      this.isQuick = true; this.kept = new Map(); return true;
    } catch (e) { this.send({ t: 'note', text: `quick voice: ${e.message}` }); return false; }
  }

  // It only knows how "Hey Mohit" can sound. For another wake phrase the big model listens, as before.
  setWake() {
    this.spot = null; this.net = this.wake && /^(hey|hi|okay|ok) mohit$/i.test(this.state.wake || '') ? this.wake : null; if (this.net) return; const d = (f) => path.join(this.models, KWS, f); if (!/^(hey|hi|okay|ok) mohit$/i.test(this.state.wake || '') || !fs.existsSync(d('tokens.txt'))) return;
    const list = path.join(require('node:os').tmpdir(), `mohit-wake-${process.pid}.txt`), vocab = new Map(fs.readFileSync(d('tokens.txt'), 'utf8').trim().split('\n').map((l) => { const i = l.lastIndexOf(' '); return [l.slice(0, i), +l.slice(i + 1)]; })); fs.writeFileSync(list, `${[...new Set(SOUNDS.map((t) => pieces(t, vocab)))].join('\n')}\n`);
    const n = 'epoch-12-avg-2-chunk-16-left-64.int8.onnx'; this.spot = new this.lib.KeywordSpotter({ featConfig: { sampleRate: RATE, featureDim: 80 }, modelConfig: { transducer: { encoder: d(`encoder-${n}`), decoder: d(`decoder-${n.replace('.int8', '')}`), joiner: d(`joiner-${n}`) }, tokens: d('tokens.txt'), numThreads: 1, provider: 'cpu', debug: 0 }, maxActivePaths: 4, keywordsFile: list, keywordsScore: 2.5, keywordsThreshold: 0.02 });
    this.ear = this.spot.createStream(); fs.rmSync(list, { force: true });
  }
  // True when the last words may have been the wake phrase.
  // Quiet voices are turned up first, because it was trained with loud ones. Returns 2 when it is sure, 1 when it is not.
  spotted(w) { let p = 0; for (let i = 0; i < w.length; i++) p += w[i] * w[i]; this.loud = Math.max(Math.sqrt(p / w.length), (this.loud || 0.02) * 0.997, 0.002); const g = Math.min(40, Math.max(1, 0.12 / this.loud)), x = g > 1 ? w.map((v) => Math.max(-1, Math.min(1, v * g))) : w; this.ear.acceptWaveform({ samples: x, sampleRate: RATE }); let hit = 0; while (this.spot.isReady(this.ear)) { this.spot.decode(this.ear); const k = this.spot.getResult(this.ear).keyword; if (k) { hit = Math.max(hit, WEAK.test(k.trim()) ? 1 : 2); this.spot.reset(this.ear); } } return hit; }

  // Hearing
  audio(pcm, ref) {
    if (!this.vad || this.state.mode === 'off') return;
    const all = new Float32Array(this.rest.length + pcm.length); all.set(this.rest); all.set(pcm, this.rest.length); let i = 0;
    for (; i + WINDOW <= all.length; i += WINDOW) this.window(all.slice(i, i + WINDOW), ref);
    this.rest = all.slice(i);
  }
  // While it speaks, the microphone hears it too, and two voices at once are hard to recognize.
  // So it learns how loud its own echo is. When something louder comes in, it turns itself down at once
  // and listens to the new voice alone. If that was not "stop", it goes back to normal.
  spy(w, ref) {
    const on = this.vad.isDetected(), e = this.echo, mean = (a, end) => { const p = a.slice(Math.max(0, end - 3), end); return p.length ? Math.sqrt(p.reduce((n, x) => n + x, 0) / p.length) : 0; };
    e.mic.push(w.reduce((n, x) => n + x * x, 0) / w.length); if (e.mic.length > 3) e.mic.shift(); const level = mean(e.mic, 3);
    this.near.push(w); if (this.near.length > 60) this.near.shift(); e.refs.push((ref || 0) ** 2); if (e.refs.length > 11) e.refs.shift(); let own = 0; for (let i = e.refs.length; i >= Math.min(3, e.refs.length); i--) own = Math.max(own, mean(e.refs, i)); e.floor = Math.min(level, e.floor * 1.004 + 1e-6);
    const b = this.barge;
    if (b) {
      b.parts.push(w); b.n++; b.quiet = on ? 0 : b.quiet + 1; const done = b.n > 50 || b.quiet > 9;
      if (b.n % 5 === 0 || done) this.peek(b.parts, true, done); if (this.barge === b && done) { this.barge = null; this.told = { parts: b.parts, at: Date.now() }; e.rest = 12; if (e.gain) e.gain *= 1.2; e.edge = Math.min(2.2, e.edge * 1.15); this.send({ t: 'duck', on: false }); } return;
    }
    if (own > 0.006) {
      const r = level / own; if (!e.gain) { e.first.push(r); if (e.first.length >= 20) e.gain = [...e.first].sort((x, y) => x - y)[16]; } else {
        const hot = level > Math.max(e.gain * own * e.edge, e.floor * 3, 0.004); e.edge = Math.max(1.3, e.edge * 0.9995); e.hot = ((e.hot << 1) | (hot ? 1 : 0)) & 63; if (r > e.gain) e.gain *= hot ? 1.02 : 1.15; else e.gain *= 0.982; e.gain = Math.min(8, Math.max(0.0005, e.gain));
      }
    } else e.hot = ((e.hot << 1) | (level > Math.max(e.floor * 4, 0.006) ? 1 : 0)) & 63;
    if (e.rest) e.rest--; else if (on && [...e.hot.toString(2)].filter((x) => x === '1').length >= 3) { e.hot = 0; this.barge = { parts: this.near.slice(-11), n: 0, quiet: 0 }; this.send({ t: 'duck', on: true }); return; }
    // Also catches a stop that was too quiet for the check above.
    this.beat = (this.beat || 0) + 1; if (on) this.busyMic = 14; else if (this.busyMic) this.busyMic--; if (!this.busyMic || this.beat < 12 || this.near.length < 20) return; this.beat = 0; this.peek(this.near);
  }
  // alone: its own voice was turned down for this, so these are your words and not its echo.
  peek(parts, alone = false, end = false) { const st = this.asr.createStream(); st.acceptWaveform({ samples: this.join(parts), sampleRate: RATE }); this.asr.decode(st); const text = this.asr.getResult(st).text.trim(); if (!text) return; let who; if (this.mine) { const n = text.split(/\s+/).length, halt = HALT.test(text); if (n < 3 && !halt && !(alone && end)) return; const v = this.vid.score(this.join(alone ? parts.slice(6) : parts), this.state.me, 'any'); who = halt ? (v.score >= FOLLOW ? 1 : -1) : this.pass(v, this.strict ? (v.secs > 0.8 ? YESLINE : STRICT) : FOLLOW); } else if (alone && this.caller && text.split(/\s+/).length > 2) { who = this.who(this.join(parts.slice(6))); if (who === undefined) alone = false; } // Too short to know whose voice it is: it waits for more.
    this.send({ t: 'text', text, final: false, live: true, alone, end, who }); }
  // One sound that cannot be handled is dropped. It must never stop the listening.
  window(w, ...a) { try { return this.listen(w, ...a); } catch (e) { this.seg = null; if (!this.failed) { this.failed = true; this.send({ t: 'note', text: `skipped a sound: ${e.stack?.slice(0, 300)}` }); } } }
  listen(w, ref) {
    this.vad.acceptWaveform(w); while (!this.vad.isEmpty()) this.vad.pop();
    const on = this.vad.isDetected(); if (this.skip) { if (on) return; this.skip = false; }
    if (this.state.mode === 'speak' && !this.learning) return this.spy(w, ref);
    if (this.net && !this.learning) this.net.feed(w, on, this.judge(on));
    const asleep = this.state.mode === 'sleep' && !this.learning && (this.net || this.spot); if (asleep && !this.net && (on || this.seg)) { if (!this.seg) for (const p of this.pre) this.spotted(p); const k = this.spotted(w); if (k) { this.hot = 34; this.sure = Math.max(k, this.sure || 0); } else if (this.hot > 0 && !--this.hot) this.sure = 0; }
    if (this.state.mode === 'sleep' && !this.learning) this.pulse(w, on);
    if (!on && !this.seg) { this.pre.push(w); if (this.pre.length > 14) this.pre.shift(); return; }
    if (!this.seg && this.state.mode === 'talk') this.send({ t: 'near' });
    if (!this.seg) { this.seg = { parts: this.pre, fresh: 0, last: '' }; this.pre = []; }
    const s = this.seg; s.parts.push(w); s.fresh++;
    if (asleep) { // The big model checks what the small one has noticed, and the first two seconds of everything that is said: a call comes first.
      s.n = (s.n || 0) + 1; const start = (!this.net && (s.n === 28 || s.n === 52)) || (!on && s.n < 100); if (this.net && this.hot > 0 && !--this.hot) this.sure = 0; if (s.parts.length > 100) s.gone = (s.gone || 0) + s.parts.splice(0, s.parts.length - 94).length; if (!on) this.seg = null; if (start || (this.hot > 0 && (!on || s.fresh >= 5))) { s.fresh = 0; s.primed = this.hot > 0 ? this.sure : 0; this.decode(s, !on); } return;
    }
    if (!on) { this.seg = null; this.decode(s, true); return; }
    // While waiting for the wake phrase only the last three seconds matter.
    if (this.state.mode === 'sleep' && !this.learning && s.parts.length > 100) s.parts.splice(0, s.parts.length - 94);
    if (s.fresh >= 14 && s.parts.length >= 18) { s.fresh = 0; this.decode(s, false); }
  }
  // Every few minutes: how much was heard, how loud, and how close it came. No words. It shows why a call was missed.
  pulse(w, on) {
    const p = (this.beats ||= { n: 0, loud: 0, best: this.net ? 0 : undefined, at: Date.now() }); if (on) { if (!this.wasOn) p.n++; let s = 0; for (const x of w) s += x * x; p.loud = Math.max(p.loud, Math.sqrt(s / w.length)); } this.wasOn = on;
    if (!on && p.n && Date.now() - p.at > 180000) { this.beats = null; this.send({ t: 'pulse', n: p.n, loud: p.loud, best: p.best }); }
  }
  // What to do with each score of the wake network. pos: where in the sentence this was.
  judge(on) {
    const s = this.seg, pos = s ? (s.parts.length + (s.gone || 0)) * WINDOW / RATE : 0;
    return (both, score, heard) => {
      if (this.quietTill > Date.now()) return; if (s) s.best = Math.max(s.best || 0, score); if (this.beats?.best !== undefined) this.beats.best = Math.max(this.beats.best, score);
      const line = this.state.line || CALLED; let mineAt, as = '';
      if (both > line) {
        const far = this.looks(heard); as = far.text.split(/\s+/).slice(-4).join(' '); // Clearly your voice and a sure network: then the written words may be a little further off.
        if (this.mine && both >= SURE) mineAt = this.vid.score(heard, this.state.me, 'ph').score;
        if (far.d > (both >= SURE ? (mineAt >= 1.35 ? 4 : ROUGH) : CLOSE)) { this.quietTill = Date.now() + 160; if (both >= 0.7 && Date.now() - (this.toldNo || 0) > 3000) { this.toldNo = Date.now(); this.send({ t: 'missed', text: far.text.split(/\s+/).slice(-3).join(' '), score: both }); } return; }
if (this.mine) { const v = mineAt ?? this.vid.score(heard, this.state.me, 'ph').score; mineAt = v; if (v < CALL) { this.quietTill = Date.now() + 1200; return this.send({ t: 'stranger', score: v, what: 'call' }); } this.mineAt = Date.now(); if (s && this.seg === s) s.mine = v; }
        this.quietTill = Date.now() + 700; this.net.forget(); this.hot = 0; if (s && this.seg === s) s.cut = pos; this.first = true; if (this.state.mode === 'sleep') this.state.mode = 'talk'; this.send({ t: 'woke', score: both, voice: mineAt, as });
        // After a while macOS moves the voice out of memory. Loading it now, while you talk, saves that time later.
        if (Date.now() - (this.spokeAt || 0) > 60000) this.say({ id: 0, text: 'Hello there.', warm: true });
      } else if (score > MAYBE && this.state.mode === 'sleep') { this.hot = 34; this.sure = 2; }
    };
  }
  // The last words up to that moment, as the speech model writes them.
  looks(heard) { const st = this.asr.createStream(); st.acceptWaveform({ samples: louder(heard), sampleRate: RATE }); this.asr.decode(st); const text = this.asr.getResult(st).text.trim(); return { text, d: text && [1, 2, 3, 4].some((n) => (this.state.own || []).includes(this.heardAs(text, n))) ? 0 : this.callDistance(text) }; }
  join(parts) { const o = new Float32Array(parts.length * WINDOW); parts.forEach((p, i) => o.set(p, i * WINDOW)); return o; }
  decode(s, final) {
    if (this.learning && !final) return; s.began = Date.now();
    // Asleep, the big model reads only what sounds like you. That also saves work while others talk.
    if (this.mine && this.state.mode === 'sleep' && !s.mine) { const v = this.vid.score(this.join(s.parts), this.state.me, 'any').score; if (v < CALL) return; s.mine = v; }
    const pcm = this.join(s.parts), st = this.asr.createStream(); st.acceptWaveform({ samples: louder(pcm), sampleRate: RATE }); this.asr.decode(st);
    const r = this.asr.getResult(st), text = (s.cut === undefined ? r.text.trim() : after(r, s.cut - (s.gone || 0) * WINDOW / RATE)).replace(/\bto morrow\b/i, 'tomorrow'), conf = r.ys_log_probs?.length ? r.ys_log_probs.reduce((a, b) => a + b, 0) / r.ys_log_probs.length : undefined;
    if (final && s.cut !== undefined) { this.asked = text ? 0 : Date.now(); if (!this.mine) setImmediate(() => this.calledBy(pcm)); }
    if (this.learning) return this.teaching ? this.teach(text, pcm) : this.learn(pcm, text);
    if (!text || (/^(uh|um|mm+|hmm+|yeah|oh|ah)[.,]?$/i.test(text) && this.state.mode === 'sleep')) return;
    if (this.state.mode === 'sleep') {
      if (!this.findWake(text, this.state.wake, s.primed).found) { if (final && s.n < 80 && !s.told && (s.primed || /^(hey|hi|hai|hei|hay|okay|ok) m/i.test(text))) { s.told = true; this.send({ t: 'missed', text: text.split(/\s+/).slice(0, 3).join(' '), score: s.best }); } return; } this.hot = 0; if (final) { this.asked = 0; if (!this.mine) setImmediate(() => this.calledBy(pcm)); }
if (this.mine) this.first = true;
    }
    let who;
    if (this.mine) {
      // The phrase was yours, and the whole sentence must be too. After that every sentence is checked again.
      if (final || (s.who === undefined && s.parts.length > 34 && s.cut === undefined && !this.first)) { const v = this.vid.score(pcm, this.state.me, 'any'); who = s.cut !== undefined || s.mine ? this.pass(v, v.secs > 1.6 ? LONG : FIRST) : this.pass(v, this.first ? FIRST : this.strict ? (v.secs > 0.8 ? YESLINE : STRICT) : v.secs < 0.8 ? SHORT : FOLLOW); s.who = who; if (final && text) this.first = false; }
      else if (s.cut === undefined && !this.first) { if (s.who === undefined) return; who = s.who; }
    } else if (final && this.state.mode === 'talk' && s.cut === undefined) { if (this.asked && Date.now() - this.asked < 12000) { this.asked = 0; setImmediate(() => this.calledBy(pcm, true)); } else who = this.who(pcm); }
    this.send({ t: 'text', text, final, primed: s.primed, conf, who, own: this.mine, ms: Date.now() - s.began });
  }
  // The voice that said the wake phrase. Only that one can go on without saying it again, so a video or somebody
  // else in the room is not taken for your next request. Kept in memory only, until the next call.
  calledBy(pcm, more = false) { try { const p = this.print(pcm.length > 80000 ? pcm.slice(-80000) : pcm), len = Math.hypot(...p), v = p.map((x) => x / len); this.caller = more && this.caller ? this.caller.map((x, i) => x + v[i]) : v; } catch { this.caller = null; } }
  // With a voice profile, and "Answer only to me" on.
  // Loads the speech models before the first call, so that call does not wait for them.
  warm() { const st = this.asr.createStream(); st.acceptWaveform({ samples: Float32Array.from({ length: RATE }, () => (Math.random() - 0.5) * 0.01), sampleRate: RATE }); this.asr.decode(st);
    if (this.mine) try { this.vid.score(Float32Array.from({ length: RATE }, () => (Math.random() - 0.5) * 0.1), this.state.me); } catch {} }
  get mine() { return !!(this.vid && this.state.onlyMe && this.state.me?.v === 2 && this.vid.known(this.state.me).length); }
  // 1: yours. -1: somebody else, for whom only "stop" works. The score is for the log.
  pass(v, line) { if (v.score >= line) { if (v.score > line + 0.35 && v.secs > 1.5) { this.vid.adapt(this.state.me, v.p); this.changed = true; } if (Date.now() - (this.savedAt || 0) > 120000) { this.savedAt = Date.now(); this.send({ t: 'me', me: this.state.me }); } return 1; } this.send({ t: 'stranger', score: v.score, line, secs: v.secs }); return -1; }
  who(pcm) { if (!this.caller || pcm.length < 11000) return undefined; try { const score = this.compare(this.print(louder(pcm.length > 64000 ? pcm.slice(-64000) : pcm)), this.caller); if (score > 0.55) this.calledBy(pcm, true); return score; } catch { return undefined; } }
  setMode(mode) { if (mode === this.state.mode) return; const was = this.state.mode; this.state.mode = mode;
    if (mode === 'speak') { this.near = []; this.barge = null; this.echo.hot = 0; this.busyMic = 0; this.seg = null; this.pre = []; }
    // What was just said over the answer carries on as the next request.
    if (was === 'speak') { const said = this.barge?.parts || (this.told && Date.now() - this.told.at < 700 ? this.told.parts : this.near); this.told = null; if (mode === 'talk' && !this.skip && said.length && this.vad?.isDetected()) this.seg = { parts: said, fresh: 0, last: '' }; if (this.barge) this.send({ t: 'duck', on: false }); this.near = []; this.barge = null; }
    if (mode === 'off' || was === 'off') { this.seg = null; this.pre = []; this.rest = new Float32Array(0); this.vad?.reset(); } }
  flush(tail) { if (tail === 'keep') return;
    // You started to talk just as the answer ended: that is kept, it is the next request.
    if (!tail && this.state.mode === 'speak') { if (this.barge) this.send({ t: 'duck', on: false }); else this.near = this.near.slice(-20); return; }
    this.near = []; if (this.barge) { this.barge = null; this.send({ t: 'duck', on: false }); } this.skip = tail && this.vad?.isDetected(); if (this.skip) { this.seg = null; this.pre = []; return; } if (this.seg) this.seg = { parts: [], fresh: 0, last: '' }; this.pre = []; }

  // Voice ID: a short list of numbers that describes how you sound. It stays on this Mac.
  print(pcm) { return this.vid.print(pcm, ['titanet']).titanet; }
  compare(a, b) { let d = 0, x = 0, y = 0; for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; x += a[i] ** 2; y += b[i] ** 2; } return d / Math.sqrt(x * y); }
  // You say the wake phrase five times. What the speech model writes down each time counts as the phrase from then on.
  // The five recordings also set how closely the wake network listens. They are kept on this Mac.
  async teach(text, pcm) {
    if (this.net) {
      const all = this.learning, long = pcm.length / RATE, score = await this.net.best(louder(pcm)); if (!this.teaching || this.learning !== all) return; if (long < 0.6 || long > 4 || (score < 0.05 && !/m/i.test(text || ''))) return this.send({ t: 'taught', step: all.length, again: true });
      all.push({ as: this.heardAs(text || ''), other: this.other(text || ''), known: score > CALLED, score, pcm: Int16Array.from(pcm, (v) => Math.max(-1, Math.min(1, v)) * 32767) }); if (all.length < 5) return this.send({ t: 'taught', step: all.length });
      this.learning = null; this.teaching = false; const low = all.map((x) => x.score).sort((a, b) => a - b)[1], line = Math.max(0.25, Math.min(CALLED, low * 0.8)), own = [...new Set([...(this.state.own || []), ...all.filter((x) => !x.other && x.as.length > 4 && x.as.length < 12).map((x) => x.as)])].slice(-30);
      Object.assign(this.state, { own, line }); this.setOwn(own); return this.send({ t: 'taught', step: 5, own, line, clips: all.map((x) => x.pcm), scores: all.map((x) => +x.score.toFixed(2)), knew: all.filter((x) => x.known).length });
    }
    const all = this.learning, words = text ? text.split(/\s+/).length : 0, as = this.heardAs(text || ''); if (!words || words > 4 || as.length < 5 || !/m/.test(as) || this.other(text)) return this.send({ t: 'taught', step: all.length, again: true });
    all.push({ as, known: this.findWake(text, this.state.wake, false).found }); if (all.length < 5) return this.send({ t: 'taught', step: all.length });
    this.learning = null; this.teaching = false; const own = [...new Set([...(this.state.own || []), ...all.filter((x) => !x.known).map((x) => x.as)])].slice(-30); this.state.own = own; this.setOwn(own); this.send({ t: 'taught', step: 5, own, knew: all.filter((x) => x.known).length });
  }
  // Five times the wake phrase, then two sentences. From these come your voice profile, and how you say the phrase.
  async learn(pcm, text) {
    const l = this.learning, n = l.length, x = voiced(pcm), secs = x.length / RATE, words = text ? text.split(/\s+/).length : 0, again = (why) => { this.tries = (this.tries || 0) + 1; this.send({ t: 'learn', step: n, total: 7, again: why, heard: text }); }; let top = 0; for (const v of pcm) top = Math.max(top, Math.abs(v));
    if (top < 0.012) return again('quiet');
    if (n < 5) {
      const score = this.net ? await this.net.best(louder(pcm)) : 0; if (this.learning !== l || l.length !== n) return; if (secs < 0.35) return again('short'); if (secs > 2.6 || words > 5) return again('phrase');
      if (score < 0.05 && !/m|[bnv]o|hit|heat/i.test(text || '')) return again('phrase');
      l.push({ pcm, score, as: this.heardAs(text || ''), other: this.other(text || ''), known: score > CALLED }); return this.send({ t: 'learn', step: l.length, total: 7 });
    }
    if (secs < 1.1 || words < 4) return again('sentence');
    l.push({ pcm }); if (l.length < 7) return this.send({ t: 'learn', step: l.length, total: 7 });
    this.learning = null; this.send({ t: 'learn', step: 7, total: 7, wait: true }); await new Promise((ok) => setTimeout(ok, 60)); const ph = l.slice(0, 5), got = this.vid.enroll(ph.map((v) => v.pcm), l.slice(5).map((v) => v.pcm)); this.send({ t: 'note', text: `voice training: ${got.ok ? 'done' : got.why}, own ${got.own}, pairs ${got.pair}, base ${JSON.stringify(got.base || {})}, phrase ${ph.map((v) => v.score.toFixed(2))}` });
    if (!got.ok) return this.send({ t: 'learn', step: 7, total: 7, failed: got.why });
    const low = ph.map((v) => v.score).sort((p, q) => p - q)[1], line = this.net ? Math.max(0.25, Math.min(CALLED, low * 0.8)) : undefined, own = [...new Set([...(this.state.own || []), ...ph.filter((v) => !v.other && v.as.length > 4 && v.as.length < 12).map((v) => v.as)])].slice(-30);
    this.changed = false; Object.assign(this.state, { me: got.me, onlyMe: true, own, ...(line ? { line } : {}) }); this.setOwn(own); this.send({ t: 'learn', step: 7, total: 7, me: got.me, own, line, clips: l.map((v) => Int16Array.from(v.pcm, (q) => Math.max(-1, Math.min(1, q)) * 32767)) });
  }

  // Speaking. Sentences are prepared ahead, one at a time.
  say(job) { this.jobs.push(job); this.pump(); }
  drop(ids) { for (const id of ids) this.dead.add(id); this.jobs = this.jobs.filter((j) => !this.dead.has(j.id)); }
  async pump() {
    // Changing the voice waits until the sentence before is done.
    if (this.swap && !this.busy && this.tts) { const s = this.swap; this.swap = null; if (s.quick ? !this.isQuick : this.isQuick) { if (!s.quick || !this.quickVoice(s.quick)) { if (this.isQuick) this.oldVoice(); } this.jobs.push({ id: 0, text: 'On it.', speaker: this.state.speaker, speed: this.state.speed, test: true }); } }
    if (this.busy || !this.tts || !this.jobs.length) return; const j = this.jobs.shift(); this.busy = true; this.kept ||= new Map(); const key = `${j.speaker}|${j.speed}|${j.text}`;
    // Short lines come back often, so their sound is kept.
    try { const k = !j.warm && this.kept.get(key); if (k) { if (!this.dead.delete(j.id)) this.send({ t: 'spoken', id: j.id, ...k }); this.busy = false; return this.pump(); }
      const from = Date.now(), speed = j.speed || 1.05, sid = this.isQuick ? QUICK[j.speaker] ?? 4 : SPEAKERS[j.speaker] ?? 3, ask = { text: this.isQuick ? spelled(j.text) : j.text, sid, speed, enableExternalBuffer: false, ...(this.isQuick ? { generationConfig: { sid, speed, numSteps: 5, extra: { lang: 'en' } } } : {}) }; let clock;
      const a = await Promise.race([this.tts.generateAsync(ask), new Promise((_, no) => { clock = setTimeout(() => no(new Error('no sound after 15 seconds')), 15000); })]).finally(() => clearTimeout(clock)); const ms = Date.now() - from;
      if (!a?.samples?.length) throw new Error('empty sound'); if (j.test || ms > 2500) this.send({ t: 'note', text: `${this.isQuick ? 'quick ' : ''}voice ${j.test ? 'works' : 'is slow'}: ${(ms / 1000).toFixed(1)} s for ${(a.samples.length / a.sampleRate).toFixed(1)} s of speech` });
      this.spokeAt = Date.now(); const out = { pcm: this.isQuick ? trimmed(a.samples, a.sampleRate) : Float32Array.from(a.samples), rate: a.sampleRate }; if (j.text.length <= 60) { this.kept.set(key, out); if (this.kept.size > 60) this.kept.delete(this.kept.keys().next().value); }
      if (!this.dead.delete(j.id)) this.send({ t: 'spoken', id: j.id, ...out });
    } catch (e) { this.send({ t: 'note', text: `voice failed: ${e.message}` }); this.send({ t: 'spoken', id: j.id, error: e.message }); }
    this.busy = false; this.pump();
  }
  handle(m) {
    if (!m) return;
    if (m.t === 'audio') this.audio(m.pcm, m.ref); else if (m.t === 'mode') this.setMode(m.mode); else if (m.t === 'flush') this.flush(m.tail);
    else if (m.t === 'say') this.say(m); else if (m.t === 'voice') { this.swap = m; this.pump(); } else if (m.t === 'drop') this.drop(m.ids); else if (m.t === 'state') { const was = this.state.wake; if (this.changed && m.state?.me && this.state.me) m.state.me = this.state.me; Object.assign(this.state, m.state); this.setOwn?.(this.state.own); if (this.asr && was !== this.state.wake) try { this.setWake(); } catch { this.spot = null; } }
    else if (m.t === 'strict') this.strict = !!m.on; else if (m.t === 'learn') { this.learning = m.on ? [] : null; this.teaching = m.on === 'wake'; this.seg = null; if (m.on && this.state.mode === 'off') this.setMode('sleep'); }
  }
}
module.exports = { Speech, SPEAKERS, after, spelled };

if (process.parentPort) {
  let page = null; const send = (m) => { page?.postMessage(m); if (!['spoken', 'text', 'duck', 'near'].includes(m.t)) process.parentPort.postMessage(m); };
  let engine = null; const early = [];
  process.parentPort.on('message', ({ data, ports }) => {
    if (ports?.length) { page?.close(); page = ports[0]; page.on('message', (e) => (engine ? engine.handle(e.data) : early.push(e.data))); page.start(); if (engine?.tts) send({ t: 'ready', part: 'voice' }); }
    if (data.t === 'load') {
      try { engine = new Speech({ ...data, send }); for (const m of early.splice(0)) engine.handle(m); engine.load().catch((e) => send({ t: 'error', text: e.message })); } catch (e) { send({ t: 'error', text: e.message }); }
    } else if (data.t) engine?.handle(data);
  });
}

// The floating assistant: joins the speech engine, the voice agent and the orb.
import { Voice, tidy, fixWords, setOwn } from './voice.js';
import { Liquid } from './liquid.js';
const $ = (s) => document.querySelector(s), app = window.desktop, body = document.body;
const post = (url, data) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data || {}) });
let cfg = { wake: 'Hey Mohit', speaker: 'heart', speed: 1.05, always: true }, line = null, ready = false, micOn = false;
// Copied, not handed over: Electron drops messages that transfer sound to another process.
const engine = (m) => line?.postMessage(m);

// ---- Sound in and out. Played through this page, so the browser's echo canceller can remove it from the microphone.
// silent: during a meeting it only writes, so nobody hears it.
let training = false;
let hush, silent = false, out, volume, meterOut, meterIn, stream; const bins = new Uint8Array(256);
const loud = (an) => { if (!an) return 0; an.getByteTimeDomainData(bins); let s = 0; for (const b of bins) s += (b - 128) ** 2; return Math.min(1, Math.sqrt(s / bins.length) / 26); };
// How loud the assistant itself is right now. The speech engine uses it to tell its echo from you.
const own = new Float32Array(2048); const ref = () => { if (!playing || !meterOut) return 0; meterOut.getFloatTimeDomainData(own); let s = 0; for (const x of own) s += x * x; return Math.sqrt(s / own.length); };
function speaker() { if (!out) { out = new AudioContext(); meterOut = out.createAnalyser(); meterOut.fftSize = 2048; volume = out.createGain(); hush = out.createGain(); hush.gain.value = silent ? 0 : 1; volume.connect(meterOut); meterOut.connect(hush); hush.connect(out.destination); } if (out.state === 'suspended') out.resume(); return out; }
let opening = null, micCtx = null, lastPcm = 0, lastSound = 0, fine = false, triedAt = 0, tries = 0;
const openMic = () => (stream ? Promise.resolve(true) : (opening ||= startMic().finally(() => { opening = null; })));
async function startMic() {
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: true, channelCount: 1 } });
    const ctx = micCtx = new AudioContext({ sampleRate: 16000 }); lastPcm = lastSound = Date.now(); await ctx.audioWorklet.addModule('mic.js'); const src = ctx.createMediaStreamSource(stream), node = new AudioWorkletNode(ctx, 'mic', { numberOfOutputs: 0 });
    meterIn = ctx.createAnalyser(); meterIn.fftSize = 512; src.connect(meterIn); src.connect(node); micOn = true; app.send('mic', false);
    node.port.onmessage = (e) => { if (micCtx !== ctx) return; lastPcm = Date.now(); if (e.data.some((x) => x !== 0)) { lastSound = lastPcm; if (!fine) { fine = true; app.send('ears', 'sound arrives'); } if (tries) { tries = 0; app.send('ears', 'the microphone works again'); } } if (voice.want || training) engine({ t: 'audio', pcm: e.data, ref: ref() }); };
    stream.getTracks()[0].onended = () => { stream = null; micOn = false; if (micCtx === ctx) micCtx = null; ctx.close(); setTimeout(() => (voice.want || training ? openMic() : ears()), 1500); }; // Headphones unplugged, for example.
    return true;
  } catch (e) { stream = null; app.send('mic', true); if (voice.state !== 'off') problem('Allow the microphone in System Settings, Privacy and Security.'); return false; }
}
function chime(kind) { const ctx = speaker(), t = ctx.currentTime; ({ wake: [660, 990], sent: [], sleep: [700, 470], done: [784, 1047] }[kind] || []).forEach((f, i) => { const o = ctx.createOscillator(), g = ctx.createGain(), at = t + i * 0.075; o.type = 'sine'; o.frequency.value = f; g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(0.06, at + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.22); o.connect(g).connect(hush); o.start(at); o.stop(at + 0.24); }); }

// ---- The speech engine, shaped like the browser's own speech tools so the voice agent works with both.
let mic = null, dictating = null; const hearing = () => (dictating ? 'talk' : {  asleep: 'sleep', speaking: 'speak' }[voice.state] || 'talk');
class Rec {
  static async available() { return 'available'; }
  static whole = true; // Every sentence is reported as complete when it ends.
  start() { mic = this; this.parts = []; if (!dictating) engine({ t: 'mode', mode: hearing() }); }
  abort(tail) { engine({ t: 'flush', tail }); setTimeout(() => { if (mic === this) mic = null; this.onend?.(); }, 0); }
  static text({ text, final, live, primed, conf, alone, who, end, ms = 0 }) {
    if (final) took.heard = Date.now() - ms - 320;
    if (dictating && !live) return dictated(text, final); if (!mic) return; const say = (t, done) => { const r = [{ transcript: fixWords(t, cfg.words) }]; r.isFinal = done; r.primed = primed; r.conf = conf; r.alone = alone; r.who = who; r.end = end; return r; };
    if (live) { if (voice.state === 'speaking') mic.onresult?.({ results: [say(text, false)] }); return; }
    const list = [...mic.parts.map((t) => say(t, true)), say(text, final)]; if (final) { if (voice.state === 'asleep') mic.parts = []; else mic.parts.push(text); } mic.onresult?.({ results: list });
  }
}
const made = new Map(); let count = 0, playing = null;
// How long you waited for the first word, for the log.
const took = { heard: 0, sent: 0, text: 0 }; const sec = (a, b) => ((b - a) / 1000).toFixed(1);
function timed() { if (!took.sent) return; const now = Date.now(); if (!(took.heard > took.sent - 20000 && took.heard <= took.sent)) took.heard = took.sent; took.text ||= now; app.send('took', `first word after ${sec(took.heard, now)} s: hearing ${sec(took.heard, took.sent)}, answer ${sec(took.sent, took.text)}, voice ${sec(took.text, now)}`); took.sent = took.text = 0; }
// Said often, so they are made ahead.
const ahead = () => { for (const text of ['On it.', 'Done.']) engine({ t: 'say', id: 0, text, speaker: cfg.speaker, speed: cfg.speed }); };
const key = (t) => `${cfg.speaker}|${cfg.speed}|${t}`;
function make(text) { const k = key(text); if (!made.has(k)) { const id = ++count; let done; const p = new Promise((r) => { done = r; }); made.set(k, { id, p, done }); engine({ t: 'say', id, text, speaker: cfg.speaker, speed: cfg.speed }); } return made.get(k); }
let late = false; // The last sound came too late, so the next one gets less time.
// On a Mac that is short of memory its own voice would take minutes and keep it from hearing "stop". After two sounds
// that came too late, macOS says everything for a while, each sentence made ahead, and long answers are kept short.
let lates = 0, calmTill = 0; const calm = () => Date.now() < calmTill;
function tooLate(yes) { lates = yes ? lates + 1 : 0; if (lates < 2 || calm()) return; calmTill = Date.now() + 300000; lates = 1; const ids = [...made.values()].map((m) => m.id); for (const m of made.values()) m.done({ late: true }); made.clear(); if (ids.length) engine({ t: 'drop', ids }); app.send('took', 'this Mac is slow right now, so macOS speaks for five minutes'); }
const readied = new Map(); let lineUp = Promise.resolve();
function presay(text) { if (!readied.has(text)) { const p = lineUp.then(() => readied.has(text) ? new Promise((ok) => { const id = ++said, t = setTimeout(() => { spokenBy.delete(id); ok(null); }, 15000); spokenBy.set(id, (a) => { clearTimeout(t); spokenBy.delete(id); ok(a?.pcm?.length ? a : null); }); app.send('aloud', { id, text }); }) : null); lineUp = p.catch(() => {}); readied.set(text, p); } return readied.get(text); }
function macVoice(u, why) {
  app.send('took', `Mac voice used: ${why}`); const ss = window.speechSynthesis; if (!ss || /mac/i.test(navigator.platform)) return aloud(u); // On a Mac the browser's voice often does not start, and macOS itself is reliable.
  const m = new SpeechSynthesisUtterance(u.text), all = ss.getVoices().filter((v) => /^en/i.test(v.lang) && v.localService); m.voice = all.find((v) => /premium|enhanced/i.test(v.name) && /en-US/i.test(v.lang)) || all.find((v) => /^(samantha|ava|allison)/i.test(v.name)) || null; m.lang = m.voice?.lang || 'en-US'; m.volume = silent ? 0 : 1;
  let began = false; const s = { stop() { ss.cancel(); } }; playing = s; const end = () => { if (playing === s) { playing = null; u.onend?.(); } }; m.onstart = () => { if (playing !== s) return; began = true; u.onstart?.(); timed(); }; m.onend = end; m.onerror = (e) => { if (playing !== s) return; app.send('took', `Mac voice: ${e.error}`); began ? end() : aloud(u); }; 
  if (ss.speaking || ss.pending) { ss.cancel(); setTimeout(() => { if (playing === s) ss.speak(m); }, 80); } else ss.speak(m);
  // If it does not start, macOS itself says it.
  setTimeout(() => { if (playing !== s || began) return; ss.cancel(); aloud(u); }, 1500);
}

// macOS writes its voice to a sound, and this page plays it. So the echo is removed from the microphone and you can talk over it.
let said = 0; const spokenBy = new Map(); function aloud(u) {
  const id = ++said, wait = { stop() { spokenBy.delete(id); } }; playing = wait; app.send('took', 'macOS says it'); app.send('aloud', { id, text: u.text });
  const t = setTimeout(() => spokenBy.get(id)?.(null), 8000);
  spokenBy.set(id, (a) => { clearTimeout(t); spokenBy.delete(id); if (playing !== wait) return; if (!a?.pcm?.length) { u.onstart?.(); timed(); setTimeout(() => { if (playing === wait) { playing = null; u.onend?.(); } }, 1200 + u.text.length * 55); return; } play(u, a); });
}
const synth = {
  getVoices: () => [], prefetch: (t) => { if (calm()) presay(t); else make(t); },
  async speak(u) {
    // You can read the answer at once. If the sound is not ready in time, or fails, the Mac's own voice says it.
    if ($('#permit').hidden) { up(); show(undefined, u.text); }
    if (calm()) { const p = presay(u.text), a = await p; readied.delete(u.text); if (voice.now !== u) return; return a ? play(u, a, true) : aloud(u); }
    const k = key(u.text), a = await Promise.race([make(u.text).p, new Promise((r) => setTimeout(() => r({ late: true }), late ? 900 : 3000))]); made.delete(k); if (voice.now === u) { late = !!a.late; tooLate(late); } if (voice.now !== u) return; if (!a.pcm) return macVoice(u, a.late ? 'the voice was not ready in time' : a.error || 'the voice gave no sound');
    // You have just started to talk again: it waits a moment to see whether you are still finishing your request.
    for (let i = 0; i < 12 && voice.state === 'thinking' && voice.began > (voice.sent?.at || 0) - 300 && Date.now() - voice.began < 1100; i++) await new Promise((r) => setTimeout(r, 100)); if (voice.now !== u) return;
    play(u, a, true);
  },
  cancel() { const s = playing; playing = null; try { s?.stop(); } catch {} const ids = [...made.values()].map((m) => m.id); made.clear(); readied.clear(); if (ids.length) engine({ t: 'drop', ids }); },
};
function play(u, a, again = false) {
    const ctx = speaker(), b = ctx.createBuffer(1, a.pcm.length, a.rate); b.copyToChannel(a.pcm, 0); const s = ctx.createBufferSource(); s.buffer = b; s.connect(volume); playing = s; s.onended = () => { if (playing === s) { playing = null; u.onend?.(); } }; s.start(); u.onstart?.(); timed(); const at = ctx.currentTime;
    // The sound output can stop without an error too, for example after a call. Then it is opened again.
    setTimeout(() => { if (playing !== s || ctx.currentTime > at) return; playing = null; s.onended = null; app.send('took', `sound output was ${ctx.state}, opening it again`); ctx.close().catch(() => {}); if (out === ctx) out = null; if (voice.now !== u) return; if (again) play(u, a); else u.onend?.(); }, 700);
}
window.addEventListener('message', (e) => {
  if (e.source !== window || e.data !== 'speech-port' || !e.ports[0]) return; line = e.ports[0]; made.clear(); setTimeout(ahead, 4000);
  line.onmessage = ({ data: m }) => {
    if (m.t === 'text') Rec.text(m); else if (m.t === 'woke') { if (dictating || playing) { engine({ t: 'mode', mode: hearing() }); return; } if (mic) mic.parts = []; voice.wakeNow(); } else if (m.t === 'near') voice.near(); else if (m.t === 'duck') { if (volume) volume.gain.setTargetAtTime(m.on ? 0.05 : 1, out.currentTime, m.on ? 0.015 : 0.08); } else if (m.t === 'ready' && m.part === 'voice') { ready = true; }
    else if (m.t === 'spoken') for (const v of made.values()) if (v.id === m.id) v.done(m);
  };
  if (voice.rec) voice.rec.start(); else ears();
});

// ---- What you see
const orb = new Liquid($('#gl')), LOOK = { asleep: { energy: 0.2, think: 0 }, listening: { energy: 0.6, think: 0 }, thinking: { energy: 0.7, think: 1 }, speaking: { energy: 0.9, think: 0 }, off: { energy: 0.2, think: 0 } };
orb.level = () => (training ? loud(meterIn) : voice.state === 'speaking' ? loud(meterOut) : voice.state === 'listening' ? loud(meterIn) * 0.8 : 0);
let hideAt = 0, stay = false, quietTill = 0, gone = false; // gone: you sent it away, so the list of running tasks stays hidden too.
// Three looks: hidden, the full orb, or only the small list of running tasks.
function mini() { const on = tasks.some((t) => !t.quiet || t.needs) && !gone; body.classList.toggle('mini', on); return on; }
function up() { gone = false; clearTimeout(hideAt); body.classList.remove('mini'); app.send('show'); orb.run(); requestAnimationFrame(() => body.classList.add('up')); }
// Something is still to be said, also while its sound is being made.
const saidAll = () => !voice.now && !voice.queue.length && !voice.answering;
let saidNow = false; function tellSay() { const on = !saidAll() || !!results.length || !!asks.length; if (on !== saidNow) app.send('talking', saidNow = on); }
function away(ms = 0) { clearTimeout(hideAt); hideAt = setTimeout(() => { if (stay || (!gone && !saidAll()) || !['asleep', 'off'].includes(voice.state)) return; const small = mini(); if (small) { orb.stop(); $('#extra').hidden = true; show('', ''); app.send('show'); body.classList.add('up'); return; } body.classList.remove('up'); hideAt = setTimeout(() => { orb.stop(); app.send('hide'); $('#extra').hidden = true; show('', ''); }, 420); }, ms); }
// A new sentence fades in. Words that are added while you talk do not, so the text stays calm.
function put(el, t) { const was = el.textContent; if (was === t) return; el.textContent = t; if (t && !t.startsWith(was.slice(0, 6) || '\n')) { el.classList.remove('new'); void el.offsetWidth; el.classList.add('new'); } }
function show(heard, said) { if (heard !== undefined) put($('#heard'), heard); if (said !== undefined) put($('#said'), said); $('#card').hidden = !($('#heard').textContent || $('#said').textContent || !$('#permit').hidden || !$('#pick').hidden || !$('#train').hidden); }
function problem(t) { up(); show('', t); $('#extra').hidden = false; away(9000); }

// ---- The conversation
// Each request is a job of its own. The newest one is in front: its answer is spoken as it comes. When it starts to
// use tools it goes to the background, and its result is said later, when nobody is talking.
let asked = 0, chatId = null, lastUse = 0, front = null, latest = null, tasks = [], saying = null; const jobs = new Set(), results = [], asks = []; let telling = null; // The result it is about to say.
const voice = new Voice({
  Rec, synth, Utterance: class { constructor(t) { this.text = t; } }, settings: () => ({ lang: 'en-US', wake: cfg.wake, name: '', speed: cfg.speed }),
  times: { silence: 1200, settled: 170, sure: 90, hanging: 1500, idle: 7000, follow: 10000, tail: 160, more: 6000 },
  on: {
    state: (v) => {
      body.dataset.state = v; body.classList.toggle('listening', v === 'listening'); orb.set(LOOK[v]); app.send('state', { v, heard: $('#heard').textContent });
      if (mic) engine({ t: 'mode', mode: hearing() }); engine({ t: 'strict', on: !!voice.asking });
      if (v === 'listening') { quietTill = 0; $('#extra').hidden = true; if (current()) show('', current().text); else { stay = false; show('', 'Listening'); } up(); } else if (v === 'thinking' || v === 'speaking') up(); else if (v === 'asleep' || v === 'off') { away(v === 'asleep' && !gone ? 500 : 0); if (saying && !tucked) { clearTimeout(saying.t); saying.t = setTimeout(tuck, 3000); } }
      if (v === 'off') { engine({ t: 'mode', mode: 'off' }); if (cfg.always) setTimeout(ears, 200); else closeMic(); }
      setTimeout(pump, 120);
    },
    heard: (t) => { if (voice.state === 'listening') show(t, current()?.kind === 'question' ? current().text : ''); }, saying: (t) => { telling = null; if ($('#permit').hidden) show(undefined, t); }, chime, other: (n) => app.send('took', `somebody else talked, ignored${n < 0 ? '' : `, ${n.toFixed(2)}`}`), cut: () => app.send('took', 'you talked over the answer, so it stopped'), submit: (t, o) => { took.sent = Date.now(); ask(t, o); }, repeat: () => { chime('wake'); show('', 'Say that again?'); app.send('took', 'not understood, asked again'); }, sure: (c, u) => { if (u) app.send('took', `unsure of the words, ${c.toFixed(2)}`); },
    // Goes back to listening when you had only paused. Not once it has started to do something.
    redo: () => { const j = latest; if (j?.full && front === j) { front = null; return 'new'; } if (!j || j.worked || (front && front !== j)) return false; if (jobs.has(j)) stop(j); front = null; return true; }, woke: () => post('/api/warm'), held: () => { if (telling) results.unshift(telling); telling = null; }, busy: () => jobs.size > 0,
    // Stop: the request in front. Next: you went on to something else, so an answer nobody is listening to ends, but work goes on.
    stop: () => { if (front) stop(front); front = null; }, next: () => { const j = front; front = null; if (j && !j.worked) stop(j); },
    idle: () => { if (mic) mic.parts = []; }, gone: () => { gone = true; quietTill = Date.now() + 600000; stay = false; telling = null; if (saying && asks[0] === saying) { clearTimeout(saying.t); tucked = saying; } $('#pick').hidden = $('#permit').hidden = true; show('', ''); app.send('card', false); away(0); }, answer: (t) => reply(t), quit: () => { const q = asks[0]; if (q) stop(q.job); }, deny: () => answerPermit(false, true), allow: () => answerPermit(true, true), unsure: () => { $('#phint').textContent = 'I am not sure that was you. Say \u201cYes, approve it\u201d or click.'; }, error: problem,
  },
});
const stop = (j) => { j.stopped = true; if (j.id) post('/api/stop', { chat: j.id }); };
function closeMic() { const c = micCtx; micCtx = null; c?.close().catch(() => {}); if (!stream) return; stream.getTracks().forEach((t) => { t.onended = null; t.stop(); }); stream = null; micOn = false; }
// The microphone can go silent without an error, for example after a call in another app or after sleep. Then it is opened again.
async function reopen(why) { triedAt = Date.now(); tries++; fine = true; if (tries === 3) problem('I get no sound from the microphone. Check the input in System Settings, Sound.'); if (tries === 1) app.send('ears', `${why}, opening the microphone again`); closeMic(); await openMic(); }
function lookAtMic() {
  if (!line || opening || starting) return; if (voice.state === 'off') { if (cfg.always) ears(); return; } if (!voice.want) return;
  const now = Date.now(), wait = Math.min(300000, 10000 * 2 ** Math.min(tries, 5)); if (now - triedAt < wait) return; if (!stream) return reopen('the microphone is closed');
  if (now - lastPcm > 5000) reopen('no sound arrives'); else if (now - lastSound > 20000) reopen('only silence arrives');
}
setInterval(lookAtMic, 4000);
let starting = false;
async function ears() { if (!line || voice.state !== 'off' || !cfg.always) return; if ((await openMic()) && voice.state === 'off' && !starting) { starting = true; await voice.start({ handsFree: true }); starting = false; } }
async function talk() {
  if (dictating) return dictate(); if (voice.state === 'speaking') { voice.interrupt(); voice.flush(); return voice.listen(); } if (voice.state === 'thinking') { const j = front; front = null; if (j) j.worked = true; voice.hush(); voice.reset(); voice.flush(); return voice.listen(); } if (voice.state === 'listening') return voice.sleep();
  if (!(await openMic())) return; chime('wake'); post('/api/warm'); if (voice.state === 'asleep') { voice.flush(); voice.listen(); } else voice.start({ handsFree: cfg.always }).then(() => { if (voice.state === 'asleep') voice.listen(); });
}
async function ask(text, { back: quiet = false, unsure = false } = {}) {
  if (/^(please )?((start|take|begin) )?(a )?(dictate|dictation|dictating)( mode| now)?[.!]?$|^(type|write) (down )?what i('m| am)? say(ing)?[.!]?$/i.test(text)) { voice.hush(); voice.reset(); voice.sleep(); return dictate(); }
  if (/^(?:please |can you |now )*(?:(?:learn|train|recogni[sz]e|remember|teach you)(?: to know)? (?:my|your) voice|(?:start )?(?:the )?voice training|(?:only|just) (?:listen|answer|respond)(?: only)? to (?:me|my voice)|(?:listen|answer|respond) only to (?:me|my voice))[.!?]?$/i.test(text.trim())) { voice.hush(); voice.reset(); voice.sleep(); return lessonCard(); }
  if (/^(?:please )?(?:approve(?:d| it)?|allow(?: once| it)?|confirm(?:ed)?|deny|denied|do not allow)[.!?]?$/i.test(text.trim())) { voice.hush(); voice.reset(); let q = asks[0]; if (!q) { const pending = tasks.filter(t => t.pending?.type === 'approval'); if (pending.length === 1) { presentTask(pending[0]); return; } } if (q) { quietTill = 0; if (tucked) untuck(); voice.askUser(q.kind === 'approval' ? (q.voice ? `${q.title} Say approve or deny.` : `${q.title} Please click Allow.`) : q.text, q.kind === 'approval' ? { permit: true, voice: !!q.voice } : {}); } else { voice.sleep(); problem('No approval is selected. Check the pending tasks.'); } return; }
  const normalized = (t) => t.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+/g, ' ').trim();
  if ([...jobs].some((j) => normalized(j.text) === normalized(text)) || asks.some((q) => normalized(q.job.text) === normalized(text))) { voice.reset(); voice.sleep(); return; }
  if (Date.now() - lastUse > 300000 && !jobs.size) chatId = null; lastUse = Date.now(); if (!quiet) show(text, ''); const j = { text, full: '', worked: false, at: Date.now(), n: ++asked }; if (!quiet) front = latest = j; jobs.add(j); let final = null;
  const spoken = (d) => { if (!j.full && front === j) took.text = Date.now(); j.full += d; if (front === j) voice.say(d); };
  try {
    const r = await post('/api/ask', { chat: chatId, text, voice: true, mode: 'chat', unsure }), rd = r.body.pipeThrough(new TextDecoderStream()).getReader(); let buf = '';
    for (;;) { const { value, done } = await rd.read(); if (done) break; buf += value; const ls = buf.split('\n'); buf = ls.pop(); for (const l of ls) if (l) { const m = JSON.parse(l);
      if (m.type === 'chat') { chatId = m.id; j.id = m.job; if (j.stopped) stop(j); } else if (m.type === 'question' || m.type === 'approval') { back(j); if (!asks.some((q) => q.id === m.id)) { const duplicate = m.type === 'approval' && asks.some((q) => q.kind === 'approval' && q.title === m.title && q.detail === m.detail); if (duplicate) { j.declined = true; await post('/api/approve', { id: m.id, yes: false }); } else { asks.push({ ...m, actionKind: m.kind, kind: m.type, job: j, text: m.type === 'approval' ? m.title : m.text }); pump(); } } } else if (m.type === 'answered' || m.type === 'approved') settled(m.id);
      else if (m.type === 'step') { j.worked = true; if (front === j) { if ($('#permit').hidden) show(undefined, m.text); j.wait ||= setTimeout(() => back(j), 900); } } else if (m.type === 'text') { if (j.worked && front === j) clearTimeout(j.wait); spoken(m.text); } else if (m.type === 'done') final = m.turn; else if (m.type === 'error') final = { error: m.text }; } }
  } catch { final = { error: 'Something went wrong. Please try again.' }; }
  clearTimeout(j.wait); for (const q of [...asks]) if (q.job === j) settled(q.id); jobs.delete(j); lastUse = Date.now(); if (j.stopped || final?.stopped || (j.declined && /^Okay, I left it/.test(final?.text))) { if (front === j) front = null; return pump(); } // You know that already.
  const long = /```|^\s*\|/m.test(j.full) || j.full.length > 700;
  if (front === j) { front = null; if (long) { stay = false; $('#extra').hidden = false; } if (final?.error) voice.back = voice.handsFree ? 'asleep' : null; voice.finish(final?.error ? final.error : 'Done.'); }
  else { app.send('talking', saidNow = true); results.push({ text: j.text, say: final?.error ? `${topic(j.text)} did not work: ${final.error}` : final?.text || 'Done.', long, late: asked > j.n || results.length > 0 || Date.now() - j.at > 60000 }); pump(); }
}
// A long result is read out only in part.
const brief = (t) => { if (t.length < (calm() ? 260 : 600)) return t; const p = t.replace(/```[^]*?```/g, '').slice(0, calm() ? 220 : 420), i = Math.max(p.lastIndexOf('. '), p.lastIndexOf('! '), p.lastIndexOf('? '), p.lastIndexOf('\n')); return `${p.slice(0, i > (calm() ? 40 : 120) ? i + 1 : 420)} The rest is in the chat.`; };
const topic = (t) => { const big = (x) => x.replace(/^./, (c) => c.toUpperCase()), w = t.replace(/[?.!]+$/, '').split(/\s+/); return big(w.slice(0, 7).join(' ')); };
// The request in front goes to the background.
function back(j) { clearTimeout(j.wait); if (front !== j) return; front = null; voice.detach('On it.'); }

// Says results and asks questions one at a time, only when nobody is talking.
const current = () => (saying && !tucked && asks[0] === saying ? saying : null);
function pump() {
  if (!voice.free || dictating || lesson || Date.now() < quietTill) return; // Sent away: results and questions wait a little.
  if (asks.length && asks[0] !== saying) { const q = saying = asks[0]; tucked = null; stay = true; up(); app.send('card', true); q.t = setTimeout(tuck, 60000); chime('wake');
    if (q.kind === 'question') { const box = $('#pick'), o = q.options || []; box.replaceChildren(...o.map((x) => { const b = document.createElement('button'); b.textContent = x; b.onclick = () => reply(x); return b; })); box.hidden = !o.length; show('', q.text); voice.askUser(o.length ? `${q.text} ${o.join(', ')}?` : q.text); }
    else { $('#ptitle').textContent = q.title; $('#pdetail').textContent = q.detail; $('#phint').textContent = ''; $('#permit').hidden = false; show('', ''); voice.askUser(q.voice ? `${q.title} Say approve or deny.` : `${q.title} Please click to allow it.`, { permit: true, voice: !!q.voice }); } return; }
  const r = results[0]; if (!r || asks.length) return; if (voice.state === 'listening' && voice.viaWake) return; telling = results.shift(); up(); chime('done'); if (r.long) $('#extra').hidden = false; voice.announce(brief(r.late && r.text ? `${topic(r.text)}: ${r.say}` : r.say), !!r.text); tellSay();
}
setInterval(pump, 700); setInterval(tellSay, 300);
function settled(id) { const i = asks.findIndex((q) => q.id === id); if (i < 0) return; const [q] = asks.splice(i, 1); drawTasks(tasks.map(t => t.id === q.job.id ? { ...t, needs: '', quiet: true } : t)); if (saying !== q) return; clearTimeout(q.t); saying = tucked = null; stay = false; $('#yes').disabled = $('#no').disabled = false; app.send('card', false); $('#pick').hidden = $('#permit').hidden = true; show('', ''); voice.asked(); if (['asleep', 'off'].includes(voice.state)) away(300); setTimeout(pump, 200); }
function reply(t) { const q = asks[0]; if (q?.kind === 'question') post('/api/answer', { id: q.id, text: t }); }
// A question nobody answers does not stay in the way: only the small list stays, and a click there brings it back.
let tucked = null; function tuck() { const q = saying; if (!q || asks[0] !== q || tucked) return; clearTimeout(q.t); if (!['asleep', 'off'].includes(voice.state) || voice.now) { q.t = setTimeout(tuck, 3000); return; } 
  // Keep the single existing approval pending, without another toast or spoken prompt. The server expires it.
  tucked = q; stay = false; $('#permit').hidden = $('#pick').hidden = true; show('', ''); app.send('card', false); away(0); }
function untuck() { const q = tucked; if (!q || asks[0] !== q) return; tucked = null; stay = true; if (q.kind === 'approval') $('#permit').hidden = false; else { $('#pick').hidden = !(q.options || []).length; show('', q.text); } show(); up(); app.send('card', true); q.t = setTimeout(tuck, 30000); }
async function answerPermit(yes, spoken = false) { const q = asks[0]; if (q?.kind !== 'approval' || q.sending || (spoken && yes && !q.voice)) return; q.sending = true; q.job.declined = !yes; $('#yes').disabled = $('#no').disabled = true;
  try { const res = await post('/api/approve', { id: q.id, yes }); if (!res.ok) throw new Error('Approval could not be sent.'); const data = await res.json(); if (!data.ok) { settled(q.id); problem('That approval has expired. No action was taken.'); return; } q.job.declined = !yes; settled(q.id); }
  catch { if (asks.includes(q)) { q.sending = false; q.job.declined = false; $('#yes').disabled = $('#no').disabled = false; if (!tucked) show('', 'Could not send your approval. Please try once more.'); } }
}

// Dictation: what you say is typed into the app in front. Fillers go, and "scratch that" removes the last sentence.
async function dictate() {
  if (dictating) return typed(); if (!(await openMic())) return; if (voice.state !== 'off') { voice.hush(); voice.sleep(); } dictating = { parts: [], now: '' }; engine({ t: 'flush' }); engine({ t: 'mode', mode: 'talk' }); stay = true; up(); orb.set(LOOK.listening); chime('wake'); show('', 'Go ahead, I am typing what you say.'); app.send('dictating', true); wait4();
}
const wait4 = (ms = 8000) => { clearTimeout(dictating.t); dictating.t = setTimeout(typed, ms); };
function dictated(text, final) { const d = dictating; d.now = final ? '' : text; if (final) d.parts.push(text); show('', tidy([...d.parts, d.now].join(' '), cfg.words).slice(-260) || '...'); wait4(final ? 3500 : 8000); if (final && /\b(stop|end|finish) dictation\b/i.test(text)) typed(); }
function typed() { const d = dictating; if (!d) return; clearTimeout(d.t); dictating = null; stay = false; const t = tidy([...d.parts, d.now].join(' ').replace(/[,.]?\s*(stop|end|finish) dictation\b.*$/i, ''), cfg.words); if (t) app.send('type', t); chime('sleep'); show('', t ? '' : 'I heard nothing.'); app.send('dictating', false); engine({ t: 'flush' }); engine({ t: 'mode', mode: voice.state === 'off' ? 'off' : hearing() }); orb.set(LOOK[voice.state]); away(t ? 200 : 1500); }

// ---- Learning your voice, like Siri does: say "Hey Mohit" five times and read two lines.
let lesson = null; const LINES = [...Array(5).fill('\u201cHey Mohit\u201d'), 'What is the weather like in Berlin today?', 'Find my rental contract and send it to me by email.'];
const AGAIN = { quiet: 'Too quiet. Come a little closer.', short: 'That was very short. Say it once more.', phrase: 'I did not catch that. Only say \u201cHey Mohit\u201d.', sentence: 'Please read the whole line.' };
function lessonDraw(label, line, note = '', step = -1, go = '', later = '') {
  $('#train').hidden = false; $('#train').classList.toggle('long', line.length > 24); $('#tlabel').textContent = label; $('#tline').textContent = line; $('#tnote').textContent = note; $('#tnote').classList.toggle('calm', !lesson?.on); $('#tdots').replaceChildren(...(step < 0 ? [] : LINES.map((_, i) => { const d = document.createElement('li'); if (i < step) d.className = 'on'; return d; })));
  $('#tgo').textContent = go; $('#tgo').hidden = !go; $('#tlater').textContent = later; $('#tlater').hidden = !later; $('#tbuttons').hidden = !(go || later); $('#permit').hidden = $('#pick').hidden = $('#extra').hidden = true; show('', ''); stay = true; up(); app.send('card', true);
}
// offered: it came by itself. Then it goes away again when you do nothing.
function lessonCard(offered = false, note = '') { if (lesson?.on || (offered && (!voice.free || asks.length || dictating || !['asleep', 'off'].includes(voice.state)))) return; lesson = { on: false }; lessonDraw('So that I answer only to you', 'Let me learn your voice', note || 'It takes about 20 seconds, best without other people talking.', -1, 'Start', 'Later'); lessonWait(offered ? 30000 : 90000); }
function lessonWait(ms) { clearTimeout(lesson.t); lesson.t = setTimeout(() => lessonEnd(), ms); }
function lessonAsk(step, note = '') { lessonDraw(step < 5 ? `Say this, ${step + 1} of 5` : `Read this aloud, ${step - 4} of 2`, LINES[step], note, step, '', 'Cancel'); lessonWait(45000); }
function lessonStart() { lesson = { on: true }; voice.hush(); if (!['asleep', 'off'].includes(voice.state)) voice.sleep(); app.send('learn', true); orb.set(LOOK.listening); lessonAsk(0); }
function lessonEnd(ms = 0) { if (!lesson) return; clearTimeout(lesson.t); if (lesson.on) app.send('learn', false); lesson = null; const close = () => { if (lesson) return; $('#train').hidden = true; show('', ''); stay = false; app.send('card', false); orb.set(LOOK[voice.state]); away(0); }; ms ? setTimeout(close, ms) : close(); }
function lessonHeard(v) {
  if (!lesson?.on) return; if (v.done) { chime('done'); lesson.on = false; lessonDraw('Done', 'Now I answer only to you', 'Try it: \u201cHey Mohit, what time is it?\u201d', 7); return lessonEnd(6000); }
  if (v.failed) { lesson.on = false; chime('sleep'); lessonDraw('That did not work yet', 'Let us try once more', v.failed === 'mixed' ? 'The recordings did not all sound like the same voice. Say it normally, with nobody else talking.' : 'I could not hear you well. Come a little closer.', -1, 'Start again', 'Later'); return lessonWait(60000); }
  if (v.wait) { chime('wake'); lessonDraw('One moment', 'Making your voice profile', '', 7); return lessonWait(60000); }
  if (!v.again) chime('wake'); lessonAsk(v.step, AGAIN[v.again] || '');
}
$('#tgo').onclick = lessonStart; $('#tlater').onclick = () => lessonEnd();

// The list of running tasks, each with its own stop button.
function presentTask(t) {
  const m = t.pending; if (!m || m.type !== 'approval') return app.send('chat');
  const existing = asks.find(q => q.id === m.id);
  if (existing) { if (existing === tucked) untuck(); else if (existing === saying) up(); return; }
  const j = [...jobs].find(j => j.id === t.id) || { id: t.id, text: t.text, external: true };
  asks.push({ ...m, actionKind: m.kind, kind: m.type, job: j, text: m.title });
  quietTill = 0; voice.hush(); voice.reset(); voice.sleep(); pump();
}
function drawTasks(list) {
  const was = tasks.filter((t) => !t.quiet || t.needs).length; tasks = list; const visible = list.filter((t) => !t.quiet || t.needs); $('#tasks').replaceChildren(...visible.slice(-4).map((t) => { const r = document.createElement('div'), n = document.createElement('span'), s = document.createElement('small'), x = document.createElement('button'); n.textContent = t.text; s.textContent = t.needs ? 'Needs you, click here' : t.step || 'Working'; r.className = t.needs ? 'needs' : ''; if (t.needs) { n.onclick = s.onclick = () => { if (tucked?.job.id === t.id) untuck(); else if (saying?.job.id === t.id) { if (tucked) untuck(); else up(); } else presentTask(t); }; n.style.cursor = s.style.cursor = 'pointer'; } x.textContent = '\u00d7'; x.setAttribute('aria-label', `Stop: ${t.text}`); x.onclick = () => post('/api/stop', { chat: t.id }); r.append(n, s, x); return r; }));
  app.send('tasks', list.length); if (!!was !== !!visible.length && ['asleep', 'off'].includes(voice.state) && !stay) away(visible.length ? 0 : 200);
}

$('#yes').onclick = () => answerPermit(true); $('#no').onclick = () => answerPermit(false); $('#more').onclick = () => { app.send('chat'); away(); }; $('#ball').onclick = () => (dictating ? typed() : talk());
// The empty space around the orb lets clicks through to whatever is behind it.
let over = false; addEventListener('mousemove', (e) => { const el = document.elementFromPoint(e.clientX, e.clientY), b = $('#ball').getBoundingClientRect(); const near = el?.closest?.('#card, #tasks') || (!body.classList.contains('mini') && Math.hypot(e.clientX - b.x - b.width / 2, e.clientY - b.y - b.height / 2) < 62); if (over !== !!near) { over = !!near; app.send('mouse', over); } }); setInterval(() => { over = null; }, 3000);
app.on((name, v) => {
  if (name === 'train') lessonCard(!!v); else if (name === 'learn') lessonHeard(v); else if (name === 'stop' && lesson) lessonEnd(); else if (name === 'stop' && saying && !$('#card').hidden && !tucked) { voice.leave(); } else if (name === 'aloud') { spokenBy.get(v?.id)?.(v); } else if (name === 'ears') { if (voice.want && stream && !opening) reopen(v); } else if (name === 'talk') talk(); else if (name === 'dictate') dictate(); else if (name === 'stop') { if (dictating) { clearTimeout(dictating.t); dictating.parts = []; dictating.now = ''; return typed(); } if (['speaking', 'thinking'].includes(voice.state)) { voice.on.stop(); voice.hush(); voice.reset(); voice.flush(true); if (voice.asking && voice.question?.permit) answerPermit(false); voice.handsFree ? voice.sleep() : voice.end(); } } else if (name === 'problem') problem(v);
  else if (name === 'training') { training = !!v; if (training) openMic().then((ok) => { if (ok && training) engine({ t: 'mode', mode: 'sleep' }); }); else { engine({ t: 'mode', mode: voice.want ? hearing() : 'off' }); if (!voice.want && !cfg.always) closeMic(); } }
  else if (name === 'silent') { silent = !!v; if (hush) hush.gain.value = silent ? 0 : 1; } else if (name === 'run') ask(v, { back: true });
  else if (name === 'say') { voice.announce(v); } else if (name === 'try') { Object.assign(cfg, v); voice.hush(); voice.announce("Hi, I'm Mohit. This is how I sound."); }
  else if (name === 'config') { cfg = { ...cfg, ...v }; setOwn(cfg.own); if (cfg.always) ears(); else if (voice.state === 'asleep') voice.end(); }
});
const ev = new EventSource('/api/events'); ev.onmessage = (e) => { const m = JSON.parse(e.data); if (m.type === 'jobs') { drawTasks(m.jobs); for (const q of [...asks]) if (q.job.external && !m.jobs.some(t => t.pending?.id === q.id)) settled(q.id); } if (m.type === 'alert') { results.push({ text: '', say: m.text }); pump(); if (voice.state === 'off') away(6000); } };
window.orbTest = { voice, orb, show, up, away, problem, drawTasks, asks, results, pump };

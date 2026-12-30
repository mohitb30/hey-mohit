// Voice ID: tells your voice from others, offline. Two small models each describe a voice as a list of numbers.
// Your profile is made from five times "Hey Mohit" and two sentences. It stays on this Mac.
const fs = require('node:fs'), path = require('node:path');
const RATE = 16000, MODELS = { titanet: 'nemo_en_titanet_small.onnx', resnet: 'wespeaker_en_voxceleb_resnet34_LM.onnx' };
// The lines. CALL: the wake phrase alone. LONG: phrase and request together, which must also match. FOLLOW: what you say after an answer.
// STRICT: a one-word yes to a question. YESLINE: a longer yes, which tells more. SHORT: a word or two. FIRST: the request right after a call that was yours.
const CALL = 0.95, LONG = 1.1, FOLLOW = 1, STRICT = 0.95, YESLINE = 1.08, SHORT = 0.85, FIRST = 0.8, PAIR = 0.5;
const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
const unit = (v) => { const l = Math.hypot(...v) || 1; return Array.from(v, (x) => x / l); };
const mean = (l) => unit(l[0].map((_, i) => l.reduce((s, v) => s + v[i], 0)));
const round = (v) => v.map((x) => +x.toFixed(4));

// Only the part where somebody talks, turned up to the same loudness.
function voiced(x) {
  const n = Math.floor(x.length / 320), p = []; for (let i = 0; i < n; i++) { let s = 0; for (let j = i * 320; j < (i + 1) * 320; j++) s += x[j] * x[j]; p.push(Math.sqrt(s / 320)); }
  if (!n) return x; const top = [...p].sort((a, b) => b - a)[Math.floor(n / 12)] || 0, on = p.map((v) => v > top * 0.12), a = on.indexOf(true), b = on.lastIndexOf(true); if (a < 0) return x;
  const cut = x.slice(Math.max(0, (a - 4) * 320), Math.min(x.length, (b + 5) * 320)), g = Math.min(60, 0.12 / Math.max(1e-4, top * 0.8)); return cut.map((v) => Math.max(-1, Math.min(1, v * g)));
}
// How the same words sound from across the room. With this in the profile you are recognized there too.
function far(x) {
  let seed = 5; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }, o = Float32Array.from(x, (v) => v * 0.6); let g = 0.55;
  for (let k = 0; k < 14; k++) { const d = Math.floor(180 + k * 330 + rnd() * 200); for (let i = d; i < x.length; i++) o[i] += x[i - d] * g * 0.6 * (k % 2 ? -1 : 1); g *= 0.8; }
  let p = 0; for (const v of o) p += v * v; const r = Math.sqrt(p / o.length); for (let i = 0; i < o.length; i++) o[i] += (rnd() - 0.5) * r * 0.35; return o;
}

class VoiceId {
  constructor(lib, dir, provider = 'cpu') { this.lib = lib; this.dir = dir; this.provider = provider; this.nets = {}; }
  get names() { return Object.keys(MODELS).filter((n) => fs.existsSync(path.join(this.dir, MODELS[n]))); }
  net(n) { return (this.nets[n] ||= new this.lib.SpeakerEmbeddingExtractor({ model: path.join(this.dir, MODELS[n]), numThreads: 2, provider: this.provider })); }
  print(pcm, only = this.names) { const r = {}; for (const n of only) { const e = this.net(n), s = e.createStream(); s.acceptWaveform({ samples: pcm, sampleRate: RATE }); s.inputFinished(); const v = Array.from(e.compute(s, false)); if (v.every(Number.isFinite)) r[n] = unit(v); } return r; }
  // Between 0 and 2. how: 'ph' for the wake phrase, 'all' for anything else.
  // 1 means as close as the closest few of 52 other voices come, so it is the same line in a quiet and in an echoing room.
  match(p, me, how) { const near = this.raw(p, me, how), away = this.raw(p, me, `${how}f`), b = me.base; return b ? 1 + Math.max(near - b[how], away - b[`${how}f`]) : Math.max(near, away); }
  raw(p, me, how) { let s = 0, n = 0; for (const k of Object.keys(p)) { const m = me.nets?.[k]?.[how]; if (m) { s += dot(p[k], m); n++; } } return n ? (s / n) * 2 : 0; }
  known(me) { return this.names.filter((n) => me?.nets?.[n]); }
  score(pcm, me, how = 'all') { const x = voiced(pcm), p = this.print(x, this.known(me)); return { score: how === 'any' ? Math.max(this.match(p, me, 'ph'), this.match(p, me, 'all')) : this.match(p, me, how), secs: x.length / RATE, p }; }
  // The profile. Nothing is saved when the recordings do not sound like one person, or when strangers would pass too.
  enroll(phrases, sentences) {
    const ph = phrases.map(voiced), se = sentences.map(voiced), near = [...ph, ...se].map((x) => this.print(x)), away = [...ph, ...se].map((x) => this.print(far(x))), k = ph.length, me = { v: 2, nets: {} };
    for (const n of this.names) { const a = near.map((p) => p[n]), f = away.map((p) => p[n]); if (a.some((x) => !x)) continue; me.nets[n] = { ph: mean(a.slice(0, k)), all: mean(a), phf: mean(f.slice(0, k)), allf: mean(f) }; }
    if (!Object.keys(me.nets).length) return { ok: false, why: 'quiet' };
    const all = this.crowd(), names = Object.keys(me.nets), third = (l) => l.sort((a, b) => b - a)[2] ?? 0.8, part = (c) => Object.fromEntries(names.map((n) => [n, c[n]])); me.base = {};
    for (const how of ['ph', 'all']) { me.base[how] = +third(all.map((c) => this.raw(part(c.near), me, how))).toFixed(3); me.base[`${how}f`] = +third(all.map((c) => this.raw(part(c.far), me, `${how}f`))).toFixed(3); }
    // Every pair of recordings must sound like one person, and more like you than like the others.
    const pairs = []; for (let i = 0; i < near.length; i++) for (let q = i + 1; q < near.length; q++) pairs.push(names.reduce((t, n) => t + dot(near[i][n], near[q][n]), 0) * 2 / names.length); const own = near.slice(0, k).map((p, i) => { const o = { nets: {}, base: me.base }; for (const n of names) o.nets[n] = { ph: mean(near.slice(0, k).filter((_, x) => x !== i).map((x) => x[n])), phf: me.nets[n].phf.map(() => 0) }; return this.match(p, o, 'ph'); }).sort((a, b) => a - b);
    const info = { own: own.map((x) => +x.toFixed(2)), pair: +Math.min(...pairs).toFixed(2), base: me.base }; if (info.pair < PAIR || own[1] < 1) return { ok: false, why: 'mixed', ...info };
    for (const n of Object.values(me.nets)) for (const q of Object.keys(n)) n[q] = round(n[q]); return { ok: true, me, ...info };
  }
  crowd() { if (!this.people) try { this.people = JSON.parse(fs.readFileSync(path.join(__dirname, 'voices.json'), 'utf8')).map((c) => Object.fromEntries(Object.entries(c).map(([q, p]) => [q, Object.fromEntries(Object.entries(p).map(([n, v]) => [n, v.map((x) => x / 1000)]))]))); } catch { this.people = []; } return this.people; }
  // It gets used to how you sound today, a little each time it is very sure.
  adapt(me, p) { for (const [n, v] of Object.entries(p)) { const m = me.nets[n]; if (m) m.all = round(unit(m.all.map((x, i) => x * 15 + v[i]))); } }
}
module.exports = { VoiceId, voiced, far, MODELS, CALL, LONG, FOLLOW, STRICT, YESLINE, SHORT, FIRST };

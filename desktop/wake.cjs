// Listens for "Hey Mohit" with a small network that was trained on many voices, more than half of them Indian.
// It judges the sound itself, so it does not matter how a speech model would spell the name.
// mel.onnx and ear.onnx come from openWakeWord (the ear is Google's speech embedding). mohit.onnx was trained for this app.
const path = require('node:path');
const STEP = 1280, NEED = (76 + 3) * 160, FRAMES = 16, RING = NEED + (FRAMES - 1) * STEP, DIM = 96;

class Wake {
  constructor(libs, dir = path.join(__dirname, 'wake')) { this.ort = require(libs ? path.join(libs, 'onnxruntime-node') : 'onnxruntime-node'); this.dir = dir; this.ring = new Float32Array(RING); this.fresh = 0; this.rows = []; this.last = 0; this.gone = 0; this.chain = Promise.resolve(); this.waiting = 0; this.turn = 0; }
  async load() { const o = { intraOpNumThreads: 1, interOpNumThreads: 1, executionProviders: ['cpu'] }, f = (n) => this.ort.InferenceSession.create(path.join(this.dir, n), o); [this.mel, this.ear, this.net] = await Promise.all([f('mel.onnx'), f('ear.onnx'), f('mohit.onnx')]); return this; }
  reset() { this.turn++; this.rows = []; this.last = 0; this.ring.fill(0); this.fresh = 0; }
  // After a call the past is forgotten, so the same words cannot count twice.
  forget() { this.turn++; this.rows = []; this.last = 0; for (let i = 0; i < RING; i++) this.ring[i] = (Math.random() - 0.5) * 0.001; }
  // w: the next sound. on: somebody is talking. tell(both, score, heard: the last 1.6 seconds up to there): called for each step of 80 ms while somebody talks.
  feed(w, on, tell) {
    this.ring.copyWithin(0, w.length); this.ring.set(w, RING - w.length); this.fresh += w.length; this.gone = on ? 0 : this.gone + w.length;
    if (this.gone > 8000) { this.rows = []; this.last = 0; return; } if (this.fresh < STEP) return;
    const steps = Math.floor(this.fresh / STEP), left = this.fresh - steps * STEP; this.fresh = left; if (this.waiting > 6) { this.rows = []; return; }
    // At the start of speech the two seconds before it are read as well.
    const n = this.rows.length + steps >= FRAMES && this.rows.length ? steps : FRAMES, end = RING - left, cut = this.ring.slice(Math.max(0, end - NEED - (n - 1) * STEP), end), turn = this.turn, heard = this.ring.slice(Math.max(0, end - 25600), end); const count = Math.floor((cut.length - NEED) / STEP) + 1; this.rows.length = Math.min(FRAMES, this.rows.length + count); this.waiting++;
    this.chain = this.chain.then(async () => { try { const score = await this.score(cut, count, turn); if (turn === this.turn && score !== null) { const both = Math.min(score, this.last); this.last = score; tell(both, score, heard); } } finally { this.waiting--; } }).catch(() => {});
  }
  // The best score, twice in a row, in a short recording of the phrase.
  async best(pcm) {
    const pad = new Float32Array(RING + 5120); for (let i = 0; i < pad.length; i++) pad[i] = (Math.random() - 0.5) * 0.001; const x = new Float32Array(pad.length + pcm.length); x.set(pad.subarray(0, RING)); x.set(pcm, RING); x.set(pad.subarray(RING), RING + pcm.length);
    const w = Object.assign(Object.create(Wake.prototype), { ort: this.ort, mel: this.mel, ear: this.ear, net: this.net, turn: 0 }); let top = 0, last = 0;
    for (let e = RING; e <= x.length; e += STEP) { const s = await w.score(x.slice(e - RING, e), FRAMES, 0); if (s === null) continue; top = Math.max(top, Math.min(s, last)); last = s; } return top;
  }
  async score(x, count, turn) {
    const T = this.ort.Tensor, pcm = x.map((v) => v * 32767), m = (await this.mel.run({ input: new T('float32', pcm, [1, pcm.length]) }))[this.mel.outputNames[0]].data, rows = m.length / 32, n = Math.min(count, Math.floor((rows - 76) / 8) + 1), b = new Float32Array(n * 76 * 32);
    for (let i = 0; i < n; i++) for (let j = 0; j < 76 * 32; j++) b[i * 76 * 32 + j] = m[i * 8 * 32 + j] / 10 + 2;
    const e = (await this.ear.run({ input_1: new T('float32', b, [n, 76, 32, 1]) }))[this.ear.outputNames[0]].data; if (turn !== this.turn) return null;
    if (count >= FRAMES || !this.seen) this.seen = []; for (let i = 0; i < n; i++) this.seen.push(Float32Array.from(e.subarray(i * DIM, (i + 1) * DIM))); this.seen = this.seen.slice(-FRAMES); if (this.seen.length < FRAMES) return null;
    const f = new Float32Array(FRAMES * DIM); this.seen.forEach((r, i) => f.set(r, i * DIM)); const y = (await this.net.run({ x: new T('float32', f, [1, FRAMES, DIM]) })).y.data[0]; return 1 / (1 + Math.exp(-y));
  }
}
module.exports = { Wake };

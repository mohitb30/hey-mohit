import test from 'node:test'; import assert from 'node:assert/strict'; import { createRequire } from 'node:module'; import Module from 'node:module';
const load = Module._load; Module._load = (n, ...r) => (n === 'sherpa-onnx-node' ? {} : load(n, ...r)); const { after } = createRequire(import.meta.url)('../desktop/speech.cjs');
const r = (...w) => ({ tokens: w.map(([t]) => ` ${t}`), timestamps: w.map(([, at]) => at), text: w.map(([t]) => t).join(' ') });
test('cuts the wake phrase off, however it was spelled', () => {
  assert.equal(after(r(['Hey', 0.3], ['Maurice,', 0.5], ['open', 1.1], ['my', 1.3], ['calendar.', 1.5]), 1.2), 'Open my calendar.');
  assert.equal(after(r(['Hey', 0.3], ['Mo', 0.5], ['hit', 0.7], ['what', 1.0], ['time', 1.2], ['is', 1.4], ['it?', 1.5]), 1.2), 'What time is it?');
  assert.equal(after(r(['Hey', 0.3], ['Mohit.', 0.5]), 1.1), ''); assert.equal(after(r(['Movitt', 0.2]), 0.6), ''); assert.equal(after(r(['Yeah.', 0.1]), 0.3), '');
  assert.equal(after(r(['Hey', 0.3], ['Mo', 0.5], ['it', 0.95]), 0.9), '');
  assert.equal(after(r(), 0.4), ''); // nothing was understood after it
  assert.equal(after(r(['Emo', 0.3], ['stop.', 0.9]), 1.1), 'Stop.');
});

const { VoiceId, CALL, LONG } = createRequire(import.meta.url)('../desktop/voiceid.cjs'), { Speech } = createRequire(import.meta.url)('../desktop/speech.cjs');
// A made-up voice model: the pitch of a tone is the voice.
const tone = (hz, secs = 1, loud = 0.3) => Float32Array.from({ length: 16000 * secs }, (_, i) => Math.sin(i * hz * 2 * Math.PI / 16000) * loud);
function fakeId() { const v = new VoiceId({}, '/nowhere'), at = (x) => { let f = 0, top = -1; for (let h = 100; h <= 1100; h += 10) { let a = 0, b = 0; for (let i = 0; i < 1600; i++) { a += x[i] * Math.cos(i * h * 2 * Math.PI / 16000); b += x[i] * Math.sin(i * h * 2 * Math.PI / 16000); } if (a * a + b * b > top) { top = a * a + b * b; f = h / 100; } } const u = Array.from({ length: 12 }, (_, i) => Math.exp(-((i - f) ** 2) / 3)), l = Math.hypot(...u); return u.map((q) => q / l); }; Object.defineProperty(v, 'names', { get: () => ['titanet'] }); v.print = (x) => ({ titanet: at(x) }); v.people = [350, 400, 450, 500, 700, 900].map((h) => ({ near: { titanet: at(tone(h)) }, far: { titanet: at(tone(h)) } })); return v; }
test('the voice profile lets you in and keeps others out', () => {
  const v = fakeId(), got = v.enroll([200, 203, 198, 205, 201].map((h) => tone(h)), [202, 199].map((h) => tone(h, 3))); assert.equal(got.ok, true, JSON.stringify(got)); assert.ok(v.score(tone(204), got.me, 'ph').score > LONG); assert.ok(v.score(tone(204, 1, 0.02), got.me, 'ph').score > LONG, 'also when it is quiet'); assert.ok(v.score(tone(800), got.me, 'ph').score < CALL);
  const two = v.enroll([200, 203, 198, 900, 905].map((h) => tone(h)), [202, 199].map((h) => tone(h, 3))); assert.equal(two.ok, false); assert.equal(two.why, 'mixed');
});
test('with a profile only your voice is sent on, for others only a stop', () => {
  const sent = [], s = new Speech({ send: (m) => sent.push(m), models: '/nowhere' }), v = fakeId(), { me } = v.enroll([200, 203, 198, 205, 201].map((h) => tone(h)), [202, 199].map((h) => tone(h, 3))); s.vid = v; Object.assign(s.state, { onlyMe: true, me, mode: 'talk' }); let words = 'And what about tomorrow?'; s.asr = { createStream: () => ({ acceptWaveform() {} }), decode() {}, getResult: () => ({ text: words, tokens: [], timestamps: [] }) };
  const parts = (hz, secs = 1.5) => { const x = tone(hz, secs), l = []; for (let i = 0; i + 512 <= x.length; i += 512) l.push(x.slice(i, i + 512)); return l; }, say = (hz) => { sent.length = 0; s.decode({ parts: parts(hz) }, true); return sent.find((m) => m.t === 'text')?.who; };
  assert.equal(say(201), 1); assert.equal(say(800), -1); s.state.mode = 'speak'; const over = (hz, t) => { sent.length = 0; words = t; s.peek(parts(hz), true, true); return sent.find((m) => m.t === 'text')?.who; }; assert.equal(over(800, 'tell me something else'), -1); assert.equal(over(800, 'stop'), -1); assert.equal(over(201, 'tell me something else'), 1); assert.equal(over(201, 'approve'), 1);
  s.state.mode = 'sleep'; words = 'Hey Mohit'; s.findWake = () => ({ found: true, rest: '' }); assert.equal(say(800), undefined); assert.equal(say(201), 1); Object.assign(s.state, { onlyMe: false, mode: 'talk' }); assert.equal(say(800), undefined, 'without the setting everybody may talk');
});

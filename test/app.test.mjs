import test, { before, after, beforeEach } from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http'; import { fileURLToPath } from 'node:url';
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'jug-')); process.env.JUGAAD_HOME = home; process.env.ANTHROPIC_API_KEY = 'must-not-leak'; process.env.OPENAI_API_KEY = 'must-not-leak';
const fakes = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fakes'); const { createServer } = await import('../src/server.mjs');
const set = (claude, codex) => fs.writeFileSync(path.join(home, 'fake.json'), JSON.stringify({ claude: { five: 10, week: 10, ...claude }, codex: { five: 10, week: 10, ...codex } }));
const calls = () => fs.readFileSync(path.join(home, 'calls.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
let app, base, work; const auth = () => ({ authorization: `Bearer ${app.token}`, 'content-type': 'application/json' });
const LONG = 'Write a short friendly note to my neighbour about the noisy party on Saturday';
async function ask(b, on) { const r = await fetch(`${base}/api/ask`, { method: 'POST', headers: auth(), body: JSON.stringify(b) }); const ev = []; let buf = ''; for await (const c of r.body.pipeThrough(new TextDecoderStream())) { buf += c; const l = buf.split('\n'); buf = l.pop(); for (const x of l) { const m = JSON.parse(x); ev.push(m); on?.(m); } } return { ev, turn: ev.find((e) => e.type === 'done')?.turn, chat: ev.find((e) => e.type === 'chat')?.id, error: ev.find((e) => e.type === 'error')?.text }; }
const api = (p, b) => fetch(base + p, { method: 'POST', headers: auth(), body: JSON.stringify(b || {}) }).then((r) => r.json());
before(async () => { set(); app = createServer({ port: 0, brainOptions: { platform: 'test' } }); app.brain.setConfig({ enabled: { claude: true }, prefer: 'balance', bin: { claude: path.join(fakes, 'claude'), codex: path.join(fakes, 'codex') } }); app.brain.local.detect = async () => null; const { port } = await app.start(); base = `http://127.0.0.1:${port}`; work = fs.mkdtempSync(path.join(os.tmpdir(), 'work-')); });
after(() => app.stop()); beforeEach(async () => { await Promise.all(Object.values(app.brain.checking)); app.brain.snaps = {}; fs.writeFileSync(path.join(home, 'calls.jsonl'), ''); });

test('only your browser gets in', async () => {
  assert.equal((await fetch(`${base}/api/state`)).status, 401); assert.equal((await fetch(`${base}/api/state`, { headers: { ...auth(), origin: 'https://evil.example' } })).status, 403);
  const host = await new Promise((ok) => http.get(`${base}/api/state`, { headers: { ...auth(), host: 'evil.example' } }, (r) => ok(r.statusCode))); assert.equal(host, 403);
  assert.equal((await fetch(`${base}/..%2fpackage.json`, { headers: auth() })).status, 404); assert.equal((await fetch(`${base}/`, { headers: auth() })).status, 200);
  const r = await fetch(`${base}/?key=${app.token}`, { redirect: 'manual' }); assert.match(r.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
});
test('instant answers use no plan', async () => { const r = await ask({ text: 'what is 12*30?' }); assert.equal(r.turn.text, '360'); assert.equal(r.turn.via, 'instant'); assert.equal(calls().length ? calls()[0].args : undefined, undefined); });
test('balances, streams, and leaks no keys', async () => {
  set({ week: 60 }, { week: 5 }); const r = await ask({ text: LONG }); assert.equal(r.turn.via, 'codex'); assert.equal(r.turn.text, 'Codex here with an answer.'); assert.equal(r.turn.model, 'mid'); assert.deepEqual(r.turn.usage, { input: 400, cacheRead: 1000, cacheWrite: 0, output: 100 });
  for (const c of calls()) if (c.leaked) assert.deepEqual(c.leaked, []);
});
test('a chat keeps its session, and moving plans sends a recap once', async () => {
  set({ week: 5 }, { week: 60 }); const a = await ask({ text: LONG }); assert.equal(a.turn.via, 'claude'); await ask({ chat: a.chat, text: 'make it shorter' });
  const cl = calls().filter((c) => c.who === 'claude'); assert.equal(cl.filter((c) => c.args?.includes('--session-id')).length, 1); assert.equal(cl.filter((c) => c.args?.includes('--resume')).length, 1); assert.equal(cl.filter((c) => c.prompt).at(-1).prompt, 'make it shorter');
  const b = await ask({ chat: a.chat, text: 'and add a joke', provider: 'codex' }); assert.equal(b.turn.via, 'codex'); assert.match(calls().filter((c) => c.who === 'codex' && c.prompt).at(-1).prompt, /Earlier in this conversation[\s\S]*noisy party[\s\S]*and add a joke/);
  await ask({ chat: a.chat, text: 'thanks, one more', provider: 'claude' }); const back = calls().filter((c) => c.who === 'claude' && c.prompt).at(-1).prompt; assert.match(back, /add a joke/); assert.doesNotMatch(back, /noisy party/);
});
test('long chats restart from a recap', async () => { set({ ctx: 90000, week: 5 }, { week: 60 }); const a = await ask({ text: LONG }); await ask({ chat: a.chat, text: 'make it shorter' }); assert.equal(calls().filter((c) => c.args?.includes('--resume')).length, 0); assert.match(calls().filter((c) => c.prompt).at(-1).prompt, /noisy party/); });
test('hands over when a plan hits its limit', async () => { set({ week: 5, fail: 'limit' }, { week: 60 }); const r = await ask({ text: LONG }); assert.equal(r.turn.via, 'codex'); assert.ok(!r.turn.error); assert.equal(app.brain.snaps.claude.state, 'limited'); });
test('stops before paid extra usage', async () => { set({ week: 5, fail: 'overage' }, { week: 60 }); const r = await ask({ text: LONG, provider: 'claude' }); assert.match(r.turn.error, /paid extra usage/); });
test('keeps the reserve, then uses it when told', async () => { set({ week: 80 }, { week: 95 }); const r = await ask({ text: LONG }); assert.equal(r.turn.canUseReserve, true); assert.equal(calls().filter((c) => c.prompt).length, 0); const s = await ask({ chat: r.chat, text: LONG, useReserve: true }); assert.equal(s.turn.via, 'claude'); });
test('refuses API key sign-ins', async () => { set({ metered: false }, { auth: 'key' }); const r = await ask({ text: LONG }); assert.match(r.turn.error, /billed per use/); assert.equal(calls().filter((c) => c.prompt).length, 0); });
test('Claude asks before running a command', async () => {
  set({ week: 5 }, { week: 60 }); const b = { text: 'make notes', mode: 'task', folder: work }; const f = path.join(work, 'notes.txt');
  let r = await ask(b, (m) => m.type === 'approval' && (assert.equal(fs.existsSync(f), false), api('/api/approve', { id: m.id, yes: false }))); assert.match(r.turn.text, /left everything/); assert.equal(fs.existsSync(f), false);
  r = await ask(b, (m) => m.type === 'approval' && api('/api/approve', { id: m.id, yes: true })); assert.equal(fs.existsSync(f), true); assert.match(r.turn.steps[0], /^Run: echo hello/);
});
test('Codex asks before editing', async () => { set({ week: 60 }, { week: 5, fail: 'edit' }); let seen; const r = await ask({ text: 'edit it', mode: 'task', folder: work }, (m) => { if (m.type === 'approval') { seen = m; api('/api/approve', { id: m.id, yes: true }); } }); assert.match(seen.detail, /a\.txt\n\+hi/); assert.equal(r.turn.text, 'Changed one file.'); assert.equal(calls().find((c) => c.start).start.sandbox, 'read-only'); });
test('home and sign-in folders are off limits', async () => { for (const folder of ['~', '/', '']) assert.ok((await ask({ text: 'x', mode: 'task', folder })).error, folder); });
test('stop works', async () => { set({ week: 5, fail: 'hang' }, { week: 60 }); const r = await ask({ text: LONG }, (m) => m.type === 'text' && api('/api/stop', { chat: app.brain.running.keys().next().value })); assert.equal(r.turn.stopped, true); assert.equal(app.brain.running.size, 0); });
test('notes are kept, matched, and secrets refused', async () => { await ask({ text: 'remember that I park on level 3' }); assert.match((await ask({ text: 'remember my password is hunter2' })).turn.text, /did not save/); set({ week: 5 }, { week: 60 }); await ask({ text: 'Where did I park the car yesterday evening?' }); assert.match(calls().filter((c) => c.prompt).at(-1).prompt, /level 3/); await ask({ text: 'Tell me something about Roman history please' }); assert.doesNotMatch(calls().filter((c) => c.prompt).at(-1).prompt, /level 3/); });
test('timers fire', async () => { app.brain.addTimer(0.05, 'tea'); assert.equal(app.brain.timers.size, 1); await new Promise((r) => setTimeout(r, 120)); assert.equal(app.brain.timers.size, 0); });
test('runs on ChatGPT alone, and spoken messages ask for short answers', async () => {
  app.brain.setConfig({ enabled: { claude: false } }); set({ week: 0 }, { week: 40 }); const r = await ask({ text: LONG, voice: true }); assert.equal(r.turn.via, 'codex'); assert.match(r.turn.reason, /standard model/);
  const c = calls(); assert.equal(c.filter((x) => x.who === 'claude').length, 0); const p = c.find((x) => x.prompt); assert.match(p.prompt, /read aloud/); assert.equal(p.effort, 'low'); assert.equal(app.brain.chat(r.chat).turns[0].text, LONG);
  assert.deepEqual(app.brain.view().plans.map((x) => x.name), ['codex']); assert.doesNotMatch(app.brain.usageText(), /Claude/); app.brain.setConfig({ enabled: { claude: true } });
});

test('a task can ask, wait for the answer and go on', async () => {
  set({}, { ask: 'Which one?', options: ['A', 'B'] }); app.brain.control = { on: true, about: () => '', settings: null }; const fast = { tier: 'standard', provider: 'codex' };
  const r = await ask({ text: LONG, ...fast }, (m) => { if (m.type === 'question') { assert.deepEqual(m.options, ['A', 'B']); api('/api/answer', { id: m.id, text: 'B please' }); } }); assert.equal(r.turn.text, 'I used this: B please'); assert.deepEqual(r.turn.steps, ['Asked: Which one? You: B please']);
  // Typing while it waits is the answer too, and stopping ends the wait.
  const t = await ask({ text: LONG, ...fast }, (m) => { if (m.type === 'question') api('/api/steer', { chat: [...app.brain.running.keys()][0], text: 'A' }); }); assert.equal(t.turn.text, 'I used this: A');
  const s = await ask({ text: LONG, ...fast }, (m) => { if (m.type === 'question') api('/api/stop', { chat: [...app.brain.running.keys()][0] }); }); assert.equal(s.turn.stopped, true); assert.equal(app.brain.questions.size, 0); assert.equal((await api('/api/steer', { chat: 'nope', text: 'x' })).ok, false); app.brain.control = null;
});

const until = async (f, ms = 3000) => { for (let i = 0; i < ms / 10; i++) { if (f()) return; await new Promise((ok) => setTimeout(ok, 10)); } throw new Error('waited too long'); };
test('several requests at once: each starts right away, and the chat keeps them all', async () => {
  set({}, { slow: true }); app.brain.setConfig({ enabled: { claude: false } }); const t = Date.now(); let chat; const a = ask({ text: 'write a long report about the first topic, 700 ms' }, (m) => { if (m.type === 'chat') chat = m.id; }); await until(() => chat && app.brain.latest(chat));
  setTimeout(() => { const l = app.brain.stored(chat).turns.map((x) => x.text); early = l.includes('write about the second topic, 300 ms'); }, 200); let early = false; const [b, c, d] = await Promise.all([ask({ chat, text: 'write about the second topic, 300 ms' }), ask({ chat, text: 'write about the third topic, 300 ms' }), ask({ chat, text: '2+2' })]); assert.ok(Date.now() - t < 680, 'the short ones did not wait'); assert.equal(early, true, 'kept before the long one has ended'); assert.ok(app.brain.stored(chat).turns.some((x) => x.text === 'Answer after 300.')); assert.equal(b.turn.text, 'Answer after 300.'); assert.equal(c.turn.text, 'Answer after 300.'); assert.equal(d.turn.text, '4'); assert.equal(b.chat, chat);
  assert.equal((await a).turn.text, 'Answer after 700.'); assert.ok(Date.now() - t < 1100); const turns = app.brain.chat(chat).turns; assert.deepEqual(turns.map((x) => x.role).join(' '), 'user assistant '.repeat(4).trim()); assert.equal(turns[1].text, 'Answer after 700.'); assert.equal(app.brain.running.size, 0); assert.equal(app.brain.chats().filter((x) => x.id === chat).length, 1);
  // The second one was told what else is going on, and the next message hears what happened meanwhile.
  const p = calls().filter((x) => x.prompt).map((x) => x.prompt); assert.match(p.find((x) => /second topic, 300 ms$/.test(x)), /being handled at the same time[\s\S]*first topic/); await ask({ chat, text: 'thanks, and a summary of all, 1 ms' }); const last = calls().filter((x) => x.prompt).at(-1).prompt; assert.match(last, /second topic/); assert.match(last, /third topic/); assert.doesNotMatch(last, /first topic/);
});
test('a change goes to the running task, something new does not', async () => {
  set({}, { slow: true }); let chat; const a = ask({ text: 'write a letter to the landlord, 500 ms' }, (m) => { if (m.type === 'chat') chat = m.id; }); await until(() => app.brain.steers.has(chat)); await new Promise((ok) => setTimeout(ok, 60));
  const b = await ask({ chat, text: 'actually make it shorter' }); assert.equal(b.turn.text, 'Okay.'); assert.match((await a).turn.text, /with actually make it shorter/); const turns = app.brain.chat(chat).turns; assert.deepEqual(turns.filter((x) => x.role === 'user').map((x) => x.text), ['write a letter to the landlord, 500 ms', 'actually make it shorter']); assert.equal(calls().filter((x) => x.prompt).length, 1);
  // Nothing is running any more: the same words are a normal message.
  const c = await ask({ chat, text: 'make it longer, 1 ms' }); assert.equal(c.turn.text, 'Answer after 1.');
});
test('what is running can be asked and stopped by name', async () => {
  set({}, { slow: true }); let chat; const on = (m) => { if (m.type === 'chat') chat ||= m.id; }; const a = ask({ text: 'research solar panels for the balcony, 5000 ms' }, on); await until(() => chat && app.brain.latest(chat)); const b = ask({ chat, text: 'write a poem about winter, 5000 ms' }); await until(() => app.brain.jobList().length === 2);
  assert.match((await ask({ chat, text: 'what are you working on?' })).turn.text, /2 things: research solar panels.*; write a poem/); assert.match((await ask({ chat, text: 'stop the research' })).turn.text, /Stopped: research solar/); assert.equal((await a).turn.stopped, true); assert.equal(app.brain.jobList().length, 1); assert.match((await ask({ chat, text: 'stop everything' })).turn.text, /Stopped: write a poem/); assert.equal((await b).turn.stopped, true); assert.equal((await ask({ chat, text: 'what are you working on' })).turn.text, 'Nothing right now.');
});
test('by voice it explains the limit, and "use my reserve" runs the request', async () => { set({ week: 80 }, { week: 92 }); const n = calls().filter((c) => c.prompt).length, r = await ask({ text: LONG, voice: true }); assert.match(r.turn.error, /almost used up.*Say "use my reserve"/); assert.equal(calls().filter((c) => c.prompt).length, n); const s = await ask({ chat: r.chat, text: 'Use my reserve.', voice: true }); assert.ok(!s.turn.error, s.turn.error); assert.equal(calls().filter((c) => c.prompt).length, n + 1); });
test('only the Claude account you chose is used', async () => {
  app.brain.setConfig({ claudeAccount: 'alex.rivera@example.com', enabled: { claude: true, codex: true }, prefer: 'balance' }); set({ week: 5, email: 'someone@else.com' }, { week: 60 }); const r = await ask({ text: LONG }); assert.equal(r.turn.via, 'codex'); assert.equal(app.brain.snaps.claude.state, 'wrong-account'); assert.match(app.brain.snaps.claude.note, /signed in as someone@else\.com/);
  app.brain.snaps = {}; set({ week: 5, email: 'Alex.Rivera@example.com' }, { week: 60 }); const s = await ask({ text: LONG }); assert.equal(s.turn.via, 'claude'); assert.equal(app.brain.snaps.claude.email, 'alex.rivera@example.com');
});

test('its own voice changes by asking', async () => {
  const { ownVoice } = await import('../src/instant.mjs'), now = { speaker: 'fenrir', speed: 1.05 }, to = (t, n = now) => ownVoice(t, n)?.patch;
  for (const t of ['change your voice to female', 'Capital change your Change your voice to female', 'who hath changed your voice to female', 'use a female voice', 'talk like a woman', 'switch to a woman\'s voice', 'I want a female voice', 'change your voice', 'make your voice female']) assert.deepEqual(to(t), { speaker: 'heart' }, t);
  assert.deepEqual(to('Make it faster, change your voice to female'), { speaker: 'heart', speed: 1.2 }); assert.deepEqual(to('change your voice to Bella'), { speaker: 'bella' }); assert.deepEqual(to('another voice', { speaker: 'heart', speed: 1 }) ?? to('use another voice', { speaker: 'heart', speed: 1 }), { speaker: 'bella' }); assert.deepEqual(to('change your voice to male'), { speaker: 'puck' }); assert.deepEqual(to('change your voice to male', { speaker: 'heart', speed: 1 }), { speaker: 'michael' }); assert.deepEqual(to('talk slower'), { speed: 0.9 });
  assert.match(ownVoice('did your voice change to female like I asked you', now).say, /Fenrir, a male voice/);
  for (const t of ['learn my voice', 'send a voice message to Anna', 'change the title to Voice of the customer', 'open voice memos', 'make it faster', 'find a woman\'s shoe', 'change my voice to female in the video', 'talk to me about women in tech', 'what is a good voice for my video', 'speak to the man at the desk']) assert.equal(ownVoice(t, now), null, t);
  const r = await ask({ text: 'Can you change your voice to female?' }); assert.equal(r.turn.via, 'instant'); assert.match(r.turn.text, /female voice/);
});

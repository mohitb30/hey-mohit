import test from 'node:test'; import assert from 'node:assert/strict';
import { Voice, Sentences, findWake, callDistance, joined, afterWake, isBye, pickVoice, setOwn, heardAs, isGone, cutEcho, ownWords } from '../web/voice.js';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('hears the wake word however it is written', () => {
  for (const t of ['Jugaad', 'hey jugad', 'Hey, Jugaad!', 'ju god', 'Jugaat', 'जुगाड़', 'Jugat']) assert.ok(findWake(t, 'Jugaad').found, t);
  for (const t of ['', 'good', 'you got it', 'the budget is due', 'I judged it', 'jacket', 'go ahead', 'what a good day', 'Django app']) assert.ok(!findWake(t, 'Jugaad').found, t);
  assert.equal(findWake("hey jugad, what's the weather", 'Jugaad').rest, "what's the weather"); assert.equal(findWake('okay computer play music', 'Computer').rest, 'play music'); assert.ok(!findWake('max', 'Mia').found);
});
test('Hey Mohit, spelled the way speech engines spell it', () => {
  for (const t of ['Hey Mohit.', 'Hey Moheat.', 'Hey Mo hit set a timer', 'Hey Mohi, hello', 'Haymohit set a timer', 'Hey Moheed set', 'Okay mo hit open slack.', 'Okay Mo Heat, open', 'Hey Mohits.', 'Heymo hit set a timer', 'Hi Mohit', 'हे मोहित' .replace('हे', 'hey'), 'so anyway hey Mohit stop']) assert.ok(findWake(t).found, t);
  for (const t of ['Mohit', 'I told Mohit already', 'he moved it', 'hey mom', 'hey Molly', 'hey man', 'hey, how is it going', 'okay more than that', 'okay move the car', 'he might', 'hey Monty', 'hi Marie', 'ok Michael', 'he did more homework', 'okay most people', 'hey']) assert.ok(!findWake(t).found, t);
  assert.equal(findWake('Hey Mo hit, set a timer for 10 minutes.').rest, 'set a timer for 10 minutes.'); assert.equal(findWake("Haymohit what's up").rest, "what's up"); assert.equal(findWake('Hey Mohit it is late').rest, 'it is late'); assert.equal(findWake('Hey Sara open Slack', 'Hey Sarah').rest, 'open Slack');
});
test('keeps the request when the name is respelled', () => { assert.equal(afterWake("Hey Mohe, what's 15% of 200?", 'Hey Mohit'), "what's 15% of 200?"); assert.equal(afterWake('Hey Mohit', 'Hey Mohit'), ''); assert.equal(afterWake('Hey more', 'Hey Mohit'), ''); assert.equal(afterWake('open Slack', 'Hey Mohit'), 'open Slack'); });
test('knows a goodbye from a question', () => { for (const t of ['Thanks.', 'thank you jugaad', "That's all", 'stop', 'never mind']) assert.ok(isBye(t), t); for (const t of ['thanks to whom', 'stop the music', 'what is all that']) assert.ok(!isBye(t), t); });
test('splits answers into sentences and never reads markup', () => {
  const run = (t, n = 3) => { const s = new Sentences(), o = []; for (let i = 0; i < t.length; i += n) o.push(...s.feed(t.slice(i, i + n))); return [...o, ...s.end()]; };
  assert.deepEqual(run('It is 3.5 degrees. Dr. Rao said **hi**. Bye'), ['It is 3.5 degrees.', 'Dr. Rao said hi.', 'Bye']);
  assert.deepEqual(run('Do this:\n```js\nrm()\n```\n1. See [docs](https://x.y)\n| a | b |\n|---|---|\n| 1 | 2 |\nDone 🎉'), ['Do this:', 'The code is on screen.', 'See docs', 'There is a table on screen.', 'Done']);
  assert.deepEqual(run('यह ठीक है। धन्यवाद'), ['यह ठीक है।', 'धन्यवाद']);
});
test('starts long answers early', () => { const s = new Sentences(); assert.deepEqual(s.feed('If you have about an hour, take the tram'), ['If you have about an hour,']); assert.deepEqual([...s.feed(' to the park, then walk. '), ...s.end()], ['take the tram to the park, then walk.']); });
test('picks a natural local voice', () => { const v = [{ name: 'Albert', lang: 'en-US', localService: true }, { name: 'Rishi', lang: 'en-IN', localService: true }, { name: 'Zoe (Premium)', lang: 'en-US', localService: true }, { name: 'Google', lang: 'en-US', localService: false }]; assert.equal(pickVoice(v, 'en-IN').name, 'Zoe (Premium)'); assert.equal(pickVoice(v.slice(0, 2), 'en-IN').name, 'Rishi'); assert.equal(pickVoice(v, 'en-IN', 'Rishi').name, 'Rishi'); assert.equal(pickVoice(v, 'de-DE'), null); });

function rig({ available, speakMs = 40, ...o } = {}) {
  const log = []; let mic = null;
  class Rec { start() { if (mic) throw new Error('two microphones'); mic = this; } abort() { setTimeout(() => { if (mic === this) mic = null; this.onend?.(); }, 1); } }
  if (available) { Rec.available = async (q) => available(q); Rec.install = async (q) => { log.push(['install', q.langs[0]]); return true; }; }
  const synth = { getVoices: () => [], cancel() { clearTimeout(this.h); }, speak(u) { this.h = setTimeout(() => { u.onstart(); this.h = setTimeout(() => u.onend(), speakMs); }, 1); } };
  const v = new Voice({ Rec, synth, Utterance: class { constructor(t) { this.text = t; } }, settings: () => ({ lang: 'en-IN', wake: 'Jugaad', name: '', speed: 1 }), times: { silence: 40, settled: 25, hanging: 120, idle: 150, tail: 10 },
    on: { state: (s) => log.push(['state', s]), submit: (t) => { log.push(['submit', t]); o.answer?.(v, t); }, stop: () => log.push(['stop']), saying: (t) => log.push(['say', t]), deny: () => log.push(['deny']), error: (t) => log.push(['error', t]) } });
  const hear = async (t, final = true) => { for (let i = 0; i < 50 && !mic; i++) await wait(5); const r = [{ transcript: t }]; r.isFinal = final; mic.onresult({ results: [r] }); };
  return { v, log, hear, mic: () => mic, got: (k) => log.filter((x) => x[0] === k).map((x) => x[1]) };
}
test('a whole conversation: wake, ask, answer, follow up, goodbye', async () => {
  const r = rig({ answer: (v) => { v.say('It is sunny. '); v.say('Take a hat.'); v.finish(); } }); await r.v.start({ handsFree: true }); assert.equal(r.v.state, 'asleep');
  await r.hear('some chat in the room'); assert.equal(r.v.state, 'asleep'); await r.hear("hey jugad what's the weather"); await wait(60); assert.deepEqual(r.got('submit'), ["what's the weather"]);
  await wait(110); assert.deepEqual(r.got('say'), ['It is sunny.', 'Take a hat.']); assert.equal(r.v.state, 'listening'); await r.hear('and tomorrow'); await wait(60); assert.equal(r.got('submit')[1], 'and tomorrow');
  await wait(110); await r.hear('thanks'); await wait(50); assert.equal(r.v.state, 'asleep'); assert.equal(r.got('submit').length, 2); r.v.end(); assert.equal(r.v.state, 'off'); await wait(20); assert.equal(r.mic(), null);
});
test('waits when a sentence is clearly unfinished', async () => { const r = rig(); await r.v.start(); await r.hear('remind me to'); await wait(70); assert.equal(r.got('submit').length, 0); await r.hear('remind me to call Asha'); await wait(50); assert.deepEqual(r.got('submit'), ['remind me to call Asha']); r.v.end(); });
test('noise is not a question', async () => { const r = rig(); await r.v.start(); for (const t of ['Mm-hmm.', 'So', 'uh', 'Hmm', 'and the']) await r.hear(t); await wait(60); assert.equal(r.got('submit').length, 0); await r.hear('yes'); await wait(50); assert.deepEqual(r.got('submit'), ['yes']); r.v.end(); });
test('can be interrupted, and does not interrupt itself', async () => {
  const r = rig({ speakMs: 150, answer: (v) => { v.say('First stop the engine. Then open the hood. '); } }); await r.v.start(); await r.hear('how do I check oil'); await wait(50); assert.equal(r.v.state, 'speaking');
  await r.hear('first stop the engine'); assert.equal(r.v.state, 'speaking'); await r.hear('jugaad how long'); await wait(50); assert.equal(r.got('stop').length, 1); assert.equal(r.got('submit')[1], 'how long'); r.v.end();
  const q = rig({ speakMs: 150, answer: (v) => { v.say('It is a long story. '); v.finish(); } }); await q.v.start(); await q.hear('tell me'); await wait(45); await q.hear('okay stop'); assert.equal(q.v.state, 'listening'); q.v.end();
});
test('approvals: a clear yes or no counts, and only where voice may allow it', async () => {
  const r = rig({ speakMs: 20 }), log = []; Object.assign(r.v.on, { allow: () => log.push('yes'), deny: () => log.push('no') }); await r.v.start({ handsFree: true });
  r.v.askUser('Send this email?', { permit: true, voice: true }); await wait(95); assert.equal(r.v.state, 'listening'); await r.hear('yes, send it'); await wait(50); assert.deepEqual(log, ['yes']); assert.equal(r.v.state, 'asleep'); assert.equal(r.got('submit').length, 0);
  r.v.askUser('Buy this? Please click to allow it.', { permit: true, voice: false }); await wait(95); assert.equal(r.v.state, 'asleep'); await r.hear('hey jugaad yes'); await wait(60); assert.deepEqual(log, ['yes']); r.v.end();
  const q = rig({ speakMs: 20 }); Object.assign(q.v.on, { allow: () => log.push('yes'), deny: () => log.push('no') }); await q.v.start({ handsFree: true }); q.v.askUser('Delete it?', { permit: true, voice: true }); await wait(95); await q.hear('no'); await wait(50); assert.deepEqual(log, ['yes', 'no']);
  // Something else is a new request. The question stays open, and can be answered later.
  q.v.askUser('Delete it?', { permit: true, voice: true }); await wait(95); await q.hear('what time is it in Delhi'); await wait(50); assert.equal(q.got('submit')[0], 'what time is it in Delhi'); assert.equal(log.length, 2); q.v.finish('Nine.'); await wait(200); await q.hear('jugaad go ahead'); await wait(95); assert.deepEqual(log, ['yes', 'no', 'yes']); q.v.end();
});
test('recognises on this Mac when it can, and says so when it cannot', async () => {
  const a = rig({ available: (q) => (q.langs[0] === 'en-US' ? 'downloadable' : 'unavailable') }); assert.equal((await a.v.prepare()).mode, 'local'); assert.deepEqual(a.got('install'), ['en-US']); await a.v.start(); await wait(10); assert.equal(a.mic().processLocally, true); a.v.end();
  assert.equal((await rig({ available: () => 'unavailable' }).v.prepare()).mode, 'online'); assert.equal((await rig().v.prepare()).mode, 'online');
});
test('silence ends it, a blocked microphone explains itself', async () => { const r = rig(); await r.v.start(); await wait(190); assert.equal(r.v.state, 'off'); await r.v.start(); await wait(10); r.mic().onerror({ error: 'not-allowed' }); assert.match(r.got('error')[0], /microphone is blocked/); assert.equal(r.v.state, 'off'); });

test('a task goes to the background and the microphone is free for the next request', async () => {
  const r = rig({ speakMs: 20 }), log = []; Object.assign(r.v.on, { next: () => log.push('next') }); await r.v.start({ handsFree: true }); await r.hear('jugaad research solar panels'); await wait(50); assert.equal(r.v.state, 'thinking'); assert.equal(r.v.free, false);
  r.v.detach('On it.'); await wait(95); assert.equal(r.v.state, 'listening'); await r.hear('open my calendar'); await wait(50); assert.deepEqual(r.got('submit'), ['research solar panels', 'open my calendar']); r.v.finish('Done.'); await wait(200); assert.equal(r.v.state, 'asleep'); assert.equal(r.v.free, true); assert.equal(r.got('stop').length, 0);
  // The wake phrase while it still thinks: both go on.
  await r.hear('jugaad what is the capital of Peru'); await wait(50); await r.hear('jugaad and the weather there'); await wait(50); assert.deepEqual(log, ['next']); assert.equal(r.got('submit').length, 4); assert.equal(r.got('stop').length, 0); r.v.end();
  // Results that come later are said when nobody is talking.
  const q = rig({ speakMs: 20 }); await q.v.start({ handsFree: true }); q.v.announce('The report is ready.'); await wait(95); assert.deepEqual(q.got('say'), ['The report is ready.']); assert.equal(q.v.state, 'asleep'); q.v.end();
});
test('asks in the middle of a task', async () => {
  const r = rig({ speakMs: 20 }), log = []; Object.assign(r.v.on, { answer: (t) => log.push(['answer', t]), quit: () => log.push(['quit']) }); await r.v.start({ handsFree: true });
  r.v.askUser('Which report?'); await wait(95); assert.equal(r.v.state, 'listening'); await r.hear('the one from May'); await wait(50); assert.deepEqual(log, [['answer', 'the one from May']]); assert.equal(r.v.state, 'asleep'); assert.equal(r.got('submit').length, 0);
  // Answered by a click instead: it stops listening.
  r.v.askUser('Which one?'); await wait(95); r.v.asked(); assert.equal(r.v.state, 'asleep'); r.v.askUser('Which?'); await wait(95); await r.hear('stop'); await wait(50); assert.deepEqual(log[1], ['quit']);
  // Missed the moment: the wake phrase and the answer still work, and so does a new request.
  r.v.askUser('Which one?'); await wait(95); r.v.sleep(); await wait(5); await r.hear('jugaad the blue one'); await wait(50); assert.deepEqual(log[2], ['answer', 'the blue one']); r.v.askUser('Which one?'); await wait(95); r.v.sleep(); await wait(5); await r.hear('jugaad open spotify'); await wait(50); assert.deepEqual(r.got('submit'), ['open spotify']); r.v.end();
});
test('complete commands start at once', async () => { const r = rig(); r.v.t.settled = 200; r.v.t.sure = 5; await r.v.start(); await r.hear('open my calendar.'); await wait(20); assert.deepEqual(r.got('submit'), ['open my calendar.']); r.v.finish('Ok.'); await wait(90); await r.hear('write to Anna'); await wait(40); assert.equal(r.got('submit').length, 1); r.v.end(); });
test('the small wake model may accept a rough spelling', () => { for (const t of ['Hey Moset open my calendar', 'Him or it open my calendar', 'Emo hit, open my calendar']) assert.equal(findWake(t, 'Hey Mohit', true).rest, 'open my calendar', t); for (const t of ['Hey Molly, how is it going', 'Okay, more than that', 'Hey man, more heat please', 'He moved it to the side']) assert.ok(!findWake(t, 'Hey Mohit', true).found, t); assert.ok(!findWake('Him or it was fine', 'Hey Mohit').found); assert.equal(afterWake('Him or it turn on fast browsing.', 'Hey Mohit'), 'turn on fast browsing.'); });

test('hears the wake phrase at the start in rough spellings, not other names', () => {
  for (const t of ['Remo hit open my calendar', 'They mohit open my calendar', 'Hai Mohi open my calendar', 'Hey Mohip open my calendar', 'High Mohit open my calendar', 'Hi Mohit open my calendar']) assert.ok(findWake(t, 'Hey Mohit').found, t);
  for (const p of [0, 1, 2]) for (const t of ['Hey Monty, can you help', 'Hey Molly.', 'Hey mom, it is me', 'Hey Moritz, are we still on', 'Hey Mohammed how are you', 'He moved it yesterday', 'I told Mohit already', 'With Mohit it was easy', 'Good morning everyone', 'Come home, it is late']) assert.ok(!findWake(t, 'Hey Mohit', p).found, `${p} ${t}`);
});
test('spellings learned from you count as the wake phrase', () => {
  assert.ok(!findWake('Hello Buddy open Slack', 'Hey Mohit').found); setOwn([heardAs('Hello buddy')]);
  try { assert.equal(findWake('Hello Buddy, open Slack', 'Hey Mohit').rest, 'open Slack'); assert.ok(!findWake('I said hello buddy', 'Hey Mohit').found); } finally { setOwn([]); }
});
test('go away: silent and out of sight, whatever it is doing', async () => {
  for (const t of ['Go away.', 'okay go away', 'Please go away now', 'Go away, Mohit!', 'leave me alone', 'Hide', 'hide yourself', 'You can go now', 'disappear', 'go a way']) assert.ok(isGone(t), t);
  for (const t of ['hide this window', 'why did the pain go away', 'leave me a note', 'go away for the weekend, find me a hotel', 'hide Slack', 'when does the rain go away']) assert.ok(!isGone(t), t);
  const make = async (o) => { const r = rig(o); r.gone = 0; r.v.on.gone = () => r.gone++; await r.v.start({ handsFree: true }); return r; };
  const a = await make(); await a.hear('hey jugaad go away'); await wait(70); assert.equal(a.v.state, 'asleep'); assert.equal(a.gone, 1); assert.equal(a.got('submit').length, 0); a.v.end();
  const b = await make({ speakMs: 300, answer: (v) => { v.say('It is a long story about a king. Then more. '); } }); await b.hear('hey jugaad tell me a story'); await wait(60); assert.equal(b.v.state, 'speaking'); await b.hear('go away', false); assert.equal(b.v.state, 'asleep'); assert.equal(b.got('stop').length, 1); await wait(60); assert.equal(b.v.state, 'asleep'); assert.equal(b.got('say').length, 1); b.v.end();
  const c = await make({ answer: () => {} }); await c.hear('hey jugaad think hard'); await wait(50); assert.equal(c.v.state, 'thinking'); await c.hear('how do I make the pain go away'); assert.equal(c.v.state, 'thinking'); await c.hear('go away'); assert.equal(c.v.state, 'asleep'); c.v.end();
  const d = await make({ speakMs: 300, answer: (v) => { v.say('Colds go away in a week. Then you are fine. '); } }); await d.hear('hey jugaad how long is a cold'); await wait(60); await d.hear('colds go away'); assert.equal(d.v.state, 'speaking'); assert.equal(d.gone, 0); d.v.end();
  const f = await make({ speakMs: 20 }); await f.hear('hey jugaad Goa.'); await wait(60); assert.equal(f.gone, 1); f.v.end();
  const e = await make({ speakMs: 20 }); e.v.askUser('Delete it?', { permit: true, voice: true }); await wait(95); await e.hear('go away'); await wait(50); assert.equal(e.got('deny').length, 1); assert.equal(e.v.state, 'asleep'); e.v.end();
});
test('the wake network wakes it, and what follows is the request', async () => {
  const r = rig(); await r.v.start({ handsFree: true }); r.v.wakeNow(); assert.equal(r.v.state, 'listening'); await r.hear('Open my calendar'); await wait(50); assert.deepEqual(r.got('submit'), ['Open my calendar']); r.v.wakeNow(); assert.equal(r.v.state, 'listening'); assert.equal(r.got('stop').length, 1); r.v.end();
});
test('sound that makes no sense is never sent: it asks once, then goes quiet', async () => {
  const r = rig({ speakMs: 10 }), mumble = (t) => r.v.hear(t, true, false, -1.3); await r.v.start({ handsFree: true }); r.v.wakeNow(); mumble('Seven pieces of lens E'); await wait(35); assert.equal(r.v.state, 'listening'); assert.equal(r.got('submit').length, 0); mumble('Twenty thousand'); await wait(35); assert.equal(r.got('submit').length, 0); assert.equal(r.v.state, 'asleep'); r.v.end();
  const q = rig(); await q.v.start({ handsFree: true }); q.v.wakeNow(); q.v.hear('What time is it', true, false, -0.05); await wait(40); assert.equal(q.got('submit').length, 1); q.v.end();
});
test('"opened" right after the wake phrase means "open"', async () => {
  const r = rig(); await r.v.start({ handsFree: true }); r.v.wakeNow(); r.v.hear('Opened the calculator.', true); await wait(40); assert.deepEqual(r.got('submit'), ['Open the calculator.']); r.v.end();
});
test('half-understood words are sent with a note, but only after the wake phrase', async () => {
  const r = rig(), notes = []; r.v.on.submit = (t, o) => notes.push([t, !!o?.unsure]); await r.v.start({ handsFree: true }); r.v.wakeNow(); r.v.hear('Open true and message Priya', true, false, -0.45); await wait(40); assert.deepEqual(notes, [['Open true and message Priya', true]]); r.v.end();
  const q = rig(); await q.v.start({ handsFree: true }); q.v.listen(); q.v.hear('Somebody else talks here', true, false, -0.45); await wait(40); assert.equal(q.got('submit').length, 0); q.v.end();
  const f = rig(); await f.v.start({ handsFree: true }); f.v.wakeNow(); f.v.hear('Mm-hmm. Yeah.', true); await wait(40); assert.equal(f.got('submit').length, 0); f.v.end();
});
test('a short pause in a request does not split it', async () => {
  const r = rig(); let stopped = 0; r.v.on.redo = () => { stopped++; return true; }; await r.v.start({ handsFree: true }); r.v.wakeNow(); r.v.near(); r.v.hear('Research balcony solar.', true); await wait(35); assert.deepEqual(r.got('submit'), ['Research balcony solar.']);
  r.v.near(); r.v.hear('and email me', false); assert.equal(r.v.state, 'listening'); r.v.hear('and email me one page.', true); await wait(40); assert.equal(stopped, 1); assert.deepEqual(r.got('submit'), ['Research balcony solar.', 'Research balcony solar and email me one page.']); r.v.end();
});

test('a conversation goes on after an answer, also when the words were not clear', async () => {
  const r = rig({ speakMs: 20, answer: (v) => { v.say('Fine. '); v.finish(); } }), sent = []; const was = r.v.on.submit; r.v.on.submit = (t, o) => { sent.push([t, !!o?.unsure]); was(t, o); }; await r.v.start({ handsFree: true });
  await r.hear("jugaad what's the weather"); await wait(100); assert.equal(r.v.state, 'listening'); r.v.hear('and in Delhi to marrow', true, false, -0.6); await wait(45); assert.deepEqual(sent[1], ['and in Delhi to marrow', true]);
  // Long after the answer an unclear sound was not meant for it.
  await wait(90); r.v.ended -= 9000; r.v.hear('blah mumble the', true, false, -0.6); await wait(150); assert.equal(sent.length, 2); r.v.end();
});
test('after the result of a task it listens for more', async () => {
  const r = rig({ speakMs: 20 }); await r.v.start({ handsFree: true }); r.v.announce('The report is ready.', true); await wait(95); assert.equal(r.v.state, 'listening'); await r.hear('send it to Priya'); await wait(50); assert.deepEqual(r.got('submit'), ['send it to Priya']); r.v.end();
});
test('talking over the answer stops it and is the next request', async () => {
  const r = rig({ speakMs: 400, answer: (v) => { if (!r.n) { r.n = 1; v.say('The tower is about 330 meters high with the antenna on top. '); v.finish(); } } }); await r.v.start({ handsFree: true }); await r.hear('jugaad how tall is the tower'); await wait(50); assert.equal(r.v.state, 'speaking');
  // Its own voice, a short yes and sounds heard while its own voice is loud do not stop it.
  for (const [t, a] of [['about 330 meters high with the antenna', true], ['yeah okay', true], ['and who built that thing', false]]) { r.v.hear(t, false, false, undefined, a); assert.equal(r.v.state, 'speaking', t); }
  r.v.hear('no I meant the other one', false, false, undefined, true); assert.equal(r.v.state, 'listening'); await wait(90); assert.equal(r.got('submit')[1], 'no I meant the other one'); r.v.end();
});
test('the end of its own voice is not taken for your words', () => { const e = 'nothing on earth was taller than that.'; assert.equal(cutEcho('taller than that. And when was it built?', e), 'And when was it built?'); assert.equal(cutEcho('than that', e), ''); assert.equal(cutEcho('And in Delhi?', e), 'And in Delhi?'); assert.equal(ownWords('was taller than', e), 0); assert.equal(ownWords('who built it then', e), 4); });
test('"go away" works while a question is open, also after "Hey Mohit"', async () => {
  for (const t of ['go away', 'Go away from my screen.', 'please go away from the screen', 'get off my screen', 'remove it from my screen', 'go away now mohit']) assert.ok(isGone(t), t); for (const t of ['move it to the trash', 'go away party ideas', 'get this file from my desktop', 'take a screenshot', 'remove the background']) assert.ok(!isGone(t), t);
  for (const [t, wake] of [['Go away from my screen', false], ['go away', true], ['close this', true]]) {
    const r = rig({ speakMs: 20 }); let gone = 0; r.v.on.gone = () => gone++; await r.v.start({ handsFree: true }); r.v.askUser('Move 417 copies to the Trash?', { permit: true, voice: true }); await wait(wake ? 60 : 95); if (wake) { r.v.sleep(); await wait(15); r.v.wakeNow(); assert.equal(r.v.state, 'listening'); } r.v.hear(t, true); await wait(45);
    assert.equal(gone, 1, t); assert.equal(r.got('deny').length, 1); assert.equal(r.v.state, 'asleep'); assert.equal(r.got('submit').length, 0); r.v.end();
  }
});
test('somebody else in the room does not carry on the conversation', async () => {
  const r = rig({ speakMs: 20, answer: (v) => { v.say('Fine. '); v.finish(); } }); await r.v.start({ handsFree: true }); await r.hear("jugaad what's the weather"); await wait(100); assert.equal(r.v.state, 'listening'); r.v.hear('so take ninety nine rupees', true, false, -0.1, false, 0.12); await wait(60); assert.equal(r.got('submit').length, 1); assert.equal(r.v.state, 'listening');
  r.v.hear('and tomorrow', true, false, -0.1, false, 0.6); await wait(60); assert.equal(r.got('submit')[1], 'and tomorrow'); r.v.end();
});


test('approval is not executed from interim words', async () => {
  const r = rig({ speakMs: 20 }); let allowed = 0; r.v.on.allow = () => allowed++; await r.v.start({ handsFree: true });
  r.v.askUser('Move these files to the Trash?', { permit: true, voice: true }); await wait(95);
  await r.hear('approve', false); await wait(65); assert.equal(allowed, 0);
  await r.hear('approve', true); await wait(65); assert.equal(allowed, 1); r.v.end();
});

test('with a voice profile another voice is ignored everywhere, but it may say stop', async () => {
  const r = rig({ speakMs: 300, answer: (v) => { v.say('The tower is about 330 meters high with the antenna. '); v.finish(); } }); await r.v.start({ handsFree: true }); r.v.hear("jugaad what's the weather", true, false, -0.1, false, -1); assert.equal(r.v.state, 'asleep'); r.v.wakeNow(); r.v.hear('open my mail', true, false, -0.1, false, -1); assert.equal(r.v.state, 'asleep'); assert.equal(r.got('submit').length, 0);
  r.v.wakeNow(); r.v.hear('how tall is the tower', true, false, -0.1, false, 1); await wait(60); assert.equal(r.v.state, 'speaking'); r.v.hear('jugaad tell me something else', false, false, undefined, true, -1); assert.equal(r.v.state, 'speaking'); r.v.hear('stop', false, false, undefined, true, -1); assert.notEqual(r.v.state, 'speaking'); r.v.end();
});
test('yes counts before the question is finished, but only when it is over and yours', async () => {
  const r = rig({ speakMs: 300 }); let yes = 0, unsure = 0; r.v.on.unsure = () => unsure++; r.v.on.allow = () => yes++; await r.v.start({ handsFree: true }); r.v.askUser('Move these files to the Trash?', { permit: true, voice: true }); await wait(10); assert.equal(r.v.state, 'speaking'); r.v.hear('approve', false, false, undefined, true, -1, true); r.v.hear('approve', false, false, undefined, true, 1, false); assert.equal(yes, 0); assert.equal(unsure, 1); r.v.hear('approve', false, false, undefined, true, 1, true); assert.equal(yes, 1); r.v.end();
});

test('words that only sound a little like the wake phrase are not a call', () => {
  for (const t of ['Hey Mohit.', 'He moved it.', 'Hey, mohet.', 'Hey more hit.', 'Emohit.']) assert.ok(callDistance(t) <= 2.5, `${t} ${callDistance(t)}`);
  for (const t of ['', 'Yeah.', 'No, yeah.', 'And how', 'I love you.', 'They were good.', 'One more time.', 'People should not', 'Thanks for having me.', 'an announcement']) assert.ok(callDistance(t) > 2.5, `${t} ${callDistance(t)}`);
});

test('talk with somebody else, on the phone for example, is not sent', async () => {
  const r = rig(); let redo = 0; r.v.on.redo = () => { redo++; return true; }; const add = async (t, who = 1) => { r.v.near(); r.v.hear(t, true, false, -0.1, false, who); await wait(35); };
  await r.v.start({ handsFree: true }); r.v.wakeNow(); await add('do you speak English'); assert.equal(r.got('submit').length, 1); await add('a little bit', -1); await add('okay perfect I want a new contract'); assert.equal(r.got('submit').length, 2); await add('which number', -1); await add('which provider', -1); await add('the one I had before my vacation'); await add('and it is not active'); assert.equal(r.got('submit').length, 2); assert.equal(redo, 1); r.v.end();
});
test('what you say after the answer is there is a request of its own', async () => {
  const r = rig(); r.v.on.redo = () => 'new'; await r.v.start({ handsFree: true }); r.v.wakeNow(); r.v.near(); r.v.hear("what's the weather in Berlin", true, false, -0.1); await wait(35); r.v.near(); r.v.hear('find my rental contract and send it to me', true, false, -0.1); await wait(35); assert.deepEqual(r.got('submit'), ["what's the weather in Berlin", 'find my rental contract and send it to me']); r.v.end();
});

test('words that were sent already are not said twice', () => {
  assert.equal(joined('Ask the job tab to start applying for more', 'Job tab to start applying for more. Jobs'), 'Ask the job tab to start applying for more Jobs'); assert.equal(joined('Ask the automated', 'Ask the automated job tab to go on.'), 'Ask the automated job tab to go on.'); assert.equal(joined('Research solar', 'and send it to me'), 'Research solar and send it to me');
});

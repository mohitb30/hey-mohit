import test from 'node:test';
import assert from 'node:assert/strict';
import { Brain } from '../src/brain.mjs';
import { instant } from '../src/instant.mjs';

test('approvals settle once, reject nonboolean input, and cannot be retried after denial in the same task', async () => {
  const b = Object.create(Brain.prototype); b.approvals = new Map(); const events = [];
  const ctl = new AbortController(), ask = b.asker(e => events.push(e), ctl.signal, {});
  const q = { kind: 'Mac', title: 'Test only', detail: 'No change', voice: true };
  const first = ask(q), id = events[0].id;
  assert.equal(b.approve(id, 'false'), false); assert.equal(b.approve(id, false), true);
  assert.equal(await first, false); assert.equal(b.approve(id, true), false);
  assert.equal(await ask(q), false); assert.equal(events.length, 2);
  const second = ask({ ...q, title: 'Another test' }), id2 = events.at(-1).id;
  assert.equal(b.approve(id2, true), true); assert.equal(await second, true);
  ctl.abort(); assert.equal(await ask(q), false); assert.equal(b.approvals.size, 0);
});
test('local approval test neither uses a model nor changes files', async () => {
  const ctx = { platform: 'test', self: {}, ask: async q => { assert.equal(q.voice, true); assert.match(q.detail, /simulation/); return true; } };
  assert.match(await instant('test approval', ctx), /passed.*No action/);
  ctx.ask = async () => false; assert.match(await instant('test approval', ctx), /denied.*No action/);
});

test('concurrent duplicate approvals are denied, and the first is still pending', async () => {
  const b = Object.create(Brain.prototype); b.approvals = new Map(); const events = [];
  const a = b.asker(e => events.push(e), new AbortController().signal, {}), other = b.asker(() => {}, new AbortController().signal, {});
  const q = { kind:'Mac', title:'Same operation?', detail:'same item' };
  const first = a(q); assert.equal(await other(q), false); assert.equal(b.approvals.size, 1);
  b.approve(events[0].id, false); assert.equal(await first, false);
});
test('voice duplicate requests have the same key even with slight transcription differences', async () => {
  const { voiceRequestKey } = await import('../src/brain.mjs');
  assert.equal(voiceRequestKey('Delete the top 5 duplicate files which are largest.'), voiceRequestKey('Find my top five largest duplicate files'));
  assert.notEqual(voiceRequestKey('Delete top 5 duplicate files'), voiceRequestKey('Delete top 10 duplicate files'));
});

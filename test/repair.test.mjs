import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rep-'))); process.env.JUGAAD_HOME = path.join(home, '.jugaad'); const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { Repair, codePrint } = await import('../src/repair.mjs'); const { instant } = await import('../src/instant.mjs'); const { ensureHome, file, writeJson, readJson } = await import('../src/config.mjs'); ensureHome();
const src = path.join(home, 'src-folder'), put = (to) => { for (const p of ['src', 'web', 'desktop', 'package.json']) fs.cpSync(path.join(root, p), path.join(to, p), { recursive: true }); }; put(src); put(file('code')); writeJson(file('installed.json'), { source: src, shell: 'x' });
const edit = (d, f, a, b) => { const p = path.join(d, f), t = fs.readFileSync(p, 'utf8'); assert.ok(t.includes(a), a); fs.writeFileSync(p, t.replace(a, b)); }, has = (f, t) => fs.readFileSync(file('code', f), 'utf8').includes(t);
let restarts = 0; const make = (o = {}) => { const r = new Repair({ check: async () => [{ name: 'A', ok: true }, { name: 'Chrome: paste', ok: false, note: 'no' }], ...o }); r.restart = () => { restarts++; }; return r; };

test('updates from its folder, refuses broken ones, and can go back', async () => {
  const r = make(), say = (t) => instant(t, { platform: 'test', self: r, ask: async () => false, say() {} }); assert.equal(await say('check for updates'), 'You have the newest version.');
  edit(src, 'src/ledger.mjs', '\n', '\n// newer\n'); assert.ok(r.waiting()); assert.match(await say('can you update yourself?'), /^Updated/); assert.ok(has('src/ledger.mjs', '// newer')); assert.equal(restarts, 1); assert.equal(r.waiting(), null);
  edit(src, 'src/ledger.mjs', '// newer', 'export const oops = ;'); assert.match(await r.update(), /did not install.*ledger\.mjs.*SyntaxError/); edit(src, 'src/ledger.mjs', 'export const oops = ;', 'import "./missing.mjs";'); assert.match(await r.update(), /did not install.*missing/); assert.ok(has('src/ledger.mjs', '// newer'));
  edit(src, 'src/ledger.mjs', 'import "./missing.mjs";', '// newest'); assert.match(await r.update(), /^Updated/); assert.match(await say('undo the update'), /Going back/); assert.ok(has('src/ledger.mjs', '// newer')); assert.ok(r.waiting()); assert.match(await r.repair({ brain: null }), /1 of 2 things work/); // Does not bring back what was undone.
  assert.match(await r.update(), /^Updated/); assert.equal(codePrint(src), codePrint(file('code')));
});
test('ChatGPT repairs a copy, and only what you accept is used', async () => {
  let prompt = '', work = () => {}; const brain = { refresh: async (name) => assert.equal(name, 'codex'), pick: () => ({ provider: 'codex' }), codex: { modelFor: () => 'm', run: async (o) => { prompt = o.prompt; assert.equal(o.mode, 'task'); assert.notEqual(o.cwd, file('code')); assert.equal(await o.approve({}), false); work(o.cwd); return { text: 'The path was wrong. I corrected it.' }; } } };
  fs.appendFileSync(file('errors.log'), `${new Date(Date.now() + 1000).toISOString()} mail: it broke\n`); const asked = [], go = (answers) => make().repair({ brain, say() {}, ask: async (q) => { asked.push(q); return answers.shift(); } });
  assert.match(await go([false]), /1 of 2/); assert.equal(prompt, ''); work = (d) => { edit(d, 'src/ledger.mjs', '// newest', '// repaired'); edit(d, 'desktop/shell.mjs', '\n', '\n// sneaky\n'); };
  assert.match(await go([true, false]), /left everything/); assert.match(prompt, /it broke/); assert.match(prompt, /Chrome: paste/); assert.ok(!has('src/ledger.mjs', '// repaired')); assert.equal(asked.at(-1).voice, undefined); assert.match(asked.at(-1).detail, /\+\/\/ repaired/); assert.doesNotMatch(asked.at(-1).detail, /CAREFUL|sneaky/);
  assert.match(await go([true, true]), /The repair is in/); assert.ok(has('src/ledger.mjs', '// repaired')); assert.ok(!has('desktop/shell.mjs', 'sneaky')); assert.ok(fs.readFileSync(path.join(src, 'src/ledger.mjs'), 'utf8').includes('// repaired'));
  work = (d) => edit(d, 'src/control.mjs', 'const PRIVATE = /', 'const PRIVATE = /zzz|'); await go([true, false]); assert.match(asked.at(-1).detail, /^CAREFUL/); work = (d) => edit(d, 'src/ledger.mjs', '// repaired', 'throw new Error("bad");'); assert.match(await go([true, true]), /failed its test.*bad/); assert.ok(has('src/ledger.mjs', '// repaired'));
  work = () => {}; assert.match(await go([true]), /did not find something/); assert.deepEqual(fs.readdirSync(os.tmpdir()).filter((x) => x.startsWith('mohit-repair-')), []);
});
test('installs a waiting update by itself, but only when nothing is running', async () => {
  const r = make(), said = []; let free = false; edit(src, 'src/router.mjs', '\n', '\n// auto one\n'); const n = restarts; r.watch((t) => said.push(t), () => free, { first: 5, every: 60 });
  await new Promise((ok) => setTimeout(ok, 700)); assert.ok(r.waiting()); free = true; for (let i = 0; i < 200 && r.waiting(); i++) await new Promise((ok) => setTimeout(ok, 100)); assert.equal(r.waiting(), null); assert.equal(restarts, n + 1);
  edit(src, 'src/router.mjs', '// auto one', 'export const oops = ;'); for (let i = 0; i < 100 && !r.failed; i++) await new Promise((ok) => setTimeout(ok, 100)); assert.ok(r.failed); assert.ok(!has('src/router.mjs', 'oops')); assert.match(said.at(-1), /did not install/); edit(src, 'src/router.mjs', 'export const oops = ;', '// auto one');
});
test('an update waits until the answer has been said', async () => {
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'wait-')), r = new Repair({}), order = []; r.step = 5; r.log = () => {}; let free = true; r.waiting = () => ({ dir: root, print: codePrint(root) }); Object.defineProperty(r, 'source', { get: () => src }); r.needsInstaller = () => false; r.tryOut = async () => { free = false; setTimeout(() => { order.push('said'); free = true; }, 120); }; r.swap = () => order.push('swap'); r.stamp = () => {}; r.restart = () => order.push('restart');
  r.watch(() => {}, () => free, { first: 5, every: 20 }); for (let i = 0; i < 300 && order.length < 3; i++) await new Promise((ok) => setTimeout(ok, 20)); assert.deepEqual(order.slice(0, 3), ['said', 'swap', 'restart']); r.waiting = () => null;
});

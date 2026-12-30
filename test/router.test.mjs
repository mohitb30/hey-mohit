import test from 'node:test'; import assert from 'node:assert/strict';
import { backAt, classify, windowPace, headroom, choose, openModel, recap } from '../src/router.mjs';
import { DEFAULTS, merge, sane, upgrade } from '../src/config.mjs';
import { pickModels, parseLimits } from '../src/providers/codex.mjs';
import { parseUsage } from '../src/providers/claude.mjs';
import { calc, when, digits } from '../src/instant.mjs';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { planOnlyEnv, appCopies } from '../src/providers/find.mjs';

const now = Date.parse('2026-12-27T14:00:00Z'), H = 3600e3, cfg = structuredClone(DEFAULTS); cfg.enabled.claude = true; cfg.prefer = 'balance';
const win = (used, leftH, lenH, model = null) => ({ label: 'x', used, length: lenH * H, resetsAt: now + leftH * H, model });
const snap = (five, week, extra = []) => ({ state: 'ok', plan: 'p', windows: [win(five, 2.5, 5), win(week, 84, 168), ...extra] });
const go = (o) => choose({ text: 'Write a short note to my landlord about the heating please', cfg, now, snaps: { claude: snap(10, 10), codex: snap(10, 10) }, ...o });

test('sizes questions without asking a model', () => {
  assert.equal(classify('capital of Peru?'), 'quick'); assert.equal(classify('What is a mutex'), 'quick');
  assert.equal(classify('Write a polite email to my landlord about the broken heating in the flat'), 'standard');
  assert.equal(classify('Compare these two designs and explain the trade-offs in depth'), 'deep');
  assert.equal(classify('yes do it', { previous: 'deep' }), 'deep'); assert.equal(classify('rename the file', { mode: 'task' }), 'standard');
});
test('pace compares what is left with the time left', () => {
  assert.equal(windowPace(win(35, 84, 168), 70, now), 1);
  assert.ok(windowPace(win(35, 10, 168), 70, now) > 1); assert.ok(windowPace(win(60, 84, 168), 70, now) < 0.4);
  assert.equal(windowPace(win(70, 84, 168), 70, now), 0); assert.ok(windowPace({ ...win(99, -1, 5) }, 70, now) > 0);
});
test('picks the plan with more to spare', () => {
  assert.equal(go({ snaps: { claude: snap(10, 60), codex: snap(10, 20) } }).provider, 'codex');
  assert.equal(go({ snaps: { claude: snap(10, 10), codex: snap(10, 80) } }).provider, 'claude');
});
test('stays put when the gain is small, moves when it is large', () => {
  const near = { claude: snap(30, 30), codex: snap(20, 40) }; assert.equal(go({ snaps: near, current: 'claude' }).provider, 'claude');
  assert.equal(go({ snaps: { claude: snap(10, 65), codex: snap(5, 5) }, current: 'claude' }).provider, 'codex');
});
test('never touches the reserve unless allowed, and always stops at the cap', () => {
  const s = { claude: snap(10, 75), codex: snap(10, 91) }; const r = go({ snaps: s });
  assert.equal(r.provider, null); assert.equal(r.canUseReserve, true); assert.ok(r.resetsAt > now);
  assert.ok(go({ snaps: s, useReserve: true }).provider); assert.equal(go({ snaps: { claude: snap(10, 96), codex: snap(10, 97) }, useReserve: true }).provider, null);
});
test('uses lighter models when running fast, unless you chose the effort', () => {
  const s = { claude: snap(10, 55), codex: { state: 'signed-out', note: 'x', windows: [] } }, text = 'Analyse the architecture in depth';
  assert.equal(go({ snaps: s, text }).tier, 'standard'); assert.equal(go({ snaps: s, text, tier: 'deep' }).tier, 'deep');
});
test('falls back to the free local model', () => {
  const s = { claude: snap(10, 80), codex: snap(10, 95) }; assert.equal(go({ snaps: s, local: { model: 'm' } }).provider, 'local'); assert.equal(go({ snaps: s, local: { model: 'm' }, mode: 'task' }).provider, null);
});
test('pay-per-use sign-ins are refused', () => {
  for (const s of [{ state: 'unmetered', note: 'n', windows: [] }, { state: 'unknown', note: 'n', windows: [] }, { state: 'api-key', note: 'n', windows: [] }]) assert.equal(headroom('codex', s, cfg, { now }).ok, false);
  assert.equal(parseLimits({ type: 'apiKey' }, null).state, 'api-key'); assert.equal(parseLimits({ type: 'chatgpt', planType: 'enterprise_cbp_usage_based' }, {}).state, 'unmetered');
  assert.equal(parseUsage({ subscription_type: 'enterprise', rate_limits_available: false, rate_limits: null }).state, 'unmetered'); assert.equal(parseUsage({ subscription_type: 'enterprise', rate_limits_available: true, rate_limits: { extra_usage: { is_enabled: true } } }).state, 'unmetered'); assert.equal(parseUsage({ subscription_type: null }).state, 'signed-out');
});
test('API keys never reach the programs', () => {
  const e = planOnlyEnv({ PATH: '/bin', HOME: '/h', ANTHROPIC_API_KEY: 'a', ANTHROPIC_BASE_URL: 'b', OPENAI_API_KEY: 'c', CODEX_API_KEY: 'd', CLAUDE_CODE_USE_BEDROCK: '1', LANG: 'x' }); assert.deepEqual(Object.keys(e).sort(), ['HOME', 'LANG', 'PATH']);
});
test('skips a model whose own week is used up', () => {
  const r = go({ text: 'Analyse the architecture in depth', snaps: { claude: snap(5, 5, [win(99, 84, 168, 'opus')]), codex: snap(5, 85) } }); assert.deepEqual(r.fullModels, ['opus']); assert.equal(openModel(cfg.models.claude, 'deep', r.fullModels), 'sonnet');
});
test('picks Codex models from the live list', () => {
  const l = [['gpt-6.3-astra', 'Our most capable and intuitive model.', true], ['gpt-6.2-sol', 'Fast, go-to model for coding and everyday work.'], ['gpt-6-sol', 'Legacy model for coding and everyday work.'], ['gpt-6-luna', 'Fast and affordable model for easier tasks.']].map(([model, description, isDefault]) => ({ model, description, isDefault }));
  assert.deepEqual(pickModels(l), { quick: 'gpt-6-luna', standard: 'gpt-6.2-sol', deep: 'gpt-6.3-astra' }); assert.equal(pickModels([{ model: 'one', description: '' }]).quick, 'one');
});
test('recap stays inside its budget and keeps the newest', () => {
  const t = Array.from({ length: 40 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: `m${i} ` + 'x'.repeat(900) })); const r = recap(t, 6000); assert.ok(r.length < 6500); assert.match(r, /m39/); assert.match(r, /older messages left out/); assert.equal(recap([], 100), '');
});
test('settings ignore unknown or wrong values', () => { const c = sane(merge(DEFAULTS, { reserve: { claude: 500 }, port: 'x', evil: 1 })); assert.equal(c.reserve.claude, 90); assert.equal(c.port, 4477); assert.equal(c.evil, undefined); });
test('sums', () => { for (const [q, a] of [['15% of 240', 36], ['12*30', 360], ['2+3*4', 14], ['(2+3)*4', 20], ['2^3^2', 512], ['1,200 / 4', 300], ['12 x 3', 36], ['7 minus 10', -3], ['-3+5', 2]]) assert.equal(calc(q), a, q); for (const q of ['hello', '5', '1/0', '(1+2', '2024-12-27x', 'process.exit(1)']) assert.equal(calc(q), null, q); });
test('times', () => {
  const n = new Date(2026, 11, 27, 15, 0); const s = (t) => when(t, n)?.seconds; assert.equal(s('stretch in 45 minutes'), 2700); assert.equal(s('call in half an hour'), 1800); assert.equal(s('call Mom at 7'), 4 * 3600); assert.equal(s('call at 7am'), 16 * 3600); assert.equal(s('call tomorrow at 9'), 18 * 3600); assert.equal(s('call at 16:30'), 5400); assert.equal(s('call Mom'), undefined);
});
test('finds the codex that comes with the ChatGPT app', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'apps-')); const real = () => appCopies([root]).filter((p) => fs.existsSync(p)); assert.deepEqual(real(), []);
  for (const f of ['ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex', 'ChatGPT.app/Contents/Resources/codex-cli/bin/codex']) { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), ''); assert.equal(real()[0], path.join(root, f)); }
});
test('your choice of plans stays when settings are read', () => { assert.equal(upgrade({ enabled: { claude: true, codex: true } }).enabled.claude, true); assert.equal(upgrade({ version: 2, enabled: { claude: true }, voice: { wake: 'Jugaad' } }).enabled.claude, true); assert.equal(upgrade({ version: 2 }).voice.wake, 'Hey Mohit'); assert.equal(upgrade({ version: 3, voice: { wake: 'Computer' } }).voice.wake, 'Computer'); });
test('spoken numbers and times', () => {
  const n = new Date(2026, 11, 27, 15, 0), s = (t) => when(t, n)?.seconds; assert.equal(s('in five minutes'), 300); assert.equal(s('in twenty five minutes'), 1500); assert.equal(s('call at seven p.m.'), 4 * 3600); assert.equal(s("call at 7 o'clock"), 4 * 3600); assert.equal(calc('15 percent of 240'), 36); assert.equal(calc('fifteen per cent of two hundred and forty'), 36); assert.equal(calc('twelve times thirty'), 360);
  for (const [a, b] of [['twenty-five', '25'], ['one thousand two hundred and six', '1206'], ['five ten', '5 10'], ['seven thirty', '7 30'], ['someone is alone', 'someone is alone'], ['three million', '3000000']]) assert.equal(digits(a), b);
});

test('the plan you put first goes first, the other one takes over', () => {
  const c = structuredClone(cfg); c.prefer = 'claude'; assert.equal(go({ cfg: c, snaps: { claude: snap(40, 40), codex: snap(1, 1) } }).provider, 'claude'); assert.equal(go({ cfg: c, snaps: { claude: snap(10, 75), codex: snap(1, 1) } }).provider, 'codex');
  c.prefer = 'codex'; assert.equal(go({ cfg: c, snaps: { claude: snap(1, 1), codex: snap(40, 40) } }).provider, 'codex'); assert.equal(sane(merge(DEFAULTS, { prefer: 'x' })).prefer, 'balance');
});
test('says when each plan is back, and offers the reserve only when there is one', () => {
  const c = structuredClone(DEFAULTS); c.enabled = { claude: true, codex: true, local: false }; const s = { claude: snap(10, 97), codex: { ...snap(100, 30), state: 'limited', note: 'x' } }, r = go({ cfg: c, snaps: s }); assert.equal(r.provider, null); assert.equal(r.canUseReserve, false); assert.match(backAt(r.options, now), /^ChatGPT is back (tomorrow |\w+day )?at \d+:\d\d [AP]M, Claude \w+day at \d+:\d\d [AP]M\.$/);
  assert.equal(go({ cfg: c, snaps: { ...s, claude: snap(10, 80) } }).canUseReserve, true);
});

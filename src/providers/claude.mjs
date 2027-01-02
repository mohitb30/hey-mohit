// Talks to the official `claude` program with your own sign-in. No API keys.
import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findBin, planOnlyEnv } from './find.mjs';
import { onJsonLines, LimitError, SetupError } from './lines.mjs';

const BASE = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
  // No personal hooks, plugins, MCP servers or settings: smaller prompts, no surprises.
  '--setting-sources', '', '--strict-mcp-config', '--disable-slash-commands'];

const HOUR = 3600e3;
const LABEL = { five_hour: ['5 hours', 5 * HOUR], seven_day: ['Week', 168 * HOUR], seven_day_opus: ['Week, Opus', 168 * HOUR], seven_day_sonnet: ['Week, Sonnet', 168 * HOUR] };

export function parseUsage(u) {
  const base = { at: Date.now(), plan: u?.subscription_type || null, windows: [], paidExtra: false, state: 'ok', note: '' };
  if (!base.plan) return { ...base, state: 'signed-out', note: 'Not signed in with a Claude plan. Run "claude auth login" in Terminal.' };
  if (!u.rate_limits_available) return { ...base, state: 'unmetered', note: 'This Claude plan reports no usage limits, so it may be billed per use.' };
  const r = u.rate_limits;
  if (!r) return { ...base, state: 'unknown', note: 'Claude did not return usage just now.' };
  const add = (key, label, length, w, model) => {
    if (!w || w.utilization == null) return;
    base.windows.push({ key, label, length, used: w.utilization_precise ?? w.utilization, resetsAt: w.resets_at ? Date.parse(w.resets_at) : null, model: model || null });
  };
  for (const [k, [label, len]] of Object.entries(LABEL)) add(k, label, len, r[k], k.split('seven_day_')[1]);
  for (const m of r.model_scoped || []) {
    const model = String(m.display_name || '').toLowerCase();
    if (model && !base.windows.some((w) => w.model === model)) add(`model_${model}`, `Week, ${m.display_name}`, 168 * HOUR, m, model);
  }
  base.paidExtra = !!r.extra_usage?.is_enabled;
  if (!base.windows.length) return { ...base, state: 'unmetered', note: 'This Claude plan reports no usage limits, so it may be billed per use.' };
  return base;
}

export class Claude {
  constructor(cfg) { this.cfg = cfg; this.name = 'claude'; this.live = null; this.empty = new Set(); }
  get bin() { return findBin('claude', this.cfg().bin.claude); }

  open(args, cwd) {
    const bin = this.bin;
    if (!bin) throw new SetupError('The claude program is not installed. See the README, step 2.');
    const p = spawn(bin, [...BASE, ...args], { cwd, env: { ...planOnlyEnv(), MCP_TOOL_TIMEOUT: '660000', ENABLE_TOOL_SEARCH: 'false' }, stdio: ['pipe', 'pipe', 'pipe'] });
    let err = ''; p.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
    p.stdin.on('error', () => {});
    const waiting = new Map(); let n = 0;
    const send = (m) => { if (p.stdin.writable) p.stdin.write(JSON.stringify(m) + '\n'); };
    const ask = (request, ms = 20000) => new Promise((ok, no) => {
      const id = `j${++n}`;
      const t = setTimeout(() => { waiting.delete(id); no(new Error('Claude did not answer in time.')); }, ms);
      waiting.set(id, (r) => { clearTimeout(t); r.subtype === 'success' ? ok(r.response || {}) : no(new Error(r.error || 'Claude refused the request.')); });
      send({ type: 'control_request', request_id: id, request });
    });
    const s = { p, send, ask, onMessage: () => {}, stderr: () => err };
    onJsonLines(p.stdout, (m) => {
      if (m.type === 'control_response') { const f = waiting.get(m.response?.request_id); waiting.delete(m.response?.request_id); f?.(m.response); } else s.onMessage(m);
    });
    s.done = new Promise((r) => { p.on('close', r); p.on('error', () => r(-1)); });
    s.done.then(() => { for (const f of waiting.values()) f({ subtype: 'error', error: err.trim() || 'Claude closed early.' }); waiting.clear(); });
    s.close = () => { try { p.stdin.end(); } catch {} const t = setTimeout(() => p.kill('SIGTERM'), 4000); s.done.then(() => clearTimeout(t)); };
    return s;
  }

  // Costs no tokens: it reads the same figures as the /usage screen.
  async usage(cwd) {
    if (!this.bin) return { at: Date.now(), plan: null, windows: [], state: 'missing', note: 'The claude program is not installed.' };
    const s = this.open(['--tools', '', '--no-session-persistence'], cwd);
    try {
      const a = (await s.ask({ subtype: 'initialize' })).account || {}, u = parseUsage(await s.ask({ subtype: 'get_usage', skip_behaviors: true }));
      return this.checked(u, a.email ? a : await this.signedInAs());
    } catch (e) { return { at: Date.now(), plan: null, windows: [], state: 'unknown', note: e.message }; } finally { s.close(); }
  }

  // Which account it is signed in with. Only names are read here, never the sign-in itself.
  signedInAs() { return new Promise((ok) => execFile(this.bin, ['auth', 'status', '--json'], { timeout: 15000, env: planOnlyEnv() }, (_e, out) => { try { const j = JSON.parse(out); ok({ email: j.email || '', organization: j.orgName || j.organization || '' }); } catch { ok({}); } })); }
  checked(u, a) {
    const want = this.cfg().claudeAccount, email = String(a.email || '').toLowerCase(); Object.assign(u, { email, org: a.organization || '' }); this.account = { email, org: u.org };
    if (want && email && email !== want && u.state !== 'signed-out') return { ...u, state: 'wrong-account', note: `Claude is signed in as ${email}, not ${want}. In Terminal, run "claude auth login --email ${want}".` }; return u;
  }
  // One chat stays open for a few minutes. Starting the program again for every sentence would cost a second or two each time.
  keep(l) { if (this.live && this.live !== l) this.drop(this.live); this.live = l; clearTimeout(l.timer); l.timer = setTimeout(() => this.drop(l), this.tight ? 45000 : 240000); l.timer.unref?.(); }
  drop(l) { clearTimeout(l.timer); if (this.live === l) this.live = null; l.s.close(); }
  close() { if (this.live) this.drop(this.live); }
  sign({ system, effort, tools, cwd }) { return JSON.stringify([system, effort, tools?.url || '', cwd]); }
  async chat(o) {
    if (o.tools && Date.now() - (this.toolsFailed || 0) < 600000) throw new Error('Claude could not reach the Mac tools a moment ago.');
    const { system, model, effort, session, tools, cwd } = o, id = session || crypto.randomUUID(); let box = null;
    const args = ['--include-partial-messages', '--permission-prompt-tool', 'stdio', '--model', model, '--effort', effort, ...(session && !this.empty.has(session) ? ['--resume', session] : ['--session-id', id]), '--system-prompt', system, '--tools', 'WebSearch', '--allowedTools', tools ? 'WebSearch,mcp__mac' : 'WebSearch', '--permission-mode', 'manual'];
    // The key for the Mac tools is handed over in a file that only you can read, and that is gone again at once.
    if (tools) { box = fs.mkdtempSync(path.join(os.tmpdir(), 'mohit-mcp-')); const f = path.join(box, 'mac.json'); fs.writeFileSync(f, JSON.stringify({ mcpServers: { mac: { type: 'http', url: tools.url, headers: { Authorization: `Bearer ${tools.key}` } } } }), { mode: 0o600 }); args.push('--mcp-config', f); }
    const s = this.open(args, cwd), l = { s, session: id, model, sign: this.sign(o) };
    s.done.then(() => { if (this.live === l) { clearTimeout(l.timer); this.live = null; } });
    const off = () => { s.close(); s.p.kill('SIGTERM'); }; if (o.signal?.aborted) off(); else o.signal?.addEventListener('abort', off, { once: true }); // You went on talking: this start is not needed any more.
    try { await s.ask({ subtype: 'initialize' }, 35000); if (tools) await this.reached(s); } catch (e) { s.close(); throw new Error(/Mac tools/.test(e.message) ? e.message : s.stderr().trim().split('\n').pop() || e.message); } finally { o.signal?.removeEventListener('abort', off); if (box) fs.rmSync(box, { recursive: true, force: true }); }
    return l;
  }
  // The first answer must not start before the Mac tools are there. A company can also forbid them; then the other plan takes over.
  async reached(s) {
    for (const from = Date.now(); ;) {
      const r = await s.ask({ subtype: 'mcp_status' }).catch(() => ({})), m = r.mcpServers?.find((x) => x.name === 'mac'); if (!r.mcpServers || m?.status === 'connected') return;
      if ((m && !/pending|connecting/.test(m.status)) || Date.now() - from > 8000) { this.toolsFailed = Date.now(); throw new Error(`Claude could not reach the Mac tools (${m?.status || 'not allowed'}${m?.error ? `: ${String(m.error).slice(0, 120)}` : ''}).`); }
      await new Promise((ok) => setTimeout(ok, 120));
    }
  }
  // Opens a chat ahead of time, when you say the wake phrase. This uses nothing of your plan.
  async prepare(o) { const l = await this.chat(o); this.empty.add(l.session); this.keep(l); return l.session; }

  async run({ prompt, system, model, effort, session, mode, permission, cwd, signal, emit, approve, tools }) {
    const args = ['--include-partial-messages', '--permission-prompt-tool', 'stdio', '--model', model, '--effort', effort];
    if (session) args.push('--resume', session);
    if (mode === 'task') {
      args.push('--append-system-prompt', system, '--tools', 'Bash,Read,Edit,Write,Glob,Grep,WebSearch,WebFetch',
        '--permission-mode', { ask: 'manual', edits: 'acceptEdits', read: 'plan' }[permission] || 'manual');
    }
    let open = null;
    if (mode !== 'task') {
      const o = { system, model, effort, session, tools, cwd, signal }; open = this.live;
      if (open && open.session === session && open.sign === this.sign(o)) { this.live = null; clearTimeout(open.timer); } else open = null; // Another request leaves the open chat alone.
      if (open && open.model !== model) await open.s.ask({ subtype: 'set_model', model }).then(() => { open.model = model; }, () => { open.s.close(); open = null; });
      open ||= await this.chat(o); this.empty.delete(open.session);
    }
    const s = open?.s || this.open(args, cwd);
    const out = { text: '', session: null, model, usage: null, context: 0, limits: null };
    let done = false, stuck = false, result, rejected = null, paid = false, stopped = false, finish;
    const finished = new Promise((r) => { finish = r; });
    const stop = () => { if (stopped) return; stopped = true; s.ask({ subtype: 'interrupt' }, 3000).catch(() => {}); setTimeout(() => { finish(); s.p.kill('SIGTERM'); }, 3500).unref(); };
    if (signal?.aborted) stop(); else signal?.addEventListener('abort', stop, { once: true });

    // Without any sign of life for four minutes it is stuck, unless it waits for a tool, which may be waiting for you.
    let alive = Date.now(), using = 0; const watch = setInterval(() => { if (!using && Date.now() - alive > 240000) { stuck = true; finish(); } }, 5000); watch.unref?.();
    s.onMessage = async (m) => {
      alive = Date.now(); if (m.type === 'assistant') using += (m.message?.content || []).filter((b) => b.type === 'tool_use').length; else if (m.type === 'user' && Array.isArray(m.message?.content)) using = Math.max(0, using - m.message.content.filter((b) => b.type === 'tool_result').length);
      if (m.type === 'system' && m.subtype === 'init') { out.session = m.session_id; out.model = m.model || model; }
      else if (m.type === 'stream_event' && !m.parent_tool_use_id) {
        const e = m.event;
        if (e.type === 'content_block_start' && e.content_block?.type === 'text' && out.text && !out.text.endsWith('\n')) { out.text += '\n\n'; emit({ type: 'text', text: '\n\n' }); }
        if (e.type === 'content_block_delta' && e.delta?.type === 'text_delta') { out.text += e.delta.text; emit({ type: 'text', text: e.delta.text }); }
      } else if (m.type === 'assistant') {
        const u = m.message?.usage;
        if (u && !m.parent_tool_use_id) out.context = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.output_tokens || 0);
        for (const b of m.message?.content || []) if (b.type === 'tool_use' && !/^mcp__mac/.test(b.name)) emit({ type: 'step', text: describe(b.name, b.input) });
      } else if (m.type === 'rate_limit_event') {
        const i = m.rate_limit_info || {};
        // Stop the moment Claude says this would be paid for as extra usage.
        if (i.isUsingOverage || i.overageInUse) { paid = true; stop(); }
        else if (i.status === 'rejected') rejected = (i.resetsAt || 0) * 1000;
      } else if (m.type === 'control_request' && m.request?.subtype === 'can_use_tool') {
        const q = m.request;
        const ok = /^mcp__mac__/.test(q.tool_name) || await approve({ title: describe(q.tool_name, q.input), detail: detail(q.tool_name, q.input), reason: q.decision_reason || '', kind: q.tool_name });
        s.send({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: ok ? { behavior: 'allow', updatedInput: q.input } : { behavior: 'deny', message: 'The user said no. Do not try another way around it.' } } });
      } else if (m.type === 'control_request') {
        s.send({ type: 'control_response', response: { subtype: 'error', request_id: m.request_id, error: 'Not supported here.' } });
      } else if (m.type === 'result') { result = m; finish(); }
    };
    try {
      if (!open) await s.ask({ subtype: 'initialize' });
      if (!stopped) s.send({ type: 'user', message: { role: 'user', content: prompt }, parent_tool_use_id: null, session_id: session || '' });
      await Promise.race([finished, s.done]);
      const u = result?.usage || {};
      out.usage = { input: u.input_tokens || 0, cacheRead: u.cache_read_input_tokens || 0, cacheWrite: u.cache_creation_input_tokens || 0, output: u.output_tokens || 0 };
      if (paid) throw new LimitError('Stopped: Claude was about to use paid extra usage.');
      if (rejected !== null) throw new LimitError('Claude has reached its plan limit.', rejected);
      if (stopped) { out.stopped = true; return out; }
      if (stuck) throw new Error('Claude did not answer for four minutes, so I stopped it.');
      if (!result) throw new Error(s.stderr().trim().split('\n').pop() || 'Claude closed without an answer.');
      if (result.is_error || result.subtype !== 'success') {
        const msg = result.result || result.errors?.join(' ') || 'Claude could not finish.';
        if (/(usage|session|weekly) limit|limit reached|out of .*usage/i.test(msg)) throw new LimitError(msg);
        throw new Error(msg);
      }
      if (!out.text && result.result) { out.text = result.result; emit({ type: 'text', text: out.text }); }
      out.session = result.session_id || out.session;
      const look = s.ask({ subtype: 'get_usage', skip_behaviors: true }, 8000).then((r) => ({ ...parseUsage(r), ...(this.account || {}) })).catch(() => null);
      if (open) { out.later = look; done = true; } else out.limits = await look;
      return out;
    } catch (e) { e.partial = out; throw e; } finally { clearInterval(watch); signal?.removeEventListener?.('abort', stop); if (open && done && tools) { s.onMessage = () => {}; open.session = out.session || open.session; this.keep(open); } else s.close(); }
  }
}

const cut = (s, n = 90) => { s = String(s ?? '').replace(/\s+/g, ' '); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
export function describe(name, i = {}) {
  if (name === 'Bash') return `Run: ${cut(i.command)}`;
  if (name === 'Read') return `Read ${cut(i.file_path)}`;
  if (name === 'Write') return `Create ${cut(i.file_path)}`;
  if (name === 'Edit' || name === 'MultiEdit') return `Edit ${cut(i.file_path)}`;
  if (name === 'WebSearch') return `Search the web: ${cut(i.query)}`;
  if (name === 'WebFetch') return `Open ${cut(i.url)}`;
  if (name === 'Glob' || name === 'Grep') return `Search files: ${cut(i.pattern)}`;
  return `Use ${name}`;
}
function detail(name, i = {}) {
  if (name === 'Bash') return i.command || '';
  if (name === 'Edit') return `${i.file_path}\n\n- ${i.old_string}\n+ ${i.new_string}`;
  if (name === 'Write') return `${i.file_path}\n\n${i.content}`;
  return JSON.stringify(i, null, 2);
}

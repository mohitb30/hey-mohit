// Talks to the official `codex app-server` with your own ChatGPT sign-in. No API keys.
import { spawn } from 'node:child_process';
import { findBin, planOnlyEnv } from './find.mjs';
import { onJsonLines, LimitError, SetupError } from './lines.mjs';

const label = (mins) => (mins == null ? 'Limit' : mins >= 9000 && mins <= 11000 ? 'Week' : mins >= 40000 ? 'Month' : mins >= 1440 ? `${Math.round(mins / 1440)} days` : `${Math.round(mins / 60)} hours`);

export function parseLimits(account, res) {
  const base = { at: Date.now(), plan: null, windows: [], paidExtra: false, state: 'ok', note: '' };
  if (!account) return { ...base, state: 'signed-out', note: 'Not signed in. Open the ChatGPT app and sign in, then press Refresh.' };
  if (account.type !== 'chatgpt') return { ...base, state: 'api-key', note: 'Codex is signed in with an API key, which is billed per use. Run "codex logout", then "codex login" and choose ChatGPT.' };
  base.plan = account.planType || 'unknown';
  if (/usage_based/.test(base.plan)) return { ...base, state: 'unmetered', note: 'This ChatGPT plan is billed per use.' };
  if (!res) return { ...base, state: 'unknown', note: 'ChatGPT did not return usage just now.' };
  const main = res.rateLimitsByLimitId?.codex || res.rateLimits || {};
  for (const k of ['primary', 'secondary']) {
    const w = main[k]; if (!w) continue;
    base.windows.push({ key: k, label: label(w.windowDurationMins), length: (w.windowDurationMins || 10080) * 60e3, used: w.usedPercent, resetsAt: w.resetsAt ? w.resetsAt * 1000 : null, model: null });
  }
  base.paidExtra = !!main.credits?.hasCredits;
  if (res.ordinaryUsageAllowed === false || main.rateLimitReachedType) { base.state = 'limited'; base.note = 'ChatGPT has reached its plan limit.'; }
  else if (!base.windows.length) { base.state = 'unmetered'; base.note = 'This ChatGPT plan reports no usage limits, so it may be billed per use.'; }
  return base;
}

// Picks a small, a normal and a strong model from the live list, so the app
// keeps working when OpenAI renames or adds models.
export function pickModels(list) {
  const live = list.filter((m) => !m.hidden);
  const current = live.filter((m) => !/legacy|previous generation/i.test(m.description || ''));
  const pool = current.length ? current : live;
  const top = pool.find((m) => m.isDefault) || pool[0];
  const small = pool.find((m) => /affordable|easier|simpler|mini|smallest/i.test(`${m.description} ${m.model}`));
  const mid = pool.find((m) => m !== top && m !== small && /everyday|go-to|balanced/i.test(m.description || ''));
  if (!top) return { quick: '', standard: '', deep: '' };
  return { quick: (small || mid || top).model, standard: (mid || top).model, deep: top.model };
}

// Features this app does not use. Each one adds text to every single request:
// with them off a chat request is about half the size, and subagents cannot
// spend your plan in the background.
const LEAN = { 'agents.enabled': false, 'features.apps': false, 'features.plugins': false, 'features.goals': false, 'features.image_generation': false, 'features.sleep_tool': false, 'features.tool_suggest': false, include_apps_instructions: false, 'skills.include_instructions': false, web_search: 'live' };
const CHAT_ONLY = { 'features.shell_tool': false, 'features.unified_exec': false, 'features.view_image': false, include_permissions_instructions: false, include_collaboration_mode_instructions: false };

export class Codex {
  constructor(cfg) { this.cfg = cfg; this.name = 'codex'; this.conn = null; this.models = null; this.loaded = new Set(); this.who = null; }
  get bin() { return findBin('codex', this.cfg().bin.codex); }

  connect() {
    if (this.conn) return this.conn;
    const bin = this.bin;
    if (!bin) throw new SetupError('Codex was not found. Install the ChatGPT Mac app, or see the README, step 2.');
    const p = spawn(bin, ['app-server'], { env: planOnlyEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
    let err = ''; p.stderr.on('data', (d) => { err = (err + d).slice(-2000); }); p.stdin.on('error', () => {});
    const waiting = new Map(); const listeners = new Set(); let n = 0;
    const send = (m) => { if (p.stdin.writable) p.stdin.write(JSON.stringify(m) + '\n'); };
    const call = (method, params = {}, ms = 30000) => new Promise((ok, no) => {
      const id = ++n;
      const t = setTimeout(() => { waiting.delete(id); no(new Error('ChatGPT did not answer in time.')); }, ms);
      waiting.set(id, (m) => { clearTimeout(t); m.error ? no(new Error(m.error.message)) : ok(m.result); });
      send({ id, method, params });
    });
    onJsonLines(p.stdout, (m) => {
      if (m.id !== undefined && !m.method) { const f = waiting.get(m.id); waiting.delete(m.id); f?.(m); } else for (const l of listeners) l(m);
    });
    const c = { p, send, call, listeners };
    const gone = () => {
      if (this.conn === c) { this.conn = null; this.who = null; this.loaded.clear(); }
      for (const f of waiting.values()) f({ error: { message: 'Codex closed early. Try again.' } }); waiting.clear();
      for (const l of [...listeners]) l({ method: 'closed' });
    };
    p.on('close', gone); p.on('error', gone);
    c.ready = call('initialize', { clientInfo: { name: 'jugaad', title: 'Jugaad', version: '0.1.0' } }).then(() => send({ method: 'initialized' }));
    c.ready.catch(() => {});
    this.conn = c;
    return c;
  }

  // Your own Codex MCP servers stay off here; your normal Codex is unchanged.
  async servers(c) {
    c.mcp ??= await c.call('config/read', {}).then((r) => Object.keys(r?.config?.mcp_servers || {}).filter((n) => /^[\w-]+$/.test(n)), () => []);
    return c.mcp;
  }

  close() { this.conn?.p.kill('SIGTERM'); this.conn = null; }

  async usage() {
    if (!this.bin) return { at: Date.now(), plan: null, windows: [], state: 'missing', note: 'Codex was not found. Install the ChatGPT Mac app, or see the README, step 2.' };
    try {
      const c = this.connect(); await c.ready;
      const { account } = await c.call('account/read', {}); this.who = { account, at: Date.now() };
      const res = account?.type === 'chatgpt' ? await c.call('account/rateLimits/read', {}).catch(() => null) : null;
      if (!this.models) this.models = pickModels((await c.call('model/list', {}).catch(() => ({ data: [] }))).data || []);
      return parseLimits(account, res);
    } catch (e) { return { at: Date.now(), plan: null, windows: [], state: 'unknown', note: e.message }; }
  }

  modelFor(tier) { return this.cfg().models.codex[tier] || this.models?.[tier] || ''; }

  // The sign-in is looked at again after ten minutes, not before every message.
  async signedIn(c) {
    if (!this.who || this.who.account?.type !== 'chatgpt' || Date.now() - this.who.at > 600000) this.who = { account: (await c.call('account/read', {})).account, at: Date.now() };
    if (this.who.account?.type !== 'chatgpt') throw new SetupError(parseLimits(this.who.account, null).note);
  }
  // What a new conversation is started with.
  async setup(c, { system, model, mode, permission, cwd, tools }) {
    const access = mode !== 'task' || permission === 'read'
      ? { sandbox: 'read-only', approvalPolicy: 'never' }
      : { sandbox: permission === 'edits' ? 'workspace-write' : 'read-only', approvalPolicy: 'on-request' };
    const config = { ...LEAN, ...(mode === 'task' ? {} : CHAT_ONLY) };
    for (const name of await this.servers(c)) config[`mcp_servers.${name}.enabled`] = false;
    if (tools) Object.assign(config, { 'mcp_servers.mac.url': tools.url, 'mcp_servers.mac.http_headers': { Authorization: `Bearer ${tools.key}` }, 'mcp_servers.mac.default_tools_approval_mode': 'approve', 'mcp_servers.mac.tool_timeout_sec': 660, 'mcp_servers.mac.startup_timeout_sec': 15, 'mcp_servers.mac.enabled': true });
    // Shows the Mac tools to the model directly, so it does not spend a step looking for them. Older versions may not know this setting.
    const direct = tools ? { 'features.code_mode.direct_only_tool_namespaces': ['mcp__mac'] } : {};
    const setup = { cwd, ...access, config: { ...config, ...direct }, ...(model ? { model } : {}), ...(mode === 'task' ? { developerInstructions: system } : { baseInstructions: system }) };
    return (method, extra = {}) => c.call(method, { ...extra, ...setup }).catch((e) => { if (!tools) throw e; return c.call(method, { ...extra, ...setup, config }); });
  }
  // Opens a conversation ahead of time, so the first answer starts sooner. This uses nothing of your plan.
  async prepare(o) { const c = this.connect(); await c.ready; await this.signedIn(c); const { thread } = await (await this.setup(c, o))('thread/start'); this.loaded.add(thread.id); return thread.id; }

  async run({ prompt, system, model, effort, session, mode, permission, cwd, signal, emit, approve, tools, question, onSteer }) {
    const c = this.connect(); await c.ready; await this.signedIn(c);
    let threadId = session; const begin = await this.setup(c, { system, model, mode, permission, cwd, tools });
    if (threadId && !this.loaded.has(threadId)) await begin('thread/resume', { threadId });
    if (!threadId) threadId = (await begin('thread/start')).thread.id;
    this.loaded.add(threadId);

    const out = { text: '', session: threadId, model: model || 'default', usage: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 }, context: 0, limits: null };
    let turnId = null, stopped = false, failure = null, finish; const seen = new Set();
    const finished = new Promise((r) => { finish = r; });
    const stop = () => { stopped = true; if (turnId) c.call('turn/interrupt', { threadId, turnId }).catch(() => {}); setTimeout(finish, 4000).unref(); };
    // No sign of life for four minutes, and no tool that may be waiting for you: then it is stuck.
    let alive = Date.now(); const using = new Set(), watch = setInterval(() => { if (!using.size && Date.now() - alive > 240000) { failure ||= { message: 'ChatGPT did not answer for four minutes, so I stopped it.' }; if (turnId) c.call('turn/interrupt', { threadId, turnId }).catch(() => {}); finish(); } }, 5000); watch.unref?.();
    const listen = async (m) => {
      if (m.method === 'closed') { failure ||= { message: 'Codex closed early. Try again.' }; return finish(); }
      const q = m.params || {};
      if (q.threadId && q.threadId !== threadId) return;
      alive = Date.now(); if (m.method === 'item/started' && !/reasoning|agentMessage|userMessage/.test(q.item?.type || '')) using.add(q.item?.id); else if (m.method === 'item/completed') using.delete(q.item?.id);
      if (m.id !== undefined) {
        const answer = (yes) => c.send({ id: m.id, result: { decision: yes ? 'accept' : 'decline' } });
        if (m.method === 'item/commandExecution/requestApproval') answer(await approve({ kind: 'Bash', title: `Run: ${String(q.command || 'a command').slice(0, 90)}`, detail: `${q.command || ''}\n\nin ${q.cwd || cwd}`, reason: q.reason || '' }));
        else if (m.method === 'item/fileChange/requestApproval') answer(await approve({ kind: 'Edit', title: 'Change files', detail: changes.get(q.itemId) || q.grantRoot || '', reason: q.reason || '' }));
        else if (m.method === 'item/tool/requestUserInput' && question) { const answers = {}; for (const x of q.questions || []) answers[x.id] = { answers: [await question(x.question, (x.options || []).map((o) => o.label))] }; c.send({ id: m.id, result: { answers } }); }
        else c.send({ id: m.id, error: { code: -32601, message: 'Not supported here.' } });
        return;
      }
      switch (m.method) {
        case 'turn/started': turnId = q.turn?.id || turnId; if (stopped) stop(); break;
        case 'item/agentMessage/delta':
          if (!seen.has(q.itemId)) { seen.add(q.itemId); if (out.text) { out.text += '\n\n'; emit({ type: 'text', text: '\n\n' }); } }
          out.text += q.delta; emit({ type: 'text', text: q.delta }); break;
        case 'item/started': {
          const i = q.item || {};
          if (i.type === 'commandExecution') emit({ type: 'step', text: `Run: ${String(i.command).slice(0, 90)}` });
          if (i.type === 'webSearch') emit({ type: 'step', text: `Search the web${i.query ? `: ${i.query}` : ''}` });
          if (i.type === 'fileChange') { changes.set(i.id, (i.changes || []).map((x) => `${x.path}\n${x.diff}`).join('\n\n')); emit({ type: 'step', text: `Edit ${(i.changes || []).map((x) => x.path).join(', ').slice(0, 90)}` }); }
          break;
        }
        case 'item/completed':
          if (q.item?.type === 'agentMessage' && !seen.has(q.item.id) && q.item.text) { seen.add(q.item.id); const t = (out.text ? '\n\n' : '') + q.item.text; out.text += t; emit({ type: 'text', text: t }); }
          break;
        case 'thread/tokenUsage/updated': {
          if (turnId && q.turnId && q.turnId !== turnId) break;
          const l = q.tokenUsage?.last; if (!l) break;
          out.usage.input += Math.max(0, (l.inputTokens || 0) - (l.cachedInputTokens || 0)); out.usage.cacheRead += l.cachedInputTokens || 0;
          out.usage.output += l.outputTokens || 0; out.context = l.totalTokens || 0; break;
        }
        case 'error': if (!q.willRetry) failure = q.error; break;
        case 'turn/completed': if (q.turn?.error) failure = q.turn.error; finish(); break;
        default:
      }
    };
    const changes = new Map();
    c.listeners.add(listen);
    // Lets you add something while it is still working.
    onSteer?.(async (text) => { if (!turnId || stopped) return false; return c.call('turn/steer', { threadId, input: [{ type: 'text', text, text_elements: [] }], expectedTurnId: turnId }).then(() => true, () => false); });
    if (signal?.aborted) stop(); else signal?.addEventListener('abort', stop, { once: true });
    try {
      const r = await c.call('turn/start', { threadId, input: [{ type: 'text', text: prompt, text_elements: [] }], effort, cwd, ...(model ? { model } : {}) });
      turnId = r?.turn?.id || turnId; if (stopped) stop();
      await finished;
      if (stopped) { out.stopped = true; return out; }
      if (failure) {
        if (/usageLimit|SpendLimit|rateLimitExceeded|sessionBudget/.test(JSON.stringify(failure.codexErrorInfo || ''))) throw new LimitError(failure.message);
        throw new Error(failure.message || 'ChatGPT could not finish.');
      }
      return out;
    } catch (e) { e.partial = out; throw e; } finally { clearInterval(watch); c.listeners.delete(listen); signal?.removeEventListener?.('abort', stop); }
  }
}

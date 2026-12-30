// Keeps Peekaboo running: the open-source helper that sees windows, clicks and types.
// It is a child of this app, so it uses the permissions you gave Mohit.
import { spawn } from 'node:child_process';
export class Hands {
  constructor({ bin, log = () => {} }) { Object.assign(this, { bin, log }); this.waiting = new Map(); this.n = 0; }
  start() {
    if (this.ready) return this.ready; const p = this.p = spawn(this.bin, ['mcp', 'serve', '--allow-foreground'], { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, PEEKABOO_NO_REMOTE: '1', PEEKABOO_LOG_LEVEL: 'error', OPENAI_API_KEY: '', ANTHROPIC_API_KEY: '' } });
    let buf = ''; p.stdout.setEncoding('utf8'); p.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); let m; try { m = JSON.parse(l); } catch { continue; } if (m.method && m.id !== undefined) { p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'no' } })}\n`); continue; } const f = this.waiting.get(m.id); if (f) { this.waiting.delete(m.id); f(m); } } });
    let err = ''; p.stderr.on('data', (d) => { err = (err + d).slice(-500); }); p.stdin.on('error', () => {});
    const gone = (why) => { if (this.p !== p) return; this.log('screen helper stopped', String(why?.message || why), err.trim().split('\n').pop()); this.p = this.ready = null; for (const f of this.waiting.values()) f({ error: { message: 'The screen helper stopped. Try again.' } }); this.waiting.clear(); };
    p.on('error', gone); p.on('exit', gone);
    this.ready = this.ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'mohit', version: '1' } }, 20000).then(() => p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`));
    this.ready.catch(() => { this.ready = null; }); return this.ready;
  }
  ask(method, params, ms = 45000) { return new Promise((ok, no) => { const id = ++this.n, t = setTimeout(() => { this.waiting.delete(id); no(new Error('That took too long, so I restarted the screen helper. Try once more.')); if (method === 'tools/call') this.stop(); }, ms); this.waiting.set(id, (m) => { clearTimeout(t); if (m.error) no(new Error(m.error.message)); else ok(m.result); }); this.p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`); }); }
  async tools() { await this.start(); this.list ||= Object.fromEntries((await this.ask('tools/list', {})).tools.map((t) => [t.name, t.inputSchema?.properties || {}])); return Object.keys(this.list); }
  async call(name, args) {
    await this.tools(); const known = this.list[name];
    // Clicks and keys often work without macOS confirming it. That is not an error: the next look shows the result.
    const send = known ? Object.fromEntries(Object.entries({ ...args, ...(['click', 'press'].includes(name) ? { accept_dispatched: true } : {}) }).filter(([k]) => k in known)) : args;
    return this.ask('tools/call', { name, arguments: send });
  }
  stop() { const p = this.p; this.p = this.ready = null; for (const f of [...this.waiting.values()]) f({ error: { message: 'The screen helper was restarted. Try again.' } }); this.waiting.clear(); p?.kill(); }
}

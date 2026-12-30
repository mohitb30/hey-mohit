// Starts the library process when it is needed and talks to it.
import { fork } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MAIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '../desktop/library.mjs');
export class Shelf {
  constructor(settings, { log = () => {}, env = {} } = {}) { this.settings = settings; this.log = log; this.env = env; this.waiting = new Map(); this.n = 0; this.progress = null; }
  get on() { return this.settings().on !== false; }
  folders() { return String(this.settings().folders || '').split(',').map((x) => x.trim()).filter(Boolean); }
  start() {
    if (this.p) return this.p; const p = this.p = fork(MAIN, [], { execPath: process.execPath, execArgv: [], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', NODE_NO_WARNINGS: '1', ...this.env }, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] }); let err = ''; p.stderr.on('data', (d) => { err = (err + d).slice(-400); });
    p.on('message', (m) => { if (m.log) this.log(m.log); if (m.progress) this.progress = m.progress; if (m.folder) this.onFolder?.(m.folder, m.state); const f = this.waiting.get(m.id); if (f) { this.waiting.delete(m.id); f(m); } });
    const gone = (code) => { if (this.p !== p) return; this.p = null; if (code) this.log(`library stopped (${code}) ${err.trim().split('\n').pop()}`); for (const f of this.waiting.values()) f({ error: 'The library stopped. Try again.' }); this.waiting.clear(); }; p.on('exit', gone); p.on('error', (e) => gone(e.message)); if (this.pace) p.send({ pace: this.pace }); return p;
  }
  ask(what, more = {}, ms = 60000) { if (!this.on) return Promise.reject(new Error('Searching your files is switched off in Settings.')); return new Promise((ok, no) => { const p = this.start(), id = ++this.n, t = setTimeout(() => { this.waiting.delete(id); no(new Error('Searching took too long.')); }, ms); t.unref?.(); this.waiting.set(id, (m) => { clearTimeout(t); m.error ? no(new Error(m.error)) : ok(m.ok); }); p.send({ id, do: what, folders: this.folders(), ...more }); }); }
  // held: stop reading for now. battery: read more slowly.
  slow(pace) { this.pace = { ...this.pace, ...pace }; try { if (this.p?.connected) this.p.send({ pace: this.pace }); } catch {} }
  // Reads new files two minutes after the start and then twice an hour.
  keep() { let on = false; const go = () => { if (!this.on || on) return; on = true; this.ask('index', {}, 2.4e7).catch((e) => { if (!/too long/.test(e.message)) this.log(`reading your files: ${e.message}`); }).finally(() => { on = false; }); }; setTimeout(go, 120000).unref?.(); setInterval(go, 1800000).unref?.(); }
  stop() { const p = this.p; this.p = null; p?.kill(); }
}

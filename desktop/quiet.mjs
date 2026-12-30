// Mohit's own browser windows, which stay out of sight. Each task gets one, so several can read
// the web at the same time without touching your Chrome, your mouse or the window in front.
// They are not signed in anywhere, and everything in them is forgotten when Mohit quits.
import { BrowserWindow, session } from 'electron';
import { drive, KIT } from '../src/page.mjs';

const nap = (ms) => new Promise((ok) => setTimeout(ok, ms)), KEEP = 90000, WORLD = 1919;
// Pages on this Mac or in the home network are off limits here.
const INSIDE = /^(localhost|.*\.local|.*\.localhost|0\..*|10\..*|127\..*|169\.254\..*|192\.168\..*|172\.(1[6-9]|2\d|3[01])\..*|\[.*\])$/i;
export class Quiet {
  constructor({ log = () => {}, max = 5, inside = false } = {}) { this.log = log; this.max = max; this.inside = inside; this.wins = new Map(); }
  get session() {
    if (this.ses) return this.ses; const s = this.ses = session.fromPartition('quiet');
    s.setPermissionRequestHandler((_w, _p, done) => done(false)); s.setPermissionCheckHandler(() => false); s.on('will-download', (e) => e.preventDefault());
    s.webRequest.onBeforeRequest((d, done) => { let ok = /^(data|blob|about|devtools):/.test(d.url); if (!ok) try { const u = new URL(d.url); ok = /^(https?|wss?):$/.test(u.protocol) && (this.inside || !INSIDE.test(u.hostname)); } catch {} done({ cancel: !ok || d.resourceType === 'media' }); });
    return s;
  }
  owns(wc) { return !!this.ses && wc.session === this.ses; }
  async open(id, url) {
    const u = new URL(url); if (!/^https?:$/.test(u.protocol) || (!this.inside && INSIDE.test(u.hostname))) throw new Error('That address cannot be opened here.');
    let x = this.wins.get(id); if (x) clearTimeout(x.t);
    if (!x) {
      if (this.wins.size >= this.max) { const old = [...this.wins].filter(([, w]) => w.idle).sort((a, b) => a[1].at - b[1].at)[0]; if (old) this.close(old[0]); }
      const w = new BrowserWindow({ show: false, width: 1280, height: 950, webPreferences: { session: this.session, sandbox: true, backgroundThrottling: false, images: false, spellcheck: false } }), wc = w.webContents; wc.setAudioMuted(true);
      // A link that wants a new window opens in this one.
      wc.setWindowOpenHandler(({ url: to }) => { if (/^https?:/.test(to)) wc.loadURL(to).catch(() => {}); return { action: 'deny' }; }); wc.on('will-prevent-unload', (e) => e.preventDefault());
      x = { w, wc }; this.wins.set(id, x); w.on('closed', () => { if (this.wins.get(id) === x) this.wins.delete(id); });
    }
    x.at = Date.now(); x.idle = false; x.code = 0; const seen = (_e, d) => { x.code = d; }; x.wc.once('did-navigate', (_e, _u, code) => seen(_e, code));
    let bad = ''; await Promise.race([x.wc.loadURL(url).catch((e) => { if (e.code !== 'ERR_ABORTED') bad = e.code || e.message; }), new Promise((ok) => x.wc.once('dom-ready', ok)), nap(15000)]); if (bad) throw new Error(`The page did not open (${bad}).`);
  }
  one(id) { const x = this.wins.get(id); if (!x || x.w.isDestroyed()) throw new Error('No page is open. Give the url.'); clearTimeout(x.t); x.idle = false; x.at = Date.now(); return x; }
  url(id) { return this.one(id).wc.getURL(); }
  // Runs in a world of its own, so the page cannot see or change it.
  async send(id, job) {
    const { wc } = this.one(id), run = (code) => Promise.race([wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code }]).catch(() => null), nap(8000).then(() => null)]), g = drive({ kit: KIT, steps: [], ...job }); let r = g.next();
    while (!r.done) { let v = null; if (wc.isDestroyed()) throw new Error('The page was closed.'); if (r.value.js !== undefined) v = await run(r.value.js); else await nap(r.value.wait); r = g.next(v); } return r.value;
  }
  async tap(id, x, y) { const { wc } = this.one(id), p = { x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 }; for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) { wc.sendInputEvent({ type, ...p }); await nap(30); } }
  // Says why a page is of no use here: it wants a sign-in, or turns away unknown visitors.
  blocked(id, r) {
    const x = this.one(id), url = r.url || r.look?.url || x.wc.getURL(), title = r.title || r.look?.title || '', lines = r.look?.lines || [];
    if (/^https?:\/\/(accounts|login|signin|auth|sso|id)\./i.test(url) || (/\/(login|signin|sign-in|anmelden|anmeldung)\b/i.test(url) && (lines.some((l) => /password|passwort/i.test(l)) || (r.text || '').length < 1500))) return 'This page wants a sign-in.';
    if ([401, 403, 429, 503].includes(x.code) || /^(just a moment|access denied|attention required|are you a robot|robot check|verify you are human|pardon our interruption)/i.test(title)) return 'This site does not open in the hidden browser.'; return '';
  }
  // The task has ended: the page stays a little longer, in case you ask about it.
  rest(id) { const x = this.wins.get(id); if (!x) return; x.idle = true; clearTimeout(x.t); x.t = setTimeout(() => this.close(id), KEEP); x.t.unref?.(); }
  close(id) { const x = this.wins.get(id); this.wins.delete(id); if (x) { clearTimeout(x.t); if (!x.w.isDestroyed()) x.w.destroy(); } }
  stop() { for (const id of [...this.wins.keys()]) this.close(id); }
}

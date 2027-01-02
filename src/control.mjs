// Controls the Mac: apps, windows, browser tabs, files, and clicking and typing inside apps.
// Used by the free commands and, through src/mcp.mjs, by ChatGPT.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import * as docs from './docs.mjs';
import { Pages } from './page.mjs';
import { Apps } from './apps.mjs';
import { inbox, send, osa, COPY_FILES } from './mail.mjs';
import { file, readJson, writeJson } from './config.mjs';
import { Screen } from './screen.mjs';

const exec = (cmd, args, ms = 15000) => new Promise((ok, no) => execFile(cmd, args, { timeout: ms, maxBuffer: 4e6 }, (e, out, err) => (e ? no(new Error(e.killed ? 'That took too long, so I stopped it. The app may be busy.' : String(err || (/^Command failed/.test(e.message) ? 'That did not work.' : e.message)).trim().split('\n').pop().replace(/^.*execution error: /, ''))) : ok(String(out).trim()))));
export const jxa = (code, ...args) => exec('/usr/bin/osascript', ['-l', 'JavaScript', '-e', code, ...args.map(String)]);
const H = os.homedir(), short = (p) => (p === H ? '~' : p.startsWith(H + '/') ? `~${p.slice(H.length)}` : p);
const REAL = (() => { try { return fs.realpathSync(H); } catch { return H; } })();
const plain = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f\u200e\u200f]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// ---- Scripts. Arguments are passed separately and never pasted into the code.
const RUNNING = `ObjC.import('AppKit');
function apps(){ return $.NSWorkspace.sharedWorkspace.runningApplications.js.filter(a => a.activationPolicy == 0).map(a => ({ a, name: ObjC.unwrap(a.localizedName) || '', path: a.bundleURL.isNil() ? '' : ObjC.unwrap(a.bundleURL.path), pid: a.processIdentifier })); }
`;
const LIST = `${RUNNING}function run(){ const f = $.NSWorkspace.sharedWorkspace.frontmostApplication; return JSON.stringify({ front: f.isNil() ? '' : ObjC.unwrap(f.localizedName), pid: f.isNil() ? 0 : f.processIdentifier, apps: apps().map(({ name, path, pid }) => ({ name, path, pid })) }); }`;
const FRONT = `${RUNNING}function run(argv){ for (const x of apps()) if (String(x.a.processIdentifier) === argv[0]) x.a.activateWithOptions(3); return ''; }`;
// Whose window is on top at a point. Mohit's own see-through window does not count.
const TOP = `ObjC.import('CoreGraphics'); ObjC.import('Foundation');
function run(argv){ const x = +argv[0], y = +argv[1], l = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(17, 0))); for (const w of l) { const b = w.kCGWindowBounds, n = w.kCGWindowOwnerName || ''; if (n === 'Mohit' || w.kCGWindowAlpha === 0 || !b || (w.kCGWindowLayer !== 0 && w.kCGWindowOwnerPID !== +argv[2])) continue; if (x >= b.X && y >= b.Y && x < b.X + b.Width && y < b.Y + b.Height) return JSON.stringify({ name: n, pid: w.kCGWindowOwnerPID }); } return '{}'; }`;
// Where the window in front is.
const BOX = `ObjC.import('CoreGraphics'); ObjC.import('Foundation');
function run(argv){ const l = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(17, 0))); for (const w of l) { const b = w.kCGWindowBounds; if (w.kCGWindowLayer === 0 && w.kCGWindowOwnerName !== 'Mohit' && w.kCGWindowAlpha !== 0 && b.Width > 80 && b.Height > 60 && (!argv[0] || w.kCGWindowOwnerName === argv[0])) return JSON.stringify({ x: b.X, y: b.Y, width: b.Width, height: b.Height }); } return ''; }`;
const TELL = `${RUNNING}function run(argv){ const [what, path, name] = argv; let n = 0; for (const x of apps()) { if (path ? x.path !== path : x.name !== name) continue; n++; if (what === 'quit') x.a.terminate; else if (what === 'force') x.a.forceTerminate; else if (what === 'hide') x.a.hide; } return String(n); }`;
const TABS = `function run(argv){
  const [app, what, a, b] = argv, safari = app === 'Safari', B = Application(app); if (!B.running()) return JSON.stringify({ off: true });
  const wins = B.windows(), rows = [];
  for (let i = 0; i < wins.length; i++) { let titles = [], urls = [], at = -1; try { titles = safari ? wins[i].tabs.name() : wins[i].tabs.title(); urls = wins[i].tabs.url(); at = safari ? wins[i].currentTab().index() - 1 : wins[i].activeTabIndex() - 1; } catch (e) { continue; } titles.forEach((t, j) => rows.push({ w: i, t: j, title: t || '', url: urls[j] || '', on: j === at })); }
  if (what === 'list') return JSON.stringify({ rows });
  if (what === 'close') { JSON.parse(a).sort((x, y) => y[0] - x[0] || y[1] - x[1]).forEach(([w, t]) => wins[w].tabs[t].close()); return '{}'; }
  if (what === 'switch') { const [w, t] = JSON.parse(a), W = wins[w]; if (safari) W.currentTab = W.tabs[t]; else W.activeTabIndex = t + 1; W.index = 1; B.activate(); return '{}'; }
  if (what === 'new') { let id = null; if (!wins.length) { if (safari) B.Document(a ? { url: a } : {}).make(); else { B.Window().make(); if (a) B.windows[0].activeTab.url = a; id = B.windows[0].activeTab.id(); } } else { const T = B.Tab(a ? { url: a } : {}), W = wins[0]; W.tabs.push(T); if (safari) W.currentTab = W.tabs[W.tabs.length - 1]; else { const l = W.tabs.id(); id = l[l.length - 1]; W.activeTabIndex = l.length; } } B.activate(); return JSON.stringify({ id: id === null ? null : String(id) }); }
  if (what === 'front' && !safari) { for (const W of wins) { const i = W.tabs.id().map(String).indexOf(a); if (i >= 0) { W.activeTabIndex = i + 1; W.index = 1; } } return '{}'; }
  if (what === 'text') return JSON.stringify({ text: safari ? B.documents[0].text() : '' });
  const tab = safari ? wins[0].currentTab() : wins[0].activeTab(); if (what === 'reload') { if (safari) tab.url = tab.url(); else tab.reload(); } if (what === 'back' && !safari) tab.goBack(); if (what === 'forward' && !safari) tab.goForward(); return '{}';
}`;
const BROWSERS = ['Google Chrome', 'Safari', 'Arc', 'Brave Browser', 'Microsoft Edge', 'Chromium', 'Vivaldi'];

// ---- Finding an app from what was said
const ALIAS = { chrome: 'Google Chrome', 'vs code': 'Visual Studio Code', vscode: 'Visual Studio Code', code: 'Visual Studio Code', word: 'Microsoft Word', excel: 'Microsoft Excel', powerpoint: 'Microsoft PowerPoint', teams: 'Microsoft Teams', outlook: 'Microsoft Outlook', onenote: 'Microsoft OneNote', zoom: 'zoom.us', settings: 'System Settings', 'system preferences': 'System Settings', preferences: 'System Settings', 'chat gpt': 'ChatGPT', codex: 'ChatGPT', 'codex app': 'ChatGPT', 'chatgpt codex': 'ChatGPT', 'git hub': 'GitHub Desktop', github: 'GitHub Desktop', 'whats app': 'WhatsApp', 'face time': 'FaceTime', 'i message': 'Messages', imessage: 'Messages', browser: 'Google Chrome', 'app store': 'App Store', 'activity monitor': 'Activity Monitor', spss: 'IBM SPSS Statistics', antigravity: 'Antigravity' };
export function matchApp(said, names) { const q = plain(said).replace(/^(the|my|a) /, ''), less = q.replace(/ (app|application|program)$/, ''); return byName(q, names) || (less !== q ? byName(less, names) : null); }
function byName(q, names) {
  if (!q) return null;
  const list = names.map((n) => [n, plain(n)]), find = (f) => list.filter(f).sort((a, b) => a[1].length - b[1].length)[0]?.[0] || null;
  const alias = ALIAS[q] && !(/codex/.test(q) && names.includes('Codex')) && find(([n]) => n === ALIAS[q]); if (alias) return alias;
  const joined = q.replace(/ /g, '');
  return find(([, p]) => p === q || p.replace(/ /g, '') === joined) || find(([, p]) => p.split(' ').slice(1).join(' ') === q) || (q.length >= 3 && find(([, p]) => p.startsWith(`${q} `) || p.endsWith(` ${q}`)))
    || (joined.length >= 5 && list.map(([n, p]) => [n, edits(joined, p.replace(/ /g, ''))]).filter(([, d]) => d <= (joined.length >= 8 ? 2 : 1)).sort((a, b) => a[1] - b[1])[0]?.[0]) || null;
}
function edits(a, b) { if (Math.abs(a.length - b.length) > 2) return 9; let r = [...Array(b.length + 1).keys()]; for (let i = 1; i <= a.length; i++) { const n = [i]; for (let j = 1; j <= b.length; j++) n[j] = Math.min(r[j] + 1, n[j - 1] + 1, r[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); r = n; } return r[b.length]; }

// ---- What needs a yes first
const RISKY = /\b(send|submit|pay|buy|purchase|order|check ?out|donate|transfer|delete|remove|erase|discard|trash|empty|reset|post|publish|tweet|share|reply|forward|unsubscribe|subscribe|sign ?out|log ?out|leave|block|allow|grant|install|uninstall|book|confirm|accept|agree|merge|deploy|shut ?down|restart|don'?t save|senden|l(ö|oe)schen|kaufen|bezahlen|abschicken|bestellen)\b/i;
const MONEY = /\b(pay|buy|purchase|order|check ?out|donate|transfer|book|subscribe|kaufen|bezahlen|bestellen|grant|install)\b/i;
const LINK = /\b(delete|remove|unsubscribe|pay now|buy now|confirm|log ?out|sign ?out|cancel (my )?(plan|subscription|order))\b/i;
const CHAT_SITES = /whatsapp|slack\.com|messenger|facebook\.com|instagram|telegram|discord|teams\.|linkedin\.com|mail\.google|outlook|chat\.google|x\.com|twitter|reddit|hubspot/i;
const RUNS = /\.(app|pkg|mpkg|dmg|command|tool|sh|zsh|bash|scpt|scptd|applescript|workflow|jar|terminal|mobileconfig|webloc|inetloc|plist)$/i;
const nap = (ms) => new Promise((ok) => setTimeout(ok, ms));
const CHATTY = /^(messages|whatsapp|slack|telegram|discord|microsoft teams|teams|signal|messenger|mail|microsoft outlook|spark|superhuman|linkedin|instagram|chatgpt|claude)$/i;
const PRIVATE = /^(keychain access|passwords|1password|bitwarden|lastpass|dashlane|system settings|terminal|iterm2?|warp|script editor|automator|disk utility|migration assistant|mohit)$/i;
const SCRIPT_RISK = /do shell script|shell|delete|remove|empty|erase|trash|\bsend\b|outgoing message|buddy|participant|shut ?down|restart|log ?out|\bsleep\b|password|keychain|keystroke|key code|\bclick\b|run script|load script|«|execute|javascript|open for access|write |set eof|curl|http|system settings|security|disk image|mount/i;

const SCRIPT_CHANGES = /duplicate|\bmove\b|\bmake\b|\bset\b|\bsave\b|\bprint\b|import|export/i;
// Making and changing things in these apps is everyday work, and can be undone there.
const EVERYDAY = /^(Notes|Reminders|Calendar|Music|Photos|TextEdit|QuickTime Player|Preview|Pages|Numbers|Keynote|Stickies|TV|Podcasts|Maps|Books|Freeform|Microsoft (Word|Excel|PowerPoint|OneNote))$/i;
// Sites where being signed in matters, or that you want to see. These open in your own browser.
const SIGNED = /mail\.google|gmail\.com|(docs|drive|sheets|slides|calendar|meet|chat|keep|photos|contacts|accounts|myaccount)\.google|outlook|office\.com|live\.com|sharepoint|onedrive|icloud\.com|whatsapp|slack\.com|teams\.|messenger|facebook\.com|instagram|linkedin\.com|(^|\/\/|\.)x\.com|twitter|reddit|hubspot|notion\.(so|site)|github\.com\/(settings|notifications|new)|figma\.com|canva\.com|paypal|bank|sparkasse|n26|elster|amazon\.[a-z.]+\/(gp|hz|your|cart)|netflix|spotify|personio|jira|atlassian|asana|trello|airtable|looker|console\.|admin\.|dashboard|localhost/i;
// What each tool does to the screen: how long it keeps it for its next step. Not listed: it does not need the screen.
const HOLDS = { see: 4000, act: 5000, selection: 0 };
const NO_ACCESS = 'Mohit needs the Accessibility permission for this. The settings page is opening now: switch Mohit on there, then try again.';
const HOME_FOLDERS = ['Desktop', 'Documents', 'Downloads', 'Pictures', 'Music', 'Movies', 'Public', 'Applications', 'Library', 'iCloud Drive (Archive)'];

export class Control {
  // hands: the Peekaboo connection. trash: moves a file to the Trash. need: opens a permission page.
  constructor({ platform = process.platform, hands = null, trash = null, need = () => {}, run = null, roots = null } = {}) { Object.assign(this, { platform, hands, trash, need }); this.jxa = run || jxa; this.osa = osa; this.screen = new Screen(); this.id = 'main'; this.tab = {}; this.roots = roots || ['/Applications', '/Applications/Utilities', '/System/Applications', '/System/Applications/Utilities', path.join(H, 'Applications'), path.join(H, 'Applications/Chrome Apps.localized')]; this.spots = new Map(); this.apps = new Apps(); this.pages = new Pages(this); this.seen = ''; }
  get on() { return this.platform === 'darwin' && !!this.trash; }

  // ---- Several tasks at once. Each has its own memory of what it saw and where it works; the mouse, keyboard,
  // clipboard and the window in front are shared, so those are borrowed for one step at a time.
  fork(id) { const c = Object.create(this); Object.assign(c, { id, root: this.root || this, spots: new Map(), acted: false, typed: '', seen: '', tab: {}, page: null, held: false, moved: false, urgent: false, waits: null, signal: null }); c.pages = new Pages(c); return c; }
  // A new request in the same chat starts from what is in front now, not from an old tab.
  fresh() { this.tab = {}; this.page = null; }
  rest() { this.screen.free(this.id); this.quiet?.rest?.(this.id); }
  leave() { this.quiet?.close?.(this.id); }
  async grab() { if (this.held) return; const other = await this.screen.take(this.id, { signal: this.signal, urgent: this.urgent, onWait: () => this.waits?.() }); this.held = true; if (other) { this.moved = true; this.acted = true; } }
  drop(keep = 0) { if (!this.held) return; this.held = false; this.screen.give(this.id, this.urgent ? 0 : keep); }
  // The app a step is about when none is named: the one in front, or this task's own if another task was busy in between.
  async current() { return this.moved && this.seen && !this.urgent ? this.seen : this.front(); }

  // Apps
  installed() {
    if (this.root) return this.root.installed(); if (this.index && Date.now() - this.indexAt < 60000) return this.index; const out = new Map();
    for (const d of this.roots) { let names = []; try { names = fs.readdirSync(d); } catch {} for (const f of names) { if (f.endsWith('.app')) { const n = f.slice(0, -4); if (!out.has(n)) out.set(n, path.join(d, f)); } else if (!f.startsWith('.') && d === '/Applications' && !['Utilities'].includes(f)) { try { for (const g of fs.readdirSync(path.join(d, f))) if (g.endsWith('.app') && !out.has(g.slice(0, -4))) out.set(g.slice(0, -4), path.join(d, f, g)); } catch {} } } }
    out.set('Finder', '/System/Library/CoreServices/Finder.app'); this.index = out; this.indexAt = Date.now(); return out;
  }
  async running() { return JSON.parse(await this.jxa(LIST)); }
  async front() { return (await this.running()).front; }
  async openApp(said) { const all = this.installed(), n = matchApp(said, [...all.keys()]); if (!n) return null; await this.exec('/usr/bin/open', ['-a', all.get(n)]); this.seen = n; this.apps.learn(n, all.get(n)).catch(() => {}); return n; }
  // What is known about the apps a sentence names.
  about(text) { const t = ` ${plain(text)} `, out = []; for (const n of this.installed().keys()) { const p = plain(n), short = Object.entries(ALIAS).filter(([, v]) => v === n).map(([k]) => k); if ([p, ...short].some((x) => x.length > 2 && t.includes(` ${x} `)) && this.apps.get(n)) out.push(this.apps.text(n)); if (out.length === 3) break; } return out.join('\n\n'); }
  exec(cmd, args) { return exec(cmd, args); }
  async findRunning(said) { const { apps } = await this.running(); const n = matchApp(said, apps.map((a) => a.name)) || matchApp(said, apps.map((a) => path.basename(a.path, '.app'))); return apps.find((a) => a.name === n || path.basename(a.path, '.app') === n) || null; }
  async tellApp(what, said) { const a = await this.findRunning(said); if (!a) return null; if (/^mohit$/i.test(a.name)) throw new Error('To quit me, use my menu bar icon.'); await this.jxa(TELL, what, a.path, a.name); return a.name; }

  // Browser tabs
  async browser(name) { const { front, apps } = await this.running(), names = apps.map((a) => a.name); if (name) { const n = matchApp(name, BROWSERS); if (n) return n; } return BROWSERS.includes(front) ? front : BROWSERS.find((b) => names.includes(b)) || 'Google Chrome'; }
  async tabs(browser) { const r = JSON.parse(await this.jxa(TABS, browser, 'list')); return r.off ? [] : r.rows; }
  pickTabs(rows, q) { const k = plain(q || ''); if (!k || /^(this|current|the)( tab)?$/.test(k)) return rows.filter((r) => r.on && r.w === 0); if (k === 'all') return rows; if (/^others?( tabs?)?$/.test(k)) return rows.filter((r) => !(r.on && r.w === 0)); const words = k.split(' ').filter((w) => !['tab', 'tabs', 'the', 'my'].includes(w)); return rows.filter((r) => { const h = plain(`${r.title} ${r.url}`); return words.every((w) => h.includes(w)); }); }

  // Chrome lets other apps work inside its pages only after this is switched on once, in its own menu.
  async fastWeb(b) {
    b ||= await this.browser(); if (!(await this.running()).apps.some((x) => x.name === b)) { await this.exec('/usr/bin/open', ['-a', b]); await nap(this.pause ?? 2500); } if (b !== 'Safari' && !(await this.tabs(b).catch(() => [0])).length) await this.newTab(b, 'about:blank'); const test = () => this.pages.send(b, { has: ['x'] }).then(() => true, (e) => { if (this.pages.off) return false; throw e; }); if (await test()) return `Fast browsing is on in ${b}.`; if (b === 'Safari') return 'In Safari, open Settings, Advanced, tick Show features for web developers. Then in the Develop menu choose Allow JavaScript from Apple Events.';
    for (const p of ['View > Developer > Allow JavaScript from Apple Events', 'Darstellung > Entwickler > JavaScript von Apple Events erlauben', 'Ansicht > Entwickler > JavaScript von Apple Events erlauben']) { await this.focus(b).catch(() => {}); let why = ''; if (!(await this.use('menu', { action: 'click', app: b, path: p }).then(() => true, (e) => { why = e.message; return false; }))) { if (/disabled|not enabled/i.test(why)) return `${b} does not let me switch this on: the menu item View, Developer, Allow JavaScript from Apple Events is greyed out. That usually means ${b} is managed by your company. I can still work without it: public pages open in my own browser, and for pages where you are signed in I click and type like you do, which is slower.`; continue; } await nap(this.pause ?? 1500); if (await test()) return `Fast browsing is on in ${b}.`; }
    return `Please switch it on yourself: in ${b}, open the menu View, Developer, and choose Allow JavaScript from Apple Events. If Chrome asks, confirm it.`;
  }
  // Longer scripts get their input from a file, because a command line has a size limit.
  async jxaFile(code, app, input) { const f = path.join(os.tmpdir(), `mohit-${Math.random().toString(36).slice(2)}.json`); fs.writeFileSync(f, input, { mode: 0o600 }); try { return await exec('/usr/bin/osascript', ['-l', 'JavaScript', '-e', code, app, f], 90000); } finally { fs.rmSync(f, { force: true }); } }
  // Works inside a page: opens it, does the steps, and says what is there now.
  async web(a, must) {
    // Public pages open in Mohit's own hidden browser: several tasks can use it at once and nothing pops up.
    // Your browser is used where your sign-in is needed, or for the tab you have open.
    const own = this.quiet && !a.browser && !a.mine && (a.url ? !SIGNED.test(a.url) : this.page === 'own'), b = own ? 'own' : await this.browser(a.browser); this.page = own ? 'own' : 'user';
    const steps = (a.steps || []).slice(0, 20).map((s) => ({ do: s.do, on: s.on || '', text: s.text })), host = (u) => { try { return new URL(u).hostname; } catch { return b; } }; let job = { steps, all: !!a.all, want: a.read ? 'read' : 'look', rule: { risky: RISKY.source, link: LINK.source, chat: CHAT_SITES.source } }, done = [];
    const send = (j) => (own ? this.quiet.send(this.id, j) : this.pages.send(b, j)); if (a.url) { const u = new URL(/^https?:\/\//i.test(a.url) ? a.url : `https://${a.url}`); if (own) await this.quiet.open(this.id, u.href); else { await this.grab(); await this.newTab(b, u.href); this.drop(); await nap(this.pause ?? 500); } job.fresh = true; } if (!own && this.tab[b]) job.tab = this.tab[b];
    for (const [i, s] of (a.steps || []).entries()) if (s.do === 'attach') {
      const f = this.where(s.path || s.text); if (!fs.existsSync(f)) throw new Error(`${short(f)} does not exist.`); if (fs.statSync(f).size > 25e6) throw new Error('That file is over 25 MB.'); const site = host(a.url || (own ? this.quiet.url(this.id) : (await this.tabs(b)).find((r) => r.on && r.w === 0)?.url)); if (!a.allowed) await must({ kind: 'Mac', voice: true, title: `Add ${path.basename(f)} to ${site}?`, detail: short(f) }); Object.assign(steps[i], docs.parcel(f));
    }
    const typed = steps.filter((s) => s.do === 'fill').map((s) => s.text).join('\n');
    for (let n = 0; n < 30; n++) {
      const r = await send(job); if (this.signal?.aborted) throw new Error('The user stopped this. Do nothing more.'); if (!own && r.tab) this.tab[b] = r.tab; done = done.concat(r.done || []); job = { ...job, fresh: false, tab: r.tab || job.tab, ok: undefined };
      if (r.ask) { await must({ kind: 'Mac', voice: !MONEY.test(r.ask), title: `Press "${r.ask}" on ${host(r.url)}?`, detail: typed || this.typed || '' }); job.from = r.at; job.ok = r.at; continue; }
      if (r.tap) { if (own) await this.quiet.tap(this.id, r.tap.x, r.tap.y); else { await this.grab(); await this.showTab(b); await this.point(r.tap.sx, r.tap.sy, b); this.drop(); } await nap(this.pause ?? 500); done.push(`tap ${r.tap.name}`); job.from = r.at + 1; continue; }
      if (/tab is gone/.test(r.error || '')) this.tab[b] = undefined;
      if (r.error) throw new Error(`${done.length ? `Done: ${done.join('; ')}. Then: ` : ''}${r.error}${r.look ? `\n${this.pages.show(r.look)}` : ''}`);
      const locked = own && this.quiet.blocked?.(this.id, r); if (locked) return { text: `${r.title || r.look?.title || ''} | ${r.url || r.look?.url || ''}\n${locked} Use web again with the same url and mine true to open it in the user's own browser.`, raw: r };
      if (a.read) { const t = r.text || ''; return { text: `${r.title} | ${r.url}\n${a.about ? await docs.about(t, a.about) : t.length > 9000 ? `${t.slice(0, 9000)}\n[${t.length - 9000} more characters. Use about to get only the part you need.]` : t}`, raw: r }; }
      return { text: `${done.length ? `Done: ${done.join('; ')}\n` : ''}${this.pages.show(r.look, steps.length > 0)}`, raw: r };
    }
    throw new Error('That took too many steps.');
  }

  // Files
  where(p, change = false, app = false) {
    let full = path.resolve(H, String(p || '').replace(/^~(?=\/|$)/, H));
    // A link must not lead somewhere that is off limits.
    for (let d = path.dirname(full), tail = path.basename(full); d !== path.dirname(d); tail = path.join(path.basename(d), tail), d = path.dirname(d)) if (fs.existsSync(d)) { full = path.join(fs.realpathSync(d), tail); break; }
    if (app && /^\/Applications\/[^/]+\.app$/.test(full)) return full;
    const rel = path.relative(REAL, full), inside = !rel.startsWith('..') && !path.isAbsolute(rel);
    if (!inside && !full.startsWith('/Volumes/') && !(full.startsWith('/Applications') && !change)) throw new Error('I only work with files in your home folder and on external drives.');
    if (inside && (/(^|\/)\.(?!$)/.test(rel) || (/^Library(\/|$)/.test(rel) && !/^Library\/(Mobile Documents|CloudStorage)\/./.test(rel)))) throw new Error('That is a system or hidden folder, so it is off limits.');
    if (change && (!rel || HOME_FOLDERS.includes(rel))) throw new Error('That is one of your main folders, so I will not change it.');
    return full;
  }
  async findFiles(q, inFolder) {
    const root = inFolder ? this.where(inFolder) : H, words = plain(q).split(' ').filter(Boolean); let list = [];
    try { list = (await exec('/usr/bin/mdfind', ['-onlyin', root, '-name', q], 8000)).split('\n').filter(Boolean); } catch {}
    if (!list.length) { const walk = (d, deep) => { let es = []; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch {} for (const e of es) { if (e.name.startsWith('.') || list.length > 40) continue; const f = path.join(d, e.name); if (words.every((w) => plain(e.name).includes(w))) list.push(f); if (deep && e.isDirectory() && !e.name.endsWith('.app') && e.name !== 'node_modules') walk(f, deep - 1); } }; for (const d of inFolder ? [root] : ['Desktop', 'Documents', 'Downloads'].map((x) => path.join(H, x))) walk(d, 2); }
    return list.filter((f) => !/\/(Library|node_modules|\.[^/]+)\//.test(f.slice(H.length))).map((f) => { try { return [f, fs.statSync(f).mtimeMs]; } catch { return null; } }).filter(Boolean).sort((a, b) => b[1] - a[1]).slice(0, 20).map(([f]) => f);
  }

  // Keeps the version from before a change, so it can be undone.
  keep(f) {
    fs.mkdirSync(file('undo'), { recursive: true }); const l = readJson(file('undo.json'), []), copy = fs.existsSync(f) ? file('undo', `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${path.basename(f)}`) : ''; if (copy) fs.copyFileSync(f, copy); l.push({ path: f, copy }); for (const o of l.splice(0, Math.max(0, l.length - 50))) if (o.copy) fs.rmSync(o.copy, { force: true }); writeJson(file('undo.json'), l);
    return () => { writeJson(file('undo.json'), l.slice(0, -1)); if (copy) { fs.copyFileSync(copy, f); fs.rmSync(copy, { force: true }); } };
  }
  async download(url, to, must) {
    const u = new URL(String(url || '')); if (!/^https?:$/.test(u.protocol) || /^(localhost|\[|0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01]))(\.|$|:|\[)|\.local$|^\[/i.test(u.hostname)) throw new Error('That address cannot be downloaded.');
    const dir = this.where(to), r = await fetch(u, { signal: AbortSignal.timeout(900000) }); if (!r.ok || !r.body) throw new Error(`The site answered ${r.status}. If it needs your sign-in, download it in the browser instead.`);
    if (/^(localhost|\[|0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01]))(\.|$|\[)|\.local$|^\[/i.test(new URL(r.url).hostname)) { r.body.cancel().catch(() => {}); throw new Error('That address cannot be downloaded.'); }
    const readable = (x) => { try { return decodeURIComponent(x); } catch { return x; } }; // Names such as "100% cotton.pdf".
    const given = /filename\*?=(?:UTF-8'')?"?([^";]+)/i.exec(r.headers.get('content-disposition') || '')?.[1]; let name = path.basename(readable(given || new URL(r.url).pathname)).replace(/[/\\:\0]/g, '_').replace(/^\.+/, '') || 'download'; if (!path.extname(name) && /text\/html/.test(r.headers.get('content-type') || '')) name += '.html';
    const { name: base, ext } = path.parse(name); let f = path.join(dir, name); for (let i = 2; fs.existsSync(f); i++) f = path.join(dir, `${base} ${i}${ext}`);
    try { await pipeline(Readable.fromWeb(r.body), fs.createWriteStream(f, { flags: 'wx' })); } catch (e) { fs.rmSync(f, { force: true }); throw e; }
    // Marked as downloaded, so macOS checks it before it can run.
    await exec('/usr/bin/xattr', ['-w', 'com.apple.quarantine', `0081;${Math.floor(Date.now() / 1000).toString(16)};Mohit;`, f]).catch(() => {}); return `Downloaded ${short(f)} (${Math.max(1, Math.round(fs.statSync(f).size / 1024))} KB).`;
  }

  // Seeing and using apps, through Peekaboo
  async use(tool, args) {
    if (!this.hands) throw new Error('Screen control is not installed. Run the installer again.');
    const r = await this.hands.call(tool, args), text = (r.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    if (r.isError) { if (/accessibility/i.test(text) && /permission|not (granted|trusted)|denied|required/i.test(text)) { this.need('accessibility'); throw new Error(NO_ACCESS); } if (/screen recording/i.test(text)) { this.need('screen'); throw new Error(NO_ACCESS.replace('Accessibility', 'Screen Recording')); } throw new Error(text.slice(0, 600) || 'That did not work.'); }
    return { text, content: r.content || [], meta: r._meta || r.meta || {} };
  }
  // Lists what is in an app's window, with the place of each thing.
  // A window that is minimized in the Dock cannot be read or used, so it is brought back first.
  async restore(app) { await this.osa('on run argv\ntell application "System Events" to tell (first process whose name is (item 1 of argv))\nif (count of (windows whose value of attribute "AXMinimized" is false)) is 0 then set value of attribute "AXMinimized" of window 1 to false\nend tell\nend run', app).catch(() => {}); await nap(this.pause ?? 900); }
  async look(app, picture = false, again = true) {
    // Web pages nest very deeply, so the usual limits would miss most of a page such as Gmail.
    const web = BROWSERS.includes(app) || /^(gmail|slack|whatsapp|notion|microsoft teams|youtube|docs|sheets|slides|google drive)$/i.test(app);
    const r = await this.use('see', { app_target: app, ...(picture ? { annotate: true } : {}), max_depth: web ? 90 : 40, max_elements: web ? 3000 : 1500, max_children: 500, include_elements: true, ...(web && this.wake !== false ? { web_focus: true } : {}) }).catch(async (e) => { if (!again || !/minimized|window not found|not found: shareable window/i.test(e.message)) throw e; await this.grab?.(); await this.restore(app); return null; }); if (!r) return this.look(app, picture, false); const spots = new Map(), rows = [];
    if (Array.isArray(r.meta.ui_elements)) return this.listed(r, spots, picture);
    for (const l of r.text.split('\n')) {
      const m = /^\s{2}(\S+)(?: - "([^]*?)")? - at \((-?\d+), (-?\d+)\) size (\d+)×(\d+)(.*)$/.exec(l); if (!m) { const h = /^(\w+) \(\d+ found, (\d+) actionable\)/.exec(l); if (h) rows.push(`${h[1]}:`); continue; }
      const [, id, label = '', x, y, w, h, more] = m, desc = /desc: "([^"]*)"/.exec(more)?.[1] || /help: "([^"]*)"/.exec(more)?.[1] || '', value = /value: "([^"]*)"/.exec(more)?.[1] || '', said = label || desc;
      spots.set(id, { id, said, label: `${said} ${desc === said ? '' : desc}`.trim(), value, x: +x, y: +y, w: +w, h: +h, can: !/not actionable/.test(more) }); if (!said && !value) continue;
      rows.push(`${/not actionable/.test(more) ? '' : `${id} `}${said.slice(0, 110)}${value && value !== said ? ` = ${value.slice(0, 80)}` : ''}`);
    }
    const seen = new Set(), text = rows.filter((x, i) => (x.endsWith(':') ? rows[i + 1] && !rows[i + 1].endsWith(':') : !seen.has(x) && seen.add(x))).join('\n').slice(0, 9000) || r.text.slice(0, 4000);
    return { text, spots, images: picture ? r.content.filter((c) => c.type === 'image') : [] };
  }
  // From the complete list: what you can use comes first, then the text.
  listed(r, spots, picture) {
    const one = (x) => String(x ?? '').replace(/\s+/g, ' ').trim(), use = [], read = [], seen = new Set();
    for (const e of r.meta.ui_elements) {
      const b = e.bounds || {}, said = one(e.title || e.label || e.description || e.help), desc = [...new Set([e.title, e.label, e.description, e.help].map(one).filter((x) => x && x !== said))].join(' '), value = one(e.value), s = { id: e.id, said, label: `${said} ${desc}`.trim(), value, role: e.role, x: b.x, y: b.y, w: b.width, h: b.height, can: !!e.is_actionable };
      spots.set(e.id, s); if ((!said && !value) || !(s.w > 0 && s.h > 0)) continue; const t = `${said.slice(0, 110)}${value && value !== said ? ` = ${value.slice(0, 80)}` : ''}`; if (s.can) use.push(`${e.id} ${e.role}: ${t}`); else if (!seen.has(t)) { seen.add(t); read.push(t); }
    }
    const cut = (l, n) => { let k = 0; const o = []; for (const x of l) { if ((k += x.length + 1) > n) { o.push(`(${l.length - o.length} more)`); break; } o.push(x); } return o.join('\n'); };
    return { text: `You can use:\n${cut(use, 6500) || 'nothing found'}\n\nText:\n${cut(read, 3500)}`, spots, images: picture ? r.content.filter((c) => c.type === 'image') : [] };
  }
  // A new tab made by the browser itself. Opening a link the usual way can land in a separate app window, such as an installed Gmail app.
  async newTab(b, url) { this.tab[b] = undefined; if (b !== 'Safari' && BROWSERS.includes(b)) { try { const r = JSON.parse((await this.jxa(TABS, b, 'new', url)) || '{}'); this.tab[b] = r.id ? { id: r.id } : undefined; return; } catch (e) { if (/not authori[sz]ed|not allowed/i.test(e.message)) throw new Error(`macOS has not allowed Mohit to control ${b}. Switch it on in System Settings, Privacy & Security, Automation.`); } } await this.exec('/usr/bin/open', ['-a', b, url]); }
  async showTab(b) { const t = this.tab[b]; if (t?.id) await this.jxa(TABS, b, 'front', t.id).catch(() => {}); }
  // Finds a thing by its words: exact first, then the shortest that contains them. Usable things win.
  spot(spots, words) { const q = plain(words), l = [...spots.values()].filter((s) => s.w > 0 && s.h > 0 && s.label); if (!q) return null; const pick = (f) => l.filter(f).sort((a, b) => b.can - a.can || a.label.length - b.label.length)[0]; return pick((s) => plain(s.said) === q) || pick((s) => plain(s.label).startsWith(q)) || pick((s) => ` ${plain(s.label)} `.includes(` ${q} `)) || null; }
  // The current place of something. If anything was done since the last look, it looks again first, because things move.
  async find(on, app) {
    const old = this.spots.get(on); if (old && !this.acted) return old; if (old && !old.label) throw new Error('The screen may have changed. Use see again.');
    const { spots } = await this.look(app); if (!old) return this.spot(spots, on);
    const same = [...spots.values()].filter((s) => s.label === old.label && s.w > 0), far = (s) => Math.hypot(s.x - old.x, s.y - old.y); return same.sort((a, b) => far(a) - far(b))[0] || null;
  }
  // Brings an app to the front and checks that with macOS, not with the app: a busy browser answers too slowly.
  async focus(app) {
    let r = await this.running(); const a = r.apps.find((x) => x.name === app && x.pid === r.pid) || r.apps.find((x) => x.name === app); if (!a) throw new Error(`${app} is not open.`);
    for (let i = 0; i < 12; i++) { if (r.pid === a.pid) return a; if (i === 0) await this.jxa(FRONT, a.pid); if (i === 2 && a.path) await this.exec('/usr/bin/open', ['-a', a.path]); await nap(this.pause ?? 150); r = await this.running(); }
    throw new Error(`${app} did not come to the front.`);
  }
  // A real mouse click, only if that spot really belongs to the app.
  async point(x, y, app, extra = {}) {
    const a = await this.focus(app), top = JSON.parse((await this.jxa(TOP, x, y, a.pid).catch(() => '')) || '{}'); if (top.pid && top.pid !== a.pid && !/^Open and Save Panel/.test(top.name || '')) throw new Error(`That spot is covered by ${top.name || 'another window'} or is outside the window. Scroll to it or move the other window, then use see again.`);
    return this.own(() => this.use('click', { coords: `${Math.round(x)},${Math.round(y)}`, foreground: true, ...extra }));
  }
  async own(f) { this.hold?.(true); try { return await f(); } finally { this.hold?.(false); } }
  async click(on, app, extra = {}) {
    const s = await this.find(on, app); if (!s) throw new Error(`Nothing called "${on}" is visible in ${app}. Use see, or scroll first.`);
    // Pages in a browser need a real click. In other apps the quiet way is tried first, which does not move the mouse.
    if (!BROWSERS.includes(app) && this.spots.get(on) === s) try { return await this.use('click', { on, ...extra }); } catch (e) { if (e.message.startsWith('Mohit needs') || /indeterminate|retry.unsafe/i.test(e.message)) throw e; }
    return this.point(s.x + s.w / 2, s.y + s.h / 2, app, extra);
  }
  // Points an open file window at one file, by keyboard.
  async pickFile(f, app) {
    const no = await this.use('dialog', { action: 'list', app }).then(() => false, (e) => /no (active |open |matching )?dialog|not found|could not find/i.test(e.message)); if (no) throw new Error('No file window is open. Click the upload or attach button first, then use choose_file.');
    const wait = (n) => nap((this.pause ?? 100) * n); await this.press('cmd+shift+g', app); await wait(9); await this.typeIn(f, app); await wait(7); await this.press('Return', app); await wait(11); await this.press('Return', app); await wait(8);
  }
  // Text goes in through the clipboard: quick, right on every keyboard layout, and your clipboard is put back afterwards.
  async typeIn(text, app) {
    text = String(text); if (!text) return; await this.focus(app);
    if (!this.clip) return this.own(() => this.use('type', { text, foreground: true })).catch((e) => { if (!/accepted outcome|unverified/i.test(e.message)) throw e; });
    const back = await Promise.resolve(this.clip.save()).catch(() => null); try { await this.clip.text(text); await nap(this.pause ?? 60); await this.press('cmd+v', app); await nap(this.pause ?? 450); } finally { if (back) await Promise.resolve(this.clip.restore(back)).catch(() => {}); }
  }
  // Puts one file on the clipboard, the way Finder does. Which way a Mac accepts is found by the self-test.
  async copyFile(f, how = 0) { if (how === 0 && this.clip) return this.clip.file(f); if (how === 1) return this.osa('on run a\nset the clipboard to (POSIX file (item 1 of a))\nend run', f); return this.jxa(COPY_FILES, f); }
  // The name of what sits at a point, from the last look at the screen.
  at(x, y) { return [...this.spots.values()].filter((b) => x >= b.x && y >= b.y && x <= b.x + b.w && y <= b.y + b.h).sort((a, b) => a.w * a.h - b.w * b.h)[0]?.said || ''; }
  // In these places Return sends a message.
  async chatting(front) { if (CHATTY.test(front)) return true; if (!BROWSERS.includes(front)) return false; const t = (await this.tabs(front).catch(() => [])).find((r) => r.on && r.w === 0); return !t || CHAT_SITES.test(t.url); }
  // The menus show nearly everything an app can do. They are read once per version, when the app is open.
  async study(name) { const c = this.apps.get(name); if (c?.menus && c.menusAt === c.at && c.menusV === 2) return; const r = await this.findRunning(name).catch(() => null); if (!r || !this.hands) return; const t = await this.use('menu', { action: 'list', app: r.name }).catch(() => null); if (t) this.apps.menus(name, t.text); }
  async press(keys, app) { if (app) await this.focus(app); return this.own(() => this.use('press', { keys: [keys].flat(), foreground: true })); }

  // ---- Tools for ChatGPT. ask() shows the question to the user and returns true or false.
  async call(name, a = {}, how = {}) {
    // Several things in a row in one app, in one call.
    if (name === 'act' && Array.isArray(a.steps) && a.steps.length) { const said = []; for (const s of a.steps.slice(0, 15)) { try { said.push(await this.call('act', { app: a.app, ...s, steps: undefined }, how)); } catch (e) { throw new Error(`${said.length ? `The first ${said.length} steps worked. Then: ` : ''}${e.message}`); } await nap(this.pause ?? 120); } return `Did ${said.length} steps.`; }
    const keep = HOLDS[name] ?? (name === 'app' && ['open', 'switch'].includes(a.do) ? 3000 : (name === 'tabs' && a.do !== 'list') || (name === 'files' && ['open', 'show'].includes(a.do)) || (name === 'script' && a.language !== 'shell') ? 0 : null);
    // Work that does not need the screen lets waiting tasks have it.
    if (keep === null) this.screen.free(this.id);
    try { if (keep !== null) await this.grab(); return await this.go(name, a, how); } finally { this.drop(keep || 0); }
  }
  async go(name, a = {}, { ask, quick } = {}) {
    // While a question is open, other tasks may use the screen.
    const must = async (q) => { const had = this.held; if (had) this.drop(); const yes = await ask(q); if (had) await this.grab(); if (!yes) throw new Error('The user said no. Do not try another way around it.'); };
    if (name === 'app') {
      if (a.do === 'list') { const r = await this.running(); return `In front: ${r.front}\nOpen: ${r.apps.map((x) => x.name).join(', ')}`; }
      if (!a.name) throw new Error('Give the app name.');
      if (['learn', 'tip', 'forget'].includes(a.do)) {
        const all = this.installed(), n = matchApp(a.name, [...all.keys()]); if (!n) throw new Error(`No app called ${a.name} is installed.`);
        if (a.do === 'tip') { this.apps.tip(n, a.text || ''); return 'Saved.'; } if (a.do === 'forget') { this.apps.forget(n); return `Forgot what I learned about ${n}.`; }
        await this.apps.learn(n, all.get(n)); await this.study(n); return this.apps.text(n, true) || 'Nothing is known about it yet.';
      }
      if (a.do === 'open' || a.do === 'switch') { const n = await this.openApp(a.name); if (!n) throw new Error(`No app called ${a.name} is installed.`); return `Opened ${n}.`; }
      if (plain(a.name) === 'all') { const { apps } = await this.running(), rest = apps.filter((x) => !/^(finder|mohit)$/i.test(x.name)); await must({ kind: 'Mac', voice: true, title: `Close ${rest.length} apps?`, detail: rest.map((x) => x.name).join('\n') }); for (const x of rest) await this.jxa(TELL, 'quit', x.path, x.name); return `Asked ${rest.length} apps to close.`; }
      if (a.do === 'uninstall') {
        const all = this.installed(), n = matchApp(a.name, [...all.keys()]); if (!n) throw new Error(`No app called ${a.name} is installed.`);
        const f = this.where(all.get(n), true, true); await must({ kind: 'Mac', voice: true, title: `Move the app ${n} to the Trash?`, detail: f }); if (await this.tellApp('quit', n).catch(() => null)) await new Promise((ok) => setTimeout(ok, 1500));
        await this.trash(f); (this.root || this).index = null; return `Moved ${n} to the Trash.`;
      }
      if (a.do === 'force_quit') await must({ kind: 'Mac', voice: true, title: `Force ${a.name} to quit?`, detail: 'Unsaved work in it will be lost.' });
      const n = await this.tellApp({ quit: 'quit', close: 'quit', force_quit: 'force', hide: 'hide' }[a.do], a.name); if (!n) throw new Error(`${a.name} is not open.`); return a.do === 'hide' ? `Hid ${n}.` : `Closed ${n}. It may ask about unsaved work.`;
    }
    if (name === 'tabs') {
      const b = await this.browser(a.browser);
      if (a.do === 'open') { const u = /^https?:\/\//i.test(a.url || '') ? a.url : a.url ? `https://${a.url}` : ''; if (!u) { await this.jxa(TABS, b, 'new', ''); return 'Opened a new tab.'; } new URL(u); await this.newTab(b, u); return `Opened ${u}`; }
      if (['reload', 'back', 'forward'].includes(a.do)) { if (b === 'Safari' && a.do !== 'reload') await this.press(a.do === 'back' ? 'cmd+[' : 'cmd+]', b); else await this.jxa(TABS, b, a.do); return 'Done.'; }
      const rows = await this.tabs(b); if (!rows.length) return `${b} has no open tabs.`;
      if (a.do === 'list') return `${b}:\n${rows.slice(0, 80).map((r) => `${r.on ? '*' : '-'} ${r.title.slice(0, 90)} | ${r.url.slice(0, 120)}`).join('\n')}`;
      const hit = this.pickTabs(rows, a.match); if (!hit.length) throw new Error(`No tab matches "${a.match}".`);
      if (a.do === 'switch') { await this.jxa(TABS, b, 'switch', JSON.stringify([hit[0].w, hit[0].t])); return `Switched to ${hit[0].title}.`; }
      if (a.do === 'close') { if (hit.length > 5) await must({ kind: 'Mac', voice: true, title: `Close ${hit.length} tabs?`, detail: hit.map((r) => r.title).join('\n') }); await this.jxa(TABS, b, 'close', JSON.stringify(hit.map((r) => [r.w, r.t]))); return `Closed ${hit.length === 1 ? hit[0].title : `${hit.length} tabs`}.`; }
    }
    if (name === 'web') return this.web(a, must);
    if (name === 'library') { if (!this.shelf) throw new Error('Searching your files is not available.'); return this.shelf.ask('search', { queries: a.queries, folder: a.folder, days: a.days, type: a.type }); }
    if (name === 'files') {
      if (a.do === 'find') { const l = await this.findFiles(a.name || a.path || '', a.name ? a.path : ''); return l.length ? l.map(short).join('\n') : 'Nothing found.'; }
      if (a.do === 'empty_trash') { await must({ kind: 'Mac', title: 'Empty the Trash?', detail: 'Everything in it will be gone for good.' }); await this.jxa(`function run(){ Application('Finder').empty(); }`); return 'The Trash is empty.'; }
      // Finds exact copies (or old installers), shows them, and moves them to the Trash after one OK. One of each stays.
      if (a.do === 'duplicates' || a.do === 'installers') {
        const roots = a.path ? [this.where(a.path)] : ['Downloads', 'Desktop', 'Documents'].map((x) => path.join(H, x)), found = await docs.tidyUp(roots), where = roots.map((r) => path.basename(r)).join(', ').replace(/, ([^,]*)$/, ' and $1'), dup = a.do === 'duplicates', every = dup ? found.copies : found.installers, top = Math.max(0, Math.round(a.top || 0)), l = top ? [...every].sort((x, y) => y.size - x.size).slice(0, top) : every, gb = docs.inWords(docs.total(l));
        const shut = found.shut.length ? ` I could not look into ${found.shut.map((r) => path.basename(r)).join(' and ')}. Allow it in System Settings, Privacy and Security, Files and Folders, Mohit.` : '';
        const more = [dup && found.kept.length ? `Another ${found.kept.length === 1 ? 'copy is' : `${found.kept.length} copies are`} inside other folders, ${docs.inWords(docs.total(found.kept))}. I leave those alone, because they may be needed there.` : '', dup && found.installers.length ? `There are also old installers, ${docs.inWords(docs.total(found.installers))}. Say "delete old installers" to clear them.` : '', !l.length && found.big[0] ? `The largest file is ${path.basename(found.big[0].f)}, ${docs.inWords(found.big[0].size)}.` : ''].filter(Boolean).join(' ');
        if (!l.length) return `I looked at ${found.files.length} files in ${where} and found ${dup ? 'no exact copies' : 'no old installers'}. ${more}${shut}`.trim();
        await must({ kind: 'Mac', voice: true, title: `${top && every.length > l.length ? 'The biggest: ' : ''}I found ${l.length} ${dup ? `exact ${l.length === 1 ? 'copy' : 'copies'}` : `old installer${l.length === 1 ? '' : 's'}`}, ${gb}. Move ${l.length === 1 ? 'it' : 'them'} to the Trash?`, detail: l.map((x) => `${short(x.f)} (${docs.inWords(x.size)})${dup ? `\n   stays: ${short(x.of)}` : ''}`).join('\n') });
        let done = []; for (const x of l) try { if (dup && !fs.existsSync(x.of)) continue; await this.trash(x.f); done.push(x); } catch {}
        return `Moved ${done.length} ${dup ? (done.length === 1 ? 'copy' : 'copies') : `installer${done.length === 1 ? '' : 's'}`} to the Trash. You get ${docs.inWords(docs.total(done))} back when you empty it. ${more}${shut}`.trim();
      }
      if (a.do === 'junk') return docs.junk(a.path ? [this.where(a.path)] : ['Downloads', 'Desktop', 'Documents'].map((x) => path.join(H, x)), short);
      if (a.do === 'undo') { const l = readJson(file('undo.json'), []), u = l.pop(); if (!u) return 'There is no file change to undo.'; if (u.copy) fs.copyFileSync(u.copy, u.path); else if (fs.existsSync(u.path)) await this.trash(u.path); if (u.copy) fs.rmSync(u.copy, { force: true }); writeJson(file('undo.json'), l); return u.copy ? `Put back the earlier version of ${short(u.path)}.` : `Moved ${short(u.path)} to the Trash.`; }
      if (a.do === 'download') return this.download(a.url, a.to || '~/Downloads', must);
      const list = [a.path].flat().filter(Boolean); if (!list.length) throw new Error('Give a path.');
      if (a.do === 'list') { const d = this.where(list[0]); return fs.readdirSync(d, { withFileTypes: true }).filter((e) => !e.name.startsWith('.')).slice(0, 150).map((e) => e.name + (e.isDirectory() ? '/' : '')).join('\n') || 'Empty.'; }
      const change = ['trash', 'move', 'rename'].includes(a.do), full = list.map((p) => this.where(p, change, a.do === 'trash')); if (!['new_folder', 'write'].includes(a.do)) for (const f of full) if (!fs.existsSync(f)) throw new Error(`${short(f)} does not exist.`);
      if (a.do === 'read') return docs.read(full[0]);
      if (a.do === 'write' || a.do === 'edit') {
        const f = full[0]; if (RUNS.test(f)) await must({ kind: 'Mac', title: `Change ${path.basename(f)}?`, detail: `${short(f)}\nThis kind of file can run as a program.\n\n${String(a.text || JSON.stringify(a.changes || [])).slice(0, 3000)}` });
        const undo = this.keep(f); let n; try { if (a.do === 'edit') n = await docs.edit(f, a.changes || []); else await docs.write(f, String(a.text ?? ''), { toPdf: this.toPdf }); } catch (e) { undo(); throw e; }
        if (a.do === 'write' && /\.pdf$/i.test(f)) { const n = docs.pages(f); return `Saved ${short(f)} (${n} page${n === 1 ? '' : 's'}).`; }
        return a.do === 'edit' ? `Changed ${short(f)} in ${n} place${n === 1 ? '' : 's'}. undo puts the old version back.` : `Saved ${short(f)}.`;
      }
      if (a.do === 'print') { if (full.some((f) => RUNS.test(f) || fs.statSync(f).isDirectory())) throw new Error('This cannot be printed.'); const n = Math.min(20, Math.max(1, a.copies || 1)); await docs.print(full, { copies: n, toPdf: this.toPdf }); return `Sent to the printer${n > 1 ? `, ${n} copies` : ''}.`; }
      if (a.do === 'convert') { const to = this.where(a.to || ''); if (fs.existsSync(to)) throw new Error(`${short(to)} already exists.`); await docs.convert(full[0], to, { toPdf: this.toPdf }); return `Saved ${short(to)}.`; }
      if (a.do === 'photo') { const out = a.to ? this.where(a.to) : full[0]; if (a.to && fs.existsSync(out)) throw new Error(`${short(out)} already exists.`); if (a.to) fs.copyFileSync(full[0], out); const undo = this.keep(out); try { await docs.photo(out, String(a.text || '')); } catch (e) { undo(); throw e; } return `Changed ${short(out)}. undo puts it back.`; }
      if (a.do === 'zip') { const to = this.where(a.to || `${list[0]}.zip`); if (fs.existsSync(to)) throw new Error(`${short(to)} already exists.`); if (full.length === 1) await exec('/usr/bin/ditto', ['-ck', '--keepParent', full[0], to], 300000); else await exec('/usr/bin/zip', ['-rqj', to, ...full], 300000); return `Saved ${short(to)}.`; }
      if (a.do === 'unzip') { const to = this.where(a.to || full[0].replace(/\.zip$/i, '')); if (fs.existsSync(to) && fs.readdirSync(to).length) throw new Error(`${short(to)} already exists.`); await exec('/usr/bin/ditto', ['-xk', full[0], to], 300000); return `Unpacked to ${short(to)}.`; }
      if (a.do === 'open' && full.some((f) => RUNS.test(f))) await must({ kind: 'Mac', title: `Open ${path.basename(full.find((f) => RUNS.test(f)))}?`, detail: `${full.map(short).join('\n')}\nThis kind of file can run or install software.` });
      if (a.do === 'open') { await this.exec('/usr/bin/open', full); return 'Opened.'; } if (a.do === 'show') { await this.exec('/usr/bin/open', ['-R', full[0]]); return 'Shown in Finder.'; }
      if (a.do === 'trash') { const what = full.length === 1 ? path.basename(full[0]) : `${full.length} items`; await must({ kind: 'Mac', voice: true, title: `Move ${what} to the Trash?`, detail: full.map(short).join('\n') }); for (const f of full) await this.trash(f); return `Moved ${what} to the Trash.`; }
      if (a.do === 'new_folder') { fs.mkdirSync(full[0], { recursive: true }); return `Created ${short(full[0])}.`; }
      const to = a.do === 'rename' ? this.where(path.join(path.dirname(full[0]), path.basename(a.to || ''))) : this.where(a.to || ''); const put = (f) => (a.do === 'rename' ? path.join(path.dirname(f), path.basename(to)) : fs.existsSync(to) && fs.statSync(to).isDirectory() ? path.join(to, path.basename(f)) : to);
      if (full.length > 10) await must({ kind: 'Mac', voice: true, title: `${a.do === 'copy' ? 'Copy' : 'Move'} ${full.length} items to ${short(to)}?`, detail: full.map(short).join('\n') });
      for (const f of full) { const d = put(f); if (fs.existsSync(d)) throw new Error(`${short(d)} already exists.`); if (a.do === 'copy') fs.cpSync(f, d, { recursive: true, errorOnExist: true }); else { try { fs.renameSync(f, d); } catch (e) { if (e.code !== 'EXDEV') throw e; fs.cpSync(f, d, { recursive: true }); await this.trash(f); } } } return 'Done.';
    }
    if (name === 'see') {
      const app = a.app ? (await this.findRunning(a.app))?.name || a.app : await this.current(), l = await this.look(app, a.picture); this.spots = l.spots; this.acted = this.moved = false; this.seen = app;
      const known = matchApp(app, [...this.installed().keys()]); if (known) this.study(known).catch(() => {}); return { text: `${app}\n${l.text}`, images: l.images };
    }
    if (name === 'act') {
      if (/^(cmd|command)\+q$/i.test([a.keys].flat().join(''))) return this.go('app', { do: 'close', name: a.app || (await this.current()) }, { ask });
      const front = a.app ? (await this.findRunning(a.app))?.name || a.app : await this.current(), label = a.on ? this.spots.get(a.on)?.label ?? a.on : Number.isFinite(a.x) ? this.at(a.x, a.y) : a.path || '', what = `${label} ${label && this.spots.has(a.on) ? '' : a.why || ''}`.trim();
      const keys = [a.keys].flat().filter(Boolean).map(String), enter = a.do === 'press' ? keys.some((k) => /^(cmd\+|command\+|ctrl\+)*(return|enter)$/i.test(k)) : a.do === 'type' && /\n/.test(a.text || ''), sends = enter && (await this.chatting(front)), deletes = keys.some((k) => /(cmd|command)\+(option\+|shift\+)*(delete|backspace)/i.test(k));
      if (/password|passcode|\bpin\b|card number|cvv|security code/i.test(label) && ['type', 'fill'].includes(a.do)) throw new Error('I do not type passwords, PINs or card details. Ask the user to do this part.');
      if (PRIVATE.test(front)) await must({ kind: 'Mac', title: `Use ${front}?`, detail: `${a.do} ${label || a.text || keys.join(' ')}`.trim() });
      else if ((RISKY.test(what) && !['type', 'fill', 'scroll'].includes(a.do)) || sends || deletes) await must({ kind: 'Mac', voice: !MONEY.test(what), title: sends ? `Send this in ${front}?` : `${label ? `Press "${label.slice(0, 60)}"` : keys.join(' ') || a.why || 'Click here'} in ${front}?`, detail: [this.typed && `Last typed: ${this.typed}`, a.why].filter(Boolean).join('\n') });
      const web = BROWSERS.includes(front), done = () => { this.acted = true; }; this.seen = front;
      if (['click', 'double_click', 'right_click'].includes(a.do)) {
        const kind = a.do === 'double_click' ? { double: true } : a.do === 'right_click' ? { right: true } : {}; if (!a.on && !Number.isFinite(a.x)) throw new Error('Say what to click: on, or x and y.'); 
        if (a.on) await this.click(a.on, front, kind); else { if (this.moved) throw new Error('The screen has changed. Use see again.'); await this.point(a.x, a.y, front, kind); } done(); return 'Clicked. Look again before the next step if the screen changed.';
      }
      if (a.do === 'type') { if (a.on) await this.click(a.on, front); if (a.clear) await this.press('cmd+a', front); await this.typeIn(a.text ?? '', front); done(); this.typed = String(a.text ?? '').slice(0, 1500); return 'Typed.'; }
      if (a.do === 'fill') { let ok = false; if (!web && this.spots.has(a.on)) ok = await this.use('set_value', { on: a.on, value: String(a.text ?? '') }).then(() => true, () => false); if (!ok) { await this.click(a.on, front); await this.press('cmd+a', front); await this.typeIn(a.text ?? '', front); } done(); this.typed = String(a.text ?? '').slice(0, 1500); return 'Filled in.'; }
      if (a.do === 'press') { await this.press(keys, front); done(); return 'Pressed.'; }
      if (a.do === 'choose_file') {
        const files = [a.path].flat().filter(Boolean).map((p) => this.where(p)); if (files.length !== 1) throw new Error('Give the path of one file.'); if (!fs.existsSync(files[0])) throw new Error(`${short(files[0])} does not exist.`);
        const tab = BROWSERS.includes(front) ? (await this.tabs(front).catch(() => [])).find((r) => r.on && r.w === 0) : null, site = tab ? new URL(tab.url).hostname : front; await must({ kind: 'Mac', voice: true, title: `Add ${path.basename(files[0])} to ${site}?`, detail: short(files[0]) });
await this.pickFile(files[0], front); done(); return 'Chose the file. Look to check that it was added.';
      }
      if (a.do === 'scroll') { await this.use('scroll', { direction: a.direction || 'down', amount: a.amount || 8, ...(a.on && this.spots.has(a.on) && !this.acted ? { on: a.on } : { foreground: true }) }); done(); return 'Scrolled.'; }
      if (a.do === 'menu') { if (!a.path) return (await this.use('menu', { action: 'list', app: front })).text.slice(0, 5000); await this.use('menu', { action: 'click', app: front, path: a.path }); return 'Done.'; }
      if (['close_window', 'minimize', 'maximize'].includes(a.do)) { await this.use('window', { action: a.do === 'close_window' ? 'close' : a.do, app: front, ...(a.text ? { title: a.text } : {}), ...(a.do === 'close_window' ? { foreground: true } : {}) }); return 'Done.'; }
    }
    if (name === 'capture') {
      const c = this.capture, m = this.meetings, said = (f) => `${short(f)}`; if (!c) throw new Error('This is not available here.');
      if (a.do === 'screenshot') { let box = null; if (a.what === 'window') { box = JSON.parse((await this.jxa(BOX, a.app ? (await this.findRunning(a.app))?.name || a.app : '')) || 'null'); if (!box) throw new Error('No window is open.'); } const f = await c.shot({ what: a.what || 'screen', copy: !!a.copy, box }); return f ? `Saved the screenshot as ${said(f)}.` : 'The screenshot is on the clipboard.'; }
      if (a.do === 'record') {
        // With sound during a call, the others are recorded too.
        if (a.sound && !c.on && m && (await m.call().catch(() => null))) await must({ kind: 'Mac', title: 'Record this call with sound?', detail: 'You are in a call, so the video will also contain what the others say.\n\nAllow this only if everyone knows and has agreed. In Germany, recording a call in secret can be a crime.' });
        const r = await c.record({ minutes: a.minutes, sound: !!a.sound }), f = r.file, s = r.sound || []; return `Recording the screen${!a.sound ? '' : s.length === 2 ? ' with your microphone and the sound of the Mac' : s[0] === 'mac' ? ' with the sound of the Mac, but without your microphone' : s[0] ? ' with your microphone' : ', but without sound'}${a.minutes ? ` for ${a.minutes} minute${a.minutes === 1 ? '' : 's'}` : ''}. It will be saved as ${said(f)}. Say "stop recording" to end it.`; }
      if (a.do === 'stop_recording') return `Saved the recording as ${said(await c.stop())}.`;
      if (!m) throw new Error('Meeting notes are not available here.');
      if (a.do === 'meeting_next') return m.arm(); if (a.do === 'meeting_cancel') { if (m.on) return m.stop({ notes: false }); m.disarm(); return 'Okay, I will not take notes.'; }
      if (a.do === 'meeting_start') { if (m.on) return 'I am already taking notes.'; if (m.left().length) m.log('meeting', 'an earlier transcript is still there');
        await must({ kind: 'Mac', title: 'Take notes of this meeting?', detail: `Everything that is said is turned into text on this Mac. The sound is not saved. At the end the text goes to ${this.planNames?.() || 'your plan'}, which writes the notes.\n\nAllow this only if everyone in the meeting knows and has agreed. In Germany, writing down a call in secret can be a crime.` }); return m.start({ title: a.title }); }
      if (a.do === 'meeting_stop') return m.stop({ signal: this.signal }); if (a.do === 'meeting_rescue') return m.rescue(this.signal);
      throw new Error('Unknown action.');
    }
    if (name === 'selection') {
      if (!this.clip?.read) throw new Error('This is not available here.'); const front = await this.current(); if (PRIVATE.test(front)) throw new Error(`I do not read what is selected in ${front}.`);
      if (a.do === 'replace') { if (!a.text) throw new Error('Give the new text.'); await this.typeIn(a.text, front); this.acted = true; return 'Replaced the selected text. Cmd+Z in the app brings the old text back.'; }
      const back = await Promise.resolve(this.clip.save()).catch(() => null); try { await this.clip.text(''); await this.press('cmd+c', front); let t = ''; for (let i = 0; i < 8 && !t; i++) { await nap(this.pause ?? 90); t = String((await this.clip.read()) || ''); } if (!t) throw new Error(`Nothing is selected in ${front}.`); return `Selected in ${front}:\n${t.slice(0, 20000)}`; } finally { if (back) await Promise.resolve(this.clip.restore(back)).catch(() => {}); }
    }
    if (name === 'mail') return send(this, a, must);
    if (name === 'inbox') return inbox(this, a);
    if (name === 'quick') { const r = await quick(String(a.command || '')); if (r === null) throw new Error('That is not one of the quick commands.'); return r; }
    if (name === 'script') {
      const code = String(a.code || ''); if (!code) throw new Error('No code given.'); const shell = a.language === 'shell';
      const targets = [...code.matchAll(/application\s+(?:id\s+)?"([^"]+)"/gi)].map((m) => m[1]), calm = targets.length > 0 && targets.every((t) => EVERYDAY.test(t));
      if (shell || SCRIPT_RISK.test(code) || (!calm && SCRIPT_CHANGES.test(code))) await must({ kind: 'Script', title: a.why ? a.why.slice(0, 90) : shell ? 'Run a command?' : 'Run a script?', detail: code });
      return (await (shell ? exec('/bin/zsh', ['-c', code], 60000) : exec('/usr/bin/osascript', ['-e', code], 60000))).slice(0, 8000) || 'Done.';
    }
    throw new Error('Unknown action.');
  }
}

const S = (description, more = {}) => ({ type: 'string', ...(description ? { description } : {}), ...more }), O = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
export const TOOLS = [
  { name: 'app', description: 'Open, close, hide or list apps. close quits the app. name "all" closes every app. learn tells you what an app can do and its menus: use it for an app you do not know well. tip saves one short line about how something works in an app, for next time.', inputSchema: O({ do: S('', { enum: ['open', 'close', 'force_quit', 'hide', 'list', 'uninstall', 'learn', 'tip', 'forget'] }), name: S(), text: S('For tip') }, ['do']) },
  { name: 'tabs', description: 'Browser tabs. match: words from the title or address, "this", "others" or "all".', inputSchema: O({ do: S('', { enum: ['list', 'open', 'close', 'switch', 'reload', 'back', 'forward'] }), match: S(), url: S(), browser: S() }, ['do']) },
  { name: 'web', description: 'Works inside a web page. Fast and exact: always prefer it to see and act for websites. Public pages open out of sight; mine true opens the page in the user\'s own browser, where they are signed in: use it for their accounts, for shops and when they want to see the page. Without url it goes on with the page this task has open, or the tab the user is looking at. url opens a page; steps are done in order in one call; you get back what is on the page, with a number such as e12 for each thing you can use (words from its label work too). read gives the text of the page; add about to get only the parts on that topic. attach adds a file (path) to a field or a drop area without a file window. tap is a real mouse click, only if click had no effect.', inputSchema: O({ url: S(), steps: { type: 'array', items: O({ do: S('', { enum: ['click', 'fill', 'select', 'press', 'scroll', 'attach', 'back', 'wait', 'tap'] }), on: S('e12 or its label'), text: S('Text, option, key (Enter), up/down/top/bottom, or seconds'), path: S('For attach') }, ['do']) }, mine: { type: 'boolean' }, read: { type: 'boolean' }, about: S(), all: { type: 'boolean', description: 'Also what is outside the visible part' }, browser: S() }) },
  { name: 'library', description: 'Searches inside the user\'s own documents, PDFs, notes and earlier chats on this Mac and returns the passages that matter, with the file and page. Use it first for any question about their own papers or work; do not read whole files for that. queries: the question in two to four wordings, also in the other likely language (German or English).', inputSchema: O({ queries: { type: 'array', items: { type: 'string' } }, folder: S('Part of the path'), type: S('Such as pdf'), days: { type: 'integer', description: 'Only files changed in the last so many days' } }, ['queries']) },
  { name: 'files', description: 'Files and folders: read, create, edit and more. Reads text, code, Word, Excel, PowerPoint, PDF and images. Edits text and Office files in place and keeps the old version. Find first if you do not know the exact path. junk lists installers, duplicates and the largest files; it deletes nothing. duplicates and installers find them, ask the user once and move them to the Trash (path = one folder, else Downloads, Desktop and Documents). convert changes the type, such as .docx to .pdf or .heic to .jpg (to = new path). For other types, colors and filters in photos, or exact layout, use their app.', inputSchema: O({ do: S('', { enum: ['find', 'list', 'open', 'show', 'trash', 'move', 'copy', 'rename', 'new_folder', 'empty_trash', 'read', 'write', 'edit', 'undo', 'zip', 'unzip', 'download', 'print', 'convert', 'photo', 'junk', 'duplicates', 'installers'] }), path: { anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }], description: 'Such as ~/Downloads/a.pdf' }, name: S('Words to find'), to: S('Target folder, path or new name'), url: S('For download'), text: S('For write. Markdown or HTML for .docx and .pdf, CSV for .xlsx (= starts a formula). For photo: steps such as "rotate 90; crop 800x600; resize 1200; flip horizontal"'), copies: { type: 'integer' }, top: { type: 'integer', description: 'For duplicates and installers: only the largest so many' }, changes: { type: 'array', description: 'For edit', items: O({ find: S(), to: S(), cell: S('Excel, such as B4'), sheet: S() }, ['to']) } }, ['do']) },
  { name: 'ask', description: 'Asks the user a question and waits for the answer, then you continue. Use it when something important is unclear or missing. options: up to 4 short choices, if there are clear ones.', inputSchema: O({ question: S('One short question'), options: { type: 'array', items: { type: 'string' } } }, ['question']) },
  { name: 'mail', description: 'Sends an email in one step, with files attached. to "me" is the user. Picks the Mail app or Gmail by itself. Asks the user first when it goes to anyone else.', inputSchema: O({ to: { type: 'array', items: { type: 'string' } }, subject: S(), body: S('Plain text'), attach: { type: 'array', items: { type: 'string' } }, with: S('Only if the user says which', { enum: ['mail', 'gmail'] }) }, ['to', 'subject', 'body']) },
  { name: 'inbox', description: 'Reads the user\'s newest emails: sender, subject and time. find: words, a person or an address to look for. Use it for "check my email" and "did X write". It picks Gmail or the Mail app by itself; never use script for reading email.', inputSchema: O({ find: S(), with: S('Only if the user says which', { enum: ['mail', 'gmail'] }) }) },
  { name: 'see', description: 'Lists what is on screen in an app, with an id for each thing you can use. picture adds a screenshot; use it only if the list is not enough.', inputSchema: O({ app: S('Default: the app in front'), picture: { type: 'boolean' } }) },
  { name: 'act', description: 'Use an app like a person would. on: an id from see, or the visible text. menu needs path, such as "File > New". To upload or attach: click the button that opens the file window, then choose_file with path. press needs keys, such as ["cmd+n"]. steps does several of these in order in one call: use it whenever you know the next steps, because it is much faster.', inputSchema: O({ do: S('', { enum: ['click', 'double_click', 'right_click', 'type', 'fill', 'press', 'scroll', 'menu', 'close_window', 'minimize', 'maximize', 'choose_file'] }), app: S('Default: the app in front'), on: S(), text: S(), keys: { type: 'array', items: { type: 'string' } }, path: S(), direction: S('', { enum: ['up', 'down', 'left', 'right'] }), amount: { type: 'integer' }, x: { type: 'number' }, y: { type: 'number' }, clear: { type: 'boolean' }, why: S('What this does, if it sends, buys or deletes'), steps: { type: 'array', items: { type: 'object' }, description: 'Each with do and the fields above' } }) },
  { name: 'capture', description: 'Pictures and recordings of the screen, and notes of meetings. screenshot: the screen, a window or an area the user draws; it returns the file, which you can then attach or edit. record, stop_recording: the screen as a video, sound adds the microphone and what the Mac plays. meeting_start, meeting_stop: listens to the call or the room and writes notes with decisions and to-dos into Documents, Meeting notes. meeting_next: does that when the next call begins. meeting_cancel: stops without notes.', inputSchema: O({ do: S('', { enum: ['screenshot', 'record', 'stop_recording', 'meeting_start', 'meeting_stop', 'meeting_next', 'meeting_cancel'] }), what: S('', { enum: ['screen', 'window', 'area'] }), app: S('For a window'), copy: { type: 'boolean', description: 'To the clipboard' }, minutes: { type: 'number' }, sound: { type: 'boolean' }, title: S('Of the meeting') }, ['do']) },
  { name: 'selection', description: 'The text the user has selected in the app in front: read it, or replace it with better text. For "make this shorter", "translate this", "fix this".', inputSchema: O({ do: S('', { enum: ['read', 'replace'] }), text: S() }, ['do']) },
  { name: 'quick', description: 'Plain commands: "volume 30", "mute", "pause", "next song", "timer 5 minutes", "remind me to call Sam at 7", "dark mode on", "weather in Berlin", "battery". Also your own voice: "change your voice to female", "another voice", "talk slower".', inputSchema: O({ command: S() }, ['command']) },
  { name: 'script', description: 'Last resort when no other tool fits. The user sees the code first.', inputSchema: O({ language: S('', { enum: ['applescript', 'shell'] }), code: S(), why: S('One short line for the user') }, ['language', 'code', 'why']) },
];

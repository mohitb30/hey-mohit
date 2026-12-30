// Keeps the search over your files up to date. Runs as its own quiet process and ends when it has nothing to do.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { file, readJson } from '../src/config.mjs';
import { read } from '../src/docs.mjs';
import { Library, Meaning } from '../src/library.mjs';

const H = os.homedir(), short = (p) => (p.startsWith(`${H}/`) ? `~${p.slice(H.length)}` : p), nap = (ms) => new Promise((ok) => setTimeout(ok, ms));
const TYPES = /\.(pdf|docx?|pptx|xlsx|csv|md|markdown|txt|rtf|odt|html?)$/i, SKIP = /^(node_modules|Library|build|dist|out|target|venv|env|site-packages|__pycache__|vendor|Pods|DerivedData|coverage|models|cache)$/i, BUNDLE = /\.(app|photoslibrary|bundle|framework|xcodeproj|key|pages|numbers|sparsebundle)$/i;
// Never read, whatever is in them.
const PRIVATE = /passwor[dt]|passwd|secret|credential|private.?key|api.?key|recovery.?code|seed.?phrase|keychain|wallet|\btan\b|1password|bitwarden/i;
const send = (m) => { try { process.send?.(m); } catch {} };
// Reading files must never slow the Mac down: low priority, a rest after every bit of work, and a full stop while
// you talk to Mohit or it is doing something. On battery it rests longer.
try { os.setPriority(10); } catch {}
let held = false, battery = false, idle = false, hurry = false; const rest = async (worked) => { if (hurry) return; await nap(Math.min(4000, Math.max(20, worked * (battery ? 6 : 2)))); while (held) await nap(400); };
let lib, busy = null, scanned = 0, folders = [], progress = { files: 0, left: 0 }, used = Date.now();

async function open() {
  const db = new DatabaseSync(file('library.db')), dir = file('models/e5-small'), libs = process.env.JUGAAD_LIBS || file('runtime/node_modules'); fs.chmodSync(file('library.db'), 0o600); let meaning = null;
  if (Meaning.has(dir)) meaning = await new Meaning(dir, libs).load().catch((e) => { send({ log: `meaning search is off: ${e.message}` }); return null; }); lib = new Library(db, { meaning });
}
// macOS asks once whether Mohit may read Documents and Downloads, and until you answer, reading there simply waits.
// So each folder is tried first. One that waits or is refused is left out, and what is known about it is kept.
const asking = new Map(), shut = new Map();
async function reachable(d) {
  let p = asking.get(d); const first = !p; if (first) { p = fs.promises.readdir(d).then(() => '', (e) => (/EPERM|EACCES/.test(e.code) ? 'denied' : '')); asking.set(d, p); p.then(() => asking.delete(d)); }
  const r = await Promise.race([p, nap(WAIT).then(() => 'asking')]); if (r) { if (shut.get(d) !== r) send({ folder: path.basename(d), state: r }); shut.set(d, r); if (r === 'asking' && first) p.then(() => { shut.delete(d); index(); }); return false; }
  if (shut.has(d)) send({ folder: path.basename(d), state: 'open' }); shut.delete(d); return true;
}
const WAIT = Number(process.env.JUGAAD_FOLDER_WAIT) || 8000;
function* walk(d, deep, code = false) {
  let es; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; } code ||= es.some((e) => e.name === '.git' || e.name === 'package.json' || e.name === 'pyproject.toml');
  for (const e of es) { if (e.name.startsWith('.') || PRIVATE.test(e.name)) continue; const f = path.join(d, e.name); if (e.isDirectory()) { if (deep && !SKIP.test(e.name) && !BUNDLE.test(e.name)) yield* walk(f, code ? Math.min(deep - 1, 2) : deep - 1, code); } else if (e.isFile() && TYPES.test(e.name) && !(code && !/\.(pdf|docx|pptx|md)$/i.test(e.name))) yield f; }
}
// Your talks with Mohit can be searched too.
function* chats() { let l = []; try { l = fs.readdirSync(file('chats')); } catch {} for (const f of l) if (f.endsWith('.json')) yield path.join(file('chats'), f); }
const text = async (f) => { if (f.startsWith(file('chats'))) { const c = readJson(f, {}); return { name: `Chat ${c.title || ''}.txt`, text: (c.turns || []).filter((t) => t.text).map((t) => `${t.role === 'user' ? 'You' : 'Mohit'}: ${t.text}`).join('\n\n') }; } const r = await read(f, { full: true }); return { name: path.basename(f), text: (typeof r === 'string' ? r : r.text).slice(0, 1500000) }; };

// Only new and changed files are read again.
async function update(limit = Infinity) {
  const known = new Map(lib.db.prepare('select path, mtime, size, id from files').all().map((r) => [r.path, r])), todo = [], seen = new Set(), free = []; for (const d of folders) if (await reachable(d)) free.push(d); const closed = folders.filter((d) => !free.includes(d));
  for (const g of [...free.map((d) => walk(d, 9)), chats()]) for (const f of g) { let s; try { s = fs.statSync(f); } catch { continue; } if (s.size > 6e7 || s.size < 20) continue; seen.add(f); const k = known.get(f); if (!k || k.mtime !== s.mtimeMs || k.size !== s.size) todo.push([f, s]); }
  for (const [p, r] of known) if (!seen.has(p) && !closed.some((d) => p.startsWith(`${d}/`)) && !(fs.existsSync(p) && folders.some((d) => p.startsWith(`${d}/`)))) lib.forget(r.id); scanned = Date.now();
  todo.sort((a, b) => b[1].mtimeMs - a[1].mtimeMs); const until = Date.now() + limit; progress = { files: seen.size, left: todo.length };
  for (const [f, s] of todo) {
    if (Date.now() > until) break; hurry = limit !== Infinity; const began = Date.now(), base = { path: f, name: path.basename(f), mtime: s.mtimeMs, size: s.size }; try { const t = await Promise.race([text(f), new Promise((_, no) => { setTimeout(() => no(new Error('Reading this file took too long.')), 60000).unref(); })]); await lib.put({ ...base, ...t, later: true }); } catch (e) { await lib.put({ ...base, text: '', note: String(e.message).slice(0, 120) }).catch(() => {}); }
    progress.left--; if (progress.left % 10 === 0) send({ progress }); if (limit === Infinity) await rest(Math.min(1500, Date.now() - began));
  }
  hurry = false;
  send({ progress }); return progress;
}
const index = () => (busy ||= update().finally(() => { busy = null; used = Date.now(); meanings(); }));
// The slow part happens while nobody uses the Mac. Until then files are found by their words. A few new files are done right away.
let filling = false; const FEW = 80;
async function meanings() {
  if (filling || !lib.meaning) return; filling = true; try { for (;;) { while (held || busy || (!idle && lib.waiting() > FEW)) { if (!lib.waiting()) return; await nap(2000); } const t = Date.now(); if (!(await lib.fill(8))) return; used = Date.now(); await nap(Math.min(8000, (Date.now() - t) * (battery ? 5 : idle ? 0.6 : 3))); } } catch (e) { send({ log: `meaning: ${e.message}` }); } finally { filling = false; }
}

const jobs = {
  async search({ queries, folder, days, type, n }) {
    if (!busy && Date.now() - scanned > 120000) await update(2500); let filter = null; if (folder || days || type) { const like = folder ? String(folder).replace(/^~(?=\/|$)/, H).toLowerCase() : '', ok = new Set(lib.db.prepare('select id, path, mtime from files').all().filter((f) => (!like || f.path.toLowerCase().includes(like)) && (!days || f.mtime > Date.now() - days * 864e5) && (!type || f.path.toLowerCase().endsWith(`.${String(type).toLowerCase().replace(/^\./, '')}`))).map((f) => f.id)), ids = new Set(lib.db.prepare('select id, file from chunks').all().filter((c) => ok.has(c.file)).map((c) => c.id)); filter = (id) => ids.has(id); }
    const r = await lib.search(queries, { filter, short, n: Math.min(12, n || 8) }); return (r || 'Nothing in the library matches.') + (progress.left > 5 ? `\n\n(Still reading ${progress.left} files, so some may be missing.)` : lib.waiting() > FEW ? '\n\n(Some files can only be found by their exact words so far. If something is missing, try the words it would contain, also in German.)' : '');
  },
  async index() { return index(); },
  async status() { return { ...progress, files: lib.db.prepare('select count(*) n from files').get().n, passages: lib.db.prepare('select count(*) n from chunks').get().n, waiting: lib.waiting(), shut: Object.fromEntries([...shut].map(([d, s]) => [path.basename(d), s])), meaning: !!lib.meaning }; },
};
process.on('message', async (m) => { if (m.pace) { held = !!m.pace.held; battery = !!m.pace.battery; idle = !!m.pace.idle; return; } used = Date.now(); if (m.folders) folders = m.folders.map((d) => path.resolve(H, d.replace(/^~\//, ''))).filter((d) => d.startsWith(`${H}/`) || d.startsWith('/Volumes/')); await ready; try { send({ id: m.id, ok: await jobs[m.do](m) }); } catch (e) { send({ id: m.id, error: e.message }); } });
process.on('disconnect', () => process.exit(0));
setInterval(() => { if (!busy && !(filling && lib?.waiting()) && Date.now() - used > 600000) process.exit(0); }, 30000);
const ready = open().catch((e) => { send({ log: `library did not open: ${e.message}` }); process.exit(1); });

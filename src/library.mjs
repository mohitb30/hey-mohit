// Search over your own files, on this Mac.
// Two rankings are joined: exact words and meaning. Meaning also finds other wordings, other languages and German compounds.
// Only the few passages that matter go to ChatGPT, instead of whole files.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const DIM = 384;
const plain = (t) => String(t).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
const titled = (name) => name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
const STOP = new Set('a an the and or of to in on at for from with by is are was were be been it its this that these those i me my mine you your we our he she they what which who whom when where why how do does did can could should would will shall may might have has had not no as about into over under than then so if but there here all any some more most der die das den dem des ein eine einer eines einem einen und oder von zu im am auf fur mit bei ist sind war waren wird werden wie was wer wann wo warum ich mein meine meinen meiner du dein wir unser sie er es nicht kein keine als auch noch nach uber unter vor aus dass wenn aber find show tell give get file files document documents please'.split(' '));
export const terms = (q) => [...new Set((plain(q).match(/[\p{L}\p{N}]+/gu) || []).filter((w) => w.length > 1 && !STOP.has(w)))].slice(0, 24);

// Splits a text at its natural borders: headings first, then blank lines, list items and sentences.
const BREAKS = [[/^(#{1,3} |Slide \d+|Sheet "|Page \d+$)/, 100], [/^#{4,6} /, 65], [/^\s*$/, 40], [/^\s*([-*•]|\d+[.)]) /, 12]];
export function split(text, size = 1300, overlap = 160) {
  const out = [], lines = String(text).replace(/\r/g, '').replace(/[^\S\n]+/g, ' ').replace(/\n{3,}/g, '\n\n').split('\n').flatMap((l) => (l.length > size ? l.match(new RegExp(`[^]{1,${Math.round(size * 0.6)}}(?:[.!?;,。]\\s?|\\s|$)|[^]{1,${Math.round(size * 0.6)}}`, 'g')) || [l] : [l])); let head = '', buf = [], len = 0, page = 0, start = '';
  const push = (keep) => { const t = buf.join('\n').trim(); if (/[\p{L}\p{N}]{2}/u.test(t)) out.push({ head: start, page: page || null, text: t }); if (!keep) { buf = []; len = 0; return; } const tail = []; let n = 0; for (let i = buf.length - 1; i > 0 && n < overlap; i--) { if (n + buf[i].length > overlap * 2) break; tail.unshift(buf[i]); n += buf[i].length; } buf = tail; len = n; };
  for (const l of lines) {
    const p = /^\f?Page (\d+)$/.exec(l); if (p) { if (len > size * 0.5) push(false); page = +p[1]; if (!len) start = head; continue; } const h = /^#{1,6} (.+)|^(Slide \d+|Sheet ".*")$/.exec(l); if (h) { if (len > 200) push(false); head = (h[1] || h[2]).slice(0, 120); }
    if (!buf.length) start = head; buf.push(l); len += l.length + 1; if (len < size) continue;
    // Over the limit: cut at the best border near the end.
    let best = buf.length, score = 0, at = 0; for (let i = 0, n = 0; i < buf.length; i++) { const far = (len - n) / size; n += buf[i].length + 1; if (i && far < 0.45) { const s = (BREAKS.find(([r]) => r.test(buf[i]))?.[1] || (/[.!?:]$/.test(buf[i - 1]) ? 20 : 1)) * (1 - (far / 0.45) ** 2 * 0.7); if (s > score) { score = s; best = i; at = n; } } }
    const rest = buf.slice(best); buf = buf.slice(0, best); push(true); buf.push(...rest); len += rest.reduce((n, x) => n + x.length + 1, 0); start = head; void at;
  }
  push(false); return out;
}

// Meaning: a small model for about 100 languages. Runs on the processor, needs no internet once it is there.
export class Meaning {
  constructor(dir, libs) { this.dir = dir; this.libs = libs; }
  static has(dir) { return ['model_quantized.onnx', 'tokenizer.json', 'tokenizer_config.json'].every((f) => fs.existsSync(path.join(dir, f))); }
  async load() {
    const { createRequire } = await import('node:module'), need = createRequire(path.join(this.libs, 'x.js')), os = await import('node:os'); const ort = this.ort = need('onnxruntime-node'), { Tokenizer } = need('@huggingface/tokenizers'), j = (f) => JSON.parse(fs.readFileSync(path.join(this.dir, f), 'utf8'));
    this.tok = new Tokenizer(j('tokenizer.json'), j('tokenizer_config.json')); this.run = await ort.InferenceSession.create(path.join(this.dir, 'model_quantized.onnx'), { intraOpNumThreads: 2, interOpNumThreads: 1, graphOptimizationLevel: 'all', extra: { session: { intra_op: { allow_spinning: '0' } } } }); return this;
  }
  // Similar lengths go through together, which saves most of the padding.
  async embed(texts, kind = 'passage') {
    const ids = texts.map((t) => { const x = this.tok.encode(`${kind}: ${t}`).ids; return x.length > 400 ? [...x.slice(0, 399), x.at(-1)] : x; }), out = new Array(texts.length), order = ids.map((_, i) => i).sort((a, b) => ids[a].length - ids[b].length);
    for (let s = 0; s < order.length; s += 8) {
      const g = order.slice(s, s + 8), n = Math.max(...g.map((i) => ids[i].length)), I = new BigInt64Array(g.length * n).fill(1n), M = new BigInt64Array(g.length * n), T = new BigInt64Array(g.length * n); g.forEach((i, r) => ids[i].forEach((v, c) => { I[r * n + c] = BigInt(v); M[r * n + c] = 1n; }));
      const t = (d) => new this.ort.Tensor('int64', d, [g.length, n]), feeds = { input_ids: t(I), attention_mask: t(M) }; if (this.run.inputNames.includes('token_type_ids')) feeds.token_type_ids = t(T); const h = (await this.run.run(feeds)).last_hidden_state.data;
      g.forEach((i, r) => { const v = new Float32Array(DIM), len = ids[i].length; for (let c = 0; c < len; c++) for (let d = 0, o = (r * n + c) * DIM; d < DIM; d++) v[d] += h[o + d]; let z = 0; for (const x of v) z += x * x; z = Math.sqrt(z) || 1; const q = new Int8Array(DIM); for (let d = 0; d < DIM; d++) q[d] = Math.max(-127, Math.min(127, Math.round((v[d] / z) * 400))); out[i] = q; });
    }
    return out;
  }
}

export class Library {
  constructor(db, { meaning = null } = {}) {
    this.db = db; this.meaning = meaning; db.exec(`pragma journal_mode = wal; pragma synchronous = normal; pragma temp_store = memory;
      create table if not exists files (id integer primary key, path text unique, name text, mtime real, size integer, hash text, note text);
      create table if not exists chunks (id integer primary key, file integer, n integer, page integer, head text, text text, vec blob); create index if not exists by_file on chunks (file, n);
      create table if not exists later (id integer primary key); create index if not exists by_hash on files (hash);
      create virtual table if not exists words using fts5 (name, head, text, content = '', contentless_delete = 1, tokenize = "unicode61 remove_diacritics 2", prefix = '4');`);
    const p = (s) => db.prepare(s); this.q = { file: p('select * from files where path = ?'), addFile: p('insert into files (path, name, mtime, size, hash, note) values (?, ?, ?, ?, ?, ?)'), addChunk: p('insert into chunks (file, n, page, head, text, vec) values (?, ?, ?, ?, ?, ?)'), words: p('insert into words (rowid, name, head, text) values (?, ?, ?, ?)'), ids: p('select id from chunks where file = ?'), get: p('select c.id, c.n, c.page, c.head, c.text, c.file, c.vec is null bare, f.path, f.name, f.mtime from chunks c join files f on f.id = c.file where c.id = ?'), near: p('select text, n from chunks where file = ? and n between ? and ? order by n') };
  }
  forget(id) { for (const { id: c } of this.q.ids.all(id)) { this.db.prepare('delete from words where rowid = ?').run(c); this.db.prepare('delete from later where id = ?').run(c); } this.db.prepare('delete from chunks where file = ?').run(id); this.db.prepare('delete from files where id = ?').run(id); this.vecs = null; }
  // later: make it findable by its words at once, and leave the slow part, its meaning, for fill().
  // Tables are found by their words, so only the start of one gets a meaning; so does the start of a very long text.
  async put({ path: p, name = path.basename(p), mtime = 0, size = 0, text = '', note = '', later = false }) {
    const hash = crypto.createHash('sha1').update(text).digest('hex'), old = this.q.file.get(p); if (old && old.hash === hash) { this.db.prepare('update files set mtime = ?, size = ? where id = ?').run(mtime, size, old.id); return 0; }
    const parts = split(text).slice(0, 1500), title = titled(name), most = /\.(xlsx|csv)$/i.test(name) ? 12 : 250;
    // A copy of a file that is already known costs nothing.
    const twin = later && parts.length ? this.db.prepare('select id from files where hash = ? and path != ? limit 1').get(hash, p) : null, known = twin ? this.db.prepare('select vec from chunks where file = ? order by n').all(twin.id).map((r) => r.vec) : [];
    const vec = later ? known.map((v) => v && new Uint8Array(v)) : this.meaning && parts.length ? await this.meaning.embed(parts.map((c) => `${title}${c.head ? `, ${c.head}` : ''}. ${c.text}`)) : [];
    this.db.exec('begin'); try { if (old) this.forget(old.id); const f = Number(this.q.addFile.run(p, name, mtime, size, hash, note).lastInsertRowid); parts.forEach((c, n) => { const id = Number(this.q.addChunk.run(f, n, c.page, c.head, c.text, vec[n] ? Buffer.from(vec[n].buffer) : null).lastInsertRowid); this.q.words.run(id, title, c.head, c.text); if (later && this.meaning && !vec[n] && !twin && n < most) this.db.prepare('insert or ignore into later (id) values (?)').run(id); }); this.db.exec('commit'); } catch (e) { this.db.exec('rollback'); throw e; } this.vecs = null; return parts.length;
  }
  waiting() { return this.db.prepare('select count(*) n from later').get().n; }
  // Adds the meaning of a few waiting passages. Returns how many are left.
  async fill(n = 8) {
    const rows = this.meaning ? this.db.prepare('select c.id, c.head, c.text, f.name, f.hash, c.n from chunks c join files f on f.id = c.file where c.id in (select l.id from later l join chunks c on c.id = l.id join files f on f.id = c.file order by f.mtime desc, l.id limit ?)').all(n) : []; if (!rows.length) { this.db.exec('delete from later'); return 0; }
    const v = await this.meaning.embed(rows.map((c) => `${titled(c.name)}${c.head ? `, ${c.head}` : ''}. ${c.text}`)); this.db.exec('begin'); try { rows.forEach((r, i) => { const b = Buffer.from(v[i].buffer); this.db.prepare('update chunks set vec = ? where n = ? and file in (select id from files where hash = ?)').run(b, r.n, r.hash); this.db.prepare('delete from later where id = ?').run(r.id); }); this.db.exec('commit'); } catch (e) { this.db.exec('rollback'); throw e; } this.vecs = null; return this.waiting();
  }
  // All vectors in one block of memory: 20,000 passages take 8 MB and are compared in a few thousandths of a second.
  block() { if (this.vecs) return this.vecs; const rows = this.db.prepare('select id, vec from chunks where vec is not null').all(), ids = new Int32Array(rows.length), v = new Int8Array(rows.length * DIM); rows.forEach((r, i) => { ids[i] = r.id; v.set(new Int8Array(r.vec.buffer, r.vec.byteOffset, DIM), i * DIM); }); return (this.vecs = { ids, v }); }
  close(q, k) { const { ids, v } = this.block(), n = ids.length, top = []; let min = -Infinity; for (let i = 0, o = 0; i < n; i++) { let s = 0; for (let d = 0; d < DIM; d += 4, o += 4) s += q[d] * v[o] + q[d + 1] * v[o + 1] + q[d + 2] * v[o + 2] + q[d + 3] * v[o + 3]; if (s > min || top.length < k) { let j = top.length; top.push(null); while (j > 0 && top[j - 1][1] < s) { top[j] = top[j - 1]; j--; } top[j] = [ids[i], s]; if (top.length > k) top.pop(); min = top.at(-1)[1]; } } return top; }

  // queries: the question in one or more wordings. Lists are joined by rank, so no scale has to be tuned.
  async rank(queries, { k = 60, use = ['words', 'meaning'], filter = null, weight = { words: 1, meaning: 1.3 } } = {}) {
    const score = new Map(), add = (rows, w) => rows.forEach((id, r) => { if (!filter || filter(id)) score.set(id, (score.get(id) || 0) + w / (60 + r) + (r === 0 ? w * 0.002 : 0)); });
    const cos = (this.cos = new Map()), hit = (this.hit = new Map()); queries = [queries].flat().filter(Boolean).slice(0, 5); const vq = use.includes('meaning') && this.meaning ? await this.meaning.embed(queries, 'query') : [];
    queries.forEach((q, i) => {
      const t = terms(q), w = i ? 0.7 : 1; if (use.includes('words') && t.length) { const m = t.map((x) => (x.length > 5 ? `"${x}"* ` : `"${x}"`)).join(' OR '); add(this.db.prepare('select rowid id from words where words match ? order by bm25(words, 3.0, 2.0, 1.0) limit ?').all(m, k).map((r, j) => (hit.set(r.id, Math.min(hit.get(r.id) ?? 99, j)), r.id)), w * weight.words); }
      if (vq[i]) add(this.close(vq[i], k).map(([id, s]) => (cos.set(id, Math.max(cos.get(id) || 0, s / 160000)), id)), w * weight.meaning);
    });
    return [...score].sort((a, b) => b[1] - a[1]);
  }

  // The best passages, as text for ChatGPT: joined where they touch, at most a few per file, within a size limit.
  async search(queries, { n = 8, size = 5200, filter = null, short = (p) => p } = {}) {
    const ranked = (await this.rank(queries, { filter })).slice(0, 40).map(([id, s]) => ({ ...this.q.get.get(id), s })).filter((r) => r.id), best = Math.max(0, ...this.cos.values()), fits = (id, bare) => { if (!best || (this.hit.get(id) ?? 99) < (bare ? 8 : 2)) return true; const c = this.cos.get(id) || 0; return this.hit.has(id) ? c > best - 0.1 : c >= 0.79 && c > best - 0.055; }, top = ranked[0]?.s || 0, use = [], per = new Map(), said = new Set();
    for (const r of ranked) { if (use.length >= n || r.s < top * 0.42) break; if (!fits(r.id, r.bare)) continue; const k = per.get(r.file) || 0, sig = r.text.slice(0, 200); if (k >= 4 || said.has(sig)) continue; said.add(sig); per.set(r.file, k + 1); use.push(r); }
    const files = [...new Set(use.map((r) => r.file))], out = []; let left = size;
    for (const f of files) {
      const l = use.filter((r) => r.file === f).sort((a, b) => a.n - b.n), parts = []; for (const r of l) { const p = parts.at(-1); if (p && r.n === p.to + 1) { let k = Math.min(400, p.text.length, r.text.length); while (k > 20 && !p.text.endsWith(r.text.slice(0, k))) k--; p.text += k > 20 ? r.text.slice(k) : `\n${r.text}`; p.to = r.n; } else parts.push({ to: r.n, page: r.page, head: r.head, text: r.text }); }
      const body = parts.map((p) => `${[p.page && `page ${p.page}`, p.head].filter(Boolean).join(', ')}${p.page || p.head ? ':\n' : ''}${p.text}`).join('\n...\n').slice(0, Math.max(400, left)); if (left < 300) { out.push(`Also: ${short(l[0].path)}`); continue; } left -= body.length; out.push(`[${out.length + 1}] ${short(l[0].path)} (${new Date(l[0].mtime).toISOString().slice(0, 10)})\n${body}`);
    }
    return out.join('\n\n');
  }
}

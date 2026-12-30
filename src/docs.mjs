// Reads, writes and edits files of many types, with nothing to install.
// Word, Excel and PowerPoint files are zip archives of XML, so they are opened here directly.
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const exec = (cmd, args, ms = 30000) => new Promise((ok, no) => execFile(cmd, args, { timeout: ms, maxBuffer: 3e7 }, (e, out, err) => (e ? no(new Error(String(err || e.message).trim().split('\n').pop())) : ok(out))));
const MAX = 60000, ext = (f) => path.extname(f).slice(1).toLowerCase();
const RICH = ['doc', 'rtf', 'odt', 'webarchive', 'wordml'], OFFICE = ['docx', 'pptx', 'xlsx'], IMAGE = ['png', 'jpg', 'jpeg', 'gif', 'heic', 'webp', 'tiff', 'bmp'];

// ---- Zip
let TABLE; const crc = zlib.crc32 || ((b) => { TABLE ||= Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1; return n >>> 0; }); let c = ~0; for (const x of b) c = TABLE[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; });
export function unzip(b) {
  let e = b.length - 22; while (e >= 0 && b.readUInt32LE(e) !== 0x06054b50) e--; if (e < 0) throw new Error('This file is damaged or not a real Office file.');
  const out = []; let p = b.readUInt32LE(e + 16), total = 0;
  for (let n = b.readUInt16LE(e + 10); n > 0; n--) {
    const how = b.readUInt16LE(p + 10), size = b.readUInt32LE(p + 20), full = b.readUInt32LE(p + 24), nl = b.readUInt16LE(p + 28), at = b.readUInt32LE(p + 42), name = b.toString('utf8', p + 46, p + 46 + nl);
    if ((total += full) > 5e8) throw new Error('This file is too large.');
    const from = at + 30 + b.readUInt16LE(at + 26) + b.readUInt16LE(at + 28), raw = b.subarray(from, from + size); if (how !== 0 && how !== 8) throw new Error('This file uses a compression I cannot read.');
    out.push({ name, data: how ? zlib.inflateRawSync(raw, { maxOutputLength: 5e8 }) : raw }); p += 46 + nl + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
  }
  return out;
}
export function zip(files) {
  const body = [], dir = []; let at = 0;
  for (const { name, data } of files) {
    const n = Buffer.from(name), d = Buffer.from(data), z = zlib.deflateRawSync(d), h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x800, 6); h.writeUInt16LE(8, 8); h.writeUInt16LE(33, 12); h.writeUInt32LE(crc(d), 14); h.writeUInt32LE(z.length, 18); h.writeUInt32LE(d.length, 22); h.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50); c.writeUInt16LE(20, 4); h.copy(c, 6, 4, 30); c.writeUInt32LE(at, 42); body.push(h, n, z); dir.push(c, n); at += 30 + n.length + z.length;
  }
  const d = Buffer.concat(dir), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50); e.writeUInt16LE(files.length, 8); e.writeUInt16LE(files.length, 10); e.writeUInt32LE(d.length, 12); e.writeUInt32LE(at, 16); return Buffer.concat([...body, d, e]);
}
const un = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(x?)([\da-f]+);/gi, (_, x, n) => String.fromCodePoint(parseInt(n, x ? 16 : 10))).replace(/&amp;/g, '&');
const esc = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const num = (n) => +(/(\d+)\.xml$/.exec(n)?.[1] || 0);

// ---- Office text. Text sits in runs: <w:t> in Word, <a:t> in PowerPoint, <t> in Excel.
const PARTS = { docx: /^word\/(document|header\d*|footer\d*|footnotes)\.xml$/, pptx: /^ppt\/(slides|notesSlides)\/[^/]+\.xml$/, xlsx: /^xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/ };
const PARA = { docx: /<w:p[ >][^]*?<\/w:p>/g, pptx: /<a:p[ >][^]*?<\/a:p>/g, xlsx: /<si[ >][^]*?<\/si>|<is>[^]*?<\/is>/g }, RUN = { docx: /(<w:t(?: [^>]*)?>)([^<]*)(<\/w:t>)/g, pptx: /(<a:t>)([^<]*)(<\/a:t>)/g, xlsx: /(<t(?: [^>]*)?>)([^<]*)(<\/t>)/g };
const words = (kind, x) => [...x.replace(/<w:tab\/>/g, kind === 'docx' ? '<w:t>\t</w:t>' : '').matchAll(RUN[kind])].map((m) => un(m[2])).join('');
function sheets(files) {
  const get = (n) => files.find((f) => f.name === n)?.data.toString('utf8') || '', shared = [...get('xl/sharedStrings.xml').matchAll(PARA.xlsx)].map((m) => words('xlsx', m[0]));
  const rel = Object.fromEntries([...get('xl/_rels/workbook.xml.rels').matchAll(/<Relationship [^>]*>/g)].map(([r]) => [/Id="([^"]*)"/.exec(r)?.[1], /Target="([^"]*)"/.exec(r)?.[1]]));
  return [...get('xl/workbook.xml').matchAll(/<sheet [^>]*>/g)].map(([s]) => ({ name: un(/name="([^"]*)"/.exec(s)[1]), file: `xl/${(rel[/r:id="([^"]*)"/.exec(s)?.[1]] || '').replace(/^\/?(xl\/)?/, '')}` })).map((s) => ({ ...s, shared, xml: get(s.file) }));
}
const cells = (row, shared) => [...row.matchAll(/<c ([^>]*?)(?:\/>|>([^]*?)<\/c>)/g)].map(([, a, b = '']) => { const t = /\bt="(\w+)"/.exec(a)?.[1], v = /<v>([^<]*)<\/v>/.exec(b)?.[1] ?? '', f = /<f[^>]*>([^<]*)<\/f>/.exec(b)?.[1]; return { ref: /r="([A-Z]+\d+)"/.exec(a)?.[1], v: t === 's' ? shared[+v] ?? '' : t === 'inlineStr' ? words('xlsx', b) : un(v), f: f && un(f) }; }).filter((c) => c.v !== '' || c.f);
function office(kind, files) {
  if (kind === 'xlsx') return sheets(files).map((s) => `Sheet "${s.name}"\n${[...s.xml.matchAll(/<row [^]*?<\/row>/g)].map(([r]) => cells(r, s.shared).map((c) => `${c.ref}: ${c.v}${c.f ? ` (=${c.f})` : ''}`).join(' | ')).filter(Boolean).join('\n')}`).join('\n\n');
  return files.filter((f) => PARTS[kind].test(f.name)).sort((a, b) => num(a.name) - num(b.name)).map((f) => { const t = [...f.data.toString('utf8').matchAll(PARA[kind])].map((m) => words(kind, m[0])).filter((l) => l.trim()).join('\n'); return kind === 'pptx' ? `${/notes/.test(f.name) ? 'Notes' : 'Slide'} ${num(f.name)}\n${t}` : t; }).filter(Boolean).join('\n\n');
}
// Replaces text inside one paragraph, even if its words have different formatting. The first run keeps its look.
function swap(kind, para, find, to) {
  const runs = [...para.matchAll(RUN[kind])].map((m) => un(m[2])), all = runs.join(''); let n = 0; const hits = []; for (let i = all.indexOf(find); i >= 0; i = all.indexOf(find, i + find.length)) hits.push(i); if (!hits.length) return [para, 0];
  for (const at of hits.reverse()) { let p = 0, put = false; for (let r = 0; r < runs.length; r++) { const len = runs[r].length, a = Math.max(at - p, 0), b = Math.min(at + find.length - p, len); p += len; if (a >= len || b <= 0 || a >= b) continue; runs[r] = runs[r].slice(0, a) + (put ? '' : to) + runs[r].slice(b); put = true; } n++; }
  let r = 0; return [para.replace(RUN[kind], (_, a, _t, c) => `${kind !== 'pptx' && !/xml:space/.test(a) ? a.replace(/>$/, ' xml:space="preserve">') : a}${esc(runs[r++])}${c}`), n];
}
const column = (c) => [...c].reduce((n, x) => n * 26 + x.charCodeAt(0) - 64, 0);
function setCell(xml, ref, value) {
  const col = /[A-Z]+/.exec(ref)[0], rowNo = +/\d+/.exec(ref)[0], v = String(value), cell = (s = '') => (v === '' ? `<c r="${ref}"${s}/>` : v.startsWith('=') ? `<c r="${ref}"${s}><f>${esc(v.slice(1))}</f></c>` : /^-?(0|[1-9]\d*)(\.\d+)?$/.test(v) ? `<c r="${ref}"${s}><v>${v}</v></c>` : `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`);
  const old = new RegExp(`<c [^>]*?r="${ref}"[^>]*?(?:/>|>[^]*?</c>)`), had = old.exec(xml); if (had) { const s = /<c [^>]*?( s="\d+")/.exec(had[0])?.[1] || ''; return xml.replace(old, () => cell(s)); }
  xml = xml.replace(/<sheetData\/>/, '<sheetData></sheetData>'); const rows = [...xml.matchAll(/<row [^>]*?r="(\d+)"[^>]*?(?:\/>|>[^]*?<\/row>)/g)], row = rows.find((r) => +r[1] === rowNo);
  if (!row) { const next = rows.find((r) => +r[1] > rowNo), at = next ? next.index : xml.indexOf('</sheetData>'); return `${xml.slice(0, at)}<row r="${rowNo}">${cell()}</row>${xml.slice(at)}`; }
  const open = row[0].endsWith('/>') ? row[0].replace(/\/>$/, '></row>') : row[0], after = [...open.matchAll(/<c [^>]*?r="([A-Z]+)\d+"/g)].find((c) => column(c[1]) > column(col)), at = after ? after.index : open.length - 6;
  return xml.slice(0, row.index) + open.slice(0, at) + cell() + open.slice(at) + xml.slice(row.index + row[0].length);
}

// ---- New files
export const csv = (t) => { const rows = [[]]; let q = false, c = ''; const sep = !t.includes(',') && t.includes('\t') ? '\t' : ','; for (let i = 0; i < t.length; i++) { const x = t[i]; if (q) { if (x === '"') { if (t[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += x; } else if (x === '"' && !c) q = true; else if (x === sep) { rows.at(-1).push(c); c = ''; } else if (x === '\n') { rows.at(-1).push(c.replace(/\r$/, '')); c = ''; rows.push([]); } else c += x; } rows.at(-1).push(c); return rows.filter((r) => r.some(Boolean)); };
const letter = (n) => (n > 26 ? letter(Math.floor((n - 1) / 26)) : '') + String.fromCharCode(65 + ((n - 1) % 26));
function newSheet(text) {
  const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>', M = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', P = 'http://schemas.openxmlformats.org/package/2006';
  let s = `${X}<worksheet xmlns="${M}"><sheetData>${csv(text).map((r, i) => `<row r="${i + 1}">${r.map((v, j) => { const x = setCell(`<sheetData><row r="${i + 1}"></row></sheetData>`, `${letter(j + 1)}${i + 1}`, v); return v === '' ? '' : /<c [^]*(?=<\/row>)/.exec(x)[0]; }).join('')}</row>`).join('')}</sheetData></worksheet>`;
  return zip([['[Content_Types].xml', `${X}<Types xmlns="${P}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`], ['_rels/.rels', `${X}<Relationships xmlns="${P}/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`], ['xl/workbook.xml', `${X}<workbook xmlns="${M}" xmlns:r="${R}"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`], ['xl/_rels/workbook.xml.rels', `${X}<Relationships xmlns="${P}/relationships"><Relationship Id="rId1" Type="${R}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`], ['xl/worksheets/sheet1.xml', s]].map(([name, data]) => ({ name, data })));
}
// Simple markdown becomes a formatted page. HTML is used as it is.
export function page(t) {
  if (/<(p|h1|h2|div|table|ul|body)\b/i.test(t)) return t; const line = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|\s)\*(\S.*?)\*/g, '$1<i>$2</i>').replace(/&quot;/g, '"'); let list = ''; const out = [], end = () => { if (list) { out.push(`</${list}>`); list = ''; } };
  const ls = t.split('\n'); for (let i = 0; i < ls.length; i++) { const l = ls[i]; let m; if ((m = /^(#{1,4}) (.+)/.exec(l))) { end(); out.push(`<h${m[1].length}>${line(m[2])}</h${m[1].length}>`); } else if ((m = /^\s*(?:([-*])|\d+[.)]) (.+)/.exec(l))) { const k = m[1] ? 'ul' : 'ol'; if (list !== k) { end(); out.push(`<${k}>`); list = k; } out.push(`<li>${line(m[2])}</li>`); } else if (/^\s*\|.*\|\s*$/.test(l)) { end(); const rows = []; for (; i < ls.length && /^\s*\|/.test(ls[i]); i++) if (!/^[\s|:-]+$/.test(ls[i])) rows.push(ls[i].trim().slice(1, -1).split('|')); i--; out.push(`<table border="1" cellpadding="5" style="border-collapse:collapse">${rows.map((r, j) => `<tr>${r.map((c) => (j ? `<td>${line(c.trim())}</td>` : `<th>${line(c.trim())}</th>`)).join('')}</tr>`).join('')}</table>`); } else { end(); if (l.trim()) out.push(`<p>${line(l)}</p>`); } } end();
  return `<html><head><meta charset="utf-8"><style>body{font-family:Helvetica,Arial;font-size:11pt;line-height:1.42}h1{font-size:20pt;margin:0 0 8pt}h2{font-size:13pt;margin:14pt 0 4pt}h3{font-size:11pt;margin:10pt 0 3pt}p{margin:0 0 7pt}ul,ol{margin:0 0 8pt;padding-left:18pt}li{margin:0 0 3pt}table{margin:4pt 0 10pt}th{text-align:left}</style></head><body>${out.join('\n')}</body></html>`;
}

export const pages = (f) => (fs.readFileSync(f, 'latin1').match(/\/Type\s*\/Page(?![a-z])/gi) || []).length;
const toHtml = async (f, run) => (['docx', ...RICH].includes(ext(f)) ? String(await run('/usr/bin/textutil', ['-convert', 'html', '-stdout', f])) : ext(f) === 'html' ? fs.readFileSync(f, 'utf8') : page(fs.readFileSync(f, 'utf8')));
export async function convert(f, to, { run = exec, toPdf } = {}) {
  const a = ext(f), b = ext(to), text = ['docx', 'html', 'txt', 'md', ...RICH]; if (IMAGE.includes(a) && ['png', 'jpg', 'jpeg', 'heic', 'tiff', 'gif', 'bmp', 'pdf'].includes(b)) return void (await run('/usr/bin/sips', ['-s', 'format', b === 'jpg' ? 'jpeg' : b, f, '--out', to]));
  if (text.includes(a) && b === 'pdf') return fs.writeFileSync(to, await toPdf(await toHtml(f, run))); if (a === 'md' && ['docx', 'rtf', 'html'].includes(b)) return write(to, fs.readFileSync(f, 'utf8'), { run });
  if (text.includes(a) && ['docx', 'html', 'txt', ...RICH].includes(b)) return void (await run('/usr/bin/textutil', ['-convert', b, '-output', to, f])); throw new Error(`I cannot turn .${a} into .${b} directly. Open it in its app and export it there.`);
}
export async function print(list, { run = exec, copies = 1, toPdf } = {}) {
  const to = String(await run('/usr/bin/lpstat', ['-d']).catch(() => '')); if (!/destination:/i.test(to)) throw new Error('No default printer is set. Add one in System Settings, Printers & Scanners.'); const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mohit-'));
  try { for (const [i, f] of list.entries()) { let g = f; const e = ext(f); if (['docx', 'html', 'md', ...RICH].includes(e)) { g = path.join(d, `${i}.pdf`); fs.writeFileSync(g, await toPdf(await toHtml(f, run))); } else if (!['pdf', ...IMAGE].includes(e) && binary(fs.readFileSync(f))) throw new Error(`Open ${path.basename(f)} in its app and print it there with cmd+p.`); await run('/usr/bin/lp', ['-n', String(copies), '-o', 'fit-to-page', '-t', path.basename(f), g]); } } finally { fs.rmSync(d, { recursive: true, force: true }); }
}
// Simple photo changes without opening an app.
export function photoSteps(text) {
  return text.toLowerCase().split(/[;,\n]+/).map((x) => x.trim()).filter(Boolean).map((x) => { let m; if ((m = /^rotate (left|right|-?\d+)/.exec(x))) return ['-r', String((((m[1] === 'left' ? -90 : m[1] === 'right' ? 90 : +m[1]) % 360) + 360) % 360)]; if ((m = /^crop (\d+)\s*(?:x|by)\s*(\d+)/.exec(x))) return ['-c', m[2], m[1]]; if ((m = /^resize (\d+)$/.exec(x))) return ['-Z', m[1]]; if ((m = /^resize (\d+)\s*(?:x|by)\s*(\d+)/.exec(x))) return ['-z', m[2], m[1]]; if ((m = /^flip (horizontal|vertical)/.exec(x))) return ['-f', m[1]]; throw new Error(`"${x}" needs a photo app. Here I can rotate, crop, resize and flip.`); });
}
export async function photo(f, text, { run = exec } = {}) { if (!IMAGE.includes(ext(f))) throw new Error('That is not a photo.'); const s = photoSteps(text); if (!s.length) throw new Error('Say what to change.'); for (const a of s) await run('/usr/bin/sips', [...a, f]); }

// What could be cleaned up. Only looks; deleting is a separate step that asks first.
const size = (n) => (n > 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`), sum = (l) => l.reduce((n, x) => n + x.size, 0);
// Looks through folders. What belongs to apps, code projects or is only in iCloud is left out: copies there are usually needed, or would have to be downloaded first.
export async function tidyUp(roots) {
  const files = []; let shut = [];
  const walk = async (d, deep) => {
    let es = []; try { es = await fs.promises.readdir(d, { withFileTypes: true }); } catch { if (roots.includes(d)) shut.push(d); return; }
    if (es.some((e) => ['.git', 'package.json', 'pyvenv.cfg', 'Cargo.toml', 'go.mod'].includes(e.name))) return;
    for (const e of es) { if (e.name.startsWith('.') || e.name === 'node_modules' || files.length > 60000) continue; const f = path.join(d, e.name); if (e.isDirectory()) { if (deep && !/\.(app|photoslibrary|bundle|framework|fcpbundle|imovielibrary|musiclibrary|tvlibrary|logicx|band)$/i.test(e.name)) await walk(f, deep - 1); } else if (e.isFile()) { try { const s = await fs.promises.stat(f); if (!(s.size > 0 && s.blocks === 0)) files.push({ f, size: s.size, at: s.mtimeMs, id: `${s.dev}:${s.ino}` }); } catch {} } }
  };
  for (const r of roots) await walk(r, 8);
  const installers = files.filter((x) => /\.(dmg|pkg|iso|crdownload|part|download)$/i.test(x.f)).sort((a, b) => b.size - a.size), sizes = new Map(); for (const x of files) if (x.size > 200000) sizes.set(x.size, [...(sizes.get(x.size) || []), x]);
  // First only the beginning of each file is compared, then all of it.
  const hash = async (f, end) => { const h = crypto.createHash('sha1'); for await (const c of fs.createReadStream(f, end ? { end } : {})) h.update(c); return h.digest('hex'); }, group = async (l, key) => { const m = new Map(); for (const x of l) try { const k = await key(x); m.set(k, [...(m.get(k) || []), x]); } catch {} return [...m.values()].filter((g) => g.length > 1); };
  // The one that stays: not named like a copy, not lying in Downloads, and the oldest.
  const odd = (x) => (/( \(\d+\)| copy( \d+)?| kopie( \d+)?| \d)(\.\w+)?$/i.test(x.f) ? 2 : 0) + (/\/Downloads\//.test(x.f) ? 1 : 0);
  let read = 0; const copies = []; for (const same of [...sizes.values()].filter((l) => l.length > 1).sort((a, b) => b[0].size - a[0].size)) for (const g of await group(same, (x) => hash(x.f, 131072))) {
    if ((read += g[0].size * g.length) > 3e10) break;
    for (const l of g[0].size > 131073 ? await group(g, (x) => hash(x.f)) : [g]) { const [keep, ...rest] = l.sort((a, b) => odd(a) - odd(b) || a.at - b.at), seen = new Set([keep.id]); for (const x of rest) if (!seen.has(x.id)) { seen.add(x.id); copies.push({ ...x, of: keep.f }); } }
  }
  // Offered for deleting: what is named like a copy, or lies loose in one of the folders. A file inside another folder may be needed there.
  const loose = (x) => roots.includes(path.dirname(x.f)) || /( \(\d+\)| copy( \d+)?| kopie( \d+)?)(\.\w+)*$/i.test(x.f), kept = copies.filter((x) => !loose(x));
  return { files, installers, copies: copies.filter(loose), kept, shut, big: [...files].sort((a, b) => b.size - a.size) };
}
export async function junk(roots, name = (x) => x) {
  const { files, installers, copies, big } = await tidyUp(roots), list = (l, n = 15) => l.slice(0, n).map((x) => `- ${name(x.f)} (${size(x.size)})`).join('\n');
  return [`Looked at ${files.length} files in ${roots.map(name).join(', ')}.`, installers.length ? `Installers and unfinished downloads, ${size(sum(installers))}:\n${list(installers)}` : 'No old installers.', copies.length ? `Exact copies, ${size(sum(copies))}:\n${copies.slice(0, 25).map((x) => `- ${name(x.f)} (${size(x.size)}), same as ${name(x.of)}`).join('\n')}` : 'No exact copies.', `Largest files:\n${list(big, 12)}`].join('\n\n');
}
export { size as inWords, sum as total };

const binary = (b) => b.subarray(0, 8000).includes(0);
// Only the parts of a long text that are about something.
export async function about(text, topic, n = 6) { const { split, terms } = await import('./library.mjs'), parts = split(text, 800, 0), t = terms(topic), low = parts.map((p) => plainText(`${p.head} ${p.text}`)), df = t.map((w) => low.filter((x) => x.includes(w)).length || 0.5), score = low.map((x) => t.reduce((s, w, i) => { const k = x.split(w).length - 1; return s + (k ? Math.log(1 + parts.length / df[i]) * (k * 2.2) / (k + 1.2 * (0.4 + 0.6 * x.length / 800)) : 0); }, 0)), pick = score.map((s, i) => [s, i]).filter(([s]) => s > 0).sort((a, b) => b[0] - a[0]).slice(0, n).map(([, i]) => i).sort((a, b) => a - b); return pick.length ? pick.map((i) => `${parts[i].head ? `[${parts[i].head}] ` : ''}${parts[i].text}`).join('\n...\n') : `Nothing about "${topic}" was found. The page begins:\n${text.slice(0, 1500)}`; }
const plainText = (t) => String(t).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
const TYPES = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', txt: 'text/plain', csv: 'text/csv', html: 'text/html', md: 'text/markdown', zip: 'application/zip', mp4: 'video/mp4', mov: 'video/quicktime', mp3: 'audio/mpeg', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' };
export function parcel(f) { const d = fs.readFileSync(f).toString('base64'), data = d.match(/[^]{1,400000}/g) || ['']; return { name: path.basename(f), type: TYPES[ext(f)] || 'application/octet-stream', key: `k${Math.random().toString(36).slice(2)}`, data, parts: data.length }; }
export async function read(f, { run = exec, full = false } = {}) {
  const e = ext(f), st = fs.statSync(f); if (st.isDirectory()) throw new Error('That is a folder. Use list.'); if (st.size > 1e8) throw new Error('That file is too large to read here.');
  const cut = (t) => (full ? t : t.length > MAX ? `${t.slice(0, MAX)}\n[Cut here. The file has ${t.length} characters.]` : t || '[Empty]');
  if (IMAGE.includes(e)) { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mohit-')), o = path.join(d, 'x.jpg'); try { await run('/usr/bin/sips', ['-s', 'format', 'jpeg', '-Z', '1400', f, '--out', o]); return { text: path.basename(f), images: [{ type: 'image', mimeType: 'image/jpeg', data: fs.readFileSync(o).toString('base64') }] }; } finally { fs.rmSync(d, { recursive: true, force: true }); } }
  if (OFFICE.includes(e)) return cut(office(e, unzip(fs.readFileSync(f))));
  if (RICH.includes(e)) return cut(String(await run('/usr/bin/textutil', ['-convert', 'txt', '-stdout', f])));
  if (e === 'pdf') return cut(String(await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', `ObjC.import('PDFKit'); function run(a){ const d = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(a[0])); if (d.isNil()) return ''; const n = Math.min(d.pageCount, 600), o = []; for (let i = 0; i < n; i++) { const s = d.pageAtIndex(i).string; if (!s.isNil() && ObjC.unwrap(s).trim()) o.push('Page ' + (i + 1) + '\\n' + ObjC.unwrap(s)); } return o.join('\\n'); }`, f])).trim() || '[No text in this PDF. It may be a scan: open it and look at the screen.]');
  const b = fs.readFileSync(f); if (binary(b)) throw new Error('I cannot read this type directly. Open it in its app instead.'); return cut(b.toString('utf8'));
}
export async function write(f, text, { run = exec, toPdf } = {}) {
  const e = ext(f); fs.mkdirSync(path.dirname(f), { recursive: true });
  if (e === 'xlsx') return fs.writeFileSync(f, newSheet(text));
  if (e === 'pdf') { if (!toPdf) throw new Error('PDFs can be made only in the Mac app.'); return fs.writeFileSync(f, await toPdf(page(text))); }
  if (e === 'docx' || RICH.includes(e)) { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mohit-')); try { fs.writeFileSync(path.join(d, 'x.html'), page(text)); await run('/usr/bin/textutil', ['-convert', e, '-inputencoding', 'UTF-8', '-output', f, path.join(d, 'x.html')]); } finally { fs.rmSync(d, { recursive: true, force: true }); } return; }
  if (['pptx', 'key', 'pages', 'numbers', 'xls', 'ppt', ...IMAGE].includes(e)) throw new Error(`I cannot create a .${e} file directly. Make it in its app instead.`);
  fs.writeFileSync(f, text);
}
// changes: [{ find, to }] for text, [{ cell: 'B4', to, sheet }] for Excel.
export async function edit(f, changes) {
  const e = ext(f), b = fs.readFileSync(f); let done = 0;
  if (OFFICE.includes(e)) {
    const files = unzip(b);
    for (const c of changes) {
      if (c.cell) { const all = sheets(files), s = c.sheet ? all.find((x) => x.name.toLowerCase() === String(c.sheet).toLowerCase()) : all[0], ref = String(c.cell).toUpperCase(); if (e !== 'xlsx' || !s || !/^[A-Z]{1,3}[1-9]\d{0,6}$/.test(ref)) throw new Error(`Cannot find cell ${c.cell}${c.sheet ? ` in ${c.sheet}` : ''}.`); const part = files.find((x) => x.name === s.file); part.data = Buffer.from(setCell(part.data.toString('utf8'), ref, c.to ?? '')); done++; continue; }
      if (!c.find) throw new Error('Say which text to find.'); let n = 0; for (const p of files.filter((x) => PARTS[e].test(x.name))) p.data = Buffer.from(p.data.toString('utf8').replace(PARA[e], (x) => { const [y, k] = swap(e, x, c.find, c.to ?? ''); n += k; return y; })); if (!n) throw new Error(`"${c.find.slice(0, 80)}" is not in the file.`); done += n;
    }
    if (e === 'xlsx') { // Excel works the formulas out again when it opens the file.
      const w = files.find((x) => x.name === 'xl/workbook.xml'); let t = w.data.toString('utf8'); t = /<calcPr/.test(t) ? t.replace(/<calcPr([^>]*?)\/>/, (_, a) => `<calcPr${a.replace(/ fullCalcOnLoad="\d"/, '')} fullCalcOnLoad="1"/>`) : t.replace('</sheets>', '</sheets><calcPr fullCalcOnLoad="1"/>'); w.data = Buffer.from(t);
      const i = files.findIndex((x) => x.name === 'xl/calcChain.xml'); if (i >= 0) { files.splice(i, 1); for (const x of files) if (/Content_Types|workbook\.xml\.rels/.test(x.name)) x.data = Buffer.from(x.data.toString('utf8').replace(/<(Override|Relationship) [^>]*calcChain[^>]*\/>/, '')); }
    }
    fs.writeFileSync(f, zip(files)); return done;
  }
  if (binary(b) || RICH.includes(e) || e === 'pdf') throw new Error('This type cannot be edited directly. Open it in its app, or write a new version.');
  let t = b.toString('utf8'); for (const c of changes) { if (!c.find) throw new Error('Say which text to find.'); const n = t.split(c.find).length - 1; if (!n) throw new Error(`"${c.find.slice(0, 80)}" is not in the file.`); t = t.split(c.find).join(c.to ?? ''); done += n; }
  fs.writeFileSync(f, t); return done;
}

// Learns the apps on this Mac: what each one is, what it opens, which commands it has,
// and short tips from earlier use. New apps are picked up on their own. Nothing leaves this Mac
// except the part about the app you are asking for, which goes along with your request.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { file, readJson, writeJson } from './config.mjs';

const exec = (cmd, args) => new Promise((ok, no) => execFile(cmd, args, { timeout: 10000, maxBuffer: 8e6 }, (e, out) => (e ? no(e) : ok(out))));
const cut = (t, n) => (t.length > n ? `${t.slice(0, n)}...` : t), un = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
const all = (x, re) => [...new Set([...x.matchAll(re)].map((m) => un(m[1]).trim()).filter(Boolean))];

export class Apps {
  constructor({ plist = (f) => exec('/usr/bin/plutil', ['-convert', 'xml1', '-o', '-', f]) } = {}) { this.plist = plist; this.busy = new Map(); }
  file(name) { return file('apps', `${name.replace(/[^\p{L}\p{N} ._-]/gu, '_').slice(0, 80)}.json`); }
  get(name) { return readJson(this.file(name), null); }
  save(card) { fs.mkdirSync(file('apps'), { recursive: true }); writeJson(this.file(card.name), card); return card; }

  // Reads the app's own description. Done again only when the app has been updated.
  async learn(name, where) {
    const f = path.join(where, 'Contents/Info.plist'); let at = 0; try { at = fs.statSync(f).mtimeMs; } catch { return this.get(name); }
    const old = this.get(name); if (old?.at === at) return old; if (this.busy.has(name)) return this.busy.get(name);
    const job = (async () => {
      const x = String(await this.plist(f).catch(() => '')), one = (k) => un(new RegExp(`<key>${k}</key>\\s*<string>([^<]*)</string>`).exec(x)?.[1] || ''), card = { name, at, id: one('CFBundleIdentifier'), version: one('CFBundleShortVersionString'), about: one('LSApplicationCategoryType').replace(/^public\.app-category\./, '').replace(/-/g, ' '), opens: [], commands: [], things: [], menus: old?.menusV === 2 ? old.menus : '', tips: old?.tips || [] };
      const types = /<key>CFBundleDocumentTypes<\/key>\s*<array>([^]*?)\n\t<\/array>/.exec(x)?.[1] || ''; card.opens = all(types.replace(/<key>CFBundleTypeIconFile<\/key>\s*<string>[^<]*<\/string>/g, ''), /<string>([a-z0-9]{2,5})<\/string>/g).slice(0, 25);
      // Apps that can be scripted list their commands in a file of their own.
      const dict = one('OSAScriptingDefinition'); if (dict) try { const d = fs.readFileSync(path.join(where, 'Contents/Resources', path.basename(dict)), 'utf8'); card.commands = all(d, /<command [^>]*?name="([^"]+)"/g).slice(0, 40); card.things = all(d, /<class [^>]*?name="([^"]+)"/g).slice(0, 40); } catch {}
      return this.save(card);
    })().finally(() => this.busy.delete(name)); this.busy.set(name, job); return job;
  }
  static short(text) {
    const out = []; let top = null, skip = false; for (const l of text.split('\n')) { let m; if ((m = /^📁 (.+)/.exec(l))) { skip = /^(Apple|History|Bookmarks|Tab|Window|Profiles|Recent.*|Verlauf|Lesezeichen|Fenster)$/i.test(m[1].trim()); if (!skip) out.push(top = [m[1].trim()]); } else if (!skip && top && (m = /^ {2}(•|📂) (.+)/.exec(l)) && !/^Services$/.test(m[2].trim())) top.push(m[2].replace(/ \[disabled\]$/, '').trim() + (m[1] === '📂' ? ' >' : '')); }
    return out.length ? out.map(([t, ...i]) => `${t}: ${i.join(', ')}`).join('\n') : text;
  }
  menus(name, text) { text = Apps.short(text || ''); const c = this.get(name) || { name, at: 0, opens: [], commands: [], things: [], tips: [] }; if (text && (c.menusAt !== c.at || c.menusV !== 2)) { c.menusV = 2; c.menus = cut(text, 4000); c.menusAt = c.at; this.save(c); } }
  tip(name, text) { const c = this.get(name) || { name, at: 0, opens: [], commands: [], things: [], tips: [] }, t = cut(String(text).replace(/\s+/g, ' ').trim(), 220); if (!t) return; c.tips = [...(c.tips || []).filter((x) => x !== t), t].slice(-12); this.save(c); }
  forget(name) { fs.rmSync(this.file(name), { force: true }); }
  // full adds the menus. The short form goes along with a request that names the app.
  text(name, full = false) {
    const c = this.get(name); if (!c) return ''; const l = [`${c.name}${c.version ? ` ${c.version}` : ''}${c.about ? `, ${c.about}` : ''}`];
    if (c.opens?.length) l.push(`Opens: ${c.opens.join(', ')}`); if (c.commands?.length) l.push(`AppleScript commands: ${cut(c.commands.join(', '), full ? 900 : 250)}`); if (c.things?.length && full) l.push(`AppleScript objects: ${cut(c.things.join(', '), 700)}`);
    if (c.tips?.length) l.push(`Tips from earlier use: ${c.tips.map((t) => `- ${t}`).join(' ')}`); if (full && c.menus) l.push(`Menus:\n${c.menus}`); return l.join('\n');
  }

  // Notices apps as they are added, updated or removed.
  watch(control) {
    let t; const scan = async () => { control.index = null; for (const [n, p] of control.installed()) { const known = this.get(n); await this.learn(n, p).catch(() => null); if (!known) await new Promise((ok) => setTimeout(ok, 30)); } };
    for (const d of control.roots) try { fs.watch(d, () => { clearTimeout(t); t = setTimeout(scan, 4000); }).unref?.(); } catch {} return scan();
  }
}

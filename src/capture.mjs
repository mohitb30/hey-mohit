// Pictures of the screen, with the tool that comes with macOS, and recordings, made by desktop/film.mjs.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TOOL = '/usr/sbin/screencapture', nap = (ms) => new Promise((ok) => setTimeout(ok, ms)), size = (f) => { try { return fs.statSync(f).size; } catch { return 0; } };
const stamp = () => { const d = new Date(), p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}.${p(d.getSeconds())}`; };
export class Capture {
  constructor({ dir = path.join(os.homedir(), 'Desktop'), run, film = null, changed = () => {} } = {}) { this.dir = dir; this.film = film; this.changed = changed; this.now = null; this.run = run || ((args, ms = 20000) => new Promise((ok, no) => execFile(TOOL, args, { timeout: ms }, (e, _o, err) => (e ? no(new Error(String(err || e.message).trim())) : ok())))); }
  get on() { return !!this.now; }
  // what: screen, window (box: where it is) or area (you draw a frame). copy: to the clipboard instead of a file.
  async shot({ what = 'screen', copy = false, box = null, to = '' } = {}) {
    const f = to || path.join(this.dir, `Screenshot ${stamp()}.png`), args = [...(what === 'area' ? ['-i'] : []), '-x', ...(what === 'window' && box ? ['-o', `-R${[box.x, box.y, box.width, box.height].map(Math.round).join(',')}`] : []), ...(copy ? ['-c'] : [f])];
    await this.run(args, what === 'area' ? 120000 : 20000); if (copy) return ''; for (let i = 0; i < 10 && !size(f); i++) await nap(100); if (!size(f)) throw new Error(what === 'area' ? 'No area was chosen.' : 'macOS did not make the picture. Check that Mohit is allowed under Screen Recording.'); return f;
  }
  // Records until stop(), or for the given minutes. sound: your microphone and what the Mac plays.
  async record({ minutes = 0, sound = false, dir = this.dir } = {}) {
    if (this.now) throw new Error('The screen is already being recorded.'); if (!this.film) throw new Error('This is not available here.'); const r = this.now = { began: Date.now() };
    try { Object.assign(r, await this.film.start(path.join(dir, `Screen recording ${stamp()}`), { sound })); } catch (e) { this.now = null; throw e; }
    r.timer = setTimeout(() => this.stop().then((f) => { this.last = f; this.onEnd?.(f); }, () => {}), Math.min(180, minutes || 180) * 60000); r.timer.unref?.(); this.changed(); return r;
  }
  async stop() {
    const r = this.now; if (!r) { const l = this.last; this.last = null; if (l && size(l)) return l; throw new Error('The screen is not being recorded.'); }
    clearTimeout(r.timer); try { const f = await this.film.stop(); if (!size(f)) throw new Error('The recording was not saved.'); return f; } finally { this.now = null; this.changed(); }
  }
}

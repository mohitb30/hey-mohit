// Records the screen as a video. The picture goes straight to the file, so a long recording needs no memory.
import { BrowserWindow, MessageChannelMain } from 'electron';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { letIn } from './share.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export class Film {
  constructor({ page, log = () => {}, source = null }) { Object.assign(this, { page, log, source }); }
  // to: the path without its ending. Gives back { file, sound }.
  async start(to, { sound = false } = {}) {
    letIn(this); const w = this.win = new BrowserWindow({ show: false, width: 300, height: 200, webPreferences: { preload: path.join(here, 'preload.cjs'), sandbox: true, backgroundThrottling: false } });
    try {
      await w.loadURL(this.page()); const { port1, port2 } = new MessageChannelMain(); w.webContents.postMessage('speech-port', null, [port2]); let out = null; const early = []; this.bytes = 0; this.ended = new Promise((ok) => { port1.on('message', ({ data }) => { if (data === 'end') return ok(); const b = Buffer.from(data); this.bytes += b.length; if (out) fs.writeSync(out, b); else early.push(b); }); w.on('closed', ok); }); port1.start();
      const r = await w.webContents.executeJavaScript(`window.begin(${JSON.stringify({ sound })})`, true); if (!r.ok) throw new Error(this.blind ? 'Mohit is not allowed under Screen Recording in System Settings.' : `The recording did not start: ${r.why}`);
      this.file = `${to}.${r.type}`; out = this.out = fs.openSync(this.file, 'w'); for (const b of early.splice(0)) fs.writeSync(out, b); w.webContents.on('render-process-gone', () => this.lost?.()); return { file: this.file, sound: r.sound };
    } catch (e) { this.close(); throw e; }
  }
  async stop() {
    const f = this.file, w = this.win; if (w && !w.isDestroyed()) await Promise.race([w.webContents.executeJavaScript('window.finish()').then(() => this.ended), new Promise((ok) => setTimeout(ok, 15000))]).catch(() => {}); this.close(); if (!this.bytes) { try { fs.rmSync(f, { force: true }); } catch {} throw new Error('The recording was empty.'); }
    // Rewrites the container so that every player can jump around in it. The picture stays as it is.
    if (process.platform === 'darwin' && f.endsWith('.mp4')) { const t = f.replace(/\.mp4$/, ' .mp4'); await new Promise((ok) => execFile('/usr/bin/avconvert', ['--preset', 'PresetPassthrough', '--source', f, '--output', t, '--replace'], { timeout: 120000 }, (e) => { try { if (!e && fs.statSync(t).size > this.bytes / 2) fs.renameSync(t, f); else { fs.rmSync(t, { force: true }); if (e) this.log('film', e.message.split('\n')[0]); } } catch {} ok(); })); }
    return f;
  }
  close() { const w = this.win; this.win = null; if (this.out) { try { fs.closeSync(this.out); } catch {} this.out = null; } if (w && !w.isDestroyed()) w.destroy(); }
}

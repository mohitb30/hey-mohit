// The ears for a meeting: a hidden page that hears the microphone and the call, and a process that writes it down.
import { BrowserWindow, MessageChannelMain, utilityProcess } from 'electron';
import { letIn } from './share.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), MODEL = 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8';
export class Ears {
  constructor({ page, models, libs, log = () => {}, source = null }) { Object.assign(this, { page, models, libs, log, source }); }
  get ready() { return fs.existsSync(path.join(this.models(), MODEL, 'tokens.txt')); }
  async start(onLine) {
    if (!this.ready) throw new Error('The part for meetings is missing. Open Start Mohit.command once, then try again.'); letIn(this);
    const p = this.proc = utilityProcess.fork(path.join(here, 'scribe.cjs'), [], { serviceName: 'Mohit meeting', stdio: 'pipe' }); p.on('message', (m) => { if (m.t === 'line') onLine(m.line); else if (m.t === 'error') this.log('meeting', m.text); else if (m.t === 'end') this.ended?.(); }); p.on('exit', () => { if (this.proc === p) this.proc = null; this.ended?.(); });
    p.postMessage({ t: 'load', models: this.models(), libs: this.libs() });
    const w = this.win = new BrowserWindow({ show: false, width: 300, height: 200, webPreferences: { preload: path.join(here, 'preload.cjs'), sandbox: true, backgroundThrottling: false } });
    try { await w.loadURL(this.page()); const { port1, port2 } = new MessageChannelMain(); p.postMessage({ t: 'port' }, [port1]); w.webContents.postMessage('speech-port', null, [port2]); const r = await w.webContents.executeJavaScript('window.begin()', true); if (!r.others) this.log('meeting', `only the microphone: ${this.blind ? 'Screen Recording is not allowed' : r.why}`); return r; } catch (e) { this.close(); throw new Error(/denied|allowed/i.test(e.message) ? 'The microphone is not allowed.' : e.message); }
  }
  async stop() { const { win: w, proc: p } = this; if (w && !w.isDestroyed()) await Promise.race([w.webContents.executeJavaScript('window.finish()').catch(() => {}), new Promise((ok) => setTimeout(ok, 1500))]); if (p) await new Promise((ok) => { const t = setTimeout(ok, 60000); this.ended = () => { clearTimeout(t); ok(); }; p.postMessage({ t: 'end' }); }); this.close(); }
  close() { const { win: w, proc: p } = this; this.win = this.proc = this.ended = null; if (w && !w.isDestroyed()) w.destroy(); p?.kill(); }
}

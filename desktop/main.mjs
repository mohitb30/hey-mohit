// The Mac app: menu bar icon, floating orb, shortcut and chat window.
import { app, BrowserWindow, ClipboardItem, clipboard, desktopCapturer, Menu, MessageChannelMain, Tray, globalShortcut, ipcMain, nativeImage, powerMonitor, powerSaveBlocker, screen, session, shell, systemPreferences, utilityProcess } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fileURLToPath } from 'node:url';
import { createServer } from '../src/server.mjs';
import { file, readJson, writeJson } from '../src/config.mjs';
import { Control } from '../src/control.mjs';
import { Hands } from './hands.mjs';
import { check } from './check.mjs';
import { fetchQuick, fetchVoiceId, quickAt, readWav } from './voices.mjs';
import { execFile, spawn } from 'node:child_process';
import { Repair } from '../src/repair.mjs';
import { Shelf } from '../src/shelf.mjs';
import { Quiet } from './quiet.mjs';
import { Ears } from './meeting.mjs';
import { Film } from './film.mjs';
import { owns } from './share.mjs';
import { Meetings, inCall, reallyInCall } from '../src/meeting.mjs';
import { Capture } from '../src/capture.mjs';
import os from 'node:os';
import * as docs from '../src/docs.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), mac = process.platform === 'darwin';
const SHORTCUT = 'Control+Alt+Space', DICTATE = 'Control+Alt+D', TEST = !!process.env.JUGAAD_TEST;
let card = false, web, url, orb, chat, tray, speech, listening = true, quitting = false, status = 'Starting up';
app.setName('Mohit');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
const log = (...a) => { try { fs.appendFileSync(file('app.log'), `${new Date().toISOString()} ${a.join(' ')}\n`); } catch {} if (TEST) console.log(...a); };
process.on('uncaughtException', (e) => log('error', e.stack)); process.on('unhandledRejection', (e) => log('error', e?.stack || e));

if (!app.requestSingleInstanceLock()) app.quit(); else {
  app.on('second-instance', () => openChat());
  app.on('activate', () => openChat());
  app.on('window-all-closed', () => {});
  app.on('before-quit', () => { quitting = true; log('closed'); speech?.kill(); hands.stop(); shelf.stop(); quiet.stop(); meetings.ears.close(); capture.film.close(); web?.stop(); });
  app.whenReady().then(begin).catch((e) => log('error', e.stack));
}

// Control of the Mac
const PANES = { accessibility: 'Privacy_Accessibility', screen: 'Privacy_ScreenCapture', microphone: 'Privacy_Microphone', automation: 'Privacy_Automation', files: 'Privacy_FilesAndFolders' };
const access = () => !mac || systemPreferences.isTrustedAccessibilityClient(false), canSee = () => !mac || systemPreferences.getMediaAccessStatus('screen') === 'granted';
async function need(what) {
  if (!mac || !PANES[what]) return; if (what === 'accessibility') systemPreferences.isTrustedAccessibilityClient(true);
  // Asking for a picture of the screen puts Mohit on the list in System Settings.
  if (what === 'screen') await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1, height: 1 } }).catch(() => {});
  shell.openExternal(`x-apple.systempreferences:com.apple.preference.security?${PANES[what]}`);
}
async function toPdf(html) {
  const w = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false, partition: 'pdf' } });
  w.webContents.session.webRequest.onBeforeRequest((d, done) => done({ cancel: !/^(data|file|devtools):/.test(d.url) || (d.url.startsWith('file:') && d.resourceType !== 'mainFrame') })); // Nothing is loaded from the internet.
  const f = path.join(app.getPath('temp'), `mohit-${Date.now()}.html`); fs.writeFileSync(f, html);
  try { await w.loadFile(f); return await w.webContents.printToPDF({ printBackground: true, pageSize: 'A4' }); } finally { fs.rmSync(f, { force: true }); w.destroy(); }
}
const hands = new Hands({ bin: process.env.JUGAAD_HANDS || file('runtime/node_modules/@steipete/peekaboo/peekaboo'), log });
const control = new Control({ hands, trash: (f) => shell.trashItem(f), need, ...(process.env.JUGAAD_PLATFORM ? { platform: process.env.JUGAAD_PLATFORM } : {}) });
const quiet = control.quiet = new Quiet({ log });
control.toPdf = toPdf; const shelf = control.shelf = new Shelf(() => web?.brain.config.library || {}, { log });
// A folder macOS has not opened for Mohit yet.
shelf.onFolder = (d, s) => { log('folder', `${d} ${s}`); if (s === 'open') return; web?.brain.broadcast({ type: 'alert', text: s === 'asking' ? `macOS is asking whether I may read your ${d} folder. Please press Allow, so I can find your files.` : `I may not read your ${d} folder. You can turn it on in System Settings, Privacy and Security, Files and Folders.` }); };
// So the log shows what was allowed, and when that changed.
let allowed = ''; const noteAccess = () => { if (!mac) return; const s = `microphone ${systemPreferences.getMediaAccessStatus('microphone')}, apps ${access() ? 'granted' : 'missing'}, screen ${canSee() ? 'granted' : 'missing'}`; if (s !== allowed) { allowed = s; log('allowed', s); } };
// Screen recordings and meeting notes
const capture = control.capture = new Capture({ changed: () => { awake(pace.tasks > 0 || meetings.on || capture.on); drawTray(); }, film: new Film({ page: () => `${new URL(url).origin}/film.html`, log }) }); capture.onEnd = (f) => web?.brain.broadcast({ type: 'alert', text: `The screen recording is ready: ${path.basename(f)}, on your desktop.` });
const ears = new Ears({ page: () => `${new URL(url).origin}/meeting.html`, models: () => process.env.JUGAAD_MODELS || file('models'), libs: () => process.env.JUGAAD_LIBS || file('runtime/node_modules'), log, source: process.env.JUGAAD_SOUND ? () => ({ video: orb.webContents.mainFrame, audio: chat.webContents.mainFrame }) : null });
const callNow = async () => { if (!(await inCall((c, a) => control.exec(c, a)))) return null; let title = ''; try { const b = (await control.running()).apps.map((x) => x.name).find((x) => x === 'Google Chrome' || x === 'Safari'); if (b) title = (await control.tabs(b)).find((t) => /meet\.google\.com\/[a-z]{3}-|teams\.(microsoft|live)\.com|zoom\.us\/(wc|j)\//.test(t.url))?.title || ''; } catch {} return { title: title.replace(/^\(\d+\)\s*/, '').replace(/^(Google )?Meet\s*[-–:]\s*/i, '').replace(/\s*[-–|]\s*(Google Meet|Microsoft Teams|Zoom)$/i, '').replace(/^([a-z]{3}-[a-z]{4}-[a-z]{3}|Google Meet|Meet|Microsoft Teams|Zoom)$/i, '').trim().slice(0, 80) }; };
const meetings = control.meetings = new Meetings({ ears, log, folder: path.join(os.homedir(), 'Documents', 'Meeting notes'), ai: (p) => web.brain.write(p), call: callNow, toDoc: (f, t) => docs.write(f, t, { toPdf }), changed: () => { hushed(); awake(pace.tasks > 0 || meetings.on || capture.on); drawTray(); }, tell: (what) => { if (what === 'begin') tell('silent', true); tell('run', what === 'begin' ? 'start the meeting notes' : 'stop the meeting notes'); } });
// In a call people may say your name, so "Hey Mohit" does not wake it then. The shortcut still works. Nothing is said aloud.
let calling = false, learningVoice = false; const hushed = () => { if ((calling || meetings.on) && learningVoice) { learningVoice = false; tell('training', false); speech?.postMessage({ t: 'learn', on: false }); toChat('note', 'Voice training paused during the call. Start it again afterwards.'); } tell('silent', calling || meetings.on); tell('config', { always: listening && !calling && !meetings.on }); };
async function lookForCall() { if (!web || web.brain.config.voice.pauseInCalls === false) { if (calling) { calling = false; hushed(); drawTray(); } return; } const where = await reallyInCall((c, a) => control.exec(c, a), (b) => control.tabs(b)), on = !!where; if (on !== calling) { calling = on; log(on ? `call started in ${where}, not listening` : 'call ended, listening again'); hushed(); drawTray(); } }
// The clipboard, with a way to put back what was on it.
const RAW = (f) => `electron application/osclipboard;format="${f}"`;
control.clip = {
  text: (t) => clipboard.writeText(t), read: () => clipboard.readText(), file: (f) => clipboard.write([new ClipboardItem({ [RAW('public.file-url')]: new Blob([pathToFileURL(f).href]) })]),
  save: async () => { const out = []; for (const x of await clipboard.read()) { const r = {}; for (const t of x.types) try { r[t] = await x.getType(t); } catch {} if (Object.keys(r).length) out.push(r); } return out; },
  restore: async (b) => { clipboard.clear(); if (b?.length) await clipboard.write(b.map((r) => new ClipboardItem(r))); },
};
// Escape stops the answer or the task. It is let through when Mohit presses it itself.
const selfCheck = async () => { pace.check = true; slow(); let r; const c = Object.assign(control.fork('check'), { urgent: true }); try { r = await check(c, { access, screen: canSee }); } finally { pace.check = false; slow(); } log('check', r.map((x) => `${x.ok ? 'ok' : 'FAILED'} ${x.name}${x.note ? ` (${x.note})` : ''}`).join(' | ')); return r; };
const self = new Repair({ hands, need, check: selfCheck, restart: () => { app.relaunch(); app.quit(); }, speech: () => { if (!status || !/speech/i.test(status)) return false; speech?.kill(); return true; } });
// Reading your files waits while you talk, while a task runs and during the test.
const pace = { talk: false, tasks: 0, check: false, say: false, last: 0, tight: false }; const slow = () => shelf.slow({ held: pace.talk || pace.tasks > 0 || pace.check || pace.tight, battery: powerMonitor.isOnBatteryPower(), idle: powerMonitor.getSystemIdleTime() > 90 });
// The Mac stays awake only while a task runs.
let block = null; const awake = (on) => { if (on && block === null) block = powerSaveBlocker.start('prevent-app-suspension'); else if (!on && block !== null) { powerSaveBlocker.stop(block); block = null; } };
let busy = false, holding = false; const escape = () => { const on = (busy || card) && !holding; if (on === globalShortcut.isRegistered('Escape')) return; if (on) globalShortcut.register('Escape', () => tell('stop')); else globalShortcut.unregister('Escape'); };
let orbMouse = false;
const passMouse = () => { if (orb && !orb.isDestroyed()) orb.setIgnoreMouseEvents(holding || !orbMouse, { forward: true }); };
control.hold = (v) => { holding = v; escape(); passMouse(); };


async function begin() {
  if (mac) app.dock?.hide();
  // Without this macOS slows down an app with no open window, which looks like hanging. The Mac itself may still sleep.
  if (mac) try { systemPreferences.setUserDefault('NSAppSleepDisabled', 'boolean', true); } catch (e) { log('app nap', e.message); }
  noteAccess(); setInterval(() => { slow(); noteAccess(); }, 15000).unref(); powerMonitor.on('on-ac', slow); powerMonitor.on('on-battery', slow); powerMonitor.on('resume', () => setTimeout(() => tell('ears', 'the Mac woke up'), 3000));
  log('mac', `${os.cpus()[0]?.model || ''}, ${os.cpus().length} cores, ${Math.round(os.totalmem() / 1e9)} GB`); setInterval(() => { const m = app.getAppMetrics().map((x) => [x.name || x.type, Math.round(x.cpu.percentCPUUsage), Math.round(x.memory.workingSetSize / 1024)]).filter(([, c]) => c > 15); if (m.length) log('load', m.map(([n, c, k]) => `${n} ${c}% ${k} MB`).join(', ')); }, 300000).unref();
  const options = { brainOptions: { control, self }, onCheck: async () => ({ results: await selfCheck() }), onConfig: (c) => applyConfig(c), onQuit: () => app.quit() };
  web = createServer(options);
  try { ({ url } = await web.start()); } catch (e) { if (e.code !== 'EADDRINUSE') throw e; web.brain.shutdown(); web = createServer({ ...options, port: 0 }); ({ url } = await web.start()); }
  const origin = new URL(url).origin; sayVoice();
  // When the Mac runs short of memory, nothing is kept open ahead of time and reading your files waits.
  if (mac) { const look = () => execFile('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_vm_pressure_level'], (e, out) => { if (e) return; const t = Number(out) >= 2; if (t !== pace.tight) { pace.tight = t; log('memory', t ? 'short, saving where I can' : 'fine again'); } web.brain.tight = web.brain.claude.tight = t; slow(); }); look(); setInterval(look, 30000).unref(); }
  // Only our own page may use the microphone, and no page may open other sites in the app.
  session.defaultSession.setPermissionRequestHandler((wc, what, done, d) => done((what === 'media' || (what === 'display-capture' && owns(wc))) && new URL(d.requestingUrl || wc.getURL()).origin === origin));
  session.defaultSession.setPermissionCheckHandler((wc, what, from) => (what === 'media' || (what === 'display-capture' && owns(wc))) && from.replace(/\/$/, '') === origin);
  app.on('web-contents-created', (_e, wc) => {
    if (quiet.owns(wc)) return; // Mohit's hidden browser has its own rules, in quiet.mjs.
    wc.on('will-navigate', (e, to) => { if (new URL(to).origin !== origin) { e.preventDefault(); if (/^https?:/.test(to)) shell.openExternal(to); } });
    wc.setWindowOpenHandler(({ url: to }) => { if (/^https?:/.test(to)) shell.openExternal(to); return { action: 'deny' }; });
  });
  listening = web.brain.config.voice.always;
  makeTray(); globalShortcut.register(SHORTCUT, () => tell('talk')); globalShortcut.register(DICTATE, () => tell('dictate'));
  if (mac && !TEST) { const ok = await systemPreferences.askForMediaAccess('microphone'); if (!ok) { status = 'Microphone is blocked'; drawTray(); openChat(); } }
  startSpeech(); setTimeout(() => getQuick(), TEST ? 1000 : 20000).unref(); if (!TEST || process.env.JUGAAD_TRAIN) setTimeout(() => offerTraining(), TEST ? 6000 : 25000).unref(); makeOrb(); if (mac || TEST) shelf.keep(); self.log = log; self.watch((text) => { web.brain.broadcast({ type: 'alert', text }); drawTray(); }, () => !busy && !pace.talk && !pace.say && Date.now() - pace.last > 20000 && !pace.tasks && !pace.check && !meetings.on && !capture.on && !chat?.isFocused?.()); if (mac) setTimeout(() => control.apps.watch(control).catch((e) => log('apps', e.message)), 15000);
  if (mac) setInterval(() => lookForCall().catch(() => {}), 10000).unref(); if (meetings.left().length) setTimeout(() => web.brain.broadcast({ type: 'alert', text: 'Mohit was closed during a meeting, but I still have the transcript. Say "finish the interrupted meeting notes".' }), 20000).unref();
  web.brain.refreshAll(0).then(() => { const c = web.brain.snaps.claude; if (c) log('claude', `${c.state}, signed in as ${c.email || 'unknown'}${c.org ? `, ${c.org}` : ''}`); }).catch(() => {});
  // The chat window shows which permissions are still missing.
  if (mac && !(access() && canSee()) && web.brain.config.control !== 'off') openChat();
  else if (!readJson(file('welcomed.json'), null)) openChat(); writeJson(file('welcomed.json'), true);
}

// Speech engine
// The backup voice is a woman's or a man's too, like the one you chose.
let sayNames = null; function sayVoice() { if (!sayNames) { sayNames = []; if (mac) execFile('/usr/bin/say', ['-v', '?'], { timeout: 8000 }, (e, out) => { if (!e) sayNames = String(out).split('\n').filter((l) => /\ben_(US|GB)\b/.test(l)).map((l) => l.split(/\s{2,}|\s+en_/)[0].trim()); }); }
  const v = (['michael', 'fenrir', 'puck'].includes(web.brain.config.voice.speaker) ? ['Alex', 'Evan', 'Nathan', 'Tom', 'Daniel', 'Reed (English (US))'] : ['Ava', 'Allison', 'Samantha', 'Susan', 'Kate', 'Flo (English (US))']).find((n) => sayNames.includes(n)); return v ? ['-v', v] : []; }
function speechState() { const c = web.brain.config.voice; return { wake: c.wake, onlyMe: c.onlyMe, me: voiceProfile(), own: readJson(file('wake-own.json'), []), line: readJson(file('wake-line.json'), 0), speaker: c.speaker, speed: c.speed, quick: c.fast === false ? '' : quickAt(modelsAt()) }; }
// Your voice profile. One from before the new training is not used any more.
function voiceProfile() { const m = readJson(file('voice-id.json'), null); return m?.v === 2 ? m : null; }
// Without a profile it offers the training, at most once a day, when nothing else is going on.
async function offerTraining() {
  try { if (await fetchVoiceId(modelsAt())) log('voice', 'the second voice ID model is here'); } catch (e) { log('voice', `voice ID model: ${e.message}`); }
  const t = setInterval(() => { if (voiceProfile()) return clearInterval(t); if (Date.now() - (readJson(file('voice-later.json'), 0) || 0) < 86400000 || calling || meetings.on || capture.on || busy || pace.talk || pace.tasks || pace.check || learningVoice || powerMonitor.getSystemIdleTime() > 60) return; writeJson(file('voice-later.json'), Date.now()); tell('train', true); }, 5000); t.unref();
}
const modelsAt = () => process.env.JUGAAD_MODELS || file('models');
// The quick voice comes on its own, once. Without a connection it tries again later.
async function getQuick(again = 0) {
  if (web.brain.config.voice.fast === false) return; if (quickAt(modelsAt())) return;
  try { log('voice', 'fetching the quick voice, 84 MB'); await fetchQuick(modelsAt()); log('voice', 'the quick voice is here');
    // The speech part starts again with it, when nobody is talking. That also frees the memory of the older voice.
    const t = setInterval(() => { if (busy || pace.talk || meetings.on) return; clearInterval(t); speech?.kill(); }, 3000); } catch (e) { log('voice', `quick voice: ${e.message}`); if (again < 12) setTimeout(() => getQuick(again + 1), Math.min(3600000, 60000 * 2 ** again)).unref(); }
}
// The five times you said the wake phrase, as sound files that stay on this Mac.
function saveClips(clips = []) { const d = file('wake-voice'); fs.mkdirSync(d, { recursive: true, mode: 0o700 }); clips.forEach((c, i) => { const b = Buffer.from(c.buffer, c.byteOffset, c.byteLength), h = Buffer.alloc(44); h.write('RIFF', 0); h.writeUInt32LE(36 + b.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(16000, 24); h.writeUInt32LE(32000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(b.length, 40); fs.writeFileSync(path.join(d, `${i + 1}.wav`), Buffer.concat([h, b]), { mode: 0o600 }); }); }
let plainWake = false, crashes = [], unstuck = 0;
function startSpeech() {
  speech = utilityProcess.fork(path.join(here, 'speech.cjs'), [], { serviceName: 'Mohit speech', stdio: 'pipe' });
  // Hearing and speaking come first on this Mac, also while other work runs.
  if (mac) speech.once('spawn', () => execFile('/usr/sbin/taskpolicy', ['-B', '-p', String(speech.pid)], () => {}));
  speech.stderr?.on('data', (d) => { const t = String(d).trim(); if (/error|fail/i.test(t)) log('speech', t.slice(0, 400)); });
  speech.postMessage({ t: 'load', models: process.env.JUGAAD_MODELS || file('models'), libs: process.env.JUGAAD_LIBS || file('runtime/node_modules'), state: { ...speechState(), plainWake } });
  speech.on('message', (m) => {
    if (m.t === 'ready') { status = m.part === 'voice' ? '' : 'Loading voice'; drawTray(); }
    if (m.t === 'error') { status = 'Speech did not start'; log('speech', m.text); drawTray(); tell('problem', 'Speech did not start. Run the installer again.'); }
    if (m.t === 'learn') {
      if (m.me) { learningVoice = false; writeJson(file('voice-id.json'), m.me); writeJson(file('wake-own.json'), m.own || []); if (m.line) writeJson(file('wake-line.json'), m.line); saveClips(m.clips); web.brain.setConfig({ voice: { onlyMe: true } }); applyConfig(web.brain.config); }
      if (m.me || m.failed) { learningVoice = false; tell('training', false); } log('voice training', m.me ? 'done' : m.failed ? `failed, ${m.failed}` : `step ${m.step}${m.again ? `, again: ${m.again}` : ''}`); const v = { step: m.step, total: m.total, again: m.again, heard: m.heard, failed: m.failed, wait: m.wait, done: !!m.me }; tell('learn', v); toChat('learn', v);
    }
    if (m.t === 'me') writeJson(file('voice-id.json'), m.me);
    if (m.t === 'missed') log('not the wake phrase', m.text, m.score === undefined ? '' : m.score.toFixed(2));
    if (m.t === 'pulse') log('heard', `${m.n} sounds, loudest ${m.loud.toFixed(3)}${m.best === undefined ? '' : `, closest to the wake phrase ${m.best.toFixed(2)}`}`);
    if (m.t === 'woke') log('woke', `${m.score.toFixed(2)}${m.voice === undefined ? '' : `, your voice ${m.voice.toFixed(2)}`}${m.as ? `, heard as ${m.as}` : ''}`); if (m.t === 'note') { log('speech', m.text); if (mac && /slow|no sound/.test(m.text)) execFile('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_vm_pressure_level', 'vm.swapusage'], (e, out) => { if (!e) log('memory', `pressure ${String(out).trim().replace(/\s+/g, ' ')}`); }); if (/^voice failed: no sound/.test(m.text) && Date.now() - unstuck > 600000) { unstuck = Date.now(); log('speech', 'restarting it, because the voice is stuck'); speech?.kill(); } }
    if (m.t === 'stranger') log('ignored another voice', `${m.score.toFixed(2)}${m.line ? `, needs ${m.line}` : ''}${m.secs ? `, ${m.secs.toFixed(1)} s` : ''}${m.what === 'call' ? ', wake phrase' : ''}`);
  });
  speech.on('exit', (code) => { if (quitting) return; log('speech stopped', code); crashes = [...crashes.filter((t) => Date.now() - t < 300000), Date.now()];
    // Only if it keeps crashing the older, weaker listener takes over, and only for a while.
    if (crashes.length >= 4 && !plainWake) { plainWake = true; log('speech', 'keeps stopping, using the older listener for 15 minutes'); setTimeout(() => { plainWake = false; crashes = []; log('speech', 'going back to the better listener'); speech?.kill(); }, 900000).unref(); } speech = null; status = 'Restarting speech'; drawTray(); setTimeout(() => { startSpeech(); connect(); }, 2000); });
}
function connect() { if (!orb || !speech) return; const { port1, port2 } = new MessageChannelMain(); speech.postMessage({ t: 'port' }, [port1]); orb.webContents.postMessage('speech-port', null, [port2]); tell('config', { ...web.brain.config.voice, own: readJson(file('wake-own.json'), []), words: web.brain.config.words, always: listening && !calling && !meetings.on }); tell('silent', calling || meetings.on); }
function applyConfig(c) { listening = c.voice.always; const st = speechState(); speech?.postMessage({ t: 'state', state: st }); speech?.postMessage({ t: 'voice', quick: st.quick }); tell('config', { ...c.voice, own: readJson(file('wake-own.json'), []), words: c.words, always: listening && !calling && !meetings.on }); drawTray(); }

// Orb: a see-through window above everything, including full-screen apps
function makeOrb() {
  orb = new BrowserWindow({ width: 640, height: 560, show: false, frame: false, transparent: true, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, hasShadow: false, focusable: false, acceptFirstMouse: true, ...(mac ? { type: 'panel' } : {}), backgroundColor: '#00000000', webPreferences: { preload: path.join(here, 'preload.cjs'), backgroundThrottling: false, sandbox: true } });
  orb.setAlwaysOnTop(true, 'screen-saver'); if (mac) orb.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  orb.setIgnoreMouseEvents(true, { forward: true });
  orb.webContents.on('did-finish-load', connect); orb.webContents.on('render-process-gone', () => { if (!quitting) setTimeout(() => orb.reload(), 1000); });
  if (TEST) orb.webContents.on('console-message', (e) => console.log('orb:', e.message));
  orb.loadURL(`${url}&to=orb`);
}
function place() { const { workArea: a } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()); const [w, h] = orb.getSize(); orb.setBounds({ x: Math.round(a.x + (a.width - w) / 2), y: a.y + a.height - h, width: w, height: h }); }
const tell = (name, value) => { if (orb && !orb.isDestroyed()) orb.webContents.send('app', name, value); };
const toChat = (name, value) => { if (chat && !chat.isDestroyed()) chat.webContents.send('app', name, value); };
ipcMain.on('orb', (e, name, value) => {
  if (new URL(e.senderFrame.url).origin !== new URL(url).origin) return;
  if (name === 'show') { if (!orb.isVisible()) { place(); orb.showInactive(); } }
  else if (name === 'hide') { orbMouse = false; passMouse(); orb.hide(); }
  else if (name === 'mouse') { if (orbMouse !== !!value) { orbMouse = !!value; passMouse(); } }
  else if (name === 'chat') openChat();
  else if (name === 'test-approval') tell('run', 'test approval');
  else if (name === 'tasks') { const n = Number(value) || 0; if ((n > 0) !== (pace.tasks > 0) || n !== pace.tasks) { pace.tasks = n; slow(); awake(n > 0 || meetings.on || capture.on); drawTray(); } }
  else if (name === 'talking') { pace.say = !!value; pace.last = Date.now(); } // An answer is waiting to be said, or being said.
  else if (name === 'dictating') { pace.talk = !!value; slow(); }
  else if (name === 'type') { const c = Object.assign(control.fork('dictation'), { urgent: true }); c.grab().then(async () => c.typeIn(String(value).slice(0, 20000), await c.front())).catch((e) => { log('dictation', e.message); if (/Accessibility/.test(e.message)) need('accessibility'); tell('problem', `That could not be typed: ${e.message}`); }).finally(() => c.drop()); }
  else if (name === 'talk') tell('talk'); else if (name === 'say') tell('say', String(value).slice(0, 4000)); else if (name === 'try') tell('try', value);
  else if (name === 'train') tell('train', false); // Opens the training card.
  else if (name === 'learn') { if (value && (calling || meetings.on)) { tell('problem', 'I cannot learn your voice during a call. Try it again afterwards.'); return; } learningVoice = !!value; tell('training', learningVoice); speech?.postMessage({ t: 'learn', on: !!value }); }
  else if (name === 'login') app.setLoginItemSettings({ openAtLogin: !!value });
  else if (name === 'need') need(value);
  else if (name === 'fastweb') control.fastWeb().then((t) => toChat('note', t), (e) => toChat('note', e.message));
  else if (name === 'mailsetup') { writeJson(file('mail.json'), { ...readJson(file('mail.json'), {}), try: true }); shell.openExternal('x-apple.systempreferences:com.apple.Internet-Accounts-Settings.extension'); }
  else if (name === 'restart') { app.relaunch(); app.quit(); }
  else if (name === 'info') toChat('info', { access: access(), screen: canSee(), login: app.getLoginItemSettings().openAtLogin, learned: !!voiceProfile() });
  else if (name === 'card') { card = !!value; if (card) orbMouse = true; else orbMouse = false; passMouse(); escape(); }
  else if (name === 'aloud') {
    const { id, text } = value || {}, f = path.join(os.tmpdir(), `mohit-say-${process.pid}-${Number(id) || 0}.wav`), back = (a = {}) => { fs.rmSync(f, { force: true }); tell('aloud', { id, ...a }); }; if (!mac || !text) return back();
    const p = spawn('/usr/bin/say', [...sayVoice(), '-o', f, '--file-format=WAVE', '--data-format=LEI16@22050', '-f', '-'], { stdio: ['pipe', 'ignore', 'ignore'] }); p.on('error', () => back()); p.stdin.on('error', () => {}); p.stdin.end(String(text).slice(0, 4000));
    p.on('exit', () => { try { back(readWav(fs.readFileSync(f))); } catch (e) { log('speech', `macOS voice: ${e.message}`); back(); } });
  }
  else if (name === 'took') log('speed', String(value).slice(0, 200));
  else if (name === 'ears') log('microphone', String(value).slice(0, 200));
  else if (name === 'mic') { status = value ? 'Microphone is blocked' : status === 'Microphone is blocked' ? '' : status; drawTray(); }
  else if (name === 'state') { busy = ['thinking', 'speaking'].includes(value?.v); pace.talk = !['asleep', 'off'].includes(value?.v); pace.last = Date.now(); slow(); escape(); if (TEST) console.log('STATE', JSON.stringify(value)); }
});

// Chat window
function openChat() {
  if (!web || !url) return;
  if (chat && !chat.isDestroyed()) { chat.show(); chat.focus(); return; }
  chat = new BrowserWindow({ width: 1120, height: 760, minWidth: 420, minHeight: 480, title: 'Mohit', backgroundColor: '#e9eaec', webPreferences: { preload: path.join(here, 'preload.cjs'), sandbox: true } });
  if (mac) app.dock?.show(); chat.on('closed', () => { chat = null; if (mac) app.dock?.hide(); });
  chat.loadURL(url);
}

// Menu bar
function makeTray() { const img = nativeImage.createFromPath(path.join(here, 'trayTemplate.png')); img.setTemplateImage(true); tray = new Tray(img); drawTray(); }
function drawTray() {
  if (!tray) return; const wake = web.brain.config.voice.wake, run = (t) => tell('run', t); if (mac) tray.setTitle([meetings.on ? `Notes ${meetings.minutes()} min` : '', capture.on ? 'Recording' : '', calling && !meetings.on ? 'Paused, call' : '', pace.tasks ? String(pace.tasks) : ''].filter(Boolean).join(' '));
  tray.setToolTip(status || (listening ? `Say "${wake}"` : 'Paused'));
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: status || (meetings.on ? `Taking meeting notes, ${meetings.minutes()} min` : calling ? 'Not listening during your call' : listening ? `Listening for "${wake}"` : 'Not listening'), enabled: false },
    { type: 'separator' },
    meetings.on ? { label: 'Stop and write the meeting notes', click: () => run('stop the meeting notes') } : { label: 'Take notes of this meeting', click: () => run('start the meeting notes') },
    ...(meetings.on ? [{ label: 'Stop without notes', click: () => run('cancel the meeting notes') }] : [{ label: 'Take notes of my next call', type: 'checkbox', checked: !!meetings.armed, click: (i) => (i.checked ? run('take notes of my next meeting') : meetings.disarm()) }]),
    capture.on ? { label: 'Stop the screen recording', click: () => run('stop recording') } : { label: 'Record the screen', click: () => run('record my screen') },
    { type: 'separator' },
    { label: 'Talk now', accelerator: SHORTCUT, registerAccelerator: false, click: () => tell('talk') },
    { label: 'Dictate into the app in front', accelerator: DICTATE, registerAccelerator: false, click: () => tell('dictate') },
    ...(pace.tasks ? [{ label: `Stop ${pace.tasks === 1 ? 'the running task' : `all ${pace.tasks} tasks`}`, click: () => web.brain.stopAll() }] : []),
    { label: `Listen for "${wake}"`, type: 'checkbox', checked: listening, click: (i) => { web.brain.setConfig({ voice: { always: i.checked } }); applyConfig(web.brain.config); } },
    { label: 'Open chat', click: openChat },
    { label: 'Voice training', click: () => tell('train', false) },
    { label: self.told && self.waiting() ? 'Install the update' : 'Check for updates', click: async () => { const t = await self.update(); log('update', t); web.brain.broadcast({ type: 'alert', text: t }); } },
    { label: 'Test and repair', click: () => { openChat(); toChat('run', 'fix yourself'); } },
    ...(mac && !access() ? [{ label: 'Allow Mohit to control apps', click: () => need('accessibility') }] : []), ...(mac && !canSee() ? [{ label: 'Allow Mohit to see apps', click: () => need('screen') }] : []),
    { type: 'separator' },
    { label: 'Start at login', type: 'checkbox', checked: app.getLoginItemSettings().openAtLogin, click: (i) => app.setLoginItemSettings({ openAtLogin: i.checked }) },
    ...(status === 'Microphone is blocked' ? [{ label: 'Open microphone settings', click: () => shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone') }] : []),
    { label: 'Quit', accelerator: 'Command+Q', click: () => app.quit() },
  ]));
}

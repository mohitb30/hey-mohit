import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { file, writeJson } from '../src/config.mjs';
// Tries each ability in a harmless way and says what works.
const PAGE = `<!doctype html><title>Mohit self test</title><body style="font:18px sans-serif;padding:60px"><p>Mohit is testing the browser. This closes by itself.</p>${'<div>'.repeat(45)}<p><button id=b style="font:inherit;padding:14px 30px">Press this button</button></p><p><input id=t aria-label="Test field" style="font:inherit;padding:10px;width:320px"></p><p>Area:<div contenteditable role=textbox aria-label="Test area" style="border:1px solid #999;padding:20px;width:320px"></div></p><p><label>Choose a test file <input id=f type=file></label></p>${'</div>'.repeat(45)}<script>const s=(k,v)=>fetch('/r',{method:'POST',body:JSON.stringify([k,v])});b.onclick=()=>s('click',1);t.oninput=()=>s('type',t.value);document.onpaste=(e)=>{const n=[...e.clipboardData.files].map(f=>f.name).join();s(n?'paste':'empty',n||[...e.clipboardData.types].join()||'nothing')};f.onchange=()=>s('file',f.files[0]?.name);onkeydown=(e)=>{if(e.metaKey&&e.key==='Enter')s('send',1)}</script>`;
// The same steps as a real email in Gmail, on a page of our own: click, type, add a file, send.
async function browserTest(control, b, test) {
  const got = {}, srv = http.createServer((q, r) => { if (q.method === 'POST') { let t = ''; q.on('data', (d) => { t += d; }); q.on('end', () => { try { const [k, v] = JSON.parse(t); got[k] = v; } catch {} r.end(); }); } else { r.setHeader('content-type', 'text/html'); r.end(PAGE); } }); await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  const until = async (k, v) => { for (let i = 0; i < 20; i++) { if (v ? got[k] === v : got[k]) return true; await nap(250); } throw new Error(`the page did not notice it${got[k] ? ` (got ${got[k]})` : ''}`); }, yes = { ask: async () => true }, go = (a) => control.call('act', { app: b, ...a }, yes), name = 'Mohit self test.txt', f = path.join(os.homedir(), 'Downloads', name), timed = (n, fn) => test(n, async () => { const t = Date.now(); await fn(); return `${((Date.now() - t) / 1000).toFixed(1)}s`; });
  try {
    fs.writeFileSync(f, 'test'); await control.newTab(b, `http://127.0.0.1:${srv.address().port}/`); await nap(2500);
    await timed(`${b}: see the page`, async () => { const { spots } = await control.look(b); if (!control.spot(spots, 'Press this button')) throw new Error(`the button was not in the list of ${spots.size} things`); });
    await timed(`${b}: click`, async () => { await go({ do: 'click', on: 'Press this button' }); await until('click'); }); await timed(`${b}: type`, async () => { await go({ do: 'type', on: 'Test field', text: 'hello 123' }); await until('type', 'hello 123'); });
    await test(`${b}: paste a file`, async () => { const tried = []; for (const how of [0, 1, 2]) { delete got.paste; delete got.empty; const way = ['app', 'AppleScript', 'JavaScript'][how]; try { await go({ do: 'click', on: 'Test area' }); await control.copyFile(f, how); await nap(300); await control.press('cmd+v', b); await until('paste', name); writeJson(file('paste.json'), { how }); return `${way} way works${tried.length ? `; ${tried.join('; ')}` : ''}`; } catch (e) { tried.push(`${way}: ${got.empty ? `page got ${got.empty}` : e.message}`); } } throw new Error(tried.join('; ')); });
    await timed(`${b}: press cmd+Return`, async () => { await control.press('cmd+Return', b); await until('send'); });
    await timed(`${b}: choose a file to upload`, async () => { await go({ do: 'click', on: 'Choose a test file' }); await nap(1500); await control.pickFile(f, b); await until('file', name); });
  } finally { fs.rmSync(f, { force: true }); if (got.file === undefined) await control.press('Escape', b).catch(() => {}); const rows = await control.tabs(b).catch(() => []), t = rows.filter((x) => /^Mohit self test/.test(x.title)); if (t.length) await control.call('tabs', { do: 'close', match: 'mohit self test', browser: b }, yes).catch(() => {}); srv.close(); }
}
const nap = (ms) => new Promise((ok) => setTimeout(ok, ms));
export async function check(control, { access, screen }) {
  const out = [], test = async (name, fn) => { try { const r = await fn(); out.push({ name, ok: r !== false, note: typeof r === 'string' ? r : '' }); } catch (e) { out.push({ name, ok: false, note: String(e.message).split('\n')[0].slice(0, 200) }); } };
  let open = [];
  await test('See which apps are open', async () => { open = (await control.running()).apps.map((a) => a.name); return `${open.length} open, ${control.installed().size} installed`; });
  await test('Learn an app', async () => { const [n, p] = [...control.installed()].find(([x]) => x === 'Notes') || [...control.installed()][0]; await control.apps.learn(n, p); return control.apps.text(n).replace(/\s+/g, ' ').slice(0, 160); });
  if (!open.includes('Calculator')) {
    await test('Open an app', async () => { await control.openApp('Calculator'); for (let i = 0; i < 20; i++) { await nap(400); if (await control.findRunning('Calculator')) return 'Calculator'; } return false; });
    if (access() && screen()) await test('See inside an app', async () => { await nap(800); const r = await control.call('see', { app: 'Calculator' }, {}); const n = control.spots.size; if (!n) throw new Error(`nothing recognized: ${r.text.replace(/\s+/g, ' ').slice(0, 150)}`); return `${n} things recognized`; });
    if (access()) await test('Type in an app', async () => { await control.call('act', { do: 'press', app: 'Calculator', keys: ['7'] }, {}); await nap(500); const { spots } = await control.look('Calculator'); if (![...spots.values()].some((x) => /^\W*7\W*$/.test(x.value || (x.can ? '' : x.said)))) return 'sent, but the display was not readable'; });
    if (access() && screen()) await test('Real mouse click', async () => { await control.focus('Calculator'); const { spots } = await control.look('Calculator'), s = control.spot(spots, '8') || control.spot(spots, 'eight'); if (!s) return 'skipped, no button found'; await control.point(s.x + s.w / 2, s.y + s.h / 2, 'Calculator'); });
    await test('Close an app', async () => { await control.tellApp('quit', 'Calculator'); for (let i = 0; i < 20; i++) { await nap(400); if (!(await control.findRunning('Calculator'))) return 'Calculator'; } return false; });
  }
  const b = ['Google Chrome', 'Safari'].find((x) => open.includes(x)); if (b) await test(`Read the tabs in ${b}`, async () => `${(await control.tabs(b).catch((e) => { throw new Error(/-1743|not authori[sz]ed/i.test(e.message) ? `not allowed. Turn on ${b} for Mohit under System Settings, Privacy & Security, Automation` : /timed? ?out|list\)?$|killed|SIGTERM/i.test(e.message) ? `no answer from ${b}. If macOS asks whether Mohit may control it, press Allow, then test again` : e.message); })).length} tabs`);
  if (b && access() && screen()) await browserTest(control, b, test).catch((e) => out.push({ name: `${b} test`, ok: false, note: e.message }));
  if (b) await test('Fast browsing', async () => { await control.pages.send(b, { has: ['x'] }).catch((e) => { throw new Error(control.pages.off ? 'switched off. Say "turn on fast browsing", or press the button in Settings' : e.message); }); });
  if (control.shelf?.on) await test('Search in your files', async () => { const s = await control.shelf.ask('status', {}, 30000), shut = Object.entries(s.shut || {}); if (shut.length) throw new Error(shut.map(([d, w]) => (w === 'asking' ? `macOS is asking whether Mohit may read ${d}: press Allow` : `not allowed to read ${d}: turn on Mohit under System Settings, Privacy & Security, Files and Folders`)).join('; ')); return `${s.files} files, ${s.passages} passages${s.left ? `, ${s.left} still to read` : ''}${s.meaning ? '' : ', by words only'}`; });
  if (control.capture && screen()) {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mohit-')), kb = (f) => `${Math.round(fs.statSync(f).size / 1000)} KB`; try {
      await test('Screenshot', async () => kb(await control.capture.shot({ to: path.join(d, 'a.png') })));
      await test('Screen recording', async () => { const r = await control.capture.record({ sound: true, dir: d }); await nap(3000); const f = await control.capture.stop(); return `${path.extname(f).slice(1)}, ${kb(f)}, sound: ${r.sound.join(' and ') || 'none'}`; });
    } finally { fs.rmSync(d, { recursive: true, force: true }); }
  }
  if (control.meetings?.ears && !control.meetings.on) await test('Meeting notes', async () => { if (!screen()) throw new Error('needs the Screen Recording permission first'); const e = control.meetings.ears, r = await e.start(() => {}); await nap(1200); await e.stop(); if (!r.others) throw new Error('hears your microphone, but not the sound of calls. Allow Mohit under Screen and System Audio Recording, then test again'); return 'hears you and the sound of calls'; });
  if (control.quiet) await test('Hidden browser', async () => { const r = await control.call('web', { url: 'https://example.com', read: true }, {}); if (!/example domain/i.test(r.text)) throw new Error(`the test page was not readable: ${r.text.slice(0, 120)}`); control.quiet.close(control.id); });
  await test('Screen helper', async () => `${(await control.hands.tools()).length} tools`);
  out.push({ name: 'Accessibility permission', ok: access(), note: access() ? '' : 'needed to click, type and manage windows' }, { name: 'Screen Recording permission', ok: screen(), note: screen() ? '' : 'needed to see what is in a window' });
  return out;
}

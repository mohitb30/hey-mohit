#!/usr/bin/env node
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import readline from 'node:readline/promises';

if (+process.versions.node.split('.')[0] < 20) { console.error(`Mohit needs Node.js 20 or newer. You have ${process.versions.node}. Get it from https://nodejs.org`); process.exit(1); }
const { createServer } = await import('../src/server.mjs');
const { Brain } = await import('../src/brain.mjs');
const { ensureHome, loadConfig, accessToken, HOME } = await import('../src/config.mjs');
const { headroom, label } = await import('../src/router.mjs');

const [cmd = 'start', ...rest] = process.argv.slice(2);
// A download as ZIP can lose the mark that makes the double-click starter work.
if (cmd === 'start') try { fs.chmodSync(new URL('../Start%20Mohit.command', import.meta.url), 0o755); } catch {}
const openUrl = (u) => { if (process.platform !== 'darwin' || rest.includes('--no-open')) return;
  // Chrome can recognise speech on this Mac, so it is tried first, in its own window.
  spawn('/usr/bin/open', ['-na', 'Google Chrome', '--args', `--app=${u}`], { stdio: 'ignore' }).on('exit', (code) => { if (code) spawn('/usr/bin/open', [u], { stdio: 'ignore' }); }); };
const bar = (used) => { const n = Math.round(Math.max(0, 100 - used) / 5); return '█'.repeat(n) + '░'.repeat(20 - n); };

async function start() {
  if (process.platform !== 'darwin' || rest.includes('--browser')) return browser();
  const app = await import('../desktop/install.mjs');
  let finished = false;
  process.on('exit', () => { if (!finished) { console.error('\nThe installer stopped early. Details are in install.log.\n'); app.note('stopped early'); } });
  try { await app.install(); app.open(); finished = true; app.note(`opened ${app.where()}`); console.log(`\nMohit is installed at ${app.where()} and running.\nLook for its icon in the menu bar, then say "${loadConfig().voice.wake}".\nNext time, open Mohit from Spotlight.\n\nTesting it now. Calculator and a test page in your browser will open and close. Please do not use the mouse for half a minute. If macOS asks, click Allow.`); await app.check().catch((e) => { app.note(`check: ${e.message}`); console.log(`  ${e.message}`); }); console.log('\nIf a permission is missing, use the buttons in the Mohit window. You can close this window.\n'); } catch (e) { finished = true; app.note(e.stack); console.error(`\nThe app was not installed.\n${e.message}\n`); process.exitCode = 1; }
}

// Without the app: the same assistant in a Chrome window.
async function browser() {
  const app = createServer();
  try {
    const { url } = await app.start();
    console.log(`\nMohit is running. Keep this window open.\n\n  ${url}\n\nPress Ctrl+C to stop.`);
    openUrl(url); app.brain.refreshAll().catch(() => {});
    const bye = () => { app.stop(); setTimeout(() => process.exit(0), 300); };
    process.on('SIGINT', bye); process.on('SIGTERM', bye);
  } catch (e) {
    if (e.code !== 'EADDRINUSE') throw e;
    const url = `http://127.0.0.1:${loadConfig().port}/?key=${accessToken()}`;
    const mine = await fetch(`http://127.0.0.1:${loadConfig().port}/api/state`, { headers: { authorization: `Bearer ${accessToken()}` } }).then((r) => r.ok, () => false);
    if (mine) { console.log('Mohit is already running.'); openUrl(url); setTimeout(() => process.exit(0), 1500); return; }
    console.error(`Port ${loadConfig().port} is used by another program. Change "port" in ${HOME}/config.json.`); process.exit(1);
  }
}

async function status() {
  ensureHome(); const b = new Brain(); await Promise.all([b.refreshAll(0), b.local.detect(true)]);
  for (const n of b.plans()) {
    const s = b.snaps[n]; const h = headroom(n, s, b.config, { now: Date.now() });
    console.log(`\n${label(n)}${s?.plan ? ` (${s.plan})` : ''}  ${h.ok ? `ready, pace ${h.pace.toFixed(2)}` : h.why}`);
    console.log(`  program: ${b[n].bin || 'not found'}`);
    for (const w of s?.windows || []) console.log(`  ${w.label.padEnd(14)} ${bar(w.used)} ${Math.round(100 - w.used)}% left${w.resetsAt ? `, resets ${new Date(w.resetsAt).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' })}` : ''}`);
    if (s?.paidExtra) console.log('  Paid extra usage is on for this account. Mohit stops before it.');
  }
  console.log(`\nLocal model  ${b.local.found ? `${b.local.found.model} in ${b.local.found.app}` : 'none running (optional)'}\n`);
  b.shutdown(); process.exit(0);
}

async function ask() {
  const text = rest.filter((a) => !a.startsWith('--')).join(' '); ensureHome();
  const b = new Brain(); const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  let bad = false;
  await b.ask({ text }, async (m) => {
    if (m.type === 'text') process.stdout.write(m.text);
    if (m.type === 'route') process.stderr.write(`[${m.provider}, ${m.tier}, ${m.model}]\n`);
    if (m.type === 'approval') b.approve(m.id, /^y/i.test(await rl.question(`\n${m.title}\n${m.detail}\nAllow? y/n `)));
    if (m.type === 'done' && m.turn.error) { bad = true; console.error(m.turn.error); }
  }).catch((e) => { bad = true; console.error(e.message); });
  console.log(); rl.close(); b.shutdown(); process.exit(bad ? 1 : 0);
}

const check = async () => { const app = await import('../desktop/install.mjs'); await app.check({ wait: 5000 }).catch((e) => { console.error(e.message); process.exitCode = 1; }); };
const uninstall = async () => { const app = await import('../desktop/install.mjs'); app.uninstall(); console.log('Removed the app, its speech parts and your voice ID. Chats and settings are still in ~/.jugaad.'); };
const help = () => console.log('start            install or update the Mac app, then open it\nstart --browser  use a Chrome window instead of the app\nask "question"   one answer in the terminal\nstatus           plan, limits and what is installed\ncheck            test what Mohit can do on this Mac\nuninstall        remove the app');
await ({ start, status, check, ask, uninstall, doctor: status }[cmd] || help)();

// Builds Mohit.app on this Mac: gets the speech models and the app runtime, then packs everything.
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { file, readJson, writeJson, accessToken, loadConfig, ensureHome } from '../src/config.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ELECTRON = '45.8.2', SHERPA = '1.13.8', PACKAGER = '18.4.4', HANDS = '4.11.1', ORT = '1.31.1', TOKENS = '0.3.0';
const FROM = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/';
// name, address, size in MB, checksum. A download that does not match is thrown away.
const MODELS = [
  ['silero_vad.onnx', 'asr-models/silero_vad.onnx', 1, '9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6', 'voice detector'],
  ['sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01', 'kws-models/sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01.tar.bz2', 17, 'f170013b4716e41b62b9bfd809687c207cef798ef9bc6534d524e17af9b6561a', 'wake phrase'],
  ['nemo_en_titanet_small.onnx', 'speaker-recongition-models/nemo_en_titanet_small.onnx', 40, 'ad4a1802485d8b34c722d2a9d04249662f2ece5d28a7a039063ca22f515a789e', 'voice ID'],
  ['kokoro-multi-lang-v1_0', 'tts-models/kokoro-multi-lang-v1_0.tar.bz2', 350, '554078e536e7f426be00f3bda601307dbc26b3baa3607af962abe61fe167c25c', 'American voices'],
  ...[['model_quantized.onnx', 'onnx/model_quantized.onnx', 118, 'f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193'], ['tokenizer.json', 'tokenizer.json', 17, '0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39'], ['tokenizer_config.json', 'tokenizer_config.json', 1, 'a1d6bc8734a6f635dc158508bef000f8e2e5a759c7d92f984b2c86e5ff53425b']].map(([n, f, mb, sum]) => [`e5-small/${n}`, `https://huggingface.co/Xenova/multilingual-e5-small/resolve/761b726dd34fb83930e26aab4e9ac3899aa1fa78/${f}`, mb, sum, 'search by meaning']),
  ['sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8', 'asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8.tar.bz2', 488, '45894326b0394a80b928be7f80dad937e94275acd0ebbd8de356c95f4d539f9d', 'meeting notes, German and English'],
  ['sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8', 'asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8.tar.bz2', 482, '32138e576b4f074155bb3c51f3a7c242c741948b5fce2c6e670cfbf43ccd4775', 'speech recognition'],
];
const mac = process.platform === 'darwin';
// Some terminals do not list the system programs in their search path. They are always here.
if (process.platform !== 'win32') process.env.PATH = [...new Set([...(process.env.PATH || '').split(':').filter(Boolean), path.dirname(process.execPath), '/usr/bin', '/bin', '/usr/sbin', '/sbin'])].join(':');
const TAR = fs.existsSync('/usr/bin/tar') ? '/usr/bin/tar' : 'tar';
// The normal Applications folder first, so it shows up in Finder. Without the right to write there, the one in your home folder.
const PLACES = [...(mac ? ['/Applications'] : []), path.join(os.homedir(), 'Applications')].map((d) => path.join(d, 'Mohit.app'));
export const where = () => PLACES.find((p) => fs.existsSync(p));
const run = (cmd, args, opt = {}) => { const r = spawnSync(cmd, args, { stdio: 'inherit', ...opt }); if (r.error || r.status !== 0) throw new Error(`${path.basename(cmd)} did not finish: ${r.error?.message || String(r.stderr || '').trim().slice(-600) || `code ${r.status ?? r.signal}`}`); };
// Steps are also written to install.log in this folder, to make problems easy to find.
const LOG = path.join(root, 'install.log');
export const note = (t) => { try { fs.appendFileSync(LOG, `${new Date().toISOString()} ${t}\n`); } catch {} };

async function download(name, from, mb, sum, what) {
  const dest = file('models', name); if (fs.existsSync(dest)) return; fs.mkdirSync(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.part`;
  // A complete download from an earlier try is used again.
  const sumOf = async (f) => { const h = crypto.createHash('sha256'); for await (const c of fs.createReadStream(f)) h.update(c); return h.digest('hex'); }, whole = fs.existsSync(tmp) && (await sumOf(tmp).catch(() => '')) === sum;
  for (let attempt = 1; !whole; attempt++) {
    try {
      const r = await fetch(from.startsWith('https:') ? from : FROM + from); if (!r.ok) throw new Error(`the server answered ${r.status}`);
      const total = +r.headers.get('content-length') || mb * 1e6, hash = crypto.createHash('sha256'), out = fs.createWriteStream(tmp); let got = 0, shown = -1;
      for await (const chunk of r.body) { hash.update(chunk); got += chunk.length; if (!out.write(chunk)) await new Promise((ok) => out.once('drain', ok)); const p = Math.floor((got / total) * 100); if (p !== shown) { shown = p; if (process.stdout.isTTY) process.stdout.write(`\r  ${what}: ${p}% of ${mb} MB   `); } }
      await new Promise((ok, no) => out.end((e) => (e ? no(e) : ok()))); if (process.stdout.isTTY) process.stdout.write('\n'); else console.log(`  ${what}: done`);
      if (hash.digest('hex') !== sum) throw new Error('the file arrived damaged'); break;
    } catch (e) { fs.rmSync(tmp, { force: true }); if (attempt === 3) throw new Error(`Could not download ${what}: ${e.message}. Check your connection and run this again. Finished parts are kept.`); console.log(`\n  ${what}: ${e.message}, trying again`); }
  }
  if (!from.endsWith('.bz2')) return fs.renameSync(tmp, dest);
  const box = fs.mkdtempSync(file('models', 'unpack-')); run(TAR, ['-xjf', tmp, '-C', box]); fs.renameSync(path.join(box, name), dest); fs.rmSync(box, { recursive: true, force: true }); fs.rmSync(tmp, { force: true });
}

const PARTS = ['src', 'web', 'desktop'];
// Only this changes the app itself. Everything else is copied to ~/.jugaad/code, which keeps your permissions.
function shellPrint() { const h = crypto.createHash('sha256').update([ELECTRON, PACKAGER, 'shell 1', JSON.stringify(USES)].join()); for (const f of ['shell.mjs', 'icon.icns']) h.update(fs.readFileSync(path.join(root, 'desktop', f))); return h.digest('hex'); }
function fingerprint() {
  const h = crypto.createHash('sha256').update([SHERPA, HANDS, ORT, TOKENS].join()); const walk = (d) => { for (const f of fs.readdirSync(d).sort()) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else if (f !== '.DS_Store') h.update(path.relative(root, p)).update(fs.readFileSync(p)); } };
  for (const p of PARTS) walk(path.join(root, p)); return h.digest('hex');
}

export function runtime({ platform = process.platform, arch = process.arch } = {}) {
  const rt = file('runtime'); fs.mkdirSync(rt, { recursive: true }); const darwin = platform === 'darwin';
  const want = { name: 'mohit-runtime', private: true, dependencies: { '@electron/packager': PACKAGER, 'sherpa-onnx-node': SHERPA, 'onnxruntime-node': ORT, '@huggingface/tokenizers': TOKENS, ...(darwin ? { '@steipete/peekaboo': HANDS } : {}) } };
  if (JSON.stringify(readJson(path.join(rt, 'package.json'), {}).dependencies) !== JSON.stringify(want.dependencies) || !fs.existsSync(path.join(rt, 'node_modules/@electron/packager')) || !fs.existsSync(path.join(rt, 'node_modules/sherpa-onnx-node')) || !fs.existsSync(path.join(rt, 'node_modules/onnxruntime-node')) || (darwin && !fs.existsSync(path.join(rt, 'node_modules/@steipete/peekaboo/peekaboo')))) {
    writeJson(path.join(rt, 'package.json'), want); const npm = path.join(path.dirname(process.execPath), 'npm');
    run(fs.existsSync(npm) ? npm : 'npm', ['install', '--no-audit', '--no-fund', '--loglevel=error', ...(platform !== process.platform ? [`--os=${platform}`, `--cpu=${arch}`, '--force'] : [])], { cwd: rt });
  }
  // Only the part for this Mac is needed; the rest is over 200 MB.
  const all = path.join(rt, 'node_modules/onnxruntime-node/bin'); for (const v of fs.existsSync(all) ? fs.readdirSync(all) : []) for (const p of fs.readdirSync(path.join(all, v))) if (p !== platform) fs.rmSync(path.join(all, v, p), { recursive: true, force: true }); else for (const c of fs.readdirSync(path.join(all, v, p))) if (c !== arch) fs.rmSync(path.join(all, v, p, c), { recursive: true, force: true });
  return rt;
}
// Puts the current code where the app starts it from.
export function putCode() {
  const code = file('code'), next = `${code}.new`, old = `${code}.old`; for (const d of [next, old]) fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(next, { recursive: true, mode: 0o700 });
  for (const p of [...PARTS, 'test']) fs.cpSync(path.join(root, p), path.join(next, p), { recursive: true }); fs.copyFileSync(path.join(root, 'package.json'), path.join(next, 'package.json'));
  if (fs.existsSync(code)) fs.renameSync(code, old); fs.renameSync(next, code); fs.rmSync(old, { recursive: true, force: true });
}

const uses = (what) => `Mohit needs this ${what}.`, files = uses('to work with your files when you ask');
const USES = { LSUIElement: true, NSMicrophoneUsageDescription: 'Mohit listens for its wake phrase and your questions. The sound is processed on this Mac.', NSAppleEventsUsageDescription: uses('to open, close and use your apps when you ask'), NSRemindersUsageDescription: uses('to add reminders when you ask'), NSDocumentsFolderUsageDescription: files, NSDesktopFolderUsageDescription: files, NSDownloadsFolderUsageDescription: files, NSRemovableVolumesUsageDescription: files, NSNetworkVolumesUsageDescription: files, NSAudioCaptureUsageDescription: 'When you ask for meeting notes, Mohit hears the sound of the call. It becomes text on this Mac and the sound is not saved.', NSCalendarsUsageDescription: uses('to look up your next meeting when you ask'), NSCalendarsFullAccessUsageDescription: uses('to look up your next meeting when you ask'), NSScreenCaptureUsageDescription: uses('to see the app it is using for you'), NSAccessibilityUsageDescription: uses('to click and type for you') };
export async function build({ platform = process.platform, arch = process.arch, out }) {
  const rt = runtime({ platform, arch });
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'mohit-')), app = path.join(stage, 'app'); fs.mkdirSync(app); fs.copyFileSync(path.join(root, 'desktop/shell.mjs'), path.join(app, 'shell.mjs'));
  const version = readJson(path.join(root, 'package.json'), {}).version;
  writeJson(path.join(app, 'package.json'), { name: 'mohit', productName: 'Mohit', version, type: 'module', main: 'shell.mjs' });
  const need = createRequire(path.join(rt, 'x.js'));
  // The packager's own unzip tool stops without a word on Node 26, so the system's is used.
  need(path.join(rt, 'node_modules/@electron/packager/dist/unzip.js')).extractElectronZip = async (zip, dir) => { note(`unpacking ${zip}`); fs.mkdirSync(dir, { recursive: true }); if (mac) run('/usr/bin/ditto', ['-xk', zip, dir], { stdio: 'pipe' }); else run('unzip', ['-qo', zip, '-d', dir], { stdio: 'pipe' }); };
  const { packager } = await import(pathToFileURL(need.resolve('@electron/packager')).href);
  const [made] = await packager({ dir: app, out: path.join(stage, 'out'), name: 'Mohit', platform, arch, electronVersion: ELECTRON, appBundleId: 'local.mohit.assistant', appVersion: version, icon: path.join(root, 'desktop/icon.icns'), asar: false, prune: false, overwrite: true, quiet: true,
    extendInfo: USES });
  const fresh = platform === 'darwin' ? path.join(made, 'Mohit.app') : made;
  if (!fs.existsSync(path.join(fresh, platform === 'darwin' ? 'Contents/MacOS/Mohit' : 'Mohit'))) throw new Error('The app could not be put together.');
  note('packed'); if (mac) console.log('  Signing it for this Mac');
  if (mac) { spawnSync('/usr/bin/xattr', ['-cr', fresh]); run('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', fresh], { stdio: 'pipe' }); run('/usr/bin/codesign', ['--verify', '--deep', fresh], { stdio: 'pipe' }); }
  let put; for (const [i, place] of [out].flat().entries()) { try { putInPlace(fresh, place); put = place; break; } catch (e) { note(`could not write ${place}: ${e.message}`); if (i === [out].flat().length - 1) throw e; } }
  fs.rmSync(stage, { recursive: true, force: true }); return put;
}
function putInPlace(fresh, out) {
  fs.mkdirSync(path.dirname(out), { recursive: true }); const old = `${out}.old`; fs.rmSync(old, { recursive: true, force: true }); if (fs.existsSync(out)) fs.renameSync(out, old);
  if (mac) run('/usr/bin/ditto', [fresh, out]); else fs.cpSync(fresh, out, { recursive: true, verbatimSymlinks: true });
  fs.rmSync(old, { recursive: true, force: true });
}

async function quitRunning() {
  const done = await fetch(`http://127.0.0.1:${loadConfig().port}/api/quit`, { method: 'POST', headers: { authorization: `Bearer ${accessToken()}`, 'content-type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(2000) }).then((r) => r.ok, () => false);
  if (done) await new Promise((ok) => setTimeout(ok, 1500));
  // A stuck app does not answer, so it is closed from outside.
  if (mac) { spawnSync('/usr/bin/pkill', ['-x', 'Mohit']); await new Promise((ok) => setTimeout(ok, 1000)); }
}

export async function install() {
  if (mac && +os.release().split('.')[0] < 23) throw new Error('The Mac app needs macOS 14 or newer. You can still run: node bin/jugaad.mjs start --browser');
  note(`start, node ${process.version}, macOS kernel ${os.release()}, ${process.arch}`);
  ensureHome(); fs.mkdirSync(file('models'), { recursive: true });
  const missing = MODELS.filter(([n]) => !fs.existsSync(file('models', n))), now = fingerprint(), was = readJson(file('installed.json'), {}), look = shellPrint(), rebuild = !where() || was.shell !== look, stale = rebuild || was.print !== now || !fs.existsSync(file('code/desktop/main.mjs'));
  for (const f of fs.readdirSync(file('models'))) if (f.startsWith('unpack-')) fs.rmSync(file('models', f), { recursive: true, force: true });
  if (missing.length) { const mb = missing.reduce((n, m) => n + m[2], 0); console.log(`\nDownloading the speech parts, about ${mb} MB. This happens once and is free.`); for (const m of missing) await download(...m); }
  note(`models ready, app ${rebuild ? 'needs building' : stale ? 'needs new code' : 'is current'}`);
  if (!stale) { if (!was.source) writeJson(file('installed.json'), { ...was, source: root }); return { rebuilt: false }; }
  console.log(rebuild ? '\nBuilding the Mac app. The first time also downloads about 200 MB.' : '\nUpdating.'); await quitRunning(); runtime(); putCode(); note('code in place');
  if (rebuild) {
    const put = await build({ out: PLACES }); for (const p of PLACES) if (p !== put) fs.rmSync(p, { recursive: true, force: true });
    // The app was built new, so macOS would keep old permissions that no longer count. Start clean.
    if (mac) { const r = spawnSync('/usr/bin/tccutil', ['reset', 'All', 'local.mohit.assistant'], { encoding: 'utf8' }); note(`permissions reset ${r.status}`); }
  }
  writeJson(file('installed.json'), { print: now, shell: look, source: root, at: new Date().toISOString() }); return { rebuilt: rebuild };
}
export function open() { run('/usr/bin/open', [where()], { stdio: 'pipe' }); }
export function uninstall() { for (const p of PLACES) fs.rmSync(p, { recursive: true, force: true }); for (const d of ['models', 'runtime', 'code', 'code.before', 'library.db', 'library.db-wal', 'library.db-shm', 'apps', 'errors.log', 'undo', 'undo.json', 'installed.json', 'voice-id.json']) fs.rmSync(file(d), { recursive: true, force: true }); }

// Asks the running app to test itself. The result also goes to install.log.
export async function check({ wait = 60000 } = {}) {
  const until = Date.now() + wait, go = (p, ms, body) => fetch(`http://127.0.0.1:${loadConfig().port}${p}`, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${accessToken()}`, 'content-type': 'application/json' }, ...(body ? { body } : {}), signal: AbortSignal.timeout(ms) });
  for (;;) { if (await go('/api/state', 2000).then((r) => r.ok, () => false)) break; if (Date.now() > until) throw new Error('Mohit is not running. Open it, then try again.'); await new Promise((ok) => setTimeout(ok, 700)); }
  const { results = [] } = await go('/api/check', 300000, '{}').then((r) => r.json()); for (const r of results) { const t = `${r.ok ? 'works ' : 'FAILED'}  ${r.name}${r.note ? ` (${r.note})` : ''}`; console.log(`  ${t}`); note(`check ${t}`); } return results;
}

// The quick voice. The app fetches it once by itself, checks it, and uses the older voice until it is there.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';

export const NAME = 'sherpa-onnx-supertonic-tts-int8-2026-03-06';
const FROM = `https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/${NAME}.tar.bz2`, SUM = '8c74359f63edd5045d47747f65331f0f6dbcbc91d7e898dd756d631295fe3259';
const PARTS = ['duration_predictor.int8.onnx', 'text_encoder.int8.onnx', 'vector_estimator.int8.onnx', 'vocoder.int8.onnx', 'tts.json', 'unicode_indexer.bin', 'voice.bin'];
export const quickAt = (models) => { const d = path.join(models, NAME); return PARTS.every((f) => fs.existsSync(path.join(d, f))) ? d : ''; };
// The second voice ID model, 27 MB. Together with the first it tells people apart clearly better.
const ID = { name: 'wespeaker_en_voxceleb_resnet34_LM.onnx', from: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/wespeaker_en_voxceleb_resnet34_LM.onnx', sum: 'ce2c5db3fb2c438f1d58de35577c951bc27ea0d41ef74968de4a480a1a59e39b' };
export async function fetchVoiceId(models, { from = ID.from, sum = ID.sum } = {}) {
  const to = path.join(models, ID.name); if (fs.existsSync(to)) return false; const r = await fetch(from, { signal: AbortSignal.timeout(900000) }); if (!r.ok) throw new Error(`the server answered ${r.status}`);
  const b = Buffer.from(await r.arrayBuffer()); if (crypto.createHash('sha256').update(b).digest('hex') !== sum) throw new Error('the download did not match its checksum'); const t = `${to}.${process.pid}`; fs.writeFileSync(t, b); fs.renameSync(t, to); return true;
}
export async function fetchQuick(models, { from = FROM, sum = SUM } = {}) {
  if (quickAt(models)) return quickAt(models); const box = fs.mkdtempSync(path.join(models, '.voice-')), file = path.join(box, 'voice.tar.bz2');
  try {
    const r = await fetch(from, { signal: AbortSignal.timeout(1800000) }); if (!r.ok) throw new Error(`the server answered ${r.status}`); const hash = crypto.createHash('sha256'), out = fs.openSync(file, 'w');
    try { for await (const c of r.body) { hash.update(c); fs.writeSync(out, c); } } finally { fs.closeSync(out); }
    if (hash.digest('hex') !== sum) throw new Error('the download did not match its checksum');
    // Started from the menu bar, the app may not know where tar is, so the full path is used.
    const tar = ['/usr/bin/tar', '/bin/tar'].find((f) => fs.existsSync(f)) || 'tar'; await new Promise((ok, no) => execFile(tar, ['-xjf', file, '-C', box], (e) => (e ? no(e) : ok())));
    const made = path.join(box, NAME), to = path.join(models, NAME); if (!PARTS.every((f) => fs.existsSync(path.join(made, f)))) throw new Error('a part is missing');
    fs.rmSync(to, { recursive: true, force: true }); fs.renameSync(made, to); return to;
  } finally { fs.rmSync(box, { recursive: true, force: true }); }
}
// The sound in a WAV file (16 bit, one channel), whatever other parts the file has.
export function readWav(b) { if (b.toString('latin1', 0, 4) !== 'RIFF') throw new Error('no sound'); let rate = 22050; for (let i = 12; i + 8 <= b.length;) { const id = b.toString('latin1', i, i + 4), n = b.readUInt32LE(i + 4); if (id === 'fmt ') rate = b.readUInt32LE(i + 12); if (id === 'data') { const len = Math.min(n, b.length - i - 8) >> 1, pcm = new Float32Array(len); for (let k = 0; k < len; k++) pcm[k] = b.readInt16LE(i + 8 + k * 2) / 32768; return { pcm, rate }; } i += 8 + n + (n % 2); } throw new Error('no sound'); }

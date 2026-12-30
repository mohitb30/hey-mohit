// One line per answer: which plan ran it and how many tokens it used.
import fs from 'node:fs';
import { file } from './config.mjs';

export function record(e) { fs.appendFileSync(file('ledger.jsonl'), JSON.stringify({ t: Date.now(), ...e }) + '\n', { mode: 0o600 }); }
export function read(since = 0) {
  try { return fs.readFileSync(file('ledger.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((e) => e && e.t >= since); } catch { return []; }
}
export function today(now = Date.now()) {
  const d = new Date(now); d.setHours(0, 0, 0, 0);
  const out = {}; for (const n of ['claude', 'codex', 'local', 'instant']) out[n] = { answers: 0, fresh: 0, cached: 0, output: 0 };
  for (const e of read(d.getTime())) { const o = out[e.provider]; if (!o) continue; o.answers++; o.fresh += (e.input || 0) + (e.cacheWrite || 0); o.cached += e.cacheRead || 0; o.output += e.output || 0; }
  return out;
}

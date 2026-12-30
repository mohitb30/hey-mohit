// Plain text notes in ~/.jugaad/memory.md. Only lines that match a question are sent.
import fs from 'node:fs';
import { file } from './config.mjs';

const P = () => file('memory.md');
const STOP = new Set('the a an is are was were my me i you your of to in on at for and or what where when who how do does did can could with this that it be have has about tell please'.split(' '));
const words = (s) => (s.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) || []).filter((w) => !STOP.has(w)).map((w) => (w.length > 4 ? w.replace(/(ing|ed|es|s)$/, '') : w));
const SECRET = /\b(?:\d[ -]?){13,19}\b|\b(sk-|nvapi-|ghp_|xox[bp]-)\S+|\b(password|passcode|pin|otp|cvv)\b\s*(is|:|=)/i;

export const list = () => { try { return fs.readFileSync(P(), 'utf8').split('\n').filter((l) => l.startsWith('- ')).map((l) => l.slice(2)); } catch { return []; } };
const save = (rows) => fs.writeFileSync(P(), rows.map((r) => `- ${r}`).join('\n') + (rows.length ? '\n' : ''), { mode: 0o600 });

export function add(text) {
  const t = text.trim().replace(/\s+/g, ' ').slice(0, 400);
  if (!t) return 'There was nothing to remember.';
  if (SECRET.test(t)) return 'That looks like a password, key or card number, so I did not save it.';
  const rows = list(); if (!rows.includes(t)) { rows.push(t); save(rows); }
  return `Saved: ${t}`;
}
export function remove(text) {
  const want = words(text); const rows = list();
  const keep = rows.filter((r) => !(want.length && want.every((w) => words(r).includes(w))));
  if (keep.length === rows.length) return 'I have no note that matches that.';
  save(keep); return `Forgot ${rows.length - keep.length} note${rows.length - keep.length > 1 ? 's' : ''}.`;
}
export function relevant(text, max = 5) {
  const want = new Set(words(text));
  return list().map((r) => [words(r).filter((w) => want.has(w)).length, r]).filter(([n]) => n).sort((a, b) => b[0] - a[0]).slice(0, max).map(([, r]) => r);
}

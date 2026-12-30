// Settings and small JSON files, all kept in ~/.jugaad
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

export const HOME = process.env.JUGAAD_HOME || path.join(os.homedir(), '.jugaad');
export const file = (...p) => path.join(HOME, ...p);

export const DEFAULTS = {
  version: 3,
  port: 4477,
  homeCity: 'Berlin',
  voiceLang: 'en-US',
  // wake: what you say to wake it. speaker: the app's voice. always: listen for the
  // wake phrase. fast: the quick voice; off is the older, slower one. onlyMe: answer only to the voice it learned.
  // name and online are for the browser version only.
  voice: { wake: 'Hey Mohit', speaker: 'heart', speed: 1.05, fast: true, always: true, pauseInCalls: true, onlyMe: false, name: '', online: false },
  // ask: checks with you before risky steps. off: cannot control the Mac.
  control: 'ask',
  // Your own address, for "email it to me". mail: auto, mail (the Mail app) or gmail (in the browser).
  myEmail: '',
  // Names and terms you use, separated by commas. "rack = RAG" corrects a word that is often misheard.
  words: 'RAG, ChatGPT, Codex, Gmail',
  mail: 'auto',
  // Search inside your own files. Folders are separated by commas.
  library: { on: true, folders: '~/Documents, ~/Desktop, ~/Downloads' },
  // Percent of every limit window that Jugaad never touches, so the plan is
  // still there when you open Claude or Codex yourself.
  reserve: { claude: 30, codex: 10 },
  // Even "use my reserve" stops here. Going past 100% can start paid extra usage.
  hardCap: 95,
  // Plans that report no limit windows may be billed per token. Off = never used.
  allowUnmeteredPlans: { claude: false, codex: false },
  enabled: { claude: false, codex: true, local: true },
  // Which plan goes first: claude, codex (ChatGPT) or balance (the one with more left). The other one is used when it runs out.
  prefer: 'codex',
  // Only this Claude account is used. Empty: whichever one the claude program is signed in with.
  claudeAccount: '',
  // fallback: only when the plans are tight. quick: all quick questions.
  localUse: 'fallback',
  localModel: '',
  // Leave codex models empty to pick them from the live model list.
  models: {
    claude: { quick: 'haiku', standard: 'sonnet', deep: 'opus' },
    codex: { quick: '', standard: '', deep: '' },
  },
  effort: { quick: 'low', standard: 'medium', deep: 'high' },
  // A chat session larger than this is restarted from a short recap.
  compactAtTokens: 40000,
  recapChars: 6000,
  bin: { claude: '', codex: '' },
};

export function readJson(p, fallback) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return fallback; }
}

export function writeJson(p, value) {
  fs.mkdirSync(path.dirname(p), { recursive: true, mode: 0o700 });
  const tmp = `${p}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, p);
}

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

// Only keys that exist in the defaults, with the same type, are kept.
export function merge(base, over) {
  const out = structuredClone(base);
  if (!isObj(over)) return out;
  for (const k of Object.keys(base)) {
    if (!(k in over)) continue;
    if (isObj(base[k])) out[k] = merge(base[k], over[k]);
    else if (typeof over[k] === typeof base[k]) out[k] = over[k];
  }
  return out;
}

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, Number.isFinite(n) ? n : lo));

export function sane(c) {
  c.reserve.claude = clamp(c.reserve.claude, 0, 90);
  c.reserve.codex = clamp(c.reserve.codex, 0, 90);
  c.hardCap = clamp(c.hardCap, 50, 98);
  c.compactAtTokens = clamp(c.compactAtTokens, 8000, 400000);
  c.recapChars = clamp(c.recapChars, 1000, 40000);
  c.voice.speed = clamp(c.voice.speed, 0.6, 1.6);
  c.voice.wake = c.voice.wake.replace(/[^\p{L}\p{M} ]/gu, '').trim().slice(0, 30) || 'Hey Mohit';
  c.words = c.words.slice(0, 2000);
  if (!['ask', 'off'].includes(c.control)) c.control = 'ask';
  if (!['auto', 'mail', 'gmail'].includes(c.mail)) c.mail = 'auto';
  if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(c.myEmail)) c.myEmail = '';
  if (!['fallback', 'quick'].includes(c.localUse)) c.localUse = 'fallback';
  c.claudeAccount = String(c.claudeAccount || '').trim().toLowerCase().slice(0, 120);
  if (!['claude', 'codex', 'balance'].includes(c.prefer)) c.prefer = 'balance';
  return c;
}

// Version 3 wakes to "Hey Mohit" and speaks American English.
export function upgrade(raw) {
  const v = raw.version || 1; if (v >= 3) return raw;
  const out = { ...raw, version: 3, voiceLang: 'en-US', voice: { ...raw.voice, wake: 'Hey Mohit' } };
  return out;
}
export const loadConfig = () => sane(merge(DEFAULTS, upgrade(readJson(file('config.json'), {}))));
export const saveConfig = (c) => writeJson(file('config.json'), c);

export function ensureHome() {
  fs.mkdirSync(HOME, { recursive: true, mode: 0o700 });
  fs.mkdirSync(file('chats'), { recursive: true, mode: 0o700 });
  fs.mkdirSync(file('workspace'), { recursive: true, mode: 0o700 });
  if (!fs.existsSync(file('config.json'))) saveConfig(DEFAULTS);
}

export function accessToken() {
  try { return fs.readFileSync(file('token'), 'utf8').trim(); } catch {}
  const t = crypto.randomBytes(24).toString('hex');
  fs.mkdirSync(HOME, { recursive: true, mode: 0o700 });
  fs.writeFileSync(file('token'), t, { mode: 0o600 });
  return t;
}

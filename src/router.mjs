// The balancer. Pure functions: no network, no clock except the `now` you pass.

const DEEP = [/\b(architect(ure)?|root cause|trade-?offs?|refactor|debug|prove|derive|optimi[sz]e|strategy|in depth|thorough|critique|edge cases?)\b/i, /\b(design|plan|analy[sz]e|compare|review|evaluate)\b/i, /```|\bstack trace\b|\bexception\b/i];
const QUICK = /^(what('s| is| are)|who|when|where|which|define|translate|spell|convert|how (many|much|old|far|tall|long)|is |are |does |do |can |hi\b|hello|hey|thanks|thank you|give me a synonym)/i;
const FOLLOW = /^(yes|no|ok(ay)?|sure|go on|go ahead|continue|do it|more|why|and |also |now |make it|shorter|longer|fix|again|try again|that)/i;
// Doing something on the Mac takes a model that plans well, even if the sentence is short.
const ACTION = /\b(open|close|click|type|fill|delete|move|rename|copy|send|reply|write|create|make|find|scroll|switch|add|play|download|upload|install|search|clean|organi[sz]e|empty|put|turn|save|export|press|select|go to|log in|sign in)\b/i;
export const TIERS = ['quick', 'standard', 'deep'];

export function classify(text, { mode = 'chat', previous = null, mac = false } = {}) {
  const t = text.trim();
  if (previous && t.length < 80 && FOLLOW.test(t)) return previous;
  let score = DEEP.reduce((n, r) => n + (r.test(t) ? 1 : 0), 0);
  if (t.length > 1500) score += 1;
  if (t.length > 6000) score += 1;
  if ((t.match(/\n\s*(\d+[.)]|[-*])\s/g) || []).length >= 4) score += 1;
  if (score >= 2) return 'deep';
  if (mode === 'task') return 'standard';
  if (mac && ACTION.test(t)) return 'standard';
  return score === 0 && t.length < 160 && (QUICK.test(t) || t.length < 40) ? 'quick' : 'standard';
}

// How healthy one limit window is.
//   1   = spending exactly fast enough to reach your reserve at the reset
//   > 1 = allowance will be left over, so spend it
//   < 1 = on course to run out early
export function windowPace(w, cap, now) {
  const used = w.resetsAt && w.resetsAt <= now ? 0 : w.used;
  const left = cap - used;
  if (left <= 0) return 0;
  const timeLeft = w.resetsAt && w.resetsAt > now ? Math.min(1, (w.resetsAt - now) / w.length) : 1;
  return Math.min(3, (left / cap) / Math.max(timeLeft, 0.05));
}

export function headroom(name, snap, cfg, { now, useReserve = false } = {}) {
  const no = (why, resetsAt = null) => ({ name, ok: false, pace: 0, why, resetsAt });
  if (!cfg.enabled[name]) return no('Turned off in settings.');
  if (!snap) return no('Not checked yet.');
  if (['missing', 'signed-out', 'api-key', 'wrong-account'].includes(snap.state)) return no(snap.note);
  if (snap.state === 'unmetered' && !cfg.allowUnmeteredPlans[name]) return no(snap.note);
  // Limits never seen: this could be a pay-per-use seat, so wait until they can be read.
  if (snap.state === 'unknown' && !snap.windows.length) return no(`${snap.note} Paused until the limits can be read. Try Refresh.`);
  const cap = useReserve ? cfg.hardCap : Math.min(cfg.hardCap, 100 - cfg.reserve[name]);
  const general = snap.windows.filter((w) => !w.model);
  let pace = 3, tight = null, blocked = null;
  for (const w of general) {
    const p = windowPace(w, cap, now);
    if (p === 0) { if (!blocked || (w.resetsAt || 0) > (blocked.resetsAt || 0)) blocked = w; }
    if (p < pace) { pace = p; tight = w; }
  }
  if (snap.state === 'limited') {
    const until = Math.max(0, ...general.filter((w) => w.used >= 99).map((w) => w.resetsAt || 0), snap.limitedUntil || 0);
    if (!until || until > now) return no(snap.note, until || null);
  }
  // The reserve can be opened only while the safety cap is not reached.
  if (blocked) { const more = !useReserve && general.every((w) => windowPace(w, cfg.hardCap, now) > 0); return { ...no(more ? 'Only your reserve is left.' : 'Used up.', blocked.resetsAt), more }; }
  if (!general.length) pace = 1; // An unmetered plan you allowed: neither prefer nor avoid.
  const full = snap.windows.filter((w) => w.model && windowPace(w, cap, now) === 0).map((w) => w.model);
  return { name, ok: true, pace, tight, fullModels: full, cap, why: '' };
}

const down = (tier) => TIERS[Math.max(0, TIERS.indexOf(tier) - 1)];

export function choose({ text, mode = 'chat', tier: forcedTier, provider: forced, previousTier, current, snaps, cfg, local, now, useReserve, mac }) {
  let tier = forcedTier && forcedTier !== 'auto' ? forcedTier : classify(text, { mode, previous: previousTier, mac });
  const wanted = tier, reasons = [];
  const names = ['claude', 'codex'].filter((n) => cfg.enabled[n]);
  const all = names.map((n) => headroom(n, snaps[n], cfg, { now, useReserve }));
  const localOk = mode === 'chat' && cfg.enabled.local && !!local;

  if (forced === 'local') return localOk ? { provider: 'local', tier, wanted, reason: 'You picked the local model.', options: all } : { provider: null, reason: mode === 'task' ? 'Folder tasks need your ChatGPT plan.' : 'No local model is running.', options: all };
  if (localOk && tier === 'quick' && cfg.localUse === 'quick' && !forced) return { provider: 'local', tier, wanted, reason: 'Quick question, answered free on this Mac.', options: all };

  let open = all.filter((h) => h.ok);
  if (forced && forced !== 'auto') open = open.filter((h) => h.name === forced);
  if (!open.length) {
    if (localOk && (!forced || forced === 'auto')) return { provider: 'local', tier, wanted, reason: 'Your plan is paused, so this ran free on this Mac.', options: all };
    const list = forced && forced !== 'auto' ? all.filter((h) => h.name === forced) : all;
    const next = list.map((h) => h.resetsAt).filter((t) => t > now).sort((a, b) => a - b)[0] || null;
    return { provider: null, tier, wanted, reason: list.map((h) => `${label(h.name)}: ${h.why}`).join(' ') || 'No plan is switched on. Check Settings.', resetsAt: next, canUseReserve: !useReserve && list.some((h) => h.more), options: all };
  }
  // Moving a chat to the other plan means re-reading a recap, so it has to be worth it.
  const score = (h) => h.pace * (current === h.name ? 1.3 : 1);
  open.sort((a, b) => score(b) - score(a));
  // You can name the plan that goes first. The other one takes over when it is used up.
  const first = cfg.prefer && cfg.prefer !== 'balance' && open.find((h) => h.name === cfg.prefer); if (first) open = [first, ...open.filter((h) => h !== first)];
  const best = open[0];
  if (forced && forced !== 'auto') reasons.push(`You picked ${label(best.name)}.`);
  else if (names.length === 1) reasons.push({ quick: 'Short question, so a small model.', standard: 'Everyday question, so the standard model.', deep: 'Hard question, so the strongest model.' }[tier]);
  else if (open.length === 1) reasons.push(`${label(best.name)} is the only plan open right now.`);
  else if (first) reasons.push(`${label(best.name)} goes first in your settings.`);
  else if (current === best.name && best.pace < open[1].pace) reasons.push(`Stayed on ${label(best.name)} to avoid re-reading this chat.`);
  else reasons.push(`${label(best.name)} has more room for the time left.`);

  if (!forcedTier || forcedTier === 'auto') {
    if (best.pace < 0.6 && tier === 'deep') { tier = down(tier); reasons.push('Used a lighter model because the plan is running ahead of pace.'); }
    if (best.pace < 0.35 && tier === 'standard') { tier = down(tier); reasons.push('Used the smallest model to stretch what is left.'); }
    if (best.pace < 0.6 && tier === 'quick' && localOk && (!forced || forced === 'auto')) return { provider: 'local', tier, wanted, reason: 'Your plan is tight, so this quick one ran free on this Mac.', options: all };
  }
  return { provider: best.name, tier, wanted, reason: reasons.join(' '), pace: best.pace, fullModels: best.fullModels, options: all };
}

// Skip a model whose own weekly limit is used up.
export function openModel(models, tier, full = []) {
  const order = [tier, ...TIERS.slice(0, TIERS.indexOf(tier)).reverse(), ...TIERS.slice(TIERS.indexOf(tier) + 1)];
  return models[order.find((t) => models[t] && !full.some((f) => models[t].includes(f)))] || null;
}

export function recap(turns, maxChars) {
  const picked = []; let room = maxChars;
  for (let i = turns.length - 1; i >= 0; i--) {
    const t = turns[i]; if (!t.text) continue;
    const each = Math.max(400, Math.floor(maxChars / 5));
    const body = t.text.length > each ? `${t.text.slice(0, each * 0.6)} […] ${t.text.slice(-each * 0.4)}` : t.text;
    if (body.length > room) break;
    room -= body.length; picked.unshift(`${t.role === 'user' ? 'User' : 'Assistant'}: ${body}`);
  }
  const missing = turns.filter((t) => t.text).length - picked.length;
  return picked.length ? `Earlier in this conversation${missing > 0 ? ` (${missing} older messages left out)` : ''}:\n\n${picked.join('\n\n')}` : '';
}

// "ChatGPT is back at 9:17 PM, Claude tomorrow at 2:00 PM."
export function backAt(options, now = Date.now()) {
  const day = (t) => new Date(t).toDateString(), l = options.filter((h) => !h.ok && h.resetsAt > now).sort((a, b) => a.resetsAt - b.resetsAt).map((h, i) => { const d = new Date(h.resetsAt), at = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(/\s/g, ' '); return `${label(h.name)}${i ? '' : ' is back'} ${day(d) === day(now) ? '' : day(d) === day(now + 864e5) ? 'tomorrow ' : `${d.toLocaleDateString('en-US', { weekday: 'long' })} `}at ${at}`; });
  return l.length ? `${l.join(', ')}.` : '';
}

export const LABEL = { claude: 'Claude', codex: 'ChatGPT', local: 'This Mac' };
export const label = (n) => LABEL[n] || n;

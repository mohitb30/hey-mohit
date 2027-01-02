// The voice agent: wake word, listening, turn taking and speaking.
// It has no page code, so the same file runs in the browser and in the tests.

// ---- Words ----
const plain = (s) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f\u093c]/g, '').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
// Speech engines spell unusual names many ways: Moheet, Mo hit, Moheed, more it.
// Names are compared by sound: similar vowels and endings count as the same.
const HINDI = { jugaad: 'जुगाड', mohit: 'मोहित' };
const sound = (w) => w.replace(/ee|ea|ie|y$/g, 'i').replace(/oo|ou/g, 'u').replace(/aa/g, 'a').replace(/ck|c|q/g, 'k').replace(/th|dh|d/g, 't').replace(/z/g, 's').replace(/(.)\1+/g, '$1');
// Vowels and a soft "h" are often misheard, so they cost less than consonants.
const VOWEL = /[aeiou]/, drop = (c) => (c === 'h' ? 0.5 : 1), swap = (a, b) => (a === b ? 0 : VOWEL.test(a) && VOWEL.test(b) ? 0.5 : 1.5);
function distance(a, b) {
  let row = [0]; for (const c of b) row.push(row.at(-1) + drop(c));
  for (let i = 1; i <= a.length; i++) { const next = [row[0] + drop(a[i - 1])]; for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + drop(a[i - 1]), next[j - 1] + drop(b[j - 1]), row[j - 1] + swap(a[i - 1], b[j - 1])); row = next; }
  return row[b.length];
}
// How far a few written words are from "Hey Mohit". 0 is exact, up to 2 is close, over 3 is something else.
// Only for what the wake network has already picked out: it keeps other talk, a video or noise from counting as a call.
const lazy = (w) => w.replace(/ee|ea|ie|y$/g, 'i').replace(/oo|ou|ow/g, 'o').replace(/aa/g, 'a').replace(/ck|c|q/g, 'k').replace(/th|dh|d/g, 't').replace(/z/g, 's').replace(/igh/g, 'i').replace(/(.)\1+/g, '$1');
const SOFT = /[aeiouy]/, less = (c) => (c === 'h' ? 0.3 : SOFT.test(c) ? 0.6 : 1), other2 = (a, b) => (a === b ? 0 : SOFT.test(a) && SOFT.test(b) ? 0.35 : /[mbn]/.test(a) && /[mbn]/.test(b) ? 0.6 : /[tpkdvb]/.test(a) && /[tpkdvb]/.test(b) ? 0.5 : 1.6);
export function callDistance(text) {
  const w = plain(text).split(/\s+/).filter(Boolean); let top = 9;
  for (let i = 0; i < w.length; i++) for (let n = 1; n <= 5 && i + n <= w.length; n++) {
    const a = lazy(w.slice(i, i + n).join('')); if (a.length < 4 || a.length > 12) continue;
    for (const b of ['heimohit', 'heimohi', 'himohit']) { let r = [0]; for (const c of b) r.push(r.at(-1) + less(c)); for (const c of a) { const q = [r[0] + less(c)]; for (let j = 1; j <= b.length; j++) q[j] = Math.min(r[j] + less(c), q[j - 1] + less(b[j - 1]), r[j - 1] + other2(c, b[j - 1])); r = q; } top = Math.min(top, r[b.length]); }
  }
  return top;
}
// Two parts of one request. Words that are at the end of the first and again at the start of the second count once.
export function joined(a, b) {
  const x = a.trim().split(/\s+/), y = b.trim().split(/\s+/), same = (p, q) => p.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '') === q.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  for (let n = Math.min(x.length, y.length); n > 0; n--) { let i = 0; while (i < n && same(x[x.length - n + i], y[i])) i++; if (i === n) return [...x, ...y.slice(n)].join(' ').trim(); }
  return `${a} ${b}`;
}
const GREET = new Set(['hey', 'hay', 'hi', 'hello', 'ok', 'okay', 'haye', 'aye', 'k', 'kay']);
const GLUED = /^(hey|hay|hi|he|ok|okay|k|kay)(?=.{2})/;

// How many of the first words together sound like the whole wake phrase ("Him or it", "A mo hit").
function lead(words, want, max) { let win = 0, best = max + 0.01; for (let n = 1, join = ''; n <= 4 && n <= words.length; n++) { join += words[n - 1]; const j = join.replace(/^(him|em|hem)(?=.)/, 'heym').replace(/^(hey|pay|hay|hi|okay|ok|k|he|a|e)(?=m)/, 'hey'); if (!j.startsWith('heym') || (max && !/[td]/.test(j))) continue; const d = distance(sound(j), want) + (/^(he|a|e)m/.test(join) ? 2 : 0); if (d < best) { best = d; win = n; } } return win; }

// Finds "Hey Mohit" (greeting plus name) or a single wake word such as "Jugaad".
// A greeting must be there if the phrase has one, so just saying a name does nothing.
// How the start of a sentence sounds, short enough to compare.
export const heardAs = (text, n = 4) => sound(text.trim().split(/\s+/).slice(0, n).map(plain).join(''));
// Spellings it learned while you taught it how you say the wake phrase.
let own = []; export const setOwn = (list) => { own = Array.isArray(list) ? list : []; };
// Other people and things that sound close. "Hey Monty" is not a call.
const OTHERS = new Set('monty monte monti molly mollie mom moms mommy mum mummy moritz morgan monica monika moses mohammed mohamed mohammad muhammad mohamad morris maurice mona money monday morning mother model mobile moment mode moon movie'.split(' '));
export const other = (text) => { const w = text.trim().split(/\s+/).map(plain); return w.length > 1 && /^(he|she|they|we|i)$/.test(w[0]) && /^mov(ed|es|e|ing)$/.test(w[1]) || w.length > 1 && (GREET.has(w[0]) || /^(he|a|hei|hai|high)$/.test(w[0])) && OTHERS.has(w[1]) && !(/^moe?$/.test(w[1]) && /^(h?[ie]t|heat|hit|he|hid|hi)$/.test(w[2] || '')); };
// Words that stand before a name in normal talk. After these, the name is not a call.
const BEFORE = new Set('and with to for from told tell ask asked if is was that when said so but as or by of about does did has will can call called see saw meet met give mr our my your his her their this what who where why how not no yes i we you she it me then because like know think'.split(' '));
// The name at the very start of what is said, spelled in one of the many ways speech engines spell it:
// "Remo hit", "They Mohit", "Hai Mohi", "Hey Mohip".
export function atStart(text, primed = 0) {
  const raw = text.trim().split(/\s+/), w = raw.map(plain), cut = (n) => ({ found: true, rest: raw.slice(n).join(' ').replace(/^[\s,.!?:;-]+/, '') });
  for (const n of [1, 2, 3, 4]) if (w.length >= n && own.includes(heardAs(text, n))) return cut(n);
  if (other(text)) return { found: false, rest: '' };
  for (const n of [3, 2, 1]) {
    if (w.length < n) continue; const j = w.slice(0, n).join(''), m = /^([a-z]{1,5}?)(m[aou]+)(h+)([iea]+)([a-z]{0,2})$/.exec(j) || /^([a-z]{1,5}?)([bn]o+)(hit)()()$/.exec(j) || /^((?:h|k|t|j|ch|g|r)?(?:ey|ei|ay|ai|i|e|igh|ae|he))(mo+)([rwvsjtdgk]*)([iea]+)(t|d|p|k|b|th|ts|ds)$/.exec(j); if (!m) continue;
    const first = n > 1 && w[0].length < j.length - 3 ? w[0] : ''; if (first && (BEFORE.has(first) || (first.length > 5))) continue; if (n > 1 && w[0] === '') continue; if (/^(some|come|sum|tom|home|same|them)$/.test(first)) continue;
    if (m[3] === '' && !primed) continue; if (!/^h/.test(m[3]) && !primed && !GREET.has(first) && first) continue; return cut(n);
  }
  // Only half of it was understood, but the small model is sure and it starts like a call.
  if (primed > 1 && w.length > 1 && /^(hey|hi|hai|hei|hay|high|kai|he|a|ok|okay)$/.test(w[0]) && /^mo(?!m$|ms$|re$|rning|ney|nth|nday|del|st|stly|re)/.test(w[1])) return cut(2);
  return { found: false, rest: '' };
}

// primed: the small wake model has already heard it, so a less exact spelling is enough.
export function findWake(text, wake = 'Hey Mohit', primed = false) {
  const raw = text.trim().split(/\s+/), words = raw.map(plain), parts = plain(wake).split(' ');
  const greeted = parts.length > 1 && GREET.has(parts[0]), name = parts.slice(greeted ? 1 : 0).join(''), want = sound(name);
  const loose = want.length >= 5 ? 1.25 : want.length === 4 ? 0.5 : 0; let end = -1;
  const near = (heard, max) => { if (!heard) return 9; if (heard === HINDI[name]) return 0; const h = sound(heard); if (h[0] !== want[0]) return 9; const d = distance(h, want); return d <= max ? d : 9; };
  // The name may be split over up to three words. The closest match wins.
  const best = (from, max, first = '') => { let win = null; for (let n = 1, join = first; n <= 3 && from + n - 1 <= words.length; n++) { if (n > 1 || !first) join += words[from + n - (first ? 2 : 1)] || ''; const d = near(join, max); if (d < 9 && (!win || d < win.d)) win = { d, end: from + n - (first ? 2 : 1) }; } return win; };
  for (let i = 0; i < words.length; i++) {
    let hit = null; if (!words[i]) continue;
    if (greeted) {
      if (GREET.has(words[i]) && words[i + 1]) hit = best(i + 1, loose);
      const g = GLUED.exec(words[i]); if (!hit && g) hit = best(i + 1, Math.min(0.5, loose), words[i].slice(g[0].length));
      if (!hit && words[i] === 'he' && words[i + 1]) hit = best(i + 1, 0);
    } else hit = best(i, Math.min(0.5, loose));
    if (hit) { end = hit.end; i = end; }
  }
  if (end < 0 && greeted && !other(text)) { const n = lead(words, sound(parts.join('')), primed ? 3 : 0); if (n) end = n - 1; }
  if (end < 0 && /^(hey|hi|okay|ok) mohit$/i.test(wake.trim())) { const s = atStart(text, Number(primed)); if (s.found) return s; }
  return { found: end >= 0, rest: end < 0 ? '' : raw.slice(end + 1).join(' ').replace(/^[\s,.!?:;-]+/, '') };
}

// Once awake, the spelling of the name can still change while more words arrive
// ("Hey Mohit" becomes "Hey Mohe, what's ..."). The request must not get lost.
export function afterWake(text, wake) {
  const w = findWake(text, wake); if (w.found) return w.rest;
  const raw = text.trim().split(/\s+/), first = plain(raw[0] || ''), said = plain(wake).split(' '), n = said.length > 1 && GREET.has(said[0]) ? lead(raw.map(plain), sound(said.join('')), 3) : 0; if (n) return raw.slice(n).join(' ').replace(/^[\s,.!?:;-]+/, '');
  const skip = GREET.has(first) || first === 'he' ? 2 : GLUED.test(first) && first.length > 5 ? 1 : 0;
  return raw.slice(plain(wake).includes(' ') ? skip : Math.min(1, raw.length)).join(' ').replace(/^[\s,.!?:;-]+/, '');
}

const STOPS = ['stop', 'stopp', 'wait', 'cancel', 'quiet', 'enough', 'pause', 'halt', 'ruko', 'bas', 'warte', 'shut up', 'hold on', 'hang on', 'never mind', 'nevermind', 'no no', 'silence', 'shush'];
const count = (text, w) => (` ${text} `.split(` ${w} `).length - 1);
// The stop words a person said. echo: what the assistant itself is saying, which the microphone may also hear.
export function saidStop(text, echo = '') { const t = plain(text).replace(/ /g, '  '), e = plain(echo).replace(/ /g, '  '); return STOPS.some((w) => { const k = w.replace(/ /g, '  '); return count(t, k) > count(e, k); }); }
const YES = /^(?!please\W*$)((yes|yeah|yep|yup|sure|okay|ok|ja|haan|please)[ ,.!]*)+((approved?|allow(ed)?|confirm(ed)?|do|send|delete|move|copy|close) (it|them|this|that)( once| please)?|(approved?|allow(ed)?|confirm(ed)?|go ahead|go for it|please|mohit)( please| once)?)?$|^(go ahead|do it|allow(ed)?( it| once| this)?|confirm(ed)?( it)?|approved?( (it|this|that))?|move (it|them)|send|send it)( please| once)?$/i;
const BYE = /^(ok(ay)? )?((no )?(thanks|thank you)( jugaad| mohit)?|that('?s| is) (all|it)|good ?bye|bye( bye)?|stop( listening)?|go to sleep|never ?mind|nothing|danke|tsch(ü|u)ss|bas|shukriya|dhanyavaad)$/i;
const NO = /^(no|nope|don'?t( allow)?|do not( allow)?|denied|deny|cancel|stop|nein|nahi)\b/i;
// Sounds and stray words that are never a request on their own.
const NOISE = /^((uh|um|er|ah|oh|m+|h+m+|m+[ -]?h+m+|so|the|a|an|and|but|i|it|you|to|of|hey)[ .,!?-]*)+$/i;
// Right after the wake phrase "open" is often heard as "opened". Nobody starts a request that way.
export const asAsked = (t) => t.replace(/^opened\b/i, 'Open').replace(/^closed (?=(the|my|this|that|all)\b)/i, 'Close ');
const HANGING = /^(open|close|quit|start|launch|show|play|search|find|delete|send|type|download)$|\b(and|but|or|so|because|the|a|an|to|for|with|of|in|um|uh|er|und|aber|oder|weil|aur|lekin|is|are|was|can|will|would|could|we|my|your|his|her|their|this|at|on|from|about)$/i;
const bare = (t) => t.trim().replace(/[.!?,]+$/g, '').trim();
// Complete commands. They start at once, without waiting for more words.
const SURE = /^(please )?((open|close|quit|hide|minimi[sz]e|maximi[sz]e|launch|switch to) (the |my )?[\w.]+( [\w.]+)?|(play|pause|resume|mute|unmute|next|skip|undo|redo|copy|paste|save|refresh|reload)( (it|this|that|the|song|track|music|page|tab|next|last)){0,3}|(volume|louder|quieter|turn (it|the volume) (up|down))( (up|down|to|at|\d+))*|(scroll|go|zoom) (up|down|back|forward|in|out)|what('s| is) the (time|date)|what time is it|new tab|battery|(stop|cancel) (everything|all|that|it))$/i;
// Below this, the speech model was mostly guessing.
const UNSURE = -0.3, LOST = -1.1;
// Not a request when it comes right after the wake phrase.
const FILLER = /^((m+[- ]?h+m+|m+h+m+|h+m+|yeah|yep|okay|ok|right|uh[- ]?huh)[ .,!?-]*)+$/i;
// Starts something new, even while a question of a task is still open.
const FRESH = /^(please )?((can|could|would) you |i (want|need) |(open|close|quit|play|pause|resume|stop|cancel|mute|volume|scroll|search|google|find|remind|set|start|show|send|write|create|make|research|check|tell|read|print|turn|take|go|translate|summari[sz]e|look|email|call|book|move|delete|download)\b|(what|who|when|where|why|how|which|is|are|do|does|did|will)(['’]s)? )/i;
export const isBye = (t) => BYE.test(bare(t));
// "Go away": be quiet and get out of sight, whatever it is doing.
const GONE = "(?:go(?: |-)?a ?way|leave me(?: alone)?|get lost|get out(?: of (?:here|the way|my (?:face|way)))?|disappear|vanish|hide(?: yourself)?|close yourself|dismiss(?:ed)?|buzz off|shoo|you can (?:go|leave)|(?:get|go|stay) (?:the hell )?off(?: of)? (?:my|the) (?:screen|desktop|display|mac)|(?:get|take|remove|clear|move) (?:this|that|it|yourself|everything)(?: thing| box| card| window| message| popup| pop-up)?(?: away)?(?= (?:from|off))|geh weg|verschwinde|hau ab|chale? jao|hat jao)(?: (?:from|off)(?: of)? (?:(?:my|the|this) )?(?:screen|desktop|display|view|mac|here|sight|way))?", POLITE = "(?:(?:ok|okay|hey|no|just|please|now|mohit|and|then|thanks|thank you|stop)[ ,.!]+)*", AFTER = "(?:[ ,.!]+(?:now|please|mohit|then|thanks|thank you|for now))*";
const GO = new RegExp(`^${POLITE}${GONE}${AFTER}$`, 'i'), GO_LATE = /\b(go ?a ?way|leave me alone|get lost|disappear|hide yourself|get off)( (from|off|of|my|the|screen|desktop|now|please|mohit))*$/, CLOSE = /^((ok|okay|no|please|just|mohit)[ ,]*)*(close|hide|remove|dismiss|cancel|skip|forget|ignore) (this|that|it|the (box|card|window|pop ?up|message|question|list))( (from|off) (my |the )?screen)?( now| please)*$/i;
export const isGone = (t) => GO.test(bare(t));
// While it talks, the microphone may hear other words before it. Words it is saying itself do not count.
export const saidGone = (t, echo = '') => { const p = plain(t); return (isGone(t) || GO_LATE.test(p)) && !/\b(go ?a ?way|leave me alone|get lost|disappear|hide yourself)\b/.test(plain(echo)); };

// How many words are yours and not part of what it is saying. A word counts as its own when it stands next to the same
// word as in its sentence, because small words such as "it" and "was" are in every sentence. Similar sounds count as the same.
export function ownWords(text, echo = '', share = 0.6) {
  const its = plain(echo).split(' ').map(sound), w = plain(text).split(' ').filter(Boolean).map(sound), same = (a, b) => b !== undefined && distance(a, b) <= Math.max(0.5, a.length / 4), hers = new Set();
  if (w.length === 1) return its.some((y) => same(w[0], y)) ? 0 : 1;
  for (let i = 0; i + 1 < w.length; i++) if (its.some((y, k) => same(w[i], y) && same(w[i + 1], its[k + 1]))) hers.add(i).add(i + 1);
  const mine = w.length - hers.size; return mine >= w.length * share ? mine : 0;
}

// Takes the last words of its own sentence off the start of what was heard.
export function cutEcho(text, echo = '') { const its = plain(echo).split(' ').map(sound), raw = text.trim().split(/\s+/); for (let n = Math.min(8, raw.length, its.length); n > 1; n--) if (raw.slice(0, n).every((x, i) => distance(sound(plain(x)), its[its.length - n + i]) <= Math.max(0.5, x.length / 4))) return raw.slice(n).join(' '); return text; }

// ---- Turning a streamed answer into things to say ----
export class Sentences {
  constructor() { this.buf = ''; this.code = false; this.table = false; this.first = true; }
  feed(delta) { this.buf += delta; return this.take(false); }
  end() { const out = this.take(true); this.buf = ''; return out; }
  take(all) {
    const out = [];
    for (;;) {
      const m = /[.!?…।]["')\]]*\s+(?=\S)|\n/g; let hit, cut = -1;
      while ((hit = m.exec(this.buf))) { const head = this.buf.slice(0, hit.index + 1); if (hit[0] !== '\n' && /(\b(e\.g|i\.e|mr|mrs|ms|dr|vs|no|approx|z\.b)|\b\p{L}|^\s*\d+)\.$/iu.test(head)) continue; cut = hit.index + hit[0].length; break; }
      // Start talking sooner: a long opening sentence is split at its first comma.
      if (this.first && !this.code) { const c = /^[^\n]{14,}?[,;:]\s+(?=\S)/.exec(this.buf)?.[0].length || 0; if (c && (cut < 0 ? this.buf.length > c + 8 : cut - c > 25)) cut = c; }
      if (cut < 0) { if (all && this.buf.trim()) { cut = this.buf.length; } else break; }
      const line = this.buf.slice(0, cut); this.buf = this.buf.slice(cut);
      const t = this.speakable(line); if (t) { out.push(t); this.first = false; }
      if (!this.buf) break;
    }
    return out;
  }
  speakable(l) {
    if (/^\s*```/.test(l)) { this.code = !this.code; return this.code ? 'The code is on screen.' : ''; }
    if (this.code) return '';
    if (/^\s*\|/.test(l)) { if (this.table) return ''; this.table = true; return 'There is a table on screen.'; }
    this.table = false;
    const t = l.replace(/\s*°\s*C\b/g, ' degrees').replace(/°/g, ' degrees').replace(/(\d)\s*%/g, '$1 percent').replace(/\s&\s/g, ' and ').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/https?:\/\/\S+/g, 'the link on screen').replace(/^\s*(#+|[-*+]|\d+[.)])\s+/, '').replace(/[*_`#|~]/g, '').replace(/\p{Extended_Pictographic}/gu, '').replace(/\s+/g, ' ').trim();
    return /[\p{L}\p{N}]/u.test(t) ? t : '';
  }
}

// ---- What you dictate, and the words you use
// words: "HubSpot, RAG, rack = RAG". A plain word fixes the spelling; "heard = meant" replaces what is often misheard.
const wordList = (words) => String(words || '').split(/[,\n]/).map((x) => x.split('=').map((y) => y.trim())).filter(([a]) => a).map(([a, b]) => [a, b || a]);
const rx = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
export const fixWords = (text, words) => wordList(words).reduce((t, [a, b]) => t.replace(new RegExp(`(?<![\\p{L}\\p{N}@.])${rx(a)}(?![\\p{L}\\p{N}@])`, 'giu'), () => b), text);
export function tidy(text, words = '') {
  let t = ` ${text} `.replace(/[ ,]*\b(um+|uh+|erm*|hmm+|ähm*)\b[ ,.]*/gi, (m) => (/^ ?,/.test(m) ? ', ' : ' ')).replace(/\b(\p{L}+)( \1\b)+/giu, (m, w) => (/^(had|that|very|really|no|bye|ha)$/i.test(w) ? m : w));
  for (let i = 0; i < 20 && /\b(scratch|delete|forget) that\b/i.test(t); i++) t = t.replace(/(^|[.!?]\s+|\n)[^.!?\n]*[.!?]?\s*\b(scratch|delete|forget) that\b[,.!]?\s*/i, '$1');
  t = t.replace(/,?\s*\bnew paragraph\b[,.]?\s*/gi, '\n\n').replace(/,?\s*\bnew line\b[,.]?\s*/gi, '\n').replace(/[^\S\n]+/g, ' ').replace(/ +([,.!?;:])/g, '$1').replace(/^[ ,]+| +$/g, '').replace(/ *\n */g, '\n');
  return fixWords(t.trim().replace(/(^|[.!?]\s+|\n+)(\p{Ll})/gu, (m, a, b) => a + b.toUpperCase()), words);
}

export function pickVoice(voices, lang, name) {
  const base = lang.slice(0, 2); const own = voices.filter((v) => v.lang.replace('_', '-').startsWith(base) && v.localService !== false);
  const score = (v) => (v.name === name ? 100 : 0) + (/premium/i.test(v.name) ? 6 : /enhanced/i.test(v.name) ? 4 : 0) + (v.lang.replace('_', '-') === lang ? 3 : 0) + (v.default ? 1 : 0)
    - (/albert|bad news|bahh|bells|boing|bubbles|cellos|good news|jester|organ|superstar|trinoids|whisper|wobble|zarvox|fred|junior|ralph|kathy|grandma|grandpa|rocko|shelley|sandy|flo|eddy|reed/i.test(v.name) ? 5 : 0);
  return own.sort((a, b) => score(b) - score(a))[0] || null;
}

// ---- The agent ----
// States: off, asleep (waiting for the wake phrase), listening, thinking, speaking
// Only one request at a time is "in front": the one it listens for, or whose answer it is saying. When that one turns
// into work that takes a while, detach() sends it to the background and the microphone is free for the next request.
export class Voice {
  constructor({ Rec, Phrase, synth, Utterance, settings, on, times = {} }) {
    Object.assign(this, { Rec, Phrase, synth, Utterance, settings, on });
    this.t = { silence: 1200, settled: 750, sure: 0, hanging: 2200, idle: 8000, tail: 300, after: 4500, more: 3500, ...times };
    this.state = 'off'; this.handsFree = false; this.want = false; this.rec = null; this.engine = null; this.queue = []; this.now = null; this.said = ''; this.usePhrases = true;
    // question: what it has asked you. { permit, voice } when it is a yes or no.
    this.question = null; this.reset();
  }
  reset() { this.cutter = new Sentences(); this.answering = false; this.back = null; }
  set(state) { if (this.state === state) return; this.state = state; this.on.state?.(state); }
  // True when it may start talking on its own, such as to say that a task is done.
  get free() { return !this.now && !this.queue.length && !this.answering && !this.asking && (['off', 'asleep'].includes(this.state) || (this.state === 'listening' && !this.hearing)); }

  // Prefer recognition on this Mac. Returns { mode: 'local' | 'online' | 'none', lang }.
  async prepare() {
    const { lang } = this.settings(); if (!this.Rec) return (this.engine = { mode: 'none', lang });
    if (this.engine?.asked === lang) return this.engine;
    const same2 = { en: ['en-US', 'en-GB'], de: ['de-DE'], hi: ['hi-IN'] }[lang.slice(0, 2)] || [];
    let found = null;
    if (this.Rec.available) for (const l of new Set([lang, ...same2])) {
      const o = { langs: [l], processLocally: true, quality: 'dictation' };
      let s = await this.Rec.available(o).catch(() => 'unavailable');
      if (s === 'unavailable') { delete o.quality; s = await this.Rec.available(o).catch(() => 'unavailable'); }
      if (s === 'downloadable' || s === 'downloading') { this.on.note?.('Downloading speech recognition for this Mac. This happens once.'); s = (await this.Rec.install(o).catch(() => false)) ? 'available' : 'unavailable'; this.on.note?.(''); }
      if (s === 'available') { found = l; break; }
    }
    return (this.engine = found ? { mode: 'local', lang: found, asked: lang } : { mode: 'online', lang, asked: lang });
  }

  async start({ handsFree = false } = {}) {
    const e = await this.prepare(); if (e.mode === 'none') { this.on.error?.('Voice needs Google Chrome or Edge.'); return false; }
    this.handsFree = handsFree; this.want = true; this.hush(); this.reset();
    if (handsFree && this.state === 'off') this.set('asleep'); else this.listen();
    this.open(); return true;
  }
  // Turns everything off.
  end() { this.want = false; this.asking = false; this.handsFree = false; clearTimeout(this.timer); this.hush(); this.flush(); this.reset(); this.set('off'); }
  // waited: nobody spoke for a while. Then what is being said right now is kept, because it may be the wake phrase.
  sleep(waited = false) { clearTimeout(this.timer); this.asking = this.hearing = false; this.on.heard?.(''); if (!this.handsFree) return this.end(); this.reset(); this.set('asleep'); if (waited && this.on.idle) this.on.idle(); else this.flush(); }
  listen({ viaWake = false, idle = this.t.idle } = {}) { clearTimeout(this.timer); this.clean = false; this.before = ''; this.first = 0; this.viaWake = viaWake; this.hearing = viaWake; this.on.heard?.(''); this.set('listening'); this.timer = setTimeout(() => this.sleep(true), idle); }

  // Microphone
  open() {
    if (!this.want || this.rec) return;
    const r = new this.Rec(); this.rec = r; r.continuous = true; r.interimResults = true; r.lang = this.engine.lang;
    if (this.engine.mode === 'local') { r.processLocally = true; if (this.Phrase && this.usePhrases) try { r.phrases = [new this.Phrase(this.settings().wake, 8)]; } catch {} }
    r.onresult = (e) => { if (this.rec !== r || r.old) return; this.fails = 0; const all = [...e.results]; this.hear(all.map((x) => x[0].transcript.trim()).join(' ').trim(), !!all.at(-1)?.isFinal, all.at(-1)?.primed || false, all.at(-1)?.conf, !!all.at(-1)?.alone, all.at(-1)?.who, !!all.at(-1)?.end); };
    r.onerror = (e) => {
      if (e.error === 'no-speech' || e.error === 'aborted') return;
      if (e.error === 'phrases-not-supported') { this.usePhrases = false; return; }
      if (e.error === 'not-allowed') { this.end(); this.on.error?.('The microphone is blocked. Allow it for this page, and for Chrome in System Settings, Privacy and Security, Microphone.'); return; }
      this.fails = (this.fails || 0) + 1;
      if (this.fails > 4) { this.end(); this.on.error?.(`Listening stopped working (${e.error}). Press the lamp to try again.`); }
    };
    r.onend = () => { if (this.rec === r) this.rec = null; if (this.want) setTimeout(() => this.open(), this.fails ? 600 * this.fails : 60); };
    try { r.start(); } catch { this.rec = null; if (this.want) setTimeout(() => this.open(), 400); }
  }
  // Drops what was heard so far and starts clean.
  // tail: also ignore the rest of what is being said right now.
  flush(tail = false) { const r = this.rec; if (!r) return; r.old = true; try { r.abort(tail); } catch {} setTimeout(() => { if (this.rec === r) { this.rec = null; this.open(); } }, 1200); }

  // Somebody has started to talk. Something it was about to say on its own waits.
  near() { this.began = Date.now(); if (this.state !== 'listening') return; this.hearing = true; clearTimeout(this.wasHearing); this.wasHearing = setTimeout(() => { if (!this.viaWake) this.hearing = false; }, 2500); if (this.now && !this.asking) { this.hush(); this.back = null; this.on.held?.(); if (!this.viaWake) { clearTimeout(this.timer); this.timer = setTimeout(() => this.sleep(true), this.t.idle); } } }
  // The small network has heard "Hey Mohit". What comes after it is the request, without the wake phrase.
  wakeNow() {
    if (this.state === 'listening' && this.viaWake) { this.before = ''; this.clean = true; return; } if (!['asleep', 'thinking', 'listening'].includes(this.state) ) return;
    if (this.state === 'thinking') { const was = this.answering; this.hush(); this.reset(); if (was) (this.on.next || this.on.stop)?.(); }
    this.fresh(); this.on.chime?.('wake'); this.on.woke?.(); this.listen({ viaWake: true }); this.clean = true;
  }
  // A new call. others: how often somebody else has talked since then. joins: how often you added to a request.
  fresh() { this.others = this.joins = 0; }
  hear(text, final, primed = false, conf, alone = false, who = undefined, end = false) {
    if (!text) return; const { wake } = this.settings();
    if (this.state === 'asleep') {
      if (who < 0) return; const w = findWake(text, wake, primed); if (!w.found) { if (final && text.length > 200) this.flush(); return; }
      this.fresh(); this.on.chime?.('wake'); this.on.woke?.(); this.listen({ viaWake: true }); if (!w.rest) return;
    }
    // Another voice than the one that called it: a video, or somebody else in the room.
    const other = who !== undefined && who < 0.35; if (other && final) this.others = (this.others || 0) + 1;
    // You and others take turns: you are talking to them, on the phone for example. Then only the wake phrase counts.
    const busy = !this.question && this.others >= 3;
    if (busy && this.state === 'listening' && !this.viaWake) { this.on.idle?.(); this.on.heard?.(''); return this.sleep(true); }
    if (other && this.state === 'listening' && (!this.viaWake || who < 0)) { if (!final) return; if (this.asking && this.question?.permit && YES.test(bare(text))) this.on.unsure?.(); if (this.viaWake && !this.asking) { this.on.idle?.(); this.on.heard?.(''); return this.sleep(true); } this.on.other?.(who); this.on.idle?.(); this.on.heard?.(''); this.first = 0; this.hearing = this.talked = false; clearTimeout(this.timer); this.timer = setTimeout(() => this.sleep(true), this.asking ? 8000 : this.t.other || 3000); return; }
    if (this.state === 'listening') {
      this.near(); this.first ||= Date.now();
      // Saying the wake phrase again while it already listens is not a question.
      // Right after an answer the microphone may still hold the end of its own voice.
      if (!this.viaWake && this.ended && this.first - this.ended < 1500) { text = cutEcho(text, this.saying); if (!text || !ownWords(text, this.saying, 0)) { if (final) this.on.idle?.(); this.first = 0; return; } }
      let t; const again = !this.viaWake && findWake(text, wake); t = asAsked(this.viaWake ? (this.clean ? text : afterWake(text, wake)) : again?.found && findWake(text.split(/\s+/).slice(0, 4).join(' '), wake).found ? again.rest : text); if (!t || NOISE.test(t) ||  (this.viaWake && !this.question && FILLER.test(t))) return; if (this.before) t = joined(this.before, t);
      this.on.heard?.(t); clearTimeout(this.timer);
      this.timer = setTimeout(() => this.commit(t, conf, final), HANGING.test(bare(t)) && !(this.question && CLOSE.test(bare(t))) ? this.t.hanging : final ? (this.t.sure && (SURE.test(bare(t)) || isGone(t) || (this.asking && this.question?.permit)) ? this.t.sure : this.t.settled) : this.Rec?.whole && !this.viaWake && !this.talked && !this.question ? 6000 : this.t.silence);
      return;
    }
    const recent = text.split(/\s+/).slice(-4).join(' ');
    if (this.state === 'thinking' ? isGone(text) : this.state === 'speaking' && saidGone(text, this.saying)) return this.leave();
    if (this.state === 'thinking') {
      const halt = saidStop(recent, Date.now() - (this.ended || 0) < 3000 ? this.saying : '');
      if (other && !halt) return;
      if (halt) { this.flush(true); this.on.stop?.(); this.hush(); this.reset(); this.listen({ idle: this.t.after }); return; }
      // The wake phrase starts the next request. The one before goes on by itself.
      if (findWake(text, wake).found) return this.over(text, final);
      // You only paused for a moment and go on: both parts are one request. It answers quickly, so this can happen.
      // Once the answer is there, it is a request of its own. And nobody pauses four times: then it is talk with somebody else.
      const s = this.sent; if (s && !busy && !this.question && this.began > s.at - 300 && this.began < s.at + 1300 && !NOISE.test(text) && !FILLER.test(text) && (this.joins || 0) < 3) { const how = this.on.redo?.(); if (!how) return; this.hush(); this.reset(); this.listen({ viaWake: true }); this.clean = true; if (how !== 'new') { this.joins = (this.joins || 0) + 1; this.before = s.t.replace(/[.?!,]+$/, ''); } this.hear(text, final, false, conf); }
      return;
    }
    if (this.state === 'speaking') {
      // The microphone also hears the answer, so words it is saying itself do not count.
      const w = findWake(text, wake), echo = this.saying ?? this.said;
      const q = this.asking && this.question;
      if (w.found && !other && !findWake(echo, wake).found) this.over(text, final);
      // You can say yes or no before it has finished asking.
      else if (alone && end && !other && q?.permit && q.voice !== false && (YES.test(bare(text)) || NO.test(bare(text)))) { this.hush(); this.reset(); this.listen(); this.asking = true; this.question = q; this.commit(text, conf, true); }
      else if (alone && end && who < 0 && q?.permit && YES.test(bare(text))) this.on.unsure?.();
      else if (saidStop(text, echo)) { const asked = this.asking && this.question?.permit; this.interrupt(); this.flush(true); if (asked) this.on.deny?.(); this.listen({ idle: this.t.after }); }
      // Talking over it is enough: it stops, and what you say is the next request. Not for a noise or a short "yeah".
      else if (alone && !other && !this.asking && !this.question && ownWords(text, echo) >= 3) { this.on.cut?.(); const was = this.answering; this.hush(); this.reset(); if (was) (this.on.next || this.on.stop)?.(); this.listen(); this.talked = true; this.hear(text, false); }
    }
  }
  // You start something new while it is thinking or talking.
  over(text, final) { const was = this.answering; this.hush(); this.asking = false; this.reset(); this.fresh(); if (was) (this.on.next || this.on.stop)?.(); this.on.chime?.('wake'); this.on.woke?.(); this.listen({ viaWake: true }); this.hear(text, final); }
  // The request in front goes on in the background.
  detach(say = '') { if (!this.answering) return; this.answering = false; this.cutter = new Sentences(); this.short = true; if (say && !this.spoke) this.speak(say); else if (!this.now && !this.queue.length) this.quiet(); }

  // Asks something for a task, listens for the answer, then the microphone is free again.
  askUser(text, question = {}) { this.question = question; this.asking = question.voice !== false; this.back = this.state === 'off' ? 'off' : 'asleep'; if (this.state === 'listening') this.flush(); clearTimeout(this.timer); const c = new Sentences(); for (const s of [...c.feed(text), ...c.end()]) this.speak(s); }
  // It was answered in another way, such as by a click.
  asked() { const was = this.asking; this.question = null; this.asking = false; if (!was) return; if (this.state === 'speaking') { this.hush(); this.sleep(); } else if (this.state === 'listening') this.sleep(); }
  // Out of sight at once. A permission that was asked for counts as no, and a task that waits for an answer ends.
  // What runs in the background goes on.
  leave() {
    const q = this.question; if (this.answering) this.on.stop?.(); this.hush(); this.reset(); this.back = null; if (q) { this.question = null; if (q.permit) this.on.deny?.(); else this.on.quit?.(); }
    this.on.gone?.(); this.flush(true); this.on.chime?.('sleep'); this.sleep();
  }
  // Sound that makes no sense is not sent anywhere. After you called it, it asks you to repeat it, once. In a follow-up it was probably not meant for it.
  unclear(follow = false) { const again = (this.viaWake || follow) && !this.missed; this.missed = again; this.flush(); if (!this.viaWake && !follow) { this.timer = setTimeout(() => this.sleep(), this.t.more || 3000); return; } if (!again) { this.on.chime?.('sleep'); return this.sleep(); } this.listen({ viaWake: true }); this.clean = true; this.on.repeat?.(); }
  // whole: all of it was recognized. What is being said now is then something new, and is kept.
  commit(t, conf, whole = false) {
    // In between it is sent with a note, because ChatGPT can often tell what was meant. What was said to somebody else is not.
    const unsure = conf < UNSURE && !this.question && !isBye(t) && !isGone(t) && !SURE.test(bare(t)); this.on.sure?.(conf, unsure);
    // Right after an answer you are still talking to it, just as after the wake phrase.
    const follow = !this.viaWake && (this.talked || (this.ended && this.first && this.first - this.ended < (this.t.close || 5000)));
    if (unsure && (conf < LOST || !(this.viaWake || follow))) return this.unclear(follow && t.split(/\s+/).length > 1); this.missed = this.talked = false;
    if (isGone(t) || (this.question && CLOSE.test(bare(t))) || (!this.question && /^(goa|go a|go aw|go)$/i.test(bare(t)))) return this.leave(); // "Goa": a clipped "go away".
    clearTimeout(this.timer); this.hearing = false; this.flush(whole ? 'keep' : false); const q = this.question, done = () => { this.question = null; this.asking = false; this.on.chime?.('sent'); this.sleep(); };
    if (q?.permit) {
      if (q.voice === false && YES.test(bare(t))) { this.set('thinking'); this.back = 'asleep'; return this.speak('For this one, please click Allow.'); }
      // Only a clear yes counts, and only for what may be allowed by voice.
      if (q.voice !== false && YES.test(bare(t))) { if (!whole || (conf !== undefined && conf < LOST)) { this.listen({ viaWake: this.viaWake }); this.clean = true; this.on.repeat?.(); return; } done(); return this.on.allow?.(); } if (NO.test(bare(t)) && t.split(/\s+/).length <= 5) { done(); return this.on.deny?.(); }
    } else if (q && (this.asking || !FRESH.test(t))) { done(); if (/^((ok(ay)?|no|please)[ ,.]*)?(stop|cancel|halt|abort|forget it)\b/i.test(t) && t.split(/\s+/).length <= 4) return this.on.quit?.(); return this.on.answer?.(t); }
    this.asking = false; if (!this.on.busy?.() || !/^stop\b/i.test(t)) if (isBye(t)) { this.on.chime?.('sleep'); return this.sleep(); }
    this.reset(); this.said = ''; this.saying = this.last = ''; this.spoke = false; this.answering = true; this.set('thinking'); this.on.chime?.('sent'); this.sent = { t: t.trim(), at: Date.now() }; this.on.submit?.(t.trim(), { unsure });
  }
  interrupt() { this.asking = false; this.hush(); if (this.answering) this.on.stop?.(); this.reset(); }

  // Speaking
  say(delta) { if (this.answering) for (const s of this.cutter.feed(delta)) this.speak(s); }
  finish(fallback = '') { if (!this.answering) return; for (const s of this.cutter.end()) this.speak(s); if (!this.queue.length && !this.now && !this.spoke && fallback) { const c = new Sentences(); for (const s of [...c.feed(fallback), ...c.end()]) this.speak(s); } this.answering = false; if (!this.now && !this.queue.length) this.quiet(); }
  // Lines it says on its own: reminders, results of background tasks, or reading out a typed answer.
  // follow: the result of something you asked for. Afterwards it listens, because you may have more to say about it.
  announce(text, follow = false) { this.back ??= follow && this.want && ['asleep', 'listening'].includes(this.state) ? 'listen' : this.state === 'speaking' ? null : this.state === 'listening' ? 'asleep' : this.state; const c = new Sentences(); for (const s of [...c.feed(text), ...c.end()]) this.speak(s); }
  speak(text) { this.queue.push(text); this.synth.prefetch?.(text); this.next(); }
  next() {
    if (this.now || !this.queue.length) return;
    const text = this.queue.shift(), { lang, name, speed } = this.settings(), l = /[\u0900-\u097f]/.test(text) ? 'hi-IN' : lang;
    const u = new this.Utterance(text), v = pickVoice(this.synth.getVoices(), l, name); u.lang = v?.lang || l; if (v) u.voice = v; u.rate = speed; this.now = u; this.spoke = true;
    clearTimeout(this.timer); this.said = `${this.said} ${text}`.slice(-600); this.saying = `${this.last || ''} ${text}`.trim(); this.last = text;
    const over = () => { clearTimeout(u.guard); if (this.now !== u) return; this.now = null; this.ended = Date.now(); if (this.queue.length) this.next(); else this.quiet(); };
    u.onstart = () => { if (this.now === u) { clearTimeout(u.guard); u.guard = setTimeout(over, 6000 + text.length * 140); this.set('speaking'); this.on.saying?.(text); } };
    u.onboundary = () => { if (this.now === u) this.on.mouth?.(); }; u.onend = over; u.onerror = over;
    u.guard = setTimeout(over, 45000); // Making the sound can take a while on a busy Mac. Some browsers forget to report the end.
    this.synth.speak(u);
  }
  quiet() {
    clearTimeout(this.timer);
    if (this.asking) { this.flush(); this.timer = setTimeout(() => { if (this.asking) this.want ? this.listen({ idle: this.t.answer || 15000 }) : this.set('off'); }, this.t.tail); return; }
    if (this.answering && !this.back) { this.set('thinking'); return; }
    const back = this.back, short = this.short; this.back = null; this.short = this.spoke = false; this.flush();
    this.timer = setTimeout(() => { this.said = ''; if (!this.want) return this.set('off'); if (back === 'asleep') { this.set('asleep'); return; } if (back === 'thinking' && this.answering) return this.set('thinking'); this.listen({ idle: short ? this.t.more : this.t.follow || this.t.idle }); }, this.t.tail);
  }
  hush() { this.queue = []; if (this.now) clearTimeout(this.now.guard); this.now = null; this.spoke = false; this.synth?.cancel(); }
}

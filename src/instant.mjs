// Commands answered on this Mac with no AI call, so they cost no tokens.
// Every program is started with an argument list, never through a shell.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { file } from './config.mjs';
import * as memory from './memory.mjs';

const exec = (cmd, args, ms = 8000) => new Promise((ok, no) => execFile(cmd, args, { timeout: ms }, (e, out) => (e ? no(e) : ok(out.trim()))));
const osa = (script, ...args) => exec('/usr/bin/osascript', ['-e', script, ...args]);

export function calc(src) {
  let s = digits(src.toLowerCase()).replace(/\s*\bper ?cent\b/g, '%').replace(/(\d),(?=\d{3}\b)/g, '$1').replace(/×|\btimes\b|(?<=\d)\s*x\s*(?=\d)/g, '*').replace(/÷|\bdivided by\b/g, '/').replace(/\bplus\b/g, '+').replace(/\bminus\b/g, '-');
  s = s.replace(/(\d+(?:\.\d+)?)\s*%\s*of\s*/g, '($1/100)*').replace(/(\d+(?:\.\d+)?)\s*%/g, '($1/100)').replace(/\s+/g, '');
  if (!/^[\d.+\-*/()^]+$/.test(s) || !/\d[+\-*/^()]+.*\d/.test(s) || s.length > 200) return null;
  let i = 0;
  const atom = () => { if (s[i] === '-') { i++; return -power(); } if (s[i] === '(') { i++; const v = sum(); if (s[i++] !== ')') throw 0; return v; } const m = /^\d+(\.\d+)?|^\.\d+/.exec(s.slice(i)); if (!m) throw 0; i += m[0].length; return +m[0]; };
  const power = () => { const a = atom(); if (s[i] === '^') { i++; return a ** power(); } return a; };
  const prod = () => { let a = power(); while ('*/'.includes(s[i]) && s[i]) { const o = s[i++]; const b = power(); a = o === '*' ? a * b : a / b; } return a; };
  const sum = () => { let a = prod(); while ('+-'.includes(s[i]) && s[i]) { const o = s[i++]; const b = prod(); a = o === '+' ? a + b : a - b; } return a; };
  try { const v = sum(); return i === s.length && Number.isFinite(v) ? +v.toPrecision(12) : null; } catch { return null; }
}

const UNIT = { s: 1, sec: 1, second: 1, m: 60, min: 60, minute: 60, h: 3600, hr: 3600, hour: 3600, d: 86400, day: 86400 };
const NUM = { a: 1, an: 1, 'half an': 0.5 };
const ONES = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
// Speech often arrives as words: "twenty five minutes" becomes "25 minutes",
// and "two hundred and forty" becomes "240".
const TEN = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const WORD = [...ONES, ...TEN, 'hundred', 'thousand', 'million'].join('|');
const RUN = new RegExp(`\\b(?:${WORD})(?:(?:[ -]+(?:and )?)(?:${WORD}))*\\b`, 'gi');
export const digits = (t) => t.replace(RUN, (run) => {
  const out = []; let total = 0, part = 0, last = 0; const flush = () => { out.push(total + part); total = part = last = 0; };
  for (const w of run.toLowerCase().split(/[ -]+/)) {
    if (w === 'and') continue; const one = ONES.indexOf(w), ten = TEN.indexOf(w);
    if (w === 'hundred') { part = (part || 1) * 100; last = 100; } else if (w === 'thousand' || w === 'million') { total += (part || 1) * (w === 'million' ? 1e6 : 1000); part = 0; last = 1000; }
    else { const v = ten >= 0 ? (ten + 2) * 10 : one; if (last && !(last === 100 || last === 1000 || (last >= 20 && last < 100 && v < 10 && v > 0))) flush(); part += v; last = v || 1; }
  }
  flush(); return out.join(' ');
});

// Returns { seconds, rest } or null.
export function when(raw, now = new Date()) {
  const text = digits(raw).replace(/\b([ap])\.\s?m\b\.?/gi, '$1m').replace(/ o'?clock\b/gi, '');
  let m = /\bin (\d+(?:\.\d+)?|half an|an?)\s*(seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h|days?|d)\b/i.exec(text);
  if (m) { const n = NUM[m[1].toLowerCase()] ?? +m[1]; const u = m[2].toLowerCase(); return { seconds: Math.round(n * (UNIT[u] || UNIT[u.replace(/s$/, '')])), rest: text.replace(m[0], ' ') }; }
  m = /\b(tomorrow\s+)?at (\d{1,2})(?:[:. ](\d{2}))?\s*(am|pm)?\b(\s+tomorrow)?/i.exec(text);
  if (!m) return null;
  let h = +m[2]; const min = +(m[3] || 0), ap = m[4]?.toLowerCase(), tomorrow = !!(m[1] || m[5]);
  if (h > 23 || min > 59 || (ap && (h > 12 || h === 0))) return null;
  if (ap) h = (h % 12) + (ap === 'pm' ? 12 : 0);
  const d = new Date(now); d.setHours(h, min, 0, 0);
  if (tomorrow) d.setDate(d.getDate() + 1);
  else if (d <= now) { if (!ap && h < 12 && new Date(d.getTime() + 432e5) > now) d.setTime(d.getTime() + 432e5); else d.setDate(d.getDate() + 1); }
  return { seconds: Math.round((d - now) / 1000), rest: text.replace(m[0], ' ') };
}

const clock = (d) => d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(/\s/g, ' ');
const due = (s) => { const d = new Date(Date.now() + s * 1000); return `${d.toDateString() === new Date().toDateString() ? 'today' : d.toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'long' })} at ${clock(d)}`; };

const REMIND = `on run argv
set d to (current date) + ((item 2 of argv) as integer)
tell application "Reminders" to make new reminder with properties {name:(item 1 of argv), due date:d, remind me date:d}
end run`;
const media = (verb) => `if application "Spotify" is running then
tell application "Spotify" to ${verb}
else
tell application "Music" to ${verb}
end if`;

async function weather(place) {
  const get = async (u) => (await fetch(u, { signal: AbortSignal.timeout(6000) })).json();
  const g = (await get(`https://geocoding-api.open-meteo.com/v1/search?count=1&name=${encodeURIComponent(place)}`)).results?.[0];
  if (!g) return `I could not find a place called ${place}.`;
  const w = await get(`https://api.open-meteo.com/v1/forecast?latitude=${g.latitude}&longitude=${g.longitude}&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&forecast_days=2&timezone=auto`);
  const c = w.weather_code ?? w.current.weather_code;
  const sky = c === 0 ? 'clear' : c <= 3 ? 'partly cloudy' : c <= 48 ? 'foggy' : c <= 57 ? 'drizzling' : c <= 67 ? 'raining' : c <= 77 ? 'snowing' : c <= 82 ? 'showery' : c <= 86 ? 'snow showers' : 'stormy';
  const r = Math.round, d = w.daily;
  return `${g.name}: ${r(w.current.temperature_2m)}°C and ${sky}, feels like ${r(w.current.apparent_temperature)}°C. Today ${r(d.temperature_2m_min[0])} to ${r(d.temperature_2m_max[0])}°C with a ${d.precipitation_probability_max[0]}% chance of rain or snow. Tomorrow ${r(d.temperature_2m_min[1])} to ${r(d.temperature_2m_max[1])}°C, ${d.precipitation_probability_max[1]}%.`;
}

const MAC_ONLY = 'That command needs macOS.';

const SITES = { youtube: 'youtube.com', gmail: 'mail.google.com', google: 'google.com', 'google calendar': 'calendar.google.com', 'google drive': 'drive.google.com', 'google docs': 'docs.google.com', 'google sheets': 'sheets.google.com', 'google maps': 'maps.google.com', maps: 'maps.google.com', netflix: 'netflix.com', linkedin: 'linkedin.com', instagram: 'instagram.com', facebook: 'facebook.com', twitter: 'x.com', x: 'x.com', reddit: 'reddit.com', amazon: 'amazon.de', github: 'github.com', spotify: 'open.spotify.com', whatsapp: 'web.whatsapp.com', 'whatsapp web': 'web.whatsapp.com', hubspot: 'app.hubspot.com', notion: 'notion.so', 'prime video': 'primevideo.com', wikipedia: 'wikipedia.org' };
const FIND_ON = { google: 'https://www.google.com/search?q=', youtube: 'https://www.youtube.com/results?search_query=', amazon: 'https://www.amazon.de/s?k=', maps: 'https://www.google.com/maps/search/', 'google maps': 'https://www.google.com/maps/search/', wikipedia: 'https://en.wikipedia.org/w/index.php?search=', linkedin: 'https://www.linkedin.com/search/results/all/?keywords=', github: 'https://github.com/search?q=', spotify: 'https://open.spotify.com/search/' };
const FOLDERS = { downloads: '~/Downloads', documents: '~/Documents', desktop: '~/Desktop', pictures: '~/Pictures', movies: '~/Movies', music: '~/Music', home: '~' };
const KEYS = { copy: 'cmd+c', 'copy that': 'cmd+c', 'copy this': 'cmd+c', cut: 'cmd+x', paste: 'cmd+v', 'paste it': 'cmd+v', 'paste that': 'cmd+v', undo: 'cmd+z', 'undo that': 'cmd+z', redo: 'cmd+shift+z', 'select all': 'cmd+a', save: 'cmd+s', 'save it': 'cmd+s', 'save this': 'cmd+s', print: 'cmd+p', 'next tab': 'ctrl+tab', 'previous tab': 'ctrl+shift+tab', 'last tab': 'ctrl+shift+tab', 'reopen tab': 'cmd+shift+t', 'reopen the tab': 'cmd+shift+t', 'reopen closed tab': 'cmd+shift+t', 'reopen the last tab': 'cmd+shift+t', 'new window': 'cmd+n', 'open a new window': 'cmd+n', 'open new window': 'cmd+n', 'full screen': 'ctrl+cmd+f', 'go full screen': 'ctrl+cmd+f', 'exit full screen': 'ctrl+cmd+f', 'zoom in': 'cmd+=', 'zoom out': 'cmd+-', 'scroll to the top': 'cmd+up', 'scroll to top': 'cmd+up', 'scroll to the bottom': 'cmd+down', 'scroll to bottom': 'cmd+down', 'press enter': 'Return', 'press return': 'Return', 'hit enter': 'Return', 'press escape': 'Escape', 'press space': 'Space', 'press tab': 'Tab' };

// Pictures and recordings of the screen, and meeting notes.
export function captureCommand(t) {
  const l = t.toLowerCase().replace(/\s+/g, ' ').replace(/^(please |can you |could you |hey )+/, '').replace(/( please| for me| now)+$/, ''); let m;
  if ((m = /^(?:take|make|grab|capture) (?:a |an )?(?:(?:screen ?shot|picture|capture|image)(?: of)?|the screen|my screen)(?: (?:the |this |my )?(screen|whole screen|entire screen|window|app|area|part of the screen|selection))?( (?:and copy it|to (?:the |my )?clipboard))?$/.exec(l)) && !(/^(take|make) (a |an )?(picture|image)$/.test(l))) return { do: 'screenshot', what: /window|app/.test(m[1] || '') ? 'window' : /area|part|selection/.test(m[1] || '') ? 'area' : 'screen', copy: !!m[2] };
  if (/^(screen ?shot|capture) (this|the|my) (window|app)$/.test(l)) return { do: 'screenshot', what: 'window' }; if (/^screen ?shot( (this|the|my) screen)?$/.test(l)) return { do: 'screenshot', what: 'screen' };
  if ((m = /^(?:start |begin )?(?:a )?(?:record(?:ing)?|screen record(?:ing)?)(?: (?:of )?(?:my|the|this) (?:screen|mac|display))?((?: (?:with|without) (?:my |the )?(?:sound|audio|voice|microphone|mic))?)(?: for (\d+|an?|half an|one|two|three|five|ten) (minutes?|hours?))?((?: (?:with|without) (?:my |the )?(?:sound|audio|voice|microphone|mic))?)$/.exec(l)) && /screen|mac|display/.test(l)) { const n = { a: 1, an: 1, one: 1, two: 2, three: 3, five: 5, ten: 10, 'half an': 0.5 }[m[2]] ?? (+m[2] || 0); return { do: 'record', minutes: n * (/hour/.test(m[3] || '') ? 60 : 1), sound: / with (?!out)/.test(` ${m[1]} ${m[4]}`) }; }
  if (/^(stop|end|finish)( the| my| this)?( screen)? record(ing)?( (the|my) screen)?$/.test(l)) return { do: 'stop_recording' };
  const notes = '(?:take|write|make|start|begin|do)(?: taking| the)?(?: meeting)? (?:notes|minutes)';
  if (new RegExp(`^${notes}(?: (?:of|in|for|during|from|on))?(?: (?:my|the))? next (?:meeting|call)$`).test(l) || /^(record|transcribe) (my|the) next (meeting|call)$/.test(l)) return { do: 'meeting_next' };
  if ((m = new RegExp(`^${notes}(?: (?:of|in|for|during|from|on))? (?:my|this|the|our|a) (?:(.{2,40}) )?(?:meeting|call|conversation)$`).exec(l)) || /^(start|begin|take|do)( the| taking)? meeting notes$/.test(l) || /^(record|transcribe) (this|my|the|our) (meeting|call|conversation)$/.test(l)) return { do: 'meeting_start', ...(m?.[1] && !/^(current|ongoing)$/.test(m[1]) ? { title: `${m[1][0].toUpperCase()}${m[1].slice(1)}` } : {}) };
  if (/^(stop|end|finish)( taking)?( the| my| this)?( meeting)? (notes|note taking|minutes)$/.test(l) || /^(stop|end|finish) (recording|transcribing) (the|this|my) (meeting|call)$/.test(l) || /^(the )?(meeting|call) is over$/.test(l)) return { do: 'meeting_stop' };
  if (/^(cancel|discard|throw away|delete) (the |my )?meeting notes$/.test(l) || /^(cancel|do not|don't) (taking |take )?notes (of|in|for) (my |the )?next (meeting|call)$/.test(l)) return { do: 'meeting_cancel' };
  if (/^(rescue|recover|finish) (the )?(unfinished|interrupted|lost) meeting( notes)?$/.test(l)) return { do: 'meeting_rescue' }; return null;
}

// Apps, windows, tabs and keys. Only sentences that are clearly one of these are handled here.
async function macCommand(t, { control: c, ask, say }) {
  let m; const l = t.toLowerCase().replace(/\s+/g, ' '), go = (tool, args) => c.call(tool, args, { ask }), browser = (u) => go('tabs', { do: 'open', url: u });
  // Clearing space needs no AI: exact copies are compared on this Mac.
  const n5 = digits(l), top = +(/\btop (\d{1,3})\b/.exec(n5)?.[1] || /\b(\d{1,3}) (?:biggest|largest|big|heaviest)\b/.exec(n5)?.[1] || (/\bthe (biggest|largest) (duplicate|copy)\b/.test(l) ? 1 : 0));
  const place = /\b(downloads|desktop|documents|pictures|movies|music)\b/.exec(l)?.[1], tidy = (what) => { say?.(what === 'duplicates' ? 'Comparing your files' : 'Looking for old installers'); return go('files', { do: what, ...(place ? { path: FOLDERS[place] } : {}), ...(top ? { top } : {}) }); };
  if (/\b(duplicates?|double files|identical files|same files?)\b/.test(l) && /^(i want to |i want you to |let's |go and |now )?(find|search|look|check|scan|show|list|delete|remove|clean|clear|get rid|are there|do i have|have i|any)\b/.test(l) && !/\b(contacts?|photos? app|emails?|mails?|tabs?|rows?|lines?|excel|sheet|spreadsheet|songs?|bookmarks?|calendar|events?|notes?)\b/.test(l)) return tidy('duplicates');
  if (/^(free|clear|make)( up)?( some| more)? (disk |storage )?space\b|^free (some |more )?(disk |storage )?space\b|^clean( up)? (my |the )?(mac|disk|storage|downloads|desktop|documents|files|folders)( folder)?$/.test(l)) return tidy('duplicates');
  if (/^(find|delete|remove|clean up|clear|trash)( all)?( the| my)? old installers?$/.test(l)) return tidy('installers');
  if (/^(do|can) you (have )?(access|see|open|read|get to|reach|check|look at|go through|look into)( to)?( all)?( of)? (my |the )?(files|folders|files and folders|folders and files|documents)( on my mac)?$|^(access|see|read) my (files|folders|files and folders)$/.test(l)) { const all = ['Desktop', 'Documents', 'Downloads'], no = all.filter((d) => { try { fs.readdirSync(FOLDERS[d.toLowerCase()].replace('~', process.env.HOME)); return false; } catch (e) { return e.code !== 'ENOENT'; } }); return no.length ? `Not all of them. macOS blocks ${no.join(' and ')}. Allow it in System Settings, Privacy and Security, Files and Folders, Mohit.` : 'Yes. I can read your Desktop, Documents and Downloads, and I ask before I delete anything.'; }
  if (/^(open|close|quit|start|launch|show|play|search|find|delete|send|type|download)$/.test(l) ) return `${l[0].toUpperCase()}${l.slice(1)} what?`;
  if (/^(show|open)( me)?( the| my| your)? error log$/.test(l)) { const f = file('errors.log'); if (!fs.existsSync(f)) return 'There are no errors in the log.'; await exec('/usr/bin/open', ['-e', f]); return 'Here is the error log.'; }
  if (KEYS[l]) return go('act', { do: 'press', keys: [KEYS[l]] });
  if (/^(open )?(a )?new tab$/.test(l)) return go('tabs', { do: 'open' });
  if (/^(refresh|reload)( the| this)?( page| tab)?$/.test(l)) return go('tabs', { do: 'reload' }); if (/^go (back|forward)$/.test(l)) return go('tabs', { do: l.slice(3) });
  if ((m = /^scroll (up|down)( a bit| a little| more| a lot)?$/.exec(l))) return go('act', { do: 'scroll', direction: m[1], amount: / a (bit|little)/.test(l) ? 4 : / lot/.test(l) ? 25 : 10 });
  if ((m = /^type (.+)$/i.exec(t))) return go('act', { do: 'type', text: m[1] });
  if ((m = /^(?:google|search google for) (.+)$/i.exec(t))) return browser(FIND_ON.google + encodeURIComponent(m[1])).then(() => `Here is Google for ${m[1]}.`);
  if ((m = /^(?:search|find|play|look up)(?: for)? (.+) (?:on|in) (?:the )?(google|youtube|amazon|google maps|maps|wikipedia|linkedin|github|spotify)$/i.exec(t)) || (m = /^search (google|youtube|amazon|google maps|maps|wikipedia|linkedin|github|spotify) for (.+)$/i.exec(t))) { const site = FIND_ON[m[2].toLowerCase()] ? m[2] : m[1], q = site === m[2] ? m[1] : m[2]; await browser(FIND_ON[site.toLowerCase()] + encodeURIComponent(q)); return `Here is ${site} for ${q}.`; }

  if ((m = /^(close|quit|exit|kill|force quit|force close|shut down|shut) (?:down )?(.+)$/.exec(l)) && !/ (and|then) /.test(m[2])) {
    const what = m[2].replace(/^(the|my) /, ''), force = /force|kill/.test(m[1]); let n;
    if (/^((this|current) )?tab$/.test(what)) { const f = await c.front(); return /chrome|safari|arc|brave|edge|chromium|vivaldi/i.test(f) ? go('tabs', { do: 'close', match: 'this' }) : go('act', { do: 'press', keys: ['cmd+w'] }); }
    if ((n = /^(all|every|other|all other)( (of )?(the|my))?( open)? tabs?$/.exec(what))) return go('tabs', { do: 'close', match: /other/.test(what) ? 'others' : 'all' });
    if ((n = /^(.+?) tabs?$/.exec(what))) return go('tabs', { do: 'close', match: n[1] });
    if (/^((this|current|active) )?window$|^this$|^it$/.test(what)) return go('act', { do: 'close_window' });
    if (/^(all|every|everything)( (of )?(the|my))?( open)?( apps?| applications?| programs?| windows?)?$/.test(what)) return go('app', { do: 'close', name: 'all' });
    if (/^(this|the|current) (app|application|program)$|^app$/.test(m[2]) || what === 'this app') return go('app', { do: 'close', name: await c.front() });
    if (/^(mac|computer|laptop|macbook|system)$/.test(what)) return null;
    const a = await c.findRunning(what); if (a) return go('app', { do: force ? 'force_quit' : 'close', name: a.name });
    const { matchApp } = await import('./control.mjs'); const known = matchApp(what, [...c.installed().keys()]); if (known) return `${known} is not open.`;
    try { return await go('tabs', { do: 'close', match: what }); } catch { return null; }
  }
  if (/^empty (the |my )?(trash|bin)$/.test(l)) return go('files', { do: 'empty_trash' });
  if ((m = /^(?:uninstall|(?:delete|remove) the (?:app|application)) (.+)$/.exec(l) || /^(?:delete|remove|uninstall) (?:the )?(.+?) (?:app|application)$/.exec(l))) return go('app', { do: 'uninstall', name: m[1] });
  if (/^(what|which) apps are (open|running)$/.test(l)) { const r = await c.running(); return `${r.apps.map((a) => a.name).join(', ')}.`; }
  if ((m = /^(hide|minimi[sz]e|maximi[sz]e) (.+)$/.exec(l))) { const what = m[2].replace(/^(the|my) /, ''), here = /^(this|it|window|this window|this app|current window)$/.test(what), a = here ? null : await c.findRunning(what); if (!here && !a) return null; const name = a?.name || (await c.front()); return m[1] === 'hide' ? go('app', { do: 'hide', name }) : go('act', { do: m[1].startsWith('mini') ? 'minimize' : 'maximize', app: name }); }
  if ((m = /^(?:open|launch|start|switch to|go to|show|show me|bring up|pull up)(?: up)? (.+)$/i.exec(t)) && !/ (and|then|with|in|on) /i.test(m[1])) {
    const what = m[1].replace(/^(the|my) /i, '').replace(/ (dot) /gi, '.').trim(), w = what.toLowerCase(), f = FOLDERS[w.replace(/ folder$/, '')]; let n;
    if (f && (/ folder$/.test(w) || !['music', 'home'].includes(w))) return go('files', { do: 'open', path: f }).then(() => `Opened ${w}.`);
    if ((n = /^(.+?) tab$/.exec(w))) return go('tabs', { do: 'switch', match: n[1] });
    if (/^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(what)) return browser(what).then(() => `Opened ${what}.`);
    const app = await c.openApp(what); if (app) return `Opened ${app}.`;
    if (SITES[w]) return browser(SITES[w]).then(() => `Opened ${what}.`);
  }
  return null;
}

// Its own voice: "change your voice to female", "another voice", "talk slower". Returns what to change and what to say, or null.
const HER = ['heart', 'bella', 'sarah', 'nova'], HIM = ['michael', 'fenrir', 'puck'], named = (s) => `${s[0].toUpperCase()}${s.slice(1)}`;
export function ownVoice(t, now) {
  const l = t.toLowerCase().replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim(), have = [...HER, ...HIM].includes(now.speaker) ? now.speaker : 'heart', her = HER.includes(have), kind = (s) => (HER.includes(s) ? 'female' : 'male');
  if (l.split(' ').length > 16 || /voice ?(mail|memo|note|message|over|training|call|recording)|(learn|train|teach|recogni[sz]e|know|only|record|hear)\b.*voice|\b(my|his|their|this|that) voice/.test(l)) return null;
  const about = /\b(voices?|sound|speak|talk)\b/.test(l), girl = /\b(females?|woman|women|womans|girls?|lady|ladies|feminine)\b/.test(l), boy = /\b(males?|man|men|mans|guys?|boys?|masculine)\b/.test(l), name = [...HER, ...HIM].find((s) => new RegExp(`\\b${s}\\b`).test(l));
  // "Who hath changed your voice to female" is how "could you change" is sometimes heard.
  if (/^(did|do|does|is|are|was|has|have|which|what|who|whose)\b/.test(l) && !/^(who|what|do|have) (hath|has|you|to)? ?changed? your voice to\b/.test(l)) return /\byour? voice\b|\bvoice (do|are|is)\b/.test(l) ? { say: `My voice is ${named(have)}, a ${kind(have)} voice.` } : null;
  if (!about) return null;
  const quick = /\b(faster|quicker|speed up)\b/.test(l), slow = /\b(slower|slow down|more slowly)\b/.test(l), plain = /\bnormal (speed|pace)\b/.test(l), act = /\b(changed?|switch|set|make|use|turn|give|want|need|try|pick|choose|get|speak|talk|sound|like|have)\b/.test(l), voice = /\bvoices?\b/.test(l), like = /\b(sound|speak|talk) (more )?(like|as|with|in) (a|an)\b/.test(l), patch = {};
  if (act && (voice || like) && (girl !== boy || name)) { const list = girl ? HER : HIM; patch.speaker = name || (list.includes(have) ? list[(list.indexOf(have) + 1) % list.length] : list[0]); }
  else if (act && voice && !girl && !boy && (/\b(another|different|other|new|next)\b/.test(l) ? /\b(your|a|an|another|the)\b/.test(l) : /^(change|switch) (your|the) voice( now| again)?$/.test(l))) { const list = /\b(another|different|other|new|next)\b/.test(l) ? (her ? HER : HIM) : her ? HIM : HER; patch.speaker = list[(list.indexOf(have) + 1) % list.length]; }
  if ((quick || slow || plain) && (patch.speaker || (voice && /\byour\b/.test(l)) || /^((can|could) you )?(speak|talk) (a (bit|little) |much )?(faster|quicker|slower|more slowly|at (a )?normal (speed|pace))\b/.test(l))) patch.speed = plain ? 1.05 : Math.round(Math.min(1.5, Math.max(0.75, now.speed + (quick ? 0.15 : -0.15))) * 100) / 100;
  if (!Object.keys(patch).length) return null;
  return { patch, say: [patch.speaker && `Done. This is ${named(patch.speaker)}, a ${kind(patch.speaker)} voice.`, patch.speed && (plain ? 'I speak at normal speed now.' : quick ? 'I speak faster now.' : 'I speak slower now.')].filter(Boolean).join(' ') };
}

// Returns an answer, or null to let the AI take it.
export async function instant(raw, ctx) {
  const t = raw.trim().replace(/^(hey |hi |ok |okay )?(jugaad|mohit)[,:]?\s*/i, '').replace(/[?.!]+$/, '').replace(/^(please |(can|could|would) you (please )?)/i, '').replace(/,? please$/i, '').trim();
  if (!t || t.length > 200 || t.includes('\n')) return null;
  const mac = ctx.platform === 'darwin'; let m;
  const run = async (fn) => (mac ? fn() : MAC_ONLY);

  if (ctx.control?.capture) { const c = captureCommand(t); if (c) { if (c.do === 'meeting_stop' || c.do === 'meeting_rescue') ctx.say?.('Writing the notes'); return ctx.control.call('capture', c, { ask: ctx.ask }); } }
  { const c = ctx.brain?.setConfig && ctx.brain.config?.voice && ownVoice(t, ctx.brain.config.voice); if (c) { if (c.patch) { ctx.brain.setConfig({ voice: c.patch }); ctx.brain.onConfig?.(ctx.brain.config); } return c.say; } }
  // The tasks that are running right now.
  const jobs = ctx.brain?.jobList?.(ctx.me) || [], few = (j) => j.text.split(' ').slice(0, 9).join(' ').replace(/[.?!,]+$/, '');
  if (/^(what('s| is| are) (you )?(doing|working on|running|going on)( (right )?now)?|what are you (doing|working on|up to)( (right )?now| at the moment)?|(task |tasks )?status|how('s| is) it going|are you (still )?(working|busy)( on (it|that|something))?|(show|list) (my |the |your )?(running )?tasks)$/i.test(t)) return !jobs.length ? 'Nothing right now.' : `${jobs.length === 1 ? 'One thing' : `${jobs.length} things`}: ${jobs.map((j) => `${few(j)}${j.needs ? ', which needs your answer' : j.step ? `, now: ${j.step.toLowerCase()}` : ''}`).join('; ')}.`;
  if (jobs.length && (m = /^(?:stop|cancel|abort|end|quit|forget)(?: (.+))?$/i.exec(t))) {
    const w = (m[1] || '').toLowerCase().replace(/^(working on |doing |with )/, ''), last = jobs.reduce((a, b) => (b.at > a.at ? b : a)), halt = (l) => { for (const j of l) ctx.brain.stop(j.id); return l.length > 1 ? `Stopped ${l.length} tasks.` : `Stopped: ${few(l[0])}.`; };
    if (/^(everything|all|all (of )?(it|them|that|this)|(all )?(the |your |my )?tasks|every task)$/.test(w)) return halt(jobs); if (!w || /^(it|that|this|(the )?(last|current|latest) (one|task)|(the |this |that )?task)$/.test(w)) return halt([last]);
    const words = w.replace(/^(the|my|that|this) /, '').split(/\W+/).filter((x) => x.length > 2 && !/^(the|task|job|one|about|and|for)$/.test(x)), hit = jobs.map((j) => [words.filter((x) => j.text.toLowerCase().includes(x)).length, j]).filter(([n]) => n).sort((a, b) => b[0] - a[0])[0]; if (hit && hit[0] >= words.length / 2) return halt([hit[1]]);
  }
  if ((m = /^(?:when|if) i say (.{2,40}?),? (?:i mean|it means|you should hear|understand) (.{1,40})$/i.exec(t)) && ctx.brain?.setConfig) { const c = ctx.brain.config.words; ctx.brain.setConfig({ words: `${c}${c ? ', ' : ''}${m[1].replace(/[",=]/g, '').trim()} = ${m[2].replace(/[",=]/g, '').trim()}` }); ctx.brain.broadcast?.({ type: 'words' }); return `Got it. When I hear ${m[1]}, I read it as ${m[2]}.`; }
  if (/^(what('s| is) the time|what time is it|time)( now)?$/i.test(t)) return `It is ${clock(new Date())}.`;
  if (/^(what('s| is) (the date|today'?s date)|what day is it|date)( today)?$/i.test(t)) return `Today is ${new Date().toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}.`;
  if (/^(how much )?(claude|codex|tokens?|usage|quota|limits?|balance)( do i have| is)?( left| status| remaining)?$/i.test(t)) return ctx.usageText();
  if ((m = /^remember (?:that )?(.+)$/i.exec(t))) return memory.add(m[1]);
  if ((m = /^forget (?:about |that )?(.+)$/i.exec(t)) && !/^(it|this|that)$/i.test(m[1])) return memory.remove(m[1]);
  if (/^what do you remember( about me)?$|^(show|list) (my )?(notes|memory)$/i.test(t)) { const r = memory.list(); return r.length ? r.map((x) => `- ${x}`).join('\n') : 'Nothing yet. Say "remember that ..." to add a note.'; }

  if ((m = /^(?:set |start )?(?:a |an )?(?:timer (?:for )?(.+)|(.+?) timer)$/i.exec(t))) {
    const w = when(`in ${m[1] || m[2]}`.replace('-', ' ')); if (!w) return null;
    ctx.addTimer(w.seconds, 'Timer finished'); return `Timer set. It ends ${due(w.seconds)}.`;
  }
  if ((m = /^remind me (.+)$/i.exec(t))) {
    const w = when(m[1]); if (!w) return null;
    const what = w.rest.replace(/^\s*(to|that|about)\s+/i, '').replace(/\s+/g, ' ').trim().replace(/^(to|that|about)\s+/i, '') || 'Reminder';
    if (mac) { try { await osa(REMIND, what, String(w.seconds)); return `Added to Apple Reminders: ${what}, ${due(w.seconds)}.`; } catch {} }
    ctx.addTimer(w.seconds, what); return `I will remind you ${due(w.seconds)}: ${what}. This one only works while the app is running.`;
  }

  if ((m = /^(?:set )?(?:the )?volume (?:to |at )?(\d{1,3})\s*%?$/i.exec(t))) return run(async () => { const v = Math.min(100, +m[1]); await osa(`set volume output volume ${v}`); return `Volume is ${v}%.`; });
  if ((m = /^(?:turn )?(?:the )?(?:volume|it) (up|down)$|^turn (up|down) the volume$|^(louder|quieter)$/i.exec(t))) return run(async () => { const up = /up|louder/i.test(t); await osa(`set volume output volume ((output volume of (get volume settings)) ${up ? '+' : '-'} 12)`); return up ? 'Louder.' : 'Quieter.'; });
  if (/^(mute|unmute)$/i.test(t)) return run(async () => { const on = /^mute/i.test(t); await osa(`set volume output muted ${on}`); return on ? 'Muted.' : 'Sound is back.'; });
  if (/^(pause|play|resume|stop)( the| some| my)?( music| song)?$/i.test(t)) return run(async () => { const p = /^(play|resume)/i.test(t); if (!p) return (await osa(`set r to ""\nif application "Spotify" is running then\ntell application "Spotify" to pause\nset r to "x"\nend if\nif application "Music" is running then\ntell application "Music" to pause\nset r to "x"\nend if\nreturn r`)) ? 'Paused.' : 'No music app is open.'; await osa(media('play')); return 'Playing.'; });
  if (/^(next|skip|previous|last)( the| this)?( song| track)?$/i.test(t)) return run(async () => { const n = /^(next|skip)/i.test(t); await osa(media(n ? 'next track' : 'previous track')); return n ? 'Next track.' : 'Previous track.'; });
  if (/^(battery|how much battery( do i have)?( left)?|battery (level|status))$/i.test(t)) return run(async () => { const b = await exec('/usr/bin/pmset', ['-g', 'batt']); const p = /(\d+)%; ([^;]+)/.exec(b); return p ? `Battery is at ${p[1]}%, ${p[2]}.` : b; });
  if (/^(lock|sleep)( the| my)?( screen| mac| display)$/i.test(t)) return run(async () => { await exec('/usr/bin/pmset', ['displaysleepnow']); return 'Screen off. It asks for your password if that is set in System Settings.'; });
  if ((m = /^(?:turn )?(?:on |off )?dark mode(?: (on|off))?$/i.exec(t))) return run(async () => { const v = /\bon\b/i.test(t) ? 'true' : /\boff\b/i.test(t) ? 'false' : 'not dark mode'; await osa(`tell application "System Events" to tell appearance preferences to set dark mode to ${v}`); return 'Done.'; });
  if (/^(disk space|how much (disk )?space( do i have)?( left)?|free space)$/i.test(t)) return run(async () => { const c = (await exec('/bin/df', ['-H', '/System/Volumes/Data'])).split('\n')[1].split(/\s+/); return `${c[3]} free of ${c[1]}.`; });
  if (ctx.control && /^(please )?(turn|switch) on fast (browsing|web|browser)( please)?$/i.test(t)) return run(() => ctx.control.fastWeb());
  if (ctx.self) {
    if (/^(?:test (?:my |the )?(?:voice )?approval|approval test)$/i.test(t)) { const yes = await ctx.ask({ kind: 'Mac', voice: true, title: 'Test approval: allow this test?', detail: 'This is a simulation. No files, apps, accounts or settings will change.' }); return yes ? 'Approval test passed. No action was taken.' : 'Approval test denied. No action was taken.'; }
    const { signal } = ctx, l = t.toLowerCase().replace(/^(can|could|will) you /, '').replace(/^(please|just) /, '').replace(/ (please|now)$/, ''), { self, ask, say, brain } = ctx;
    if (/^((auto|self)[ -]?)?(fix|repair|heal)( (yourself|itself|mohit|your ?self|your (bugs|errors|issues|problems|code)))?( automatically)?$/.test(l) && /self|your|mohit|auto/.test(l)) return self.repair({ ask, say, brain, signal });
    if (/^(check|test|diagnose) (yourself|your ?self|what works|if everything works)$|^self[ -]?(check|test)$/.test(l)) return self.report(await self.check(say));
    if (/^(update|upgrade)( (yourself|your ?self|mohit|now|the app|to the (latest|newest|new) version))?( now)?$|^(check for|install|get|download|are there|do)( the| any| your| my)?( (latest|newest|new|last|available))? (updates?|versions?)( (of )?(yourself|mohit)| now)?$/.test(l)) return self.update();
    if (/^(undo|revert|roll back) (the |your )?(last )?(update|repair|fix)$|^go back to the (old|previous|last|earlier) version$/.test(l)) return self.back();
  }
  if (ctx.control) { const r = await macCommand(t, ctx); if (r !== null) return r; }
  if ((m = /^(?:open|launch|go to) ((?:https?:\/\/)?[\w-]+(?:\.[\w-]+)+(?:\/\S*)?)$/i.exec(t))) return run(async () => { await exec('/usr/bin/open', [/^https?:/i.test(m[1]) ? m[1] : `https://${m[1]}`]); return `Opened ${m[1]}.`; });

  if ((m = /^(?:what(?:'s| is) the |how(?:'s| is) the )?weather(?: like)?(?: today| now)?(?: (?:in|for|at) ([\p{L} .'-]{2,50}?))?(?: today| now)?$/iu.exec(t))) {
    const place = m[1] || ctx.homeCity; if (!place) return 'Which city? You can also set a home city in settings.';
    try { return await weather(place); } catch { return null; }
  }
  const v = calc(t.replace(/^(what('s| is)|calculate|compute)\s+/i, '')); if (v !== null) return `${v.toLocaleString('en-US', { maximumFractionDigits: 10 })}`;
  return null;
}

export const pickFolder = () => exec('/usr/bin/osascript', ['-e', 'POSIX path of (choose folder with prompt "Which folder should Mohit work in?")'], 300000).catch(() => '');
export const clipboard = (platform = process.platform) => (platform === 'darwin' ? exec('/usr/bin/pbpaste', []) : Promise.resolve(''));
export const notify = (text, platform = process.platform) => (platform === 'darwin' ? osa('on run argv\ndisplay notification (item 1 of argv) with title "Mohit" sound name "Glass"\nend run', text).catch(() => {}) : Promise.resolve());

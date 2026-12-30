import { Voice, pickVoice } from './voice.js';
const $ = (s) => document.querySelector(s);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const post = async (url, body) => { const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) }); return r.json(); };
const get = async (url) => (await fetch(url)).json();
const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch {} } };
const NAME = { claude: 'Claude', codex: 'ChatGPT', local: 'This Mac', instant: 'Instant' };
let state = null, chatId = null, view = 0;
// Everything that is being answered right now. Several can run at once, also in one chat.
const runs = new Set(), here = () => [...runs].filter((j) => j.chat === chatId);

// Markdown. Everything is escaped first, so answers can never inject HTML.
const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inline = (s) => esc(s).split(/(`[^`]+`)/).map((p) => (/^`[^`]+`$/.test(p) ? `<code>${p.slice(1, -1)}</code>` : p
  .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer noopener">$1</a>')
  .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>'))).join('');
function markdown(src) {
  const out = [], lines = src.split('\n'); let i = 0;
  const cells = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => inline(c.trim()));
  while (i < lines.length) {
    const l = lines[i]; let m;
    if (/^\s*```/.test(l)) { const b = []; i++; while (i < lines.length && !/^\s*```/.test(lines[i])) b.push(lines[i++]); i++; out.push(`<pre><code>${esc(b.join('\n'))}</code></pre>`); continue; }
    if (/^\s*$/.test(l)) { i++; continue; }
    if ((m = /^#{1,6}\s+(.*)/.exec(l))) { out.push(`<h3>${inline(m[1])}</h3>`); i++; continue; }
    if (l.includes('|') && /^\s*\|?[\s:|-]*-[\s:|-]*$/.test(lines[i + 1] || '') && lines[i + 1].includes('|')) { let t = `<tr>${cells(l).map((c) => `<th>${c}</th>`).join('')}</tr>`; i += 2; while (i < lines.length && lines[i].includes('|')) t += `<tr>${cells(lines[i++]).map((c) => `<td>${c}</td>`).join('')}</tr>`; out.push(`<table>${t}</table>`); continue; }
    if ((m = /^\s*([-*+]|(\d+)[.)])\s+/.exec(l))) {
      const tag = m[2] ? 'ol' : 'ul', first = m[2] || 1, b = [];
      while (i < lines.length && /^\s*([-*+]|\d+[.)])\s+/.test(lines[i]) && !!/^\s*\d/.test(lines[i]) === (tag === 'ol')) { let x = lines[i++].replace(/^\s*([-*+]|\d+[.)])\s+/, ''); while (i < lines.length && /^\s{2,}\S/.test(lines[i]) && !/^\s*([-*+]|\d+[.)])\s+/.test(lines[i])) x += ' ' + lines[i++].trim(); b.push(`<li>${inline(x)}</li>`); }
      out.push(`<${tag}${tag === 'ol' ? ` start="${+first}"` : ''}>${b.join('')}</${tag}>`); continue;
    }
    const b = []; while (i < lines.length && lines[i].trim() && !/^\s*(```|#{1,6}\s|[-*+]\s|\d+[.)]\s)/.test(lines[i])) b.push(lines[i++]);
    if (!b.length) b.push(lines[i++]);
    out.push(`<p>${b.map(inline).join('<br>')}</p>`);
  }
  return out.join('');
}

const num = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(n < 1e4 ? 1 : 0)}k` : String(n || 0));
const until = (t) => { const m = Math.max(0, Math.round((t - Date.now()) / 60000)); return m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${Math.floor(m / 1440)} d ${Math.floor((m % 1440) / 60)} h`; };

// Right panel
function drawPlans() {
  const box = $('#plans'); box.replaceChildren();
  let any = false;
  for (const p of state.plans) {
    const s = p.snap, card = el('section', 'plan'), h = el('h3', '', NAME[p.name]);
    if (s?.plan) h.append(' ', el('span', '', s.plan)); card.append(h); if (s?.email) card.append(el('p', 'via', s.email));
    const words = !p.ok ? p.why + (p.resetsAt ? ` Opens in ${until(p.resetsAt)}.` : '') : p.pace >= 1.25 ? 'Plenty left for the time remaining.' : p.pace >= 0.9 ? 'On pace.' : p.pace >= 0.6 ? 'Slightly ahead of pace.' : 'Going fast. Using lighter models.';
    card.append(el('p', !p.ok || p.pace < 0.6 ? 'low' : '', words));
    const tubes = el('div', 'tubes');
    for (const w of (s?.windows || []).filter((x) => !x.model)) {
      any = true;
      const reset = w.resetsAt && w.resetsAt <= Date.now(); const left = Math.max(0, 100 - (reset ? 0 : w.used));
      const t = el('div', 'tube'), g = el('div', 'glass'), f = el('div', 'fill'), k = el('div', 'keep');
      f.style.height = `${left}%`; k.style.height = `${p.reserve}%`; g.append(f, k);
      if (w.resetsAt && !reset) { const time = Math.min(1, (w.resetsAt - Date.now()) / w.length); const line = el('div', 'should'); line.style.bottom = `calc(${p.reserve + (100 - p.reserve) * time}% - 1px)`; g.append(line); }
      g.setAttribute('role', 'img'); g.setAttribute('aria-label', `${NAME[p.name]}, ${w.label}: ${Math.round(left)}% left`);
      t.append(g, el('b', '', `${Math.round(left)}%`), ` ${w.label}`); if (w.resetsAt && !reset) t.title = `Resets in ${until(w.resetsAt)}`;
      tubes.append(t);
    }
    if (tubes.children.length) card.append(tubes);
    box.append(card);
  }
  if (any) box.append(el('p', 'key', 'Yellow is what is left. The line is where it should be by now. The striped part is kept for you.'));

  const d = state.today, t = el('table'); const tr = (a, tag = 'td') => { const r = el('tr'); a.forEach((x) => r.append(el(tag, '', x))); t.append(r); };
  tr(['', 'Answers', 'New', 'Reused'], 'th');
  for (const n of [...state.plans.map((p) => p.name), 'local', 'instant']) tr([NAME[n], String(d[n].answers), n === 'claude' || n === 'codex' ? num(d[n].fresh + d[n].output) : '0', n === 'claude' || n === 'codex' ? num(d[n].cached) : '0']);
  t.title = 'New: tokens read or written for the first time. Reused: tokens served from cache, which count for much less.';
  $('#provider option[value=claude]').hidden = $('#provider option[value=claude]').disabled = !state.config.enabled.claude;
  $('#today').replaceChildren(el('h2', '', 'Tokens today'), t);
  const tm = $('#timers'); tm.replaceChildren(); if (state.timers.length) tm.append(el('h2', '', 'Timers'));
  for (const x of state.timers) { const r = el('div', 'timer', `${x.text}, ${new Date(x.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`), b = el('button', 'plain', 'Cancel'); b.onclick = async () => { state = await post('/api/timers/cancel', { id: x.id }); drawPlans(); }; r.append(b); tm.append(r); }
}
async function reload() { state = await get('/api/state'); drawPlans(); }

// Chats
async function drawChats() {
  const list = await get('/api/chats'); const nav = $('#chats'); nav.replaceChildren();
  for (const c of list) {
    const r = el('div', `chat${c.id === chatId ? ' on' : ''}`), o = el('button', 'open', c.title || 'New chat'), d = el('button', 'del', '×');
    o.onclick = () => openChat(c.id); d.setAttribute('aria-label', `Delete ${c.title}`);
    d.onclick = async () => { if ([...runs].some((j) => j.chat === c.id)) return; if (d.textContent === '×') { d.textContent = 'Delete?'; d.style.opacity = 1; setTimeout(() => { d.textContent = '×'; d.style.opacity = ''; }, 3000); return; } await post('/api/chats/delete', { id: c.id }); if (chatId === c.id) blank(); drawChats(); };
    r.append(o, d); nav.append(r);
  }
}
const IDEAS = [['What can I still spend this week?', 'free'], ['Remind me to stretch in 45 minutes', 'free'], ['Weather', 'free'], ['Summarize my clipboard in three points', 'uses your plan']];
function blank() {
  view++; chatId = null; const b = el('div', 'empty'), lamp = el('button', 'lamp'); lamp.append(el('i')); lamp.setAttribute('aria-label', 'Start talking'); lamp.onclick = () => talk(); b.append(lamp, el('h1', '', desk ? `Say "${state?.config.voice.wake || 'Hey Mohit'}", or type below.` : 'Press the button and talk, or type below.'));
  for (const [t, n] of IDEAS) { const x = el('button', '', t); x.append(el('small', '', n)); x.onclick = () => { $('#text').value = t.startsWith('What can') ? 'usage' : t; submit(); }; b.append(x); }
  $('#log').replaceChildren(b); setBusy(); $('#text').focus(); document.querySelectorAll('.chat.on').forEach((e) => e.classList.remove('on'));
}
function footer(t) {
  const f = el('div', 'via'); if (!t.via) return f;
  f.append(el('b', '', NAME[t.via])); const bits = [];
  if (t.model && t.via !== 'instant') bits.push(t.model); if (t.tier && t.via !== 'instant') bits.push(t.tier);
  if (t.usage && (t.via === 'claude' || t.via === 'codex')) bits.push(`${num(t.usage.input + t.usage.cacheWrite + t.usage.output)} new tokens`);
  f.append(bits.length ? `, ${bits.join(', ')}. ` : '. ', t.reason || ''); return f;
}
function drawTurn(t, box = el('div', 'bot')) {
  box.replaceChildren();
  if (t.steps?.length) { const s = el('ul', 'steps'); t.steps.slice(-30).forEach((x) => s.append(el('li', '', x))); box.append(s); }
  if (t.text) { const b = el('div'); b.innerHTML = markdown(t.text); box.append(b); }
  if (t.stopped) box.append(el('p', 'via', 'Stopped.'));
  if (t.error) { const e = el('div', 'err', t.error + (t.resetsAt ? ` The next one opens in ${until(t.resetsAt)}.` : '')); if (t.canUseReserve) { const b = el('button', '', 'Use my reserve for this message'); b.onclick = () => { b.disabled = true; submit({ text: t.asked, useReserve: true }); }; e.append(b); } box.append(e); }
  box.append(footer(t)); return box;
}
async function openChat(id) {
  const mine = ++view; const c = await get(`/api/chats/${id}`); if (mine !== view || c.error) return;
  chatId = id; const log = $('#log'); log.replaceChildren(); let asked = '';
  for (const t of c.turns) { if (t.role === 'user') { asked = t.text; log.append(el('div', 'me', t.text)); } else log.append(drawTurn({ ...t, asked })); }
  for (const j of here()) log.append(...(j.id === id ? [] : [j.me]), ...j.nodes);
  log.scrollTop = log.scrollHeight; setBusy(); drawChats();
}

// While something runs you can keep asking. Without text in the box the button stops what is running here.
function setBusy() { const l = here(), q = l.some((j) => j.question), typed = $('#text').value.trim(); $('#text').placeholder = q ? 'Type your answer' : l.length ? 'Ask something else meanwhile, or say what to change' : 'Ask, or tell your Mac what to do'; $('#send').textContent = typed ? (q ? 'Answer' : 'Send') : l.length > 1 ? 'Stop all' : l.length ? 'Stop' : 'Send'; document.body.classList.toggle('busy', l.length > 0); }
const halt = (l) => { for (const j of l) if (j.id) post('/api/stop', { chat: j.id }); };

async function submit(over = {}) {
  const open = !over.voice && !over.text && here().find((j) => j.question); if (open && $('#text').value.trim()) { post('/api/answer', { id: open.question.id, text: $('#text').value.trim() }); $('#text').value = ''; size(); return setBusy(); }
  const box = $('#text'), text = (over.text ?? box.value).trim(); if (!text) return;
  const task = $('#task').checked; if (task && !$('#folder').value.trim()) { $('#folder').focus(); if (over.voice) { $('#stage').hidden = true; voice.finish('Choose a folder on screen first, or switch off work in a folder.'); } return; }
  if (!over.text) { box.value = ''; size(); }
  if (!over.voice) voice.hush();
  const log = $('#log'); if (!chatId) { log.replaceChildren(); view++; }
  const me = el('div', 'me', text), bot = el('div', 'bot'), note = el('div', 'via', 'Working'), steps = el('ul', 'steps'), body = el('div');
  const end = el('button', 'halt', 'Stop'); bot.append(steps, body, note, end); log.append(me, bot); log.scrollTop = log.scrollHeight;
  const job = { chat: chatId, id: null, me, nodes: [bot], front: !!over.voice }; runs.add(job); end.onclick = () => halt([job]); setBusy();
  const extra = () => { job.nodes = [bot, ...job.cards]; }; job.cards = new Set();
  let answer = '', frame = 0, final = null;
  const stick = (fn) => { const near = log.scrollHeight - log.scrollTop - log.clientHeight < 90; fn(); if (near) log.scrollTop = log.scrollHeight; };
  const paint = () => { frame = 0; stick(() => { body.innerHTML = markdown(answer); }); };
  const on = (m) => {
    if (m.type === 'chat') { const mineNow = chatId === job.chat; job.chat = m.id; job.id = m.job; if (mineNow) chatId = m.id; setBusy(); drawChats(); }
    else if (m.type === 'text') { answer += m.text; if (job.front) voice.say(m.text); frame ||= requestAnimationFrame(paint); }
    else if (m.type === 'status') note.textContent = m.text;
    else if (m.type === 'route') note.replaceChildren(el('b', '', NAME[m.provider]), `, ${m.model || 'default model'}, ${m.tier}. ${m.reason}`);
    else if (m.type === 'step') { stick(() => steps.append(el('li', '', m.text))); if (job.front) { job.front = false; voice.detach('On it.'); } }
    else if (m.type === 'approval') { if (document.getElementById(`p-${m.id}`)) return; stick(() => permit(m, bot, job)); extra(); if (voice.state !== 'off') { if (job.front) { job.front = false; voice.detach(); } $('#stage').hidden = true; voice.askUser(`I need your OK on screen. ${m.kind === 'Bash' ? 'I want to run a command.' : 'I want to change a file.'} Press allow, or say no.`, { permit: true, voice: false }); } }
    else if (m.type === 'approved') { const c = document.getElementById(`p-${m.id}`); job.cards.delete(c); c?.remove(); extra(); voice.asked(); }
    else if (m.type === 'added') stick(() => steps.append(el('li', '', `You added: ${m.text}`)));
    else if (m.type === 'question') { job.question = m; stick(() => { const c = el('section', 'permit'); c.id = `q-${m.id}`; c.append(el('strong', '', m.text)); const row = el('div', 'pick'); for (const o of m.options) { const b = el('button', '', o); b.onclick = () => { b.disabled = true; post('/api/answer', { id: m.id, text: o }); }; row.append(b); } if (m.options.length) c.append(row); bot.after(c); job.cards.add(c); extra(); }); setBusy(); notifyTitle('Has a question'); if (chatId === job.chat) $('#text').focus(); }
    else if (m.type === 'answered') { const c = document.getElementById(`q-${m.id}`); job.cards.delete(c); c?.remove(); job.question = null; extra(); if (m.text) stick(() => steps.append(el('li', '', `You answered: ${m.text}`))); setBusy(); }
    else if (m.type === 'done') final = m.turn;
    else if (m.type === 'error') final = { error: m.text };
  };
  try {
    const r = await fetch('/api/ask', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat: chatId, text, mode: task ? 'task' : 'chat', folder: $('#folder').value.trim(), permission: $('#permission').value, provider: $('#provider').value, tier: $('#tier').value, ...over }) });
    const rd = r.body.pipeThrough(new TextDecoderStream()).getReader(); let buf = '';
    for (;;) { const { value, done } = await rd.read(); if (done) break; buf += value; const ls = buf.split('\n'); buf = ls.pop(); for (const l of ls) if (l) on(JSON.parse(l)); }
  } catch { final = { error: 'Lost contact with the assistant. Check that it is still running.' }; }
  cancelAnimationFrame(frame); runs.delete(job);
  stick(() => drawTurn({ ...(final || { text: answer }), asked: text }, bot)); setBusy(); reload().catch(() => {}); drawChats().catch(() => {});
  if (over.voice && !job.front) { const later = () => (voice.state === 'off' || final?.stopped ? 0 : voice.free ? voice.announce(final?.error || final?.text || 'Done.') : setTimeout(later, 700)); later(); }
  else if (over.voice) voice.finish(final?.error ? `${final.error}${final.canUseReserve ? ' You can allow the reserve on screen.' : ''}` : final?.stopped ? '' : 'Done.');
  else if ($('#speak').checked && final?.text) read(final.text);
}
function permit(m, before, job) {
  const c = el('section', 'permit'); c.id = `p-${m.id}`; c.append(el('strong', '', m.title)); if (m.reason) c.append(el('div', 'via', m.reason)); if (m.detail) c.append(el('pre', '', m.detail));
  const row = el('div', 'pick'), y = el('button', '', 'Allow once'), n = el('button', 'no', 'Do not allow'); const send = async (yes) => { y.disabled = n.disabled = true; try { const result = await post('/api/approve', { id: m.id, yes }); if (!result.ok) { c.remove(); alertBar('That approval expired. No action was taken.'); } } catch { y.disabled = n.disabled = false; alertBar('Could not send your approval. Please try again.'); } };
  y.onclick = () => send(true); n.onclick = () => send(false); row.append(y, n); c.append(row); before.after(c); job.cards.add(c); notifyTitle('Needs your OK');
}
function notifyTitle(t) { if (!document.hidden) return; document.title = t; addEventListener('visibilitychange', () => { document.title = 'Mohit'; }, { once: true }); }

// Voice
let audio = null;
function chime(kind) {
  try {
    audio ||= new AudioContext(); const t = audio.currentTime;
    ({ wake: [520, 780], sent: [660], sleep: [600, 420] }[kind] || []).forEach((f, i) => { const o = audio.createOscillator(), g = audio.createGain(), at = t + i * 0.09; o.frequency.value = f; g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(0.07, at + 0.015); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.16); o.connect(g).connect(audio.destination); o.start(at); o.stop(at + 0.18); });
  } catch {}
}
const desk = window.desktop; // Present inside the Mac app, where the orb does the talking.
const read = (t) => (desk ? desk.send('say', t) : voice.announce(t));
const lamps = () => document.querySelectorAll('.lamp');
const WORDS = { listening: () => 'Listening', thinking: () => 'Thinking', speaking: () => 'Say "stop" to interrupt', asleep: () => `Say "${state?.config.voice.wake || 'Hey Mohit'}"`, off: () => '' };
const voice = new Voice({
  Rec: window.SpeechRecognition || window.webkitSpeechRecognition, Phrase: window.SpeechRecognitionPhrase, synth: window.speechSynthesis, Utterance: window.SpeechSynthesisUtterance,
  settings: () => ({ lang: state?.config.voiceLang || 'en-US', wake: state?.config.voice.wake || 'Hey Mohit', name: state?.config.voice.name || '', speed: state?.config.voice.speed || 1.05 }),
  on: {
    state: (v) => { document.body.dataset.voice = v; $('#vstate').textContent = WORDS[v](); if (v === 'off') { $('#stage').hidden = true; $('#handsfree').checked = false; } if (v === 'listening') $('#vsaid').textContent = ''; },
    heard: (t) => { $('#vheard').textContent = t; }, saying: (t) => { $('#vsaid').textContent = t; }, chime,
    mouth: () => lamps().forEach((l) => { l.classList.remove('beat'); void l.offsetWidth; l.classList.add('beat'); }),
    submit: (t) => submit({ text: t, voice: true }), stop: () => { const l = [...runs].filter((j) => j.front); for (const j of l) j.front = false; halt(l); }, next: () => { for (const j of runs) j.front = false; }, busy: () => runs.size > 0,
    deny: () => { document.querySelector('.permit .no')?.click(); }, note: (t) => { $('#vnote').textContent = t; }, error: alertBar,
  },
});
async function talk(handsFree = voice.handsFree) {
  if (desk) { desk.send('talk'); return; }
  $('#stage').hidden = false; $('#vsaid').textContent = ''; const e = await voice.prepare();
  if (handsFree && e.mode === 'online' && !state.config.voice.online) { const d = $('#consent'); d.returnValue = 'no'; d.showModal(); await new Promise((r) => d.addEventListener('close', r, { once: true })); if (d.returnValue === 'yes') state = await post('/api/config', { voice: { online: true } }); else handsFree = false; }
  $('#handsfree').checked = handsFree; post('/api/refresh').catch(() => {});
  if (!(await voice.start({ handsFree }))) { $('#stage').hidden = true; return; }
  $('#vnote').textContent = e.mode === 'local' ? `Your voice is recognized on this Mac${e.lang === state.config.voiceLang ? '' : `, using ${new Intl.DisplayNames(['en'], { type: 'language' }).of(e.lang)}`}.` : 'Your voice is recognized by the browser maker\'s online service.';
}
function lampPress() {
  if (voice.state === 'off') talk(false); else if ($('#stage').hidden) $('#stage').hidden = false;
  else if (voice.state === 'asleep') { voice.flush(); voice.listen(); } else if (voice.state === 'speaking') { voice.interrupt(); voice.flush(); voice.listen(); } else if (voice.state === 'listening') voice.sleep();
}
function alertBar(t) { const a = $('#alert'); a.textContent = t; a.hidden = false; clearTimeout(alertBar.t); alertBar.t = setTimeout(() => { a.hidden = true; }, 12000); }
$('#alert').onclick = () => { $('#alert').hidden = true; };

// Wiring
const size = () => { const t = $('#text'); t.style.height = 'auto'; t.style.height = `${t.scrollHeight}px`; };
$('#text').oninput = () => { size(); setBusy(); };
$('#text').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); } else if (e.key === ' ' && !e.repeat && !$('#text').value && voice.state === 'off') { e.preventDefault(); talk(false); } };
addEventListener('keydown', (e) => { if (e.key === 'Escape' && voice.state !== 'off' && !document.querySelector('dialog[open]')) { if (voice.state === 'speaking') lampPress(); else voice.end(); } });
$('#ask').onsubmit = (e) => { e.preventDefault(); if (here().length && !$('#text').value.trim()) halt(here()); else submit(); };
$('#mic').onclick = lampPress; $('#lamp').onclick = lampPress; $('#vend').onclick = () => voice.end(); $('#vchat').onclick = () => { $('#stage').hidden = true; };
$('#handsfree').onchange = (e) => { if (e.target.checked) { if (voice.state === 'off' || voice.engine?.mode !== 'local') talk(true); else voice.handsFree = true; } else if (voice.state === 'asleep') voice.end(); else voice.handsFree = false; };
 $('#new').onclick = blank;
$('#refresh').onclick = async (e) => { e.target.disabled = true; try { state = await post('/api/refresh'); drawPlans(); } finally { e.target.disabled = false; } };
$('#task').onchange = () => { $('#folderbar').hidden = !$('#task').checked; if ($('#task').checked) $('#folder').focus(); };
for (const id of ['folder', 'permission', 'speak']) { const e = $(`#${id}`), v = store.get(id); if (v !== null) { if (e.type === 'checkbox') e.checked = v === '1'; else e.value = v; } e.addEventListener('change', () => store.set(id, e.type === 'checkbox' ? (e.checked ? '1' : '0') : e.value)); }
$('#choose').onclick = async () => { const { folder } = await post('/api/pick-folder'); if (folder) { $('#folder').value = folder; store.set('folder', folder); } $('#text').focus(); };
$('#opensettings').onclick = () => { const c = state.config; $('#s-rx').value = c.reserve.codex; $('#s-rc').value = c.reserve.claude; $('#s-first').value = !c.enabled.claude ? 'only-codex' : !c.enabled.codex ? 'only-claude' : c.prefer; $('#s-quick').checked = c.voice.fast; $('#s-local').value = c.enabled.local ? c.localUse : 'off'; $('#s-city').value = c.homeCity; $('#s-lang').value = c.voiceLang; $('#s-wake').value = c.voice.wake; $('#s-speed').value = [0.9, 1.05, 1.25].reduce((a, b) => (Math.abs(b - c.voice.speed) < Math.abs(a - c.voice.speed) ? b : a)); fillVoices(); if (desk) { $('#s-speaker').value = c.voice.speaker; $('#s-always').checked = c.voice.always; $('#s-control').value = c.control; $('#s-email').value = c.myEmail; $('#s-words').value = c.words; $('#s-mail').value = c.mail; $('#s-lib').checked = c.library.on; $('#s-folders').value = c.library.folders; const l = state.library; $('#libnote').textContent = !l ? '' : l.left ? `${l.files} files found, ${l.left} still to read.` : `${l.files} files are ready to search.`; $('#s-only').checked = c.voice.onlyMe; $('#learn').textContent = ''; $('#teach').textContent = ''; desk.send('info'); } $('#settings').showModal(); };
function fillVoices() { const lang = $('#s-lang').value, box = $('#s-voice'), all = window.speechSynthesis?.getVoices() || [], best = pickVoice(all, lang, state.config.voice.name); box.replaceChildren(...all.filter((v) => v.lang.startsWith(lang.slice(0, 2)) && v.localService !== false).map((v) => new Option(`${v.name} (${v.lang})`, v.name, false, v === best))); if (!box.options.length) box.append(new Option('No voice installed', '')); }
for (const e of document.querySelectorAll(desk ? '[data-web]' : '[data-app]')) e.hidden = true;
// The training itself is a card next to the orb.
const openVoiceTraining = () => { if ($('#settings').open) $('#settings').close(); desk?.send('train'); };
$('#voice-training').onclick = openVoiceTraining;
if (desk) {
  $('#a-access').onclick = () => desk.send('need', 'accessibility'); $('#a-screen').onclick = () => desk.send('need', 'screen'); $('#s-fast').onclick = () => { $('#fastnote').textContent = 'Switching it on. Chrome comes to the front for a moment.'; desk.send('fastweb'); }; $('#s-mailset').onclick = () => desk.send('mailsetup'); $('#a-restart').onclick = () => desk.send('restart'); addEventListener('focus', () => desk.send('info')); setInterval(() => { if (!$('#access').hidden) desk.send('info'); }, 2500); setTimeout(() => desk.send('info'), 600);
  $('#s-learn').onclick = openVoiceTraining; $('#s-login').onchange = (e) => desk.send('login', e.target.checked);
  desk.on((n, v) => { if (n === 'note') $('#fastnote').textContent = v; if (n === 'run') setTimeout(() => submit({ text: v }), 900); if (n === 'info') { const show = !(v.access && v.screen) && state?.config.control !== 'off'; $('#access').hidden = !show; $('#a-access').disabled = v.access; $('#a-access').textContent = v.access ? 'Clicking and typing is on' : 'Allow clicking and typing'; $('#a-screen').disabled = v.screen; $('#a-screen').textContent = v.screen ? 'Seeing apps is on' : 'Allow seeing apps'; $('#s-login').checked = v.login; $('#s-only').disabled = !v.learned; $('#s-learn').textContent = v.learned ? 'Train my voice again' : 'Learn my voice'; } if (n === 'learn' && v.done) { $('#s-only').checked = true; desk.send('info'); } });
}
$('#s-lang').onchange = fillVoices; window.speechSynthesis?.addEventListener?.('voiceschanged', () => { if ($('#settings').open) fillVoices(); });
$('#s-try').onclick = () => { if (desk) { desk.send('try', { speaker: $('#s-speaker').value, speed: +$('#s-speed').value }); return; } const u = new SpeechSynthesisUtterance({ de: 'Hallo, so klinge ich.', hi: 'नमस्ते, मेरी आवाज़ ऐसी है।' }[$('#s-lang').value.slice(0, 2)] || 'Hello, this is how I sound.'); u.voice = speechSynthesis.getVoices().find((v) => v.name === $('#s-voice').value) || null; u.lang = u.voice?.lang || $('#s-lang').value; u.rate = +$('#s-speed').value; speechSynthesis.cancel(); speechSynthesis.speak(u); };
$('#s-save').onclick = async () => { const l = $('#s-local').value, first = $('#s-first').value; state = await post('/api/config', { ...(first.startsWith('only-') ? {} : { prefer: first }), ...(desk ? { control: $('#s-control').value, myEmail: $('#s-email').value.trim(), words: $('#s-words').value, mail: $('#s-mail').value, library: { on: $('#s-lib').checked, folders: $('#s-folders').value } } : {}), reserve: { codex: +$('#s-rx').value, claude: +$('#s-rc').value }, enabled: { local: l !== 'off', claude: first !== 'only-codex', codex: first !== 'only-claude' }, voice: { wake: $('#s-wake').value, speed: +$('#s-speed').value, ...(desk ? { speaker: $('#s-speaker').value, fast: $('#s-quick').checked, always: $('#s-always').checked, onlyMe: $('#s-only').checked } : { name: $('#s-voice').value }) }, ...(l !== 'off' ? { localUse: l } : {}), homeCity: $('#s-city').value.trim(), voiceLang: $('#s-lang').value }); drawPlans(); };

const ev = new EventSource('/api/events'); let lag;
ev.onmessage = (e) => { const m = JSON.parse(e.data); if (m.type === 'usage') { clearTimeout(lag); lag = setTimeout(() => reload().catch(() => {}), 150); } if (m.type === 'chats' && ![...runs].some((j) => j.chat === m.id)) { clearTimeout(ev.t); ev.t = setTimeout(() => { drawChats(); if (m.id === chatId && !here().length) openChat(chatId); }, 300); } if (m.type === 'alert') { alertBar(m.text); if (!desk && ($('#speak').checked || voice.state !== 'off')) voice.announce(m.text); } };
await reload(); blank(); await drawChats();
post('/api/refresh').then((s) => { state = s; drawPlans(); }).catch(() => {});
setInterval(() => { if (!document.hidden) post('/api/refresh').then((s) => { state = s; drawPlans(); }).catch(() => {}); }, 300000);

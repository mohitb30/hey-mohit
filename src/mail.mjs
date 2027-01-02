// Sends email the cheapest way that works: the Mail app in one step if it is open and set up,
// otherwise Gmail in the browser you are signed in to.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { file, readJson, writeJson } from './config.mjs';

const osa = (script, ...args) => new Promise((ok, no) => execFile('/usr/bin/osascript', ['-e', script, ...args], { timeout: 90000 }, (e, out, err) => (e ? no(new Error(String(err || e.message).trim().split('\n').pop().replace(/^.*execution error: /, ''))) : ok(String(out).trim()))));
const nap = (ms) => new Promise((ok) => setTimeout(ok, ms));
const plain = (t) => String(t).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
// Spoken addresses are often misheard by a letter or two. One that is nearly yours is yours.
export function mine(x, me) { if (!me) return false; const [a, d] = x.toLowerCase().split('@'), [b, e] = me.toLowerCase().split('@'); if (d !== e || b.length < 8) return a === b && d === e; let r = [...Array(b.length + 1).keys()]; for (let i = 1; i <= a.length; i++) { const n = [i]; for (let j = 1; j <= b.length; j++) n[j] = Math.min(r[j] + 1, n[j - 1] + 1, r[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); r = n; } if (r[b.length] <= 2) return true;
  // Or it sounds the same: alecriverra30, alexrivira30.
  const bones = (t) => t.replace(/[aeiouyhw.]/g, '').replace(/d/g, 't').replace(/(.)\1+/g, '$1'); return bones(a).length > 4 && bones(a) === bones(b); }
export const ADDRESS = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[a-z]{2,}$/i;
const ACCOUNTS = `tell application "Mail" to set l to email addresses of every account
set o to ""
repeat with a in l
repeat with x in a
set o to o & x & linefeed
end repeat
end repeat
return o`;
// The words are handed over as arguments, never pasted into the script.
const SEND = `on run argv
set AppleScript's text item delimiters to linefeed
set people to text items of (item 1 of argv)
set files_ to text items of (item 5 of argv)
tell application "Mail"
set m to make new outgoing message with properties {subject:(item 2 of argv), content:(item 3 of argv) & return & return, visible:false}
if (item 4 of argv) is not "" then set sender of m to (item 4 of argv)
tell m
repeat with p in people
make new to recipient at end of to recipients with properties {address:(contents of p)}
end repeat
repeat with f in files_
if (contents of f) is not "" then tell content to make new attachment with properties {file name:(POSIX file (contents of f))} at after last paragraph
end repeat
end tell
delay 2
send m
end tell
end run`;
export const COPY_FILES = `ObjC.import('AppKit'); function run(a){ const p = $.NSPasteboard.generalPasteboard; p.clearContents; p.writeObjects($(a.map((f) => $.NSURL.fileURLWithPath(f)))); return ''; }`;

export async function send(control, a, must) {
  const c = control.settings?.() || {}, me = c.myEmail || '', to = [a.to].flat().flatMap((x) => String(x || '').split(/[,;]\s*/)).map((x) => x.trim()).filter(Boolean).map((x) => (/^(me|myself|my email)$/i.test(x) || mine(x, me) ? me : x));
  if (!to.length || to.some((x) => !ADDRESS.test(x))) throw new Error(me || !to.includes('') ? 'Give a full email address.' : 'Ask for the email address. It can be saved in Settings, My email.');
  const subject = String(a.subject || '').replace(/[\r\n]+/g, ' ').trim(), body = String(a.body || ''), files = [a.attach].flat().filter(Boolean).map((f) => control.where(f)); if (!subject && !body && !files.length) throw new Error('The email is empty.');
  for (const f of files) if (!fs.existsSync(f)) throw new Error(`${f} does not exist.`); if (files.reduce((n, f) => n + fs.statSync(f).size, 0) > 24e6) throw new Error('The attachments are over 25 MB, which is too large for email.');
  // Sending something to yourself needs no question.
  if (!to.every((x) => me && x.toLowerCase() === me.toLowerCase())) await must({ kind: 'Mac', voice: true, title: `Send this email to ${to.join(', ')}?`, detail: `Subject: ${subject}\n${files.map((f) => `Attached: ${path.basename(f)}\n`).join('')}\n${body}` });

  // Once the Mail app has worked with your address, it is used from then on, also when it is closed.
  const want = a.with || c.mail || 'auto', { apps } = await control.running(), known = readJson(file('mail.json'), {});
  if (want === 'mail' || (want === 'auto' && (known.from === me || known.try || apps.some((x) => /\/Mail\.app$/.test(x.path))))) {
    if (known.try || known.from) await control.exec('/usr/bin/open', ['-gj', '-a', 'Mail']).then(() => nap(control.pause ?? 2500)).catch(() => {});
    const has = (await control.osa(ACCOUNTS).catch(() => '')).split('\n').filter(Boolean), from = has.find((x) => x.toLowerCase() === me.toLowerCase()) || '';
    if (want === 'mail' ? has.length : from) { await control.osa(SEND, to.join('\n'), subject, body, from, files.join('\n')); if (from) writeJson(file('mail.json'), { from }); return `Sent to ${to.join(', ')} with the Mail app.`; }
    if (want === 'mail') throw new Error('The Mail app has no account yet. Use with "gmail" instead.');
  }
  return gmail(control, { to, subject, body, files, me });
}

// The quick way: works inside the Gmail page, so no window, mouse or file dialog is involved.
async function inPage(control, b, { to, files, wait }) {
  const yes = async () => {}, look = (has) => control.pages.send(b, { has, tab: control.tab?.[b] }), names = files.map((f) => path.basename(f)); let body = '';
  for (let i = 0; i < 25 && !body; i++) { await wait(700); const r = await control.pages.send(b, { tab: control.tab?.[b] }); if (/accounts\.google\.com/.test(r.look?.url || '')) return ''; for (const w of ['Message Body', 'Nachrichtentext']) if (r.look?.lines.some((l) => l.includes(`field "${w}`))) body = w; } if (!body) return '';
  if (files.length) { for (const f of files) await control.web({ browser: b, allowed: true, steps: [{ do: 'attach', on: body, path: f }] }, yes); let ok = false; for (let i = 0; i < 40 && !ok; i++) { await wait(700); const r = await look(names); ok = r.has.length > 0 && r.has.every(Boolean) && !r.busy; if (i === 14 && !r.has.some(Boolean)) return ''; } if (!ok) return ''; await wait(800); }
  await control.web({ browser: b, steps: [{ do: 'click', on: body === 'Message Body' ? 'Send' : 'Senden' }] }, yes);
  for (let i = 0; i < 20; i++) { await wait(600); const r = await look(['Message sent', 'Nachricht gesendet', 'Your message has been sent']).catch(() => null); if (r?.has?.some(Boolean)) return `Sent to ${to.join(', ')} with Gmail${names.length ? `, with ${names.join(' and ')} attached` : ''}.`; }
  const e = new Error('I pressed Send in Gmail but saw no confirmation. Check the Sent folder before sending it again.'); e.sent = true; throw e;
}

// Gmail in the browser: opens a filled-in email, adds the files, checks that they are there, then sends.
async function gmail(control, { to, subject, body, files, me }) {
  const wait = (ms) => nap(control.pause ?? ms), url = `https://mail.google.com/mail/?${/@gmail\.com$/i.test(me) ? `authuser=${encodeURIComponent(me)}&` : ''}view=cm&fs=1&to=${encodeURIComponent(to.join(','))}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  if (url.length > 7500) throw new Error('The text is too long for this. Put it in a file, attach that, and keep the email short.');
  let b = await control.browser(), at = null, page = null; const BODY = ['Message Body', 'Nachrichtentext', 'Body']; await control.grab?.(); await control.newTab(b, url); control.drop?.();
  const quick = await inPage(control, b, { to, files, wait }).catch((e) => { if (control.pages.off || !e.sent) return ''; throw e; }); if (quick) return quick;
  // From here on it needs the mouse and keyboard, so other tasks wait.
  await control.grab?.(); await control.showTab?.(b);
  // Ready when the email window itself can be seen, not just when the page has a title.
  for (let i = 0; i < 20 && !at; i++) {
    await wait(1000); const { front } = await control.running(); if (/^gmail$/i.test(front)) b = front;
    page = await control.look(b).catch(() => null); if (page) at = BODY.map((x) => control.spot(page.spots, x)).find(Boolean) || null;
    if (page && !at && /choose an account|konto ausw|sign in to continue|enter your password/i.test(page.text)) throw new Error(`Gmail is asking to sign in. The user needs to sign in as ${me || 'themselves'} in ${b} once, then ask again.`);
  }
  if (!at) throw new Error(`The email box in Gmail was not found, so nothing was sent. In ${b} I saw ${page?.spots.size || 0} things; buttons: ${[...(page?.spots.values() || [])].filter((x) => x.can && x.said).slice(0, 25).map((x) => x.said.slice(0, 24)).join(', ')}`);
  if (files.length) {
    const names = files.map((f) => plain(path.parse(f).name).slice(0, 24)), has = async (n) => { for (let i = 0; i < n; i++) { await wait(1200); page = await control.look(b).catch(() => page); const t = plain([...page.spots.values()].map((s) => `${s.label} ${s.value}`).join(' ')); if (names.every((x) => t.includes(x))) return true; } return false; };
    const best = readJson(file('paste.json'), {}).how ?? 0; let there = false;
    for (const how of [...new Set([best, 0, 1, 2])]) {
      if (there) break; try { for (const f of files) { await control.point(at.x + at.w / 2, at.y + Math.min(at.h / 2, 60), b); await control.copyFile(f, how); await wait(300); await control.press('cmd+v', b); await wait(900); } there = await has(how === best ? 5 : 3); } catch {}
    }
    if (!there) for (const f of files) { const clip = control.spot(page.spots, 'Attach files') || control.spot(page.spots, 'Dateien anh\u00e4ngen'); if (!clip) break; await control.point(clip.x + clip.w / 2, clip.y + clip.h / 2, b); await wait(1500); await control.pickFile(f, b); there = await has(8); }
    if (!there) throw new Error('The file did not attach, so nothing was sent. The filled-in email is still open.');
    for (let i = 0; i < 20 && /uploading|wird hochgeladen/i.test(page.text); i++) { await wait(1500); page = await control.look(b); } await wait(2500);
  }
  await control.press('cmd+Return', b);
  for (let i = 0; i < 6; i++) { await wait(1200); const t = await control.look(b).catch(() => null); if (t && /message sent|nachricht gesendet|has been sent/i.test(t.text)) return `Sent to ${to.join(', ')} with Gmail.`; if (t && t.spots.size > 5 && !BODY.some((x) => control.spot(t.spots, x))) return `Sent to ${to.join(', ')} with Gmail: the email window closed.`; }
  return 'Pressed send in Gmail, but the email window is still open. Use see to check what it says before telling the user it was sent. Do not send it again.';
}
// Reads the newest emails. It changes nothing, so it needs no question.
const INBOX = `on run argv
set n to (item 1 of argv) as integer
set out to ""
with timeout of 40 seconds
tell application "Mail"
set total to count of messages of inbox
if total < n then set n to total
repeat with i from 1 to n
set m to message i of inbox
set out to out & (date received of m as string) & " | " & (sender of m) & " | " & (subject of m) & linefeed
end repeat
end tell
end timeout
return out
end run`;
export async function inbox(control, a = {}) {
  const c = control.settings?.() || {}, me = c.myEmail || '', known = readJson(file('mail.json'), {}), find = String(a.find || '').slice(0, 120), wait = (ms) => nap(control.pause ?? ms);
  if (a.with !== 'gmail' && (c.mail === 'mail' || known.from === me)) { const t = await control.osa(INBOX, find ? '60' : '15').catch(() => ''), l = t.split('\n').filter((x) => x.trim() && (!find || plain(x).includes(plain(find)))); if (l.length) return `Newest emails in the Mail app:\n${l.slice(0, 15).join('\n')}`; }
  const url = `https://mail.google.com/mail/?${/@gmail\.com$/i.test(me) ? `authuser=${encodeURIComponent(me)}` : ''}#${find ? `search/${encodeURIComponent(find)}` : 'inbox'}`, b = await control.browser();
  await control.grab?.(); let seen = '';
  try {
    await control.newTab(b, url); await control.showTab?.(b);
    for (let i = 0; i < 12; i++) {
      await wait(1000); const page = await control.look(b).catch(() => null); if (!page) continue; seen = page.text;
      if (/choose an account|konto ausw|sign in to continue|enter your password/i.test(seen)) throw new Error(`Gmail is asking to sign in. The user needs to sign in as ${me || 'themselves'} in ${b} once.`);
      if (i > 2 && /\b(inbox|posteingang|compose|schreiben)\b/i.test(seen) && page.spots.size > 25) return `Gmail in ${b}, as it is on the screen now. Tell the user the senders and subjects that matter, and do not open emails unless asked:\n${seen.slice(0, 9000)}`;
    }
  } finally { control.drop?.(); }
  throw new Error(`I could not read Gmail in ${b}. Another window may be in front of it. Tell the user, and do not try other ways. What I saw: ${seen.replace(/\s+/g, ' ').slice(0, 300)}`);
}
export { osa };

import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mac-'))); process.env.HOME = home; process.env.JUGAAD_HOME = path.join(home, '.jugaad');
const { Control, matchApp, TOOLS } = await import('../src/control.mjs'); const { instant } = await import('../src/instant.mjs'); const docs = await import('../src/docs.mjs'); const { Voice, saidStop } = await import('../web/voice.js'); const { createServer } = await import('../src/server.mjs'); const { mcpKey } = await import('../src/mcp.mjs'); const { ensureHome } = await import('../src/config.mjs'); ensureHome();
for (const d of ['Apps', 'Documents', 'Downloads', 'Desktop', '.ssh', 'Library/Keychains']) fs.mkdirSync(path.join(home, d), { recursive: true });
for (const a of ['Google Chrome', 'Calculator', 'Notes', 'WhatsApp', 'Microsoft Word', 'Slack', 'Visual Studio Code', 'Terminal', 'Mail']) fs.mkdirSync(path.join(home, 'Apps', `${a}.app`));

// A pretend Mac that records what it was told to do.
function mac({ front = 'Google Chrome', open = ['Google Chrome', 'Notes', 'Slack', 'WhatsApp', 'Terminal'], url = 'https://mail.google.com/x' } = {}) {
  const did = [], answers = []; let yes = true; const tabs = [['Inbox', url], ['YouTube', 'https://youtube.com/a'], ['Docs', 'https://docs.google.com/b']];
  let now = front, late = 0; const pid = (n) => open.indexOf(n) + 100;
  const run = async (code, ...a) => { if (code.includes('activateWithOptions')) { did.push(['front', +a[0]]); now = open[a[0] - 100]; return ''; } if (code.includes('CGWindowList')) return JSON.stringify(c.cover || { name: now, pid: pid(now) }); if (code.includes("argv; let n = 0")) { did.push([a[0], a[2]]); return '1'; } if (code.includes('frontmostApplication')) return JSON.stringify({ front: now, pid: pid(now), apps: open.map((name) => ({ name, pid: pid(name), path: path.join(home, 'Apps', `${name}.app`) })) }); if (a[1] === 'list') return JSON.stringify({ rows: tabs.map(([title, u], t) => ({ w: 0, t, title, url: u, on: t === 0 })) }); did.push(['tabs', ...a.slice(1)]); return '{}'; };
  const seen = `UI Elements\nButtons (3 found, 3 actionable):\n  B1 - "Send" - at (10, 10) size 50×20\n  B2 - "Bold" - at (100, 10) size 50×20\n  B3 - "Buy now" - at (200, 10) size 50×20\n  T1 - "Password" - at (300, 10) size 50×20`;
  const hands = { call: async (tool, args) => { did.push([tool, args]); return { content: [{ type: 'text', text: tool === 'see' ? seen : 'ok' }] }; } };
  const c = new Control({ platform: 'darwin', hands, trash: async (f) => { did.push(['trash', f]); fs.rmSync(f, { recursive: true }); }, run, roots: [path.join(home, 'Apps')] }); c.exec = async (cmd, a) => { did.push(['open', ...a]); };
  const ask = async (q) => { answers.push(q); return yes; }; c.pause = 1; return { c, did, asked: answers, ask, no: () => { yes = false; }, say: (t) => instant(t, { platform: 'darwin', homeCity: 'Munich', addTimer() {}, usageText: () => '', control: c, ask }), do: (n, a) => c.call(n, a, { ask, quick: async () => null }) };
}

test('app names are found the way people say them', () => {
  const all = ['Google Chrome', 'Chrome Remote Desktop', 'Visual Studio Code', 'Notes', 'Microsoft Word', 'WhatsApp', 'Calculator', 'System Settings', 'zoom.us'];
  for (const [said, app] of [['chrome', 'Google Chrome'], ['the calculator', 'Calculator'], ['vs code', 'Visual Studio Code'], ['whats app', 'WhatsApp'], ['Calculater', 'Calculator'], ['word', 'Microsoft Word'], ['settings', 'System Settings'], ['zoom', 'zoom.us'], ['notes app', 'Notes']]) assert.equal(matchApp(said, all), app, said);
  for (const x of ['a letter to my boss', 'no', 'the report', '']) assert.equal(matchApp(x, all), null, x);
});
test('open, close and switch need no AI', async () => {
  let m = mac(); assert.equal(await m.say('open chrome'), 'Opened Google Chrome.'); assert.match(m.did[0][2], /Google Chrome\.app$/);
  assert.equal(await m.say('close notes'), 'Closed Notes. It may ask about unsaved work.'); assert.deepEqual(m.did.at(-1), ['quit', 'Notes']);
  assert.equal(await m.say('Quit Slack.'), 'Closed Slack. It may ask about unsaved work.'); assert.equal(await m.say('close word'), 'Microsoft Word is not open.');
  assert.equal(await m.say('close this tab'), 'Closed Inbox.'); assert.equal(await m.say('close the youtube tab'), 'Closed YouTube.'); assert.deepEqual(m.did.at(-1), ['tabs', 'close', '[[0,1]]']);
  assert.match(await m.say('search cats on youtube'), /youtube for cats/); assert.match(m.did.at(-1)[2], /search_query=cats/); assert.equal(await m.say('go to github.com'), 'Opened github.com.'); await m.say('open my downloads folder'); assert.equal(m.did.at(-1)[1], path.join(home, 'Downloads'));
  assert.equal(m.asked.length, 0); await m.say('close all apps'); assert.equal(m.asked.length, 1); assert.deepEqual(m.did.filter((d) => d[0] === 'quit').length, 7);
  for (const t of ['open the pdf Sam sent me', 'close the deal with Acme and write a note', 'open a new chapter in my book']) assert.equal(await m.say(t), null, t);
});
test('risky steps ask first, everyday ones do not', async () => {
  const m = mac(); await m.do('see', {}); await m.do('act', { do: 'click', on: 'B2' }); await m.do('act', { do: 'type', text: 'Please send the report' }); assert.equal(m.asked.length, 0);
  await m.do('act', { do: 'click', on: 'B1' }); assert.equal(m.asked.length, 1); assert.equal(m.asked[0].voice, true); assert.match(m.asked[0].detail, /Please send the report/);
  await m.do('act', { do: 'click', x: 220, y: 20 }); assert.match(m.asked[1].title, /Buy now/); assert.equal(m.asked[1].voice, false);
  await m.do('act', { do: 'press', keys: ['cmd+Return'] }); assert.match(m.asked[2].title, /Send this/); await m.do('act', { do: 'type', app: 'WhatsApp', text: 'hi\n' }); assert.equal(m.asked.length, 4);
  await assert.rejects(m.do('act', { do: 'type', on: 'T1', text: 'x' }), /do not type passwords/); await m.do('act', { do: 'type', app: 'Terminal', text: 'ls' }); assert.equal(m.asked[4].voice, undefined);
  await m.do('script', { language: 'shell', code: 'true', why: 'x' }).catch(() => {}); assert.equal(m.asked.length, 6);
  m.no(); const before = m.did.length; await assert.rejects(m.do('act', { do: 'click', on: 'B1' }), /said no/); assert.equal(m.did.length, before);
});
test('files: create, edit, undo, move, trash', async () => {
  const m = mac(), f = path.join(home, 'Documents/a.txt'), get = () => fs.readFileSync(f, 'utf8'); await m.do('files', { do: 'write', path: '~/Documents/a.txt', text: 'one two' }); assert.equal(get(), 'one two');
  await m.do('files', { do: 'edit', path: '~/Documents/a.txt', changes: [{ find: 'two', to: '2' }] }); assert.equal(get(), 'one 2'); await assert.rejects(m.do('files', { do: 'edit', path: f, changes: [{ find: 'zzz', to: '' }] }), /not in the file/);
  await m.do('files', { do: 'undo' }); assert.equal(get(), 'one two'); assert.equal(m.asked.length, 0); assert.equal(await m.do('files', { do: 'find', name: 'a.txt' }), '~/Documents/a.txt');
  await m.do('files', { do: 'rename', path: f, to: 'b.txt' }); await m.do('files', { do: 'copy', path: '~/Documents/b.txt', to: '~/Desktop' }); await assert.rejects(m.do('files', { do: 'copy', path: '~/Documents/b.txt', to: '~/Desktop' }), /already exists/);
  await m.do('files', { do: 'trash', path: '~/Documents/b.txt' }); assert.equal(m.asked.length, 1); assert.match(m.asked[0].title, /b\.txt to the Trash/); assert.equal(fs.existsSync(path.join(home, 'Documents/b.txt')), false);
  fs.symlinkSync(path.join(home, '.ssh'), path.join(home, 'Documents/link'));
  for (const p of ['~/.ssh/id', '~/Library/Keychains/x', '/etc/passwd', '~', '~/Documents', '~/Documents/link/id', '~/Documents/../.ssh/id']) await assert.rejects(m.do('files', { do: 'trash', path: p }), /off limits|only work|main folders/, p);
  await assert.rejects(m.do('files', { do: 'download', url: 'http://127.0.0.1:4477/x' }), /cannot be downloaded/); await assert.rejects(m.do('files', { do: 'download', url: 'file:///etc/passwd' }), /cannot be downloaded/);
  await m.do('files', { do: 'write', path: '~/Desktop/x.command', text: 'ls' }); assert.equal(m.asked.length, 2); assert.equal(m.asked[1].voice, undefined);
});
test('Excel files can be made, read and changed', async () => {
  const f = path.join(home, 'Documents/t.xlsx'); await docs.write(f, 'Item,Price\n"Tea, green",3.5\nMilk,2\nTotal,=SUM(B2:B3)'); let t = await docs.read(f); assert.match(t, /A2: Tea, green \| B2: 3\.5/); assert.match(t, /=SUM\(B2:B3\)/);
  await docs.edit(f, [{ cell: 'B3', to: '4' }, { cell: 'D9', to: 'new' }, { cell: 'A5', to: 'x & y' }, { find: 'Milk', to: 'Oat milk' }]); t = await docs.read(f); assert.match(t, /A3: Oat milk \| B3: 4/); assert.match(t, /D9: new/); assert.match(t, /A5: x & y/);
});
test('stop is told apart from its own voice', () => {
  for (const t of ['Stop.', 'okay stop', 'and the beer gardens stop it', 'shut up', 'hold on', "that's enough"]) assert.equal(saidStop(t, 'known for its beer gardens.'), true, t);
  assert.equal(saidStop('the bus stop is near', 'The bus stop is near the park.'), false); assert.equal(saidStop('the bus stop stop', 'The bus stop is near the park.'), true); for (const t of ['nonstop fun', 'the waiter came', 'what next']) assert.equal(saidStop(t), false, t);
});
test('the tool line is closed to everyone else', async () => {
  const m = mac(), app = createServer({ port: 0, brainOptions: { platform: 'test', control: m.c } }), { port } = await app.start(), go = (key, method, params = {}, chat = 'abc') => fetch(`http://127.0.0.1:${port}/mcp?chat=${chat}`, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  assert.equal((await go('wrong', 'tools/list')).status, 401); assert.equal((await go(app.token, 'tools/list')).status, 401); assert.equal((await (await go(mcpKey, 'tools/list')).json()).result.tools.length, TOOLS.length);
  const r = await (await go(mcpKey, 'tools/call', { name: 'app', arguments: { do: 'list' } })).json(); assert.equal(r.result.isError, true); assert.match(r.result.content[0].text, /no running request/); assert.equal((await fetch(`http://127.0.0.1:${port}/api/state`, { headers: { authorization: `Bearer ${mcpKey}` } })).status, 401); app.stop();
});

test('new apps are learned on their own and tips are kept', async () => {
  const m = mac(), dir = path.join(home, 'Apps/Paint Pot.app/Contents'); fs.mkdirSync(path.join(dir, 'Resources'), { recursive: true });
  const info = (v) => fs.writeFileSync(path.join(dir, 'Info.plist'), `<plist><dict>\n\t<key>CFBundleIdentifier</key>\n\t<string>com.paint.pot</string>\n\t<key>CFBundleShortVersionString</key>\n\t<string>${v}</string>\n\t<key>LSApplicationCategoryType</key>\n\t<string>public.app-category.graphics-design</string>\n\t<key>OSAScriptingDefinition</key>\n\t<string>P.sdef</string>\n\t<key>CFBundleDocumentTypes</key>\n\t<array>\n\t\t<dict><key>CFBundleTypeExtensions</key><array><string>ppot</string><string>png</string></array></dict>\n\t</array>\n</dict></plist>`);
  info('1.0'); fs.writeFileSync(path.join(dir, 'Resources/P.sdef'), '<dictionary><suite><command code="x" name="flip canvas"/><class name="layer" code="l"/></suite></dictionary>'); m.c.apps.plist = async (f) => fs.readFileSync(f, 'utf8');
  await m.c.apps.watch(m.c); assert.match(m.c.about('make a logo in paint pot please'), /Paint Pot 1\.0, graphics design\nOpens: ppot, png\nAppleScript commands: flip canvas/); assert.equal(m.c.about('make a logo please'), '');
  await m.do('app', { do: 'tip', name: 'paint pot', text: 'Export is under File > Share.' }); info('2.0'); fs.utimesSync(path.join(dir, 'Info.plist'), 9e8, 9e8); await m.c.apps.learn('Paint Pot', path.dirname(dir)); assert.match(m.c.about('open paint pot'), /2\.0[^]*Export is under File/);
  await m.do('app', { do: 'forget', name: 'paint pot' }); assert.equal(m.c.about('paint pot'), '');
  const n = m.asked.length; for (const code of ['tell application "Notes" to make new note', 'tell application "Mystery" to make new thing', 'tell application "Notes" to delete note 1']) await m.do('script', { language: 'applescript', code, why: 'x' }).catch(() => {}); assert.equal(m.asked.length - n, 2);
});

test('email: to me needs no question, to others it does, and the route is picked', async () => {
  const me = 'alexrivera30@gmail.com', pdf = path.join(home, 'Documents/One pager.pdf'); fs.writeFileSync(pdf, '%PDF /Type /Page /Type /Pages'); assert.equal(docs.pages(pdf), 1); const spot = (id, l) => `  ${id} - "${l}" - at (${id.slice(1)}0, 50) size 40×40`;
  // paste: does pasting the file work? If not, the attach button has to be used.
  const gmail = (paste) => { const m = mac(); let there = false, sent = false; m.c.settings = () => ({ myEmail: me, mail: 'auto' }); m.c.hands.call = async (t, a) => { m.did.push([t, a]); if (t === 'press' && a.keys[0] === 'cmd+v') there ||= paste; if (t === 'type' && /One pager\.pdf$/.test(a.text)) there = true; if (t === 'press' && a.keys[0] === 'cmd+Return') sent = true; return { content: [{ type: 'text', text: ['Fields (4 found, 4 actionable):', ...(sent ? [spot('T9', 'Message sent')] : [spot('T1', 'Message Body'), spot('T2', 'Attach files')]), ...(there ? [spot('T3', 'Attachment: One pager.pdf (12K)')] : [])].join('\n') }] }; }; return m; };
  for (const paste of [true, false]) { const m = gmail(paste); assert.equal(await m.do('mail', { to: [paste ? 'alexrivira30@gmail.com' : 'alecriverra30@gmail.com'], subject: 'Topic & more', body: 'Hi', attach: ['~/Documents/One pager.pdf'] }), `Sent to ${me} with Gmail.`); assert.equal(m.asked.length, 0); assert.match(m.did.find((d) => d[0] === 'tabs')[2], /authuser=alexrivera30%40gmail\.com.*su=Topic%20%26%20more/); assert.equal(m.did.some((d) => d[0] === 'type'), !paste); assert.equal(m.did.at(-2)[1].keys[0], 'cmd+Return'); }
  const none = gmail(false); none.c.pickFile = async () => {}; await assert.rejects(none.do('mail', { to: ['me'], subject: 's', body: 'b', attach: [pdf] }), /nothing was sent/); assert.equal(none.did.some((d) => d[1]?.keys?.[0] === 'cmd+Return'), false);
  let m = gmail(true); await m.do('mail', { to: ['boss@firm.de'], subject: 'x', body: 'secret plan' }); assert.match(m.asked[0].title, /boss@firm\.de/); assert.match(m.asked[0].detail, /secret plan/);
  m.no(); const n = m.did.length; for (const x of ['boss@firm.de', 'alvrra3@gmail.com', 'alexrivera30@other.com']) await assert.rejects(m.do('mail', { to: [x], subject: 'x', body: 'y' }), /said no/); assert.equal(m.did.length, n); await assert.rejects(m.do('mail', { to: ['bob'], subject: 'x', body: 'y' }), /full email/); await assert.rejects(m.do('mail', { to: ['me'], subject: 'x', body: 'y', attach: ['~/.ssh/id'] }), /off limits/);
  m = mac({ open: ['Mail'], front: 'Mail' }); m.c.settings = () => ({ myEmail: me, mail: 'auto' }); const sent = []; m.c.osa = async (s, ...a) => { if (!a.length) return `x@y.de\n${me}`; sent.push(a); return ''; }; assert.match(await m.do('mail', { to: ['me'], subject: 's', body: 'b "q"' }), /Mail app/); assert.deepEqual(sent[0], [me, 's', 'b "q"', me, '']); assert.equal(m.did.length, 0);
});
test('a slow browser cannot block clicks and typing', async () => {
  const m = mac({ front: 'Notes' }); await m.do('see', { app: 'chrome' }); await m.do('act', { do: 'click', app: 'chrome', on: 'B2' });
  assert.deepEqual(m.did.slice(1), [['front', 100], ['click', { coords: '125,20', foreground: true }]]); await m.do('act', { do: 'type', app: 'chrome', text: 'hi' }); assert.deepEqual(m.did.at(-1), ['type', { text: 'hi', foreground: true }]); await m.do('act', { do: 'press', app: 'chrome', keys: ['Tab'] }); assert.deepEqual(m.did.at(-1), ['press', { keys: ['Tab'], foreground: true }]);
  m.c.cover = { name: 'Dock', pid: 5 }; await assert.rejects(m.do('act', { do: 'click', on: 'Bold' }), /covered by Dock/); m.c.cover = null; await assert.rejects(m.do('act', { do: 'click', on: 'Nowhere' }), /Nothing called/);
  const n = mac({ front: 'Notes' }); await n.do('see', {}); await n.do('act', { do: 'click', on: 'B2' }); assert.deepEqual(n.did.at(-1), ['click', { on: 'B2' }]); const old = n.c.hands.call; n.c.hands.call = async (t, a) => { if (a.on) { n.did.push([t, a]); return { isError: true, content: [{ type: 'text', text: 'focusVerificationTimeout(12)' }] }; } return old(t, a); }; await n.do('see', {}); await n.do('act', { do: 'click', on: 'B2' }); assert.deepEqual(n.did.at(-1), ['click', { coords: '125,20', foreground: true }]);
});
test('junk is found but not touched, and half commands ask back', async () => {
  const d = path.join(home, 'Downloads'); fs.writeFileSync(path.join(d, 'x.dmg'), Buffer.alloc(3e5, 1)); fs.writeFileSync(path.join(d, 'a.bin'), Buffer.alloc(4e5, 2)); fs.writeFileSync(path.join(d, 'b.bin'), Buffer.alloc(4e5, 2)); const m = mac(), t = await m.do('files', { do: 'junk' }); assert.match(t, /x\.dmg/); assert.match(t, /b\.bin \(1 MB\), same as ~\/Downloads\/a\.bin|a\.bin \(1 MB\), same as ~\/Downloads\/b\.bin/); assert.equal(fs.existsSync(path.join(d, 'b.bin')), true); assert.equal(await m.say('Open'), 'Open what?');
});
test('photo steps and printing', async () => {
  assert.deepEqual(docs.photoSteps('rotate left; crop 800x600, resize 1200'), [['-r', '270'], ['-c', '600', '800'], ['-Z', '1200']]); assert.throws(() => docs.photoSteps('make it warmer'), /photo app/);
  const did = [], run = async (c, a) => { did.push(path.basename(c)); return c.endsWith('lpstat') ? 'system default destination: HP' : '<p>x</p>'; }; const f = path.join(home, 'Documents/p.docx'); fs.writeFileSync(f, 'x'); await docs.print([f], { run, toPdf: async () => 'pdf' }); assert.deepEqual(did, ['lpstat', 'textutil', 'lp']); await assert.rejects(docs.print([f], { run: async () => 'no system default destination' }), /No default printer/);
});

test('typing goes through the clipboard and puts it back', async () => {
  const m = mac(), clip = []; m.c.clip = { save: () => 'mine', text: (t) => clip.push(t), restore: (b) => clip.push(b), file: (f) => clip.push(f) }; await m.do('act', { do: 'type', text: 'Grüße, 5 € ✓' }); assert.deepEqual(clip, ['Grüße, 5 € ✓', 'mine']); assert.deepEqual(m.did.at(-1), ['press', { keys: ['cmd+v'], foreground: true }]);
  const n = mac(); n.c.hands.call = async () => ({ isError: true, content: [{ type: 'text', text: 'Typing did not return an accepted outcome.' }] }); assert.equal(await n.do('act', { do: 'type', text: 'x' }), 'Typed.');
});

test('finds things deep in a page from the complete list', async () => {
  const m = mac(); let args; m.c.hands.call = async (t, a) => { args = a; return { content: [{ type: 'text', text: 'short' }], _meta: { ui_elements: [{ id: 'e1', role: 'link', label: 'Inbox', bounds: { x: 0, y: 0, width: 5, height: 5 }, is_actionable: true }, { id: 'e2', role: 'textField', description: 'Message Body', value: 'Hi\nthere', bounds: { x: 10, y: 10, width: 50, height: 50 }, is_actionable: true }, { id: 'e3', role: 'staticText', label: 'Draft saved', bounds: { x: 1, y: 1, width: 5, height: 5 }, is_actionable: false }] } }; };
  const l = await m.c.look('Google Chrome'); assert.ok(args.max_depth > 60); assert.equal(m.c.spot(l.spots, 'message body').id, 'e2'); assert.match(l.text, /e2 textField: Message Body = Hi there/); assert.match(l.text, /Draft saved/);
});
test('finds and clears duplicates without any AI, and keeps one of each', async () => {
  const d = path.join(home, 'Downloads/dup'), k = path.join(home, 'Documents/dup'), p = path.join(home, 'Documents/dup-code'); for (const x of [d, k, p]) fs.mkdirSync(x, { recursive: true }); const put = (f, n, len = 3e5) => fs.writeFileSync(f, Buffer.alloc(len, n));
  put(path.join(d, 'cv (1).pdf'), 7); put(path.join(d, 'cv.pdf'), 7); put(path.join(home, 'Downloads/cv-loose.pdf'), 7); put(path.join(home, 'Downloads/big.pdf'), 9, 9e5); put(path.join(home, 'Downloads/big (1).pdf'), 9, 9e5); put(path.join(k, 'cv.pdf'), 7); put(path.join(d, 'other.pdf'), 8); const near = Buffer.alloc(3e5, 7); near[299999] = 1; fs.writeFileSync(path.join(d, 'almost.pdf'), near); fs.writeFileSync(path.join(p, 'package.json'), '{}'); put(path.join(p, 'cv.pdf'), 7);
  const m = mac(), gone = [], asked = []; m.c.trash = async (f) => gone.push(path.relative(home, f)); const call = (a, yes = true) => m.c.call('files', a, { ask: async (q) => { asked.push(q); return yes; } });
  assert.match(await call({ do: 'duplicates' }), /^Moved \d+ copies to the Trash/); assert.ok(!gone.includes('Downloads/dup/cv.pdf'), 'a file inside another folder stays'); assert.ok(gone.includes('Downloads/cv-loose.pdf')); assert.ok(gone.includes('Downloads/dup/cv (1).pdf')); assert.ok(!gone.some((f) => /other|almost|Documents\/dup/.test(f))); assert.equal(asked.length, 1); assert.match(asked[0].title, /Move them to the Trash\?/); assert.match(asked[0].detail, /stays: ~\/Documents\/dup\/cv\.pdf/);
  gone.length = 0; assert.match(await call({ do: 'duplicates', top: 1 }), /^Moved 1 copy.*inside other folders/); assert.deepEqual(gone, ['Downloads/big (1).pdf']); gone.length = 0; await assert.rejects(call({ do: 'duplicates' }, false), /said no/); assert.equal(gone.length, 0);
  const said = []; m.c.call = async (t, a) => { said.push([t, a]); return 'ok'; }; for (const t of ['find duplicate files in my folder to delete and free of space.', 'Free up some space', 'delete the duplicates in my downloads', 'find me the top five biggest files which are duplicates', 'find duplicates in Excel']) said.push(await m.say(t)); assert.deepEqual(said, [['files', { do: 'duplicates' }], 'ok', ['files', { do: 'duplicates' }], 'ok', ['files', { do: 'duplicates', path: '~/Downloads' }], 'ok', ['files', { do: 'duplicates', top: 5 }], 'ok', null]);
});

test('Claude can use the Mac tools, and one conversation is one running program', async () => {
  const m = mac(), app = createServer({ port: 0, brainOptions: { platform: 'test', control: m.c } }), { port, url } = await app.start(), token = new URL(url).searchParams.get('key'), fakes = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fakes');
  const set = (o) => fs.writeFileSync(path.join(process.env.JUGAAD_HOME, 'fake.json'), JSON.stringify({ claude: { five: 5, week: 5, ...o }, codex: { five: 5, week: 5 } })), calls = () => fs.readFileSync(path.join(process.env.JUGAAD_HOME, 'calls.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)); set({}); fs.writeFileSync(path.join(process.env.JUGAAD_HOME, 'calls.jsonl'), '');
  app.brain.setConfig({ prefer: 'claude', enabled: { claude: true, codex: true }, bin: { claude: path.join(fakes, 'claude'), codex: path.join(fakes, 'codex') } }); await app.brain.refreshAll();
  const ask = async (text, chat) => { const r = await fetch(`http://127.0.0.1:${port}/api/ask`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ text, chat, voice: true }) }), ev = (await r.text()).trim().split('\n').map((l) => JSON.parse(l)); return { turn: ev.find((e) => e.type === 'done')?.turn, chat: ev.find((e) => e.type === 'chat')?.id }; };
  app.brain.warm(); await app.brain.spare.id; const a = await ask('Tell me something about the river in my town'); assert.equal(a.turn.via, 'claude', JSON.stringify(a.turn));
  set({ tool: { name: 'app', arguments: { do: 'list' } } }); const b = await ask('and which programs are running', a.chat); assert.equal(b.turn.via, 'claude'); assert.match(b.turn.text, /./); assert.equal(b.turn.steps.length, 1);
  const chats = calls().filter((c) => c.args?.includes('--session-id') || c.args?.includes('--resume')); assert.equal(chats.length, 1, JSON.stringify(chats.map((c) => c.args))); assert.equal(calls().filter((c) => c.prompt).length, 2); assert.ok(!fs.existsSync(chats[0].args[chats[0].args.indexOf('--mcp-config') + 1])); assert.ok(!JSON.stringify(chats).includes('Bearer'));
  // "Using my Claude plan" picks the plan for one request, "use ChatGPT first" for all.
  set({}); const c = await ask('Tell me a fact about rivers in Asia using my ChatGPT plan'); assert.equal(c.turn.via, 'codex'); await ask('use ChatGPT first'); assert.equal(app.brain.config.prefer, 'codex'); await ask("why don't you use my cloud plan first?"); assert.equal(app.brain.config.prefer, 'claude'); await app.stop();
});
test('meeting notes and repairs name the plan that is really used', () => { const s = createServer({ port: 0, brainOptions: { platform: 'test', control: mac().c } }); s.brain.setConfig({ enabled: { claude: true, codex: true } }); assert.equal(s.brain.control.planNames(), 'Claude or ChatGPT'); s.brain.setConfig({ enabled: { claude: false } }); assert.equal(s.brain.control.planNames(), 'ChatGPT'); });

test('checking email reads the list and sends nothing; Codex is found in ChatGPT; minimized windows come back', async () => {
  const m = mac(); m.c.settings = () => ({ myEmail: 'me.and.you@gmail.com', mail: 'auto' }); let min = true; const osa = []; m.c.osa = async (s, ...a) => { osa.push([s, ...a]); if (/AXMinimized/.test(s)) min = false; return ''; };
  m.c.hands.call = async (t, a) => { m.did.push([t, a]); if (t === 'see' && min) throw new Error('Desktop observation target was not found: shareable window. reason=window minimized'); return { content: [{ type: 'text', text: ['Buttons (40 found, 40 actionable):', '  B0 - "Compose" - at (1, 1) size 5×5', '  B1 - "Inbox" - at (1, 9) size 5×5', ...Array.from({ length: 30 }, (_, i) => `  R${i} - "Ursula ${i}, Hello" - at (10, ${i}) size 50×20`)].join('\n') }] }; };
  const r = await m.do('inbox', { find: 'Ursula' }); assert.match(r.text || r, /Ursula 3, Hello/); assert.match(m.did.find((d) => d[0] === 'tabs' || /mail\.google/.test(d[2] || ''))[2], /authuser=me\.and\.you%40gmail\.com#search\/Ursula/); assert.equal(m.asked.length, 0); assert.ok(osa.some((x) => /AXMinimized/.test(x[0]))); assert.equal(m.did.some((d) => ['type', 'press', 'click'].includes(d[0])), false);
  assert.equal(matchApp('Codex', ['ChatGPT', 'Notes']), 'ChatGPT'); assert.equal(matchApp('Codex', ['ChatGPT', 'Codex']), 'Codex');
});

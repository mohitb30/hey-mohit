// Web server for this Mac only. It can start programs, so it is strict about who may talk to it.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Brain } from './brain.mjs';
import { handleMcp, mcpKey } from './mcp.mjs';
import { pickFolder } from './instant.mjs';
import { ensureHome, accessToken } from './config.mjs';

const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.png': 'image/png' };
const HEADERS = { 'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'", 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store' };

const same = (a, b) => { const x = Buffer.from(String(a || '')), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };

export function createServer({ port, brainOptions, onConfig = () => {}, onQuit = null, onCheck = null } = {}) {
  ensureHome();
  const token = accessToken(); const watchers = new Set();
  const brain = new Brain({ ...brainOptions, broadcast: (m) => { for (const w of watchers) w.write(`data: ${JSON.stringify(m)}\n\n`); } }); brain.onConfig = onConfig;
  const usePort = port ?? brain.config.port;

  const body = (req) => new Promise((ok, no) => { let s = ''; req.setEncoding('utf8'); req.on('data', (d) => { s += d; if (s.length > 1e6) { no(new Error('That message is too long.')); req.destroy(); } }); req.on('end', () => { try { ok(s ? JSON.parse(s) : {}); } catch { no(new Error('Bad request.')); } }); });

  const server = http.createServer(async (req, res) => {
    const json = (code, v) => { res.writeHead(code, { ...HEADERS, 'content-type': 'application/json' }); res.end(JSON.stringify(v)); };
    try {
      const here = server.address().port;
      const hosts = [`127.0.0.1:${here}`, `localhost:${here}`];
      // Blocks other websites from reaching this server through your browser.
      if (!hosts.includes(req.headers.host)) return json(403, { error: 'Wrong host.' });
      if (req.headers.origin && !hosts.some((h) => req.headers.origin === `http://${h}`)) return json(403, { error: 'Wrong origin.' });
      const url = new URL(req.url, `http://${req.headers.host}`);
      if (url.pathname === '/' && url.searchParams.has('key')) {
        if (!same(url.searchParams.get('key'), token)) return json(403, { error: 'Wrong key.' });
        res.writeHead(302, { ...HEADERS, location: url.searchParams.get('to') === 'orb' ? '/orb.html' : '/', 'set-cookie': `jugaad=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000` }); return res.end();
      }
      // Tool calls from Codex use their own key, which only works here.
      if (url.pathname === '/mcp') {
        if (!same(/^Bearer (.+)$/.exec(req.headers.authorization || '')?.[1], mcpKey)) return json(401, { error: 'Wrong key.' });
        if (req.method !== 'POST') return json(405, { error: 'Not allowed.' });
        const msg = await body(req), job = brain.job(url.searchParams.get('chat')), list = Array.isArray(msg) ? msg : [msg], out = (await Promise.all(list.map((m) => handleMcp(m, job)))).filter(Boolean);
        if (!out.length) { res.writeHead(202, HEADERS); return res.end(); } return json(200, Array.isArray(msg) ? out : out[0]);
      }
      const cookie = /(?:^|;\s*)jugaad=([a-f0-9]+)/.exec(req.headers.cookie || '')?.[1];
      const bearer = /^Bearer (.+)$/.exec(req.headers.authorization || '')?.[1];
      if (!same(cookie || bearer, token)) { res.writeHead(401, { ...HEADERS, 'content-type': 'text/plain' }); return res.end('Open Mohit with "Start Mohit.command" or "node bin/jugaad.mjs start".'); }

      const p = url.pathname;
      if (req.method === 'GET') {
        if (p === '/api/state') return json(200, brain.view());
        if (p === '/api/chats') return json(200, brain.chats());
        if (p.startsWith('/api/chats/')) { const c = brain.chat(p.slice(11)); return c ? json(200, { id: c.id, title: c.title, turns: c.turns }) : json(404, { error: 'That chat is gone.' }); }
        if (p === '/api/events') { res.writeHead(200, { ...HEADERS, 'content-type': 'text/event-stream' }); res.write(':\n\n'); res.write('data: ' + JSON.stringify({ type: 'jobs', jobs: brain.jobList() }) + '\n\n'); watchers.add(res); const beat = setInterval(() => res.write(':\n\n'), 25000); req.on('close', () => { clearInterval(beat); watchers.delete(res); }); return; }
        const f = path.join(WEB, p === '/' ? 'index.html' : path.normalize(p));
        if (!f.startsWith(WEB + path.sep) || !TYPES[path.extname(f)] || !fs.existsSync(f)) return json(404, { error: 'Not found.' });
        res.writeHead(200, { ...HEADERS, 'content-type': TYPES[path.extname(f)] }); return fs.createReadStream(f).pipe(res);
      }
      if (req.method !== 'POST' || !/^application\/json/.test(req.headers['content-type'] || '')) return json(405, { error: 'Not allowed.' });
      const b = await body(req);
      if (p === '/api/ask') {
        res.writeHead(200, { ...HEADERS, 'content-type': 'application/x-ndjson' });
        const emit = (m) => { if (!res.writableEnded) res.write(JSON.stringify(m) + '\n'); };
        try { await brain.ask(b, emit); } catch (e) { emit({ type: 'error', text: e.message }); }
        return res.end();
      }
      if (p === '/api/approve') return json(200, { ok: brain.approve(b.id, b.yes) });
      if (p === '/api/answer') return json(200, { ok: brain.answerTo(b.id, b.text) });
      if (p === '/api/steer') return json(200, { ok: await brain.steer(b.chat, b.text) });
      if (p === '/api/pick-folder') return json(200, { folder: process.platform === 'darwin' ? await pickFolder() : '' });
      if (p === '/api/check' && onCheck) return json(200, await onCheck());
      if (p === '/api/quit' && onQuit) { json(200, { ok: true }); return onQuit(); }
      if (p === '/api/stop') { if (b.all) brain.stopAll(); else brain.stop(b.chat); return json(200, { ok: true }); }
      if (p === '/api/warm') { brain.warm(); return json(200, { ok: true }); }
      if (p === '/api/refresh') { await brain.refreshAll(5000); await brain.local.detect(true); return json(200, brain.view()); }
      if (p === '/api/config') { onConfig(brain.setConfig(b)); return json(200, brain.view()); }
      if (p === '/api/chats/delete') { brain.deleteChat(b.id); return json(200, brain.chats()); }
      if (p === '/api/timers/cancel') { brain.cancelTimer(b.id); return json(200, brain.view()); }
      return json(404, { error: 'Not found.' });
    } catch (e) { if (!res.headersSent) json(400, { error: e.message }); else res.end(); }
  });
  const start = () => new Promise((ok, no) => { server.once('error', no); server.listen(usePort, '127.0.0.1', () => { const n = server.address().port; brain.toolUrl = `http://127.0.0.1:${n}`; ok({ port: n, url: `http://127.0.0.1:${n}/?key=${token}` }); }); });
  const stop = () => { brain.shutdown(); for (const w of watchers) w.end(); server.close(); server.closeAllConnections?.(); };
  return { server, brain, token, start, stop };
}

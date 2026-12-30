// Optional free model on this Mac, through Ollama or LM Studio.
const SERVERS = [['Ollama', 'http://127.0.0.1:11434'], ['LM Studio', 'http://127.0.0.1:1234']];

export class Local {
  constructor(cfg) { this.cfg = cfg; this.name = 'local'; this.found = null; this.at = 0; }

  async detect(force) {
    if (!force && Date.now() - this.at < 60000) return this.found;
    this.at = Date.now(); let found = null;
    for (const [app, url] of SERVERS) {
      try {
        const r = await fetch(`${url}/v1/models`, { signal: AbortSignal.timeout(900) });
        if (!r.ok) continue;
        const names = ((await r.json()).data || []).map((m) => m.id).filter((m) => !/embed|whisper|rerank/i.test(m));
        if (!names.length) continue;
        const want = this.cfg().localModel;
        found = { app, url, model: names.includes(want) ? want : names[0], models: names };
        break;
      } catch {}
    }
    return (this.found = found);
  }

  async run({ prompt, system, signal, emit }) {
    const s = await this.detect();
    if (!s) throw new Error('No local model is running.');
    const r = await fetch(`${s.url}/v1/chat/completions`, {
      method: 'POST', signal, headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: s.model, stream: true, messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }] }),
    });
    if (!r.ok) throw new Error(`${s.app} answered with error ${r.status}.`);
    const out = { text: '', session: null, model: s.model, usage: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 }, context: 0, limits: null };
    let buf = ''; const dec = new TextDecoder();
    try {
      for await (const chunk of r.body) {
        buf += dec.decode(chunk, { stream: true });
        const lines = buf.split('\n'); buf = lines.pop();
        for (const l of lines) {
          if (!l.startsWith('data:')) continue;
          const d = l.slice(5).trim(); if (d === '[DONE]') continue;
          let t = ''; try { t = JSON.parse(d).choices?.[0]?.delta?.content || ''; } catch {}
          if (t) { out.text += t; emit({ type: 'text', text: t }); }
        }
      }
    } catch (e) { if (!signal?.aborted) throw e; out.stopped = true; }
    return out;
  }
}

// A small tool server that Codex connects to. It answers only while a request of yours is running.
import crypto from 'node:crypto';
import { TOOLS } from './control.mjs';

export const mcpKey = crypto.randomBytes(24).toString('hex');
export async function handleMcp(msg, job) {
  const ok = (result) => ({ jsonrpc: '2.0', id: msg.id, result }), fail = (code, message) => ({ jsonrpc: '2.0', id: msg.id, error: { code, message } });
  if (msg.id === undefined) return null;
  if (msg.method === 'initialize') return ok({ protocolVersion: msg.params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'mac', version: '1' } });
  if (msg.method === 'ping') return ok({});
  if (msg.method === 'tools/list') return ok({ tools: TOOLS });
  if (msg.method !== 'tools/call') return fail(-32601, 'Not supported.');
  const say = (text, isError = false, images = []) => ok({ content: [{ type: 'text', text }, ...images], ...(isError ? { isError: true } : {}) });
  if (!job) return say('There is no running request.', true);
  try { const r = await job(msg.params?.name, msg.params?.arguments || {}); return typeof r === 'string' ? say(r) : say(r.text, false, r.images); } catch (e) { return say(e.message, true); }
}

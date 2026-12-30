// Finds the claude and codex programs and builds a safe environment for them.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const h = os.homedir();
const nvm = () => {
  try {
    const root = path.join(h, '.nvm/versions/node');
    return fs.readdirSync(root).sort().reverse().map((v) => path.join(root, v, 'bin'));
  } catch { return []; }
};

export const searchDirs = () => [
  ...(process.env.PATH || '').split(path.delimiter),
  path.join(h, '.local/bin'), path.join(h, '.claude/local'), path.join(h, '.npm-global/bin'),
  path.join(h, 'node_modules/.bin'), path.join(h, '.bun/bin'), path.join(h, '.volta/bin'),
  '/opt/homebrew/bin', '/usr/local/bin', ...nvm(),
].filter(Boolean);

// The ChatGPT and Codex Mac apps carry their own copy of codex. Its place has
// moved between versions, so every known one is tried.
export function appCopies(roots = ['/Applications', path.join(h, 'Applications')]) {
  const out = [];
  for (const root of roots) for (const app of ['ChatGPT.app', 'Codex.app']) {
    const res = path.join(root, app, 'Contents/Resources'), inner = path.join(res, 'codex-cli/CodexCLI.app/Contents/MacOS');
    out.push(path.join(res, 'codex-cli/bin/codex'), path.join(res, 'codex'));
    try { out.push(...fs.readdirSync(inner).filter((f) => /^codex/i.test(f)).map((f) => path.join(inner, f))); } catch {}
  }
  return out;
}

const runnable = (p) => { try { fs.accessSync(p, fs.constants.X_OK); return fs.statSync(p).isFile(); } catch { return false; } };

export function findBin(name, override) {
  if (override) return runnable(override) ? override : null;
  for (const d of searchDirs()) { const p = path.join(d, name); if (runnable(p)) return p; }
  return name === 'codex' ? appCopies().find(runnable) || null : null;
}

// Anything here would move the bill from your plan to a pay-per-token account,
// or send your prompts to a different server. None of it reaches the CLIs.
const BLOCKED = /^(ANTHROPIC_|OPENAI_|CODEX_API|CODEX_ACCESS|AZURE_OPENAI|AWS_BEARER_TOKEN_BEDROCK|CLAUDE_CODE_USE_|CLAUDE_CODE_OAUTH_TOKEN|CLAUDECODE$|CLAUDE_CODE_)/;

export function planOnlyEnv(env = process.env) {
  const out = {};
  for (const [k, v] of Object.entries(env)) if (!BLOCKED.test(k)) out[k] = v;
  out.PATH = [...new Set(searchDirs())].join(path.delimiter);
  return out;
}

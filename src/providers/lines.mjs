// Splits a stream into JSON lines and ignores anything that is not JSON.
export function onJsonLines(stream, fn) {
  let buf = '';
  stream.setEncoding('utf8');
  stream.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line.startsWith('{')) continue;
      let msg; try { msg = JSON.parse(line); } catch { continue; }
      fn(msg);
    }
  });
}

export class LimitError extends Error { constructor(m, resetsAt) { super(m); this.name = 'LimitError'; this.resetsAt = resetsAt || null; } }
export class SetupError extends Error { constructor(m) { super(m); this.name = 'SetupError'; } }

// There is one mouse, one keyboard and one window in front, but several tasks can run at once.
// A task borrows the screen for a step and keeps it for a few seconds, so its next step finds
// everything as it was. Work that does not need the screen never waits here.
export class Screen {
  constructor({ poll = 60, long = 45000 } = {}) { this.long = long; // After this long, a waiting task gets a turn in between.
     this.who = null; this.busy = false; this.until = 0; this.last = null; this.line = []; this.poll = poll; }
  // Waits until it is free. urgent: something you asked for directly goes before a task that is only thinking.
  // Returns true if another task has used the screen since this one last did.
  async take(id, { signal, urgent = false, onWait } = {}) {
    const me = { id, urgent }, at = Date.now(); let told = false; if (urgent) this.line.unshift(me); else this.line.push(me);
    try {
      for (;;) {
        if (signal?.aborted) throw new Error('The user stopped this. Do nothing more.');
        const mine = this.who === id, open = !this.who || mine || urgent || Date.now() >= this.until || Date.now() - at > this.long;
        if (!this.busy && open && (mine || this.line[0] === me)) break;
        if (!told && Date.now() - at > 1200) { told = true; onWait?.(); } await new Promise((ok) => setTimeout(ok, this.poll));
      }
    } finally { this.line = this.line.filter((x) => x !== me); }
    const other = this.last !== null && this.last !== id; this.who = this.last = id; this.busy = true; return other;
  }
  give(id, keep = 0) { if (this.who !== id) return; this.busy = false; this.until = Date.now() + keep; if (!keep) this.who = null; }
  // The task has ended.
  free(id) { if (this.who === id && !this.busy) this.who = null; }
}

// Which of Mohit's own hidden pages may get the picture or the sound of this Mac, and only while they are open.
import { desktopCapturer, session } from 'electron';
const owners = new Set(); let set = false; const of = (wc) => [...owners].find((o) => o.win && !o.win.isDestroyed() && o.win.webContents === wc);
export const owns = (wc) => !!wc && !!of(wc);
export function letIn(o) {
  owners.add(o); if (set) return; set = true;
  session.defaultSession.setDisplayMediaRequestHandler(async (req, done) => {
    const o = [...owners].find((x) => x.win && !x.win.isDestroyed() && x.win.webContents.mainFrame === req.frame);
    try { if (!o) return done({}); if (o.source) return done(o.source()); const video = (await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1, height: 1 } }).catch(() => []))[0]; o.blind = !video; done(video ? { video, ...(req.audioRequested ? { audio: 'loopback' } : {}) } : {}); } catch { /* It says itself that nothing was given. */ }
  });
}

// Records the screen, and with sound also your microphone and what the Mac plays.
let line = null, rec = null, last = Promise.resolve(); const off = [];
window.addEventListener('message', (e) => { if (e.source === window && e.data === 'speech-port' && e.ports[0]) line = e.ports[0]; });
const TYPES = [['video/mp4;codecs="avc1.640033,mp4a.40.2"', 'mp4'], ['video/mp4;codecs="avc1.4d0033,mp4a.40.2"', 'mp4'], ['video/mp4;codecs="avc1.42e033,opus"', 'mp4'], ['video/webm;codecs="vp9,opus"', 'webm'], ['video/webm', 'webm']];
window.begin = async ({ sound }) => {
  try {
    const s = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { max: 30 }, width: { max: 2560 }, height: { max: 1600 } }, audio: sound ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false } : false }), [v] = s.getVideoTracks(), tracks = [v]; off.push(() => { for (const t of s.getTracks()) t.stop(); }); const heard = [];
    if (sound) {
      const ctx = new AudioContext({ sampleRate: 48000 }), to = ctx.createMediaStreamDestination(); off.push(() => ctx.close()); const [a] = s.getAudioTracks(); if (a?.readyState === 'live') { ctx.createMediaStreamSource(new MediaStream([a])).connect(to); heard.push('mac'); }
      const mic = await navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => null); if (mic) { ctx.createMediaStreamSource(mic).connect(to); heard.push('microphone'); off.push(() => { for (const t of mic.getTracks()) t.stop(); }); } if (heard.length) tracks.push(to.stream.getAudioTracks()[0]);
    }
    let why = ''; for (const [mimeType, type] of TYPES) if (MediaRecorder.isTypeSupported(mimeType)) try {
      rec = new MediaRecorder(new MediaStream(tracks), { mimeType, videoBitsPerSecond: 7e6, audioBitsPerSecond: 160000 }); const r = rec; r.ondataavailable = (e) => { if (e.data.size) last = last.then(async () => line.postMessage(new Uint8Array(await e.data.arrayBuffer()))); };
      const ok = await new Promise((done) => { r.onerror = (e) => done((why = e.error?.message || 'error') && false); r.onstart = () => setTimeout(() => done(r.state === 'recording'), 250); r.start(1000); }); if (ok) return { ok: true, type, sound: heard };
    } catch (e) { why = e.message; }
    throw new Error(why || 'no video format works here');
  } catch (e) { window.finish(); return { ok: false, why: e.message }; }
};
window.finish = async () => { if (rec && rec.state !== 'inactive') await new Promise((ok) => { rec.onstop = ok; rec.stop(); }); await last; for (const f of off.splice(0)) try { f(); } catch {} line?.postMessage('end'); };

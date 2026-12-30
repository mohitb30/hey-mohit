// Listens to a meeting: your microphone, and the sound of the call. Passes both on to be written down; nothing is kept here.
let line = null; const off = [];
window.addEventListener('message', (e) => { if (e.source === window && e.data === 'speech-port' && e.ports[0]) line = e.ports[0]; });
async function pass(stream, who) {
  const ctx = new AudioContext({ sampleRate: 16000 }); await ctx.audioWorklet.addModule('mic.js'); const src = ctx.createMediaStreamSource(stream), node = new AudioWorkletNode(ctx, 'mic', { numberOfOutputs: 0 }); src.connect(node);
  node.port.onmessage = (e) => line?.postMessage({ who, pcm: e.data }); off.push(() => { for (const t of stream.getTracks()) t.stop(); ctx.close(); });
}
// Called by desktop/meeting.mjs. Says whether the others can be heard too.
window.begin = async () => {
  const mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } }); let others = false, why = '';
  try {
    const s = await navigator.mediaDevices.getDisplayMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }, video: { width: 320, height: 200, frameRate: 1 } }), [a] = s.getAudioTracks();
    await new Promise((ok) => setTimeout(ok, 400)); others = !!a && a.readyState === 'live'; if (others) { await pass(new MediaStream([a]), 'them'); off.push(() => { for (const t of s.getTracks()) t.stop(); }); for (const v of s.getVideoTracks()) v.stop(); /* Only the sound is needed. */ } else { why = a ? 'the sound track ended' : 'no sound track'; for (const t of s.getTracks()) t.stop(); }
  } catch (e) { why = e.message; }
  await pass(mic, 'me'); return { others, why };
};
window.finish = () => { for (const f of off.splice(0)) try { f(); } catch {} };

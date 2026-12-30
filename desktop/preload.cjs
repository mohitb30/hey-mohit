const { contextBridge, ipcRenderer } = require('electron');
// The audio line between the orb and the speech engine.
ipcRenderer.on('speech-port', (e) => window.postMessage('speech-port', location.origin, e.ports));
contextBridge.exposeInMainWorld('desktop', {
  send: (name, value) => ipcRenderer.send('orb', name, value),
  on: (fn) => ipcRenderer.on('app', (_e, name, value) => fn(name, value)),
});

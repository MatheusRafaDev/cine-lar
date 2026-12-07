const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('splashAPI', {
  onStatus: (cb) => {
    if (typeof cb !== 'function') return () => {};
    const handler = (_event, msg) => cb(String(msg || ''));
    ipcRenderer.on('splash:status', handler);
    return () => ipcRenderer.removeListener('splash:status', handler);
  }
});

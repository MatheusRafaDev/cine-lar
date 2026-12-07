const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  isElectron: true,
  defaultServerUrl: 'http://127.0.0.1:8085',
  minimize: () => ipcRenderer.send('win:minimize'),
  maximize: () => ipcRenderer.send('win:maximize'),
  close: () => ipcRenderer.send('win:close'),
  isMaximized: () => ipcRenderer.invoke('win:isMaximized'),
  onMaximizeChange: (cb) => {
    if (typeof cb !== 'function') return () => {};
    const handler = (_event, val) => cb(Boolean(val));
    ipcRenderer.on('win:maximized', handler);
    return () => ipcRenderer.removeListener('win:maximized', handler);
  },
  getAppInfo: () => ipcRenderer.invoke('app:info'),
  getSettings: () => ipcRenderer.invoke('app:getSettings'),
  setSettings: (next) => ipcRenderer.invoke('app:setSettings', next),
  getGitStatus: () => ipcRenderer.invoke('git:getStatus'),
  syncGitNow: () => ipcRenderer.invoke('git:syncNow'),
  onGitStatus: (cb) => {
    if (typeof cb !== 'function') return () => {};
    const handler = (_event, status) => cb(status);
    ipcRenderer.on('git:status', handler);
    return () => ipcRenderer.removeListener('git:status', handler);
  },
  openPath: (targetPath) => ipcRenderer.invoke('app:openPath', targetPath),
  openExternal: (url) => ipcRenderer.invoke('app:openExternal', url),
  copyText: (text) => ipcRenderer.invoke('app:copyText', text),
  restartBackend: () => ipcRenderer.invoke('app:restartBackend'),
  quitApp: () => ipcRenderer.invoke('app:quit')
});

const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('native', {
  pickFolder: () => ipcRenderer.invoke('pick'),
  readText: p => ipcRenderer.invoke('readText', p),
  sources: () => ipcRenderer.invoke('sources'),
  setSources: list => ipcRenderer.invoke('setSources', list),
  size: p => ipcRenderer.invoke('size', p),
  read: (p, a, b) => ipcRenderer.invoke('read', p, a, b),
  scan: root => ipcRenderer.invoke('scan', root),
  recents: () => ipcRenderer.invoke('recents'),
  addRecent: (name, p) => ipcRenderer.invoke('addRecent', name, p),
  saveCover: (key, buf, name) => ipcRenderer.invoke('saveCover', key, buf, name),
  allCovers: () => ipcRenderer.invoke('covers'),
  getSettings: () => ipcRenderer.invoke('getSettings'),
  setHwAccel: on => ipcRenderer.invoke('setHwAccel', on),
  zoom: d => ipcRenderer.invoke('zoom', d),
  onZoom: cb => ipcRenderer.on('zoomed', (_e, z) => cb(z)),
  shareStart: cfg => ipcRenderer.invoke('shareStart', cfg),
  shareStop: () => ipcRenderer.invoke('shareStop'),
  shareStatus: () => ipcRenderer.invoke('shareStatus'),
  shareDownload: (url, name) => ipcRenderer.invoke('shareDownload', url, name),
  saveSettings: (name, text) => ipcRenderer.invoke('saveSettings', name, text),
  relaunch: () => ipcRenderer.invoke('relaunch')
});

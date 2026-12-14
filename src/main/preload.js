const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  getChampions: () => ipcRenderer.invoke('champions:get'),
  getRules: () => ipcRenderer.invoke('rules:get'),
  saveRules: (rules) => ipcRenderer.invoke('rules:save', rules),
  exportRules: () => ipcRenderer.invoke('rules:export'),
  importRules: (mode) => ipcRenderer.invoke('rules:import', mode),
  setAlwaysOnTop: (on) => ipcRenderer.invoke('window:setOnTop', on),
  getClientState: () => ipcRenderer.invoke('client:state'),
  onClientUpdate: (fn) => ipcRenderer.on('client:update', (_e, state) => fn(state)),
});

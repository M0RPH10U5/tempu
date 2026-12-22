const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('tempuWindows', true);
contextBridge.exposeInMainWorld('tempuHost', {
  request: (request) => ipcRenderer.invoke('tempu:request', request),
});

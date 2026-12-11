const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('reachConsole', {
  list: () => ipcRenderer.invoke('reach-console:list'),
  run: (cmd, args) => ipcRenderer.invoke('reach-console:run', { cmd, args }),
  pickFile: () => ipcRenderer.invoke('reach-console:pick'),
  close: () => ipcRenderer.invoke('reach-console:close')
});

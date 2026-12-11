const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('reachConsole', {
  list: () => ipcRenderer.invoke('reach-console:list'),
  run: (cmd, args) => ipcRenderer.invoke('reach-console:run', { cmd, args }),
  pickFile: () => ipcRenderer.invoke('reach-console:pick'),
  close: () => ipcRenderer.invoke('reach-console:close')
});

// 控制台（P2 仪表盘）：只读卡片，直走桥 /tool/api 或 CLI，不经过模型
contextBridge.exposeInMainWorld('reachDash', {
  unread: () => ipcRenderer.invoke('reach-dash:unread'),
  courses: () => ipcRenderer.invoke('reach-dash:courses'),
  openConsole: () => ipcRenderer.invoke('reach-console:open'),
  close: () => ipcRenderer.invoke('reach-console:close')
});

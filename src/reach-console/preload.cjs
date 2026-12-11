const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('reachConsole', {
  list: () => ipcRenderer.invoke('reach-console:list'),
  run: (cmd, args) => ipcRenderer.invoke('reach-console:run', { cmd, args }),
  pickFile: () => ipcRenderer.invoke('reach-console:pick'),
  handoff: (payload) => ipcRenderer.invoke('reach-console:handoff', payload),
  openTeacher: () => ipcRenderer.invoke('reach-teacher:open'),
  close: () => ipcRenderer.invoke('reach-console:close')
});

// 控制台（P2 仪表盘）：只读卡片，直走桥 /tool/api 或 CLI，不经过模型
contextBridge.exposeInMainWorld('reachDash', {
  unread: () => ipcRenderer.invoke('reach-dash:unread'),
  courses: () => ipcRenderer.invoke('reach-dash:courses'),
  openConsole: () => ipcRenderer.invoke('reach-console:open'),
  openTeacher: () => ipcRenderer.invoke('reach-teacher:open'),
  handoff: (payload) => ipcRenderer.invoke('reach-console:handoff', payload),
  close: () => ipcRenderer.invoke('reach-console:close')
});

// 我的教学台（P5）：面向教师，只暴露课程/章节/状态，不给 UUID
contextBridge.exposeInMainWorld('reachTeacher', {
  overview: () => ipcRenderer.invoke('reach-teacher:overview'),
  tree: (courseId) => ipcRenderer.invoke('reach-teacher:tree', courseId),
  node: (payload) => ipcRenderer.invoke('reach-teacher:node', payload),
  publish: (payload) => ipcRenderer.invoke('reach-teacher:publish', payload),
  openConsole: () => ipcRenderer.invoke('reach-console:open'),
  handoff: (payload) => ipcRenderer.invoke('reach-console:handoff', payload),
  close: () => ipcRenderer.invoke('reach-console:close')
});

// Safe bridge between the windows and the main process.
const { contextBridge, ipcRenderer } = require('electron');

const on = (channel) => (cb) => {
  const fn = (_e, data) => cb(data);
  ipcRenderer.on(channel, fn);
  return () => ipcRenderer.removeListener(channel, fn);
};

contextBridge.exposeInMainWorld('tt', {
  getState: () => ipcRenderer.invoke('state:get'),
  action: (name, payload) => ipcRenderer.invoke('action', name, payload),
  undo: () => ipcRenderer.invoke('undo'),
  onState: on('state'),
  onEvent: on('event'),

  // app
  openTracker: (view, taskId) => ipcRenderer.send('app:open-tracker', { view, taskId }),
  onNavigate: on('navigate'),
  openUrl: (url) => ipcRenderer.send('app:open-url', url),
  copy: (text) => ipcRenderer.send('app:copy', text),
  testNotification: () => ipcRenderer.send('app:test-notification'),
  exportData: () => ipcRenderer.invoke('app:export'),
  importData: () => ipcRenderer.invoke('app:import'),
  quickAddClose: () => ipcRenderer.send('quickadd:close'),
  emit: (event) => ipcRenderer.send('app:emit', event), // broadcast an event to all windows
  alertAction: (action) => ipcRenderer.invoke('alert:action', action),

  // AI
  aiChat: (history) => ipcRenderer.invoke('ai:chat', history),
  aiSetKey: (key) => ipcRenderer.invoke('ai:set-key', key),

  // companion
  companion: {
    setInteractive: (v) => ipcRenderer.send('companion:interactive', v),
    dragStart: () => ipcRenderer.send('companion:drag-start'),
    dragEnd: () => ipcRenderer.send('companion:drag-end'),
    hideFor: (minutes) => ipcRenderer.send('companion:hide-for', minutes),
    chooseAvatar: () => ipcRenderer.invoke('companion:choose-avatar'),
    resetAvatar: () => ipcRenderer.invoke('companion:reset-avatar'),
    avatarUrl: () => ipcRenderer.invoke('companion:avatar-url'),
    focusInput: () => ipcRenderer.send('companion:focus'),
    onAlert: on('companion:alert'),
    onCursor: on('companion:cursor'),
    onSay: on('companion:say'),
    onReloadAvatar: on('companion:reload-avatar'),
    onOpenChat: on('companion:open-chat'),
  },
  isSelfTest: process.argv.includes('--selftest'),
});

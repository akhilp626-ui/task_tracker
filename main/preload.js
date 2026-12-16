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

  // team server (same calls the web version offers)
  team: {
    connect: (url, username, password) => ipcRenderer.invoke('team:connect', { url, username, password }),
  },
  logout: () => ipcRenderer.invoke('team:logout'),
  dashboard: (days, team) => ipcRenderer.invoke('team:dashboard', { days, team }),
  updateProfile: (p) => ipcRenderer.invoke('team:profile', p),
  api: (method, path, body) => ipcRenderer.invoke('team:api', { method, path, body }),
  changePassword: (current, next) => ipcRenderer.invoke('team:password', { current, next }),
  admin: {
    users: () => ipcRenderer.invoke('team:admin', { method: 'GET', path: '/api/admin/users' }),
    create: (u) => ipcRenderer.invoke('team:admin', { method: 'POST', path: '/api/admin/users', body: u }),
    update: (id, patch) => ipcRenderer.invoke('team:admin', { method: 'PATCH', path: '/api/admin/users/' + encodeURIComponent(id), body: patch }),
    resetPassword: (id, password) => ipcRenderer.invoke('team:admin', { method: 'POST', path: `/api/admin/users/${encodeURIComponent(id)}/password`, body: { password } }),
    remove: (id) => ipcRenderer.invoke('team:admin', { method: 'DELETE', path: '/api/admin/users/' + encodeURIComponent(id) }),
    roles: () => ipcRenderer.invoke('team:admin', { method: 'GET', path: '/api/admin/roles' }),
    createRole: (r) => ipcRenderer.invoke('team:admin', { method: 'POST', path: '/api/admin/roles', body: r }),
    updateRole: (id, patch) => ipcRenderer.invoke('team:admin', { method: 'PATCH', path: '/api/admin/roles/' + encodeURIComponent(id), body: patch }),
    deleteRole: (id) => ipcRenderer.invoke('team:admin', { method: 'DELETE', path: '/api/admin/roles/' + encodeURIComponent(id) }),
  },

  // AI & integrations
  aiChat: (history) => ipcRenderer.invoke('ai:chat', history),
  aiSetKey: (key) => ipcRenderer.invoke('ai:set-key', key),
  aiDecompose: (taskId) => ipcRenderer.invoke('ai:decompose', taskId),
  aiDraftUpdate: (taskId) => ipcRenderer.invoke('ai:draft-update', taskId),
  testWebhook: () => ipcRenderer.invoke('webhook:test'),
  readClipboard: () => ipcRenderer.invoke('clipboard:read'),

  // companion
  companion: {
    setInteractive: (v) => ipcRenderer.send('companion:interactive', v),
    dragStart: () => ipcRenderer.send('companion:drag-start'),
    dragEnd: () => ipcRenderer.send('companion:drag-end'),
    hideFor: (minutes) => ipcRenderer.send('companion:hide-for', minutes),
    layout: (l) => ipcRenderer.send('companion:layout', l),
    resizeChat: (d) => ipcRenderer.send('companion:resize-chat', d),
    expandChat: (v) => ipcRenderer.send('companion:expand-chat', v),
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

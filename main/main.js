// Task Tracker main process: windows, tray, notifications, scheduler, data.
const {
  app, BrowserWindow, Tray, Menu, Notification, ipcMain, globalShortcut, screen,
  shell, clipboard, dialog, nativeImage, safeStorage, nativeTheme,
} = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { pathToFileURL } = require('url');

const { Store } = require('./store.js');
const { actions, NO_UNDO, clone } = require('./actions.js');
const { Scheduler } = require('./scheduler.js');
const { TeamClient } = require('./team.js');
const ai = require('./ai.js');
const { sendWebhooks } = require('./webhook.js');
const T = require('../renderer/shared/time.js');
const I = require('../renderer/shared/insights.js');
const { createMailbox } = require('./mail.js');
const P = require('../renderer/shared/parse.js');

const SELFTEST = process.argv.includes('--selftest');
const PROTOCOL = 'tasktracker';
const ROOT = path.join(__dirname, '..');
const ICON = path.join(ROOT, 'assets', 'icon.png');

if (SELFTEST) app.setPath('userData', path.join(os.tmpdir(), 'task-tracker-selftest-' + Date.now()));

// ---------- single instance + protocol (for toast buttons) ----------
if (!SELFTEST && !app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}
if (!SELFTEST) {
  if (process.defaultApp && process.argv.length >= 2) {
    app.setAsDefaultProtocolClient(PROTOCOL, process.execPath, [path.resolve(process.argv[1])]);
  } else {
    app.setAsDefaultProtocolClient(PROTOCOL);
  }
}
app.setAppUserModelId(app.isPackaged ? 'com.tasktracker.todo' : process.execPath);

let store;
let scheduler;
let team; // connection to the team server (when signed in)
let trackerWin = null;
let companionWin = null;
let quickWin = null;
let tray = null;
let quitting = false;
const undoStack = [];
const selftestLog = [];

// ---------- helpers ----------
const teamMode = () => !!(team && team.connected);
// The data the windows show: the team's (when signed in to a team server) or this PC's own.
function S() {
  return teamMode() && team.state ? team.state : store.state;
}

function publicState() {
  const s = clone(S());
  s.settings.ai = { ...(s.settings.ai || {}), model: store.state.settings.ai.model, hasKey: !!store.state.settings.ai.apiKeyEnc };
  delete s.settings.ai.apiKeyEnc;
  s.teamConn = team ? team.info() : { connected: false };
  return s;
}

function allWindows() {
  return [trackerWin, companionWin, quickWin].filter((w) => w && !w.isDestroyed());
}

function broadcast(channel, data) {
  for (const w of allWindows()) w.webContents.send(channel, data);
}

function broadcastState() {
  broadcast('state', publicState());
}

// for clicks on toasts and the tray: show problems instead of failing silently
function safeRun(name, payload) {
  Promise.resolve()
    .then(() => runAction(name, payload))
    .catch((e) => notify({ kind: 'error', title: '⚠️ Could not do that', body: e.message, mood: 'worried', gesture: 'shrug' }));
}

async function runTeamAction(name, payload) {
  const r = await team.action(name, payload);
  broadcastState();
  for (const ev of r.events || []) {
    broadcast('event', ev);
    if (ev.type === 'standup-posted' && ev.standup) {
      const su = ev.standup;
      sendWebhooks(S().settings.webhooks, 'standup', {
        title: `📣 Stand-up (${(S().me && S().me.name) || 'Team'})`,
        text: `Yesterday:\n${su.yesterday || '-'}\n\nToday:\n${su.today || '-'}${su.blockers ? `\n\nBlockers:\n${su.blockers}` : ''}`,
      });
    }
  }
  if (name === 'setSettings') applySettings();
  return r.result;
}

function runAction(name, payload) {
  if (teamMode()) return runTeamAction(name, payload);
  const fn = actions[name];
  if (!fn) throw new Error('Unknown action ' + name);
  if (!NO_UNDO.has(name)) {
    undoStack.push(clone(store.state));
    if (undoStack.length > 40) undoStack.shift();
  }
  const events = [];
  const result = fn(store.state, payload || {}, events);
  if (name === 'importData') store.replace(store.state);
  store.save();
  broadcastState();
  for (const ev of events) {
    broadcast('event', ev);
    if (ev.type === 'standup-posted' && ev.standup) {
      const su = ev.standup;
      sendWebhooks(store.state.settings.webhooks, 'standup', {
        title: '📣 Morning Stand-up',
        text: `Yesterday:\n${su.yesterday || '-'}\n\nToday:\n${su.today || '-'}${su.blockers ? `\n\nBlockers:\n${su.blockers}` : ''}`,
      });
    }
  }
  if (name === 'setSettings') applySettings();
  return result;
}

function getApiKey() {
  const enc = store.state.settings.ai.apiKeyEnc;
  if (!enc) return '';
  try {
    if (enc.startsWith('enc:')) return safeStorage.decryptString(Buffer.from(enc.slice(4), 'base64'));
    return Buffer.from(enc.slice(6), 'base64').toString('utf8'); // 'plain:' fallback
  } catch {
    return '';
  }
}

// ---------- notifications ----------
function xmlEscape(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function actionUrl(action) {
  return `${PROTOCOL}://action?d=${encodeURIComponent(Buffer.from(JSON.stringify(action)).toString('base64'))}`;
}

function showToast(alert) {
  if (!Notification.isSupported()) return;
  const buttons = (alert.buttons || []).slice(0, 3);
  const launch = actionUrl({ type: 'open', id: alert.taskId || null, view: alert.kind === 'timesheet' ? 'timesheet' : null });
  const toastXml = `<toast launch="${xmlEscape(launch)}" activationType="protocol">
  <visual><binding template="ToastGeneric">
    <text>${xmlEscape(alert.title)}</text>
    <text>${xmlEscape(alert.body || '')}</text>
  </binding></visual>
  <actions>${buttons
    .map((b) => `<action content="${xmlEscape(b.label)}" arguments="${xmlEscape(actionUrl(b.action))}" activationType="protocol"/>`)
    .join('')}</actions>
</toast>`;
  try {
    const n = new Notification({ toastXml, icon: ICON, silent: !S().settings.sound });
    n.on('click', () => handleAlertAction({ type: 'open', id: alert.taskId || null }));
    n.show();
  } catch (err) {
    new Notification({ title: alert.title, body: alert.body || '', icon: ICON }).show();
  }
}

function notify(alert) {
  alert.id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  alert.at = new Date().toISOString();
  if (!teamMode()) {
    // the team server keeps its own notification list
    store.state.notifications.unshift({ id: alert.id, at: alert.at, title: alert.title, body: alert.body, kind: alert.kind });
    store.state.notifications = store.state.notifications.slice(0, 50);
    store.save();
  }
  if (!alert.say) alert.say = String(alert.title || '').replace(/^\W+\s*/, '') + (alert.body ? ': ' + alert.body : '');
  if (alert.kind === 'sla') sendWebhooks(S().settings.webhooks, 'sla', { title: alert.title, text: alert.body || alert.say });
  showToast(alert);
  if (companionWin && !companionWin.isDestroyed() && S().settings.companion.enabled) {
    if (!companionWin.isVisible()) showCompanion(true);
    companionWin.webContents.send('companion:alert', alert);
  }
  broadcastState();
  broadcast('event', { type: 'alert', alert });
}

// ---------- mailbox on this PC (when not using a team server) ----------
// Sign-in token and the Gmail client secret live in mail.json, encrypted with Windows' own protection.
const mailFile = () => path.join(app.getPath('userData'), 'mail.json');
function mailVault() {
  try { return JSON.parse(fs.readFileSync(mailFile(), 'utf8')); } catch { return {}; }
}
function mailVaultSave(v) {
  fs.writeFileSync(mailFile(), JSON.stringify(v), { mode: 0o600 });
}
const sealLocal = (obj) => 'enc:' + safeStorage.encryptString(JSON.stringify(obj)).toString('base64');
const openLocal = (s) => { try { return s && s.startsWith('enc:') ? JSON.parse(safeStorage.decryptString(Buffer.from(s.slice(4), 'base64'))) : null; } catch { return null; } };
let localBox = null;
function localMailbox() {
  if (!localBox) {
    localBox = createMailbox({
      openLoopback: true,
      config: () => {
        const m = store.state.settings.mail || {};
        const secret = openLocal(mailVault().googleSecret);
        return {
          microsoft: m.msClientId ? { clientId: m.msClientId, tenant: m.msTenant || 'organizations' } : null,
          google: m.googleClientId && secret ? { clientId: m.googleClientId, clientSecret: secret.v } : null,
        };
      },
      store: {
        load: () => openLocal(mailVault().account),
        save: (a) => { const v = mailVault(); if (a) v.account = sealLocal(a); else delete v.account; mailVaultSave(v); },
      },
    });
  }
  return localBox;
}
const mailOpts = () => ({
  existingTitles: store.state.tasks.map((t) => t.title),
  dismissed: store.state.meta.dismissedTips || [],
  days: Math.min(14, Math.max(1, Number((store.state.settings.mail || {}).days) || 3)),
});
async function localMail(method, p, body) {
  const box = localMailbox();
  const route = p.split('?')[0];
  if (method === 'GET' && route === '/api/mail') return { ...box.status(), local: true, hasGoogleSecret: !!mailVault().googleSecret };
  if (method === 'GET' && route === '/api/mail/suggestions') return box.suggestions(mailOpts());
  if (method === 'POST' && route === '/api/mail/disconnect') return box.disconnect();
  if (method === 'POST' && route === '/api/mail/connect') {
    if (!safeStorage.isEncryptionAvailable()) throw new Error("Windows can't protect the sign-in on this PC, so the mailbox can't be connected.");
    const r = await box.connect(String((body || {}).provider || ''));
    delete r.stateToken;
    return r;
  }
  if (method === 'POST' && route === '/api/mail/secret') {
    const v = mailVault();
    const secret = String((body || {}).secret || '').trim();
    if (secret) {
      if (!safeStorage.isEncryptionAvailable()) throw new Error("Windows can't protect the secret on this PC.");
      v.googleSecret = sealLocal({ v: secret });
    } else delete v.googleSecret;
    mailVaultSave(v);
    return { ok: true };
  }
  throw new Error('Bad request.');
}
// look for new requests in the inbox every 30 minutes
let mailTimer = null;
function startMailCheck() {
  clearInterval(mailTimer);
  mailTimer = setInterval(async () => {
    const s = store.state.settings;
    if (teamMode() || !mailVault().account || (s.mail || {}).autoCheck === false || s.dnd || T.inQuietHours(s, new Date())) return;
    try {
      const fresh = await localMailbox().newSuggestions(mailOpts());
      if (fresh.length) {
        notify({
          kind: 'mail', title: `📨 ${fresh.length} possible task${fresh.length === 1 ? '' : 's'} in your email`, body: fresh.slice(0, 2).map((x) => x.title).join(' · '),
          say: fresh.length === 1 ? `Someone asked you to "${fresh[0].title}". Want me to add it as a task?` : `I found ${fresh.length} requests in your email. Take a look in Suggestions?`,
          mood: 'curious', gesture: 'point', buttons: [{ label: '💡 Review', action: { type: 'open-view', view: 'suggest' } }],
        });
      }
    } catch {}
  }, 30 * 60000);
}

async function localCalendar(q) {
  const ICS = require('./ics.js');
  const s = S();
  const url = s.settings.calendar && s.settings.calendar.icsUrl;
  if (!url) return { connected: false, events: [], suggestions: [] };
  const from = new Date(q.get('from') || Date.now());
  const to = new Date(q.get('to') || from.getTime() + 14 * 86400000);
  try {
    const events = ICS.parseIcs(await ICS.fetchIcs(url), from, to);
    const dismissed = new Set(s.meta.dismissedTips || []);
    return { connected: true, events, suggestions: ICS.taskSuggestions(events, s.tasks.map((t) => t.title)).filter((x) => !dismissed.has(x.key)) };
  } catch (e) {
    return { connected: true, error: e.message, events: [], suggestions: [] };
  }
}

function handleAlertAction(action) {
  if (!action) return;
  switch (action.type) {
    case 'task-done':
      if (S().tasks.find((t) => t.id === action.id)) safeRun('setStatus', { id: action.id, status: 'done' });
      break;
    case 'task-snooze':
      if (S().tasks.find((t) => t.id === action.id)) safeRun('snoozeTask', { id: action.id, minutes: action.minutes || 10 });
      break;
    case 'timesheet-done':
      safeRun('markTimesheet', { kind: action.kind || 'daily' });
      break;
    case 'timesheet-snooze':
      safeRun('snoozeTimesheet', { minutes: action.minutes || 15 });
      break;
    case 'timesheet-open': {
      const url = S().settings.timesheet.url;
      if (url && /^https?:\/\//i.test(url)) shell.openExternal(url);
      else openTracker('timesheet');
      break;
    }
    case 'open':
    default:
      openTracker(action.view || (action.id ? null : null), action.id);
  }
}

function handleProtocolUrl(url) {
  try {
    const u = new URL(url);
    const d = u.searchParams.get('d');
    if (d) handleAlertAction(JSON.parse(Buffer.from(decodeURIComponent(d), 'base64').toString('utf8')));
  } catch (err) {
    console.error('Bad protocol url', err.message);
  }
}

app.on('second-instance', (_e, argv) => {
  const url = argv.find((a) => a.startsWith(PROTOCOL + '://'));
  if (url) handleProtocolUrl(url);
  else openTracker();
});

// ---------- windows ----------
const webPrefs = () => ({
  preload: path.join(__dirname, 'preload.js'),
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: false,
});

function watchConsole(win, name) {
  win.webContents.on('console-message', (e, level, message, line, source) => {
    const lvl = e && e.level !== undefined ? e.level : level;
    const msg = e && e.message !== undefined ? e.message : message;
    const isProblem = lvl === 'error' || lvl === 'warning' || lvl >= 2;
    if (SELFTEST && isProblem) selftestLog.push(`[${name}] ${lvl}: ${msg} (${(e && e.sourceId) || source || ''}:${(e && e.lineNumber) || line || ''})`);
  });
  win.webContents.on('render-process-gone', (_e, d) => selftestLog.push(`[${name}] renderer gone: ${d.reason}`));
}

function createTracker(show = true) {
  trackerWin = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: 'Task Tracker',
    icon: ICON,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#14141c' : '#f6f6fb',
    autoHideMenuBar: true,
    webPreferences: webPrefs(),
  });
  trackerWin.loadFile(path.join(ROOT, 'renderer', 'tracker', 'index.html'));
  watchConsole(trackerWin, 'tracker');
  trackerWin.once('ready-to-show', () => show && trackerWin.show());
  trackerWin.on('close', (e) => {
    if (!quitting) {
      e.preventDefault();
      trackerWin.hide();
    }
  });
}

function openTracker(view, taskId) {
  if (!trackerWin || trackerWin.isDestroyed()) createTracker(true);
  if (trackerWin.isMinimized()) trackerWin.restore();
  trackerWin.show();
  trackerWin.focus();
  if (view || taskId) {
    const send = () => trackerWin.webContents.send('navigate', { view, taskId });
    if (trackerWin.webContents.isLoading()) trackerWin.webContents.once('did-finish-load', send);
    else send();
  }
}

const SIZES = { small: [190, 270], medium: [240, 340], large: [310, 440] };

function companionBounds() {
  const c = { ...S().settings.companion, pos: store.state.settings.companion.pos }; // window position is per PC
  const [w, h] = SIZES[c.size] || SIZES.medium;
  const area = screen.getPrimaryDisplay().workArea;
  let x = area.x + area.width - w - 10;
  let y = area.y + area.height - h;
  if (c.pos) {
    const d = screen.getDisplayNearestPoint({ x: c.pos.x, y: c.pos.y }).workArea;
    x = Math.min(Math.max(c.pos.x, d.x - w / 2), d.x + d.width - w / 2);
    y = Math.min(Math.max(c.pos.y, d.y), d.y + d.height - h / 2);
  }
  return { x: Math.round(x), y: Math.round(y), width: w, height: h };
}

function createCompanion() {
  const b = companionBounds();
  companionWin = new BrowserWindow({
    ...b,
    transparent: true,
    frame: false,
    resizable: false,
    hasShadow: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    focusable: true,
    show: false,
    backgroundColor: '#00000000',
    webPreferences: { ...webPrefs(), backgroundThrottling: false },
  });
  companionWin.setAlwaysOnTop(true, 'screen-saver');
  companionWin.setIgnoreMouseEvents(true, { forward: true });
  companionWin.loadFile(path.join(ROOT, 'renderer', 'companion', 'index.html'));
  watchConsole(companionWin, 'companion');
  companionWin.once('ready-to-show', () => {
    if (S().settings.companion.enabled) showCompanion(true);
  });
}

let slideTimer = null;
function showCompanion(slide) {
  if (!companionWin || companionWin.isDestroyed()) return;
  const b = companionBounds();
  clearInterval(slideTimer);
  if (!slide) {
    companionWin.setBounds(b);
    companionWin.showInactive();
    return;
  }
  // walk in from the right edge of the screen
  const area = screen.getDisplayNearestPoint({ x: b.x, y: b.y }).workArea;
  let x = area.x + area.width;
  companionWin.setBounds({ ...b, x });
  companionWin.showInactive();
  slideTimer = setInterval(() => {
    x -= Math.max(4, (x - b.x) * 0.12);
    if (x <= b.x + 1) {
      x = b.x;
      clearInterval(slideTimer);
    }
    if (!companionWin.isDestroyed()) companionWin.setPosition(Math.round(x), b.y);
  }, 16);
}

let hideTimer = null;
function hideCompanionFor(minutes) {
  if (!companionWin) return;
  companionWin.hide();
  clearTimeout(hideTimer);
  if (minutes) hideTimer = setTimeout(() => S().settings.companion.enabled && showCompanion(true), minutes * 60000);
}

function createQuickAdd() {
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const w = 620;
  const h = 150;
  quickWin = new BrowserWindow({
    width: w,
    height: h,
    x: Math.round(area.x + (area.width - w) / 2),
    y: Math.round(area.y + area.height * 0.25),
    frame: false,
    transparent: true,
    resizable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    webPreferences: webPrefs(),
  });
  quickWin.loadFile(path.join(ROOT, 'renderer', 'quickadd', 'index.html'));
  watchConsole(quickWin, 'quickadd');
  quickWin.once('ready-to-show', () => {
    quickWin.show();
    quickWin.focus();
  });
  quickWin.on('blur', () => quickWin && !quickWin.isDestroyed() && quickWin.close());
  quickWin.on('closed', () => (quickWin = null));
}

// ---------- tray ----------
function trayIcon() {
  const img = nativeImage.createFromPath(ICON);
  return img.isEmpty() ? img : img.resize({ width: 16, height: 16 });
}

function buildTray() {
  tray = new Tray(trayIcon());
  tray.setToolTip('Task Tracker');
  const refresh = () => {
    const s = S().settings;
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Open Task Tracker', click: () => openTracker() },
        { label: 'Quick add task…   Ctrl+Shift+Space', click: () => createQuickAdd() },
        { type: 'separator' },
        { label: '🕒 Timesheet updated today', click: () => safeRun('markTimesheet', { kind: 'daily' }) },
        { label: '🗓️ Weekly timesheet submitted', click: () => safeRun('markTimesheet', { kind: 'weekly' }) },
        { type: 'separator' },
        {
          label: `Show ${s.companion.name}`,
          type: 'checkbox',
          checked: s.companion.enabled,
          click: (item) => {
            safeRun('setSettings', { companion: { enabled: item.checked } });
          },
        },
        {
          label: 'Do not disturb',
          type: 'checkbox',
          checked: s.dnd,
          click: (item) => safeRun('setSettings', { dnd: item.checked }),
        },
        { type: 'separator' },
        { label: 'Quit', click: () => { quitting = true; app.quit(); } },
      ])
    );
  };
  refresh();
  tray.on('click', () => openTracker());
  tray.refresh = refresh;
}

function applySettings() {
  const s = S().settings;
  if (tray && tray.refresh) tray.refresh();
  if (companionWin && !companionWin.isDestroyed()) {
    if (s.companion.enabled && !companionWin.isVisible()) showCompanion(true);
    else if (!s.companion.enabled && companionWin.isVisible()) companionWin.hide();
    else if (s.companion.enabled) {
      const b = companionBounds();
      const cur = companionWin.getBounds();
      if (cur.width !== b.width || cur.height !== b.height) companionWin.setBounds(b);
    }
  }
  if (app.isPackaged) {
    try { app.setLoginItemSettings({ openAtLogin: !!s.startWithWindows, args: ['--hidden'] }); } catch {}
  }
}

// ---------- companion cursor feed + dragging ----------
let drag = null;
function startCursorFeed() {
  setInterval(() => {
    if (!companionWin || companionWin.isDestroyed() || !companionWin.isVisible()) return;
    const pt = screen.getCursorScreenPoint();
    if (drag) {
      companionWin.setPosition(Math.round(pt.x - drag.dx), Math.round(pt.y - drag.dy));
    }
    const b = companionWin.getBounds();
    companionWin.webContents.send('companion:cursor', { x: pt.x - b.x, y: pt.y - b.y, w: b.width, h: b.height });
  }, 40);
}

// ---------- IPC ----------
function registerIpc() {
  ipcMain.handle('state:get', () => publicState());
  ipcMain.handle('action', (_e, name, payload) => runAction(name, payload));
  ipcMain.handle('undo', async () => {
    if (teamMode()) {
      const ok = await team.undo();
      broadcastState();
      return ok;
    }
    const prev = undoStack.pop();
    if (!prev) return false;
    const key = store.state.settings.ai.apiKeyEnc;
    store.state = prev;
    store.state.settings.ai.apiKeyEnc = key;
    store.save();
    broadcastState();
    return true;
  });
  ipcMain.handle('alert:action', (_e, action) => handleAlertAction(action));

  // team server
  ipcMain.handle('team:connect', async (_e, { url, username, password }) => {
    const r = await team.login(url, username, password);
    if (!r.mustChange) enterTeamMode();
    return { mustChange: r.mustChange, name: r.user.name };
  });
  ipcMain.handle('team:password', async (_e, { current, next }) => {
    await team.changePassword(current, next);
    enterTeamMode();
    return true;
  });
  ipcMain.handle('team:logout', async () => {
    await team.logout();
    leaveTeamMode();
    return true;
  });
  ipcMain.handle('team:profile', (_e, p) => team.updateProfile(p));
  ipcMain.handle('team:api', async (_e, { method, path: p, body }) => {
    if (teamMode()) return team.api(method, p, body);
    // on its own (no team server) the Windows app still reads your calendar
    if (method === 'GET' && /^\/api\/calendar(\?|$)/.test(p)) return localCalendar(new URL('http://x' + p).searchParams);
    if (/^\/api\/mail(\/|$)/.test(p)) return localMail(method, p, body);
    throw new Error('This needs the team server.');
  });
  ipcMain.handle('team:dashboard', (_e, { days, team: t }) => team.dashboard(days, t));
  ipcMain.handle('team:admin', (_e, { method, path: p, body }) => team.admin(method, p, body));

  ipcMain.on('app:open-tracker', (_e, { view, taskId } = {}) => openTracker(view, taskId));
  ipcMain.on('app:open-url', (_e, url) => {
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) shell.openExternal(url);
  });
  ipcMain.on('app:copy', (_e, text) => clipboard.writeText(String(text)));
  ipcMain.on('app:emit', (_e, ev) => broadcast('event', ev));
  ipcMain.on('app:test-notification', () =>
    notify({
      kind: 'test',
      title: '🔔 Test notification',
      body: 'Notifications are working!',
      say: 'Hi! This is what my reminders look like.',
      mood: 'happy',
      gesture: 'wave',
      buttons: [{ label: '📂 Open', action: { type: 'open' } }],
    })
  );
  ipcMain.handle('app:export', async () => {
    const { filePath } = await dialog.showSaveDialog(trackerWin, {
      title: 'Export backup',
      defaultPath: `task-tracker-backup-${T.dayKey()}.json`,
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (!filePath) return false;
    const data = clone(S());
    data.settings.ai.apiKeyEnc = '';
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
    return true;
  });
  ipcMain.handle('app:import', async () => {
    if (teamMode()) throw new Error('Import works only for the data on this PC. Disconnect from the team server first.');
    const { filePaths } = await dialog.showOpenDialog(trackerWin, {
      title: 'Import backup',
      filters: [{ name: 'JSON', extensions: ['json'] }],
      properties: ['openFile'],
    });
    if (!filePaths || !filePaths[0]) return false;
    const data = JSON.parse(fs.readFileSync(filePaths[0], 'utf8'));
    runAction('importData', data);
    return true;
  });
  ipcMain.on('quickadd:close', () => quickWin && !quickWin.isDestroyed() && quickWin.close());

  ipcMain.handle('ai:set-key', (_e, key) => {
    key = String(key || '').trim();
    let enc = '';
    if (key) {
      enc = safeStorage.isEncryptionAvailable()
        ? 'enc:' + safeStorage.encryptString(key).toString('base64')
        : 'plain:' + Buffer.from(key).toString('base64');
    }
    store.state.settings.ai.apiKeyEnc = enc;
    store.save();
    broadcastState();
    return !!key;
  });

  ipcMain.handle('ai:chat', async (_e, history) => {
    const s = S();
    const now = new Date();
    const open = s.tasks.filter((t) => t.status !== 'done');
    const lines = open
      .sort((a, b) => (a.due || '9') .localeCompare(b.due || '9'))
      .slice(0, 40)
      .map((t) => `- ${t.title} | ${t.priority}${t.due ? ' | due ' + T.fmtDue(t.due, now) : ''}${T.isOverdue(t, now) ? ' (OVERDUE)' : ''}${t.recur ? ' | ' + P.describeRecur(t.recur) : ''}${t.tags.length ? ' | #' + t.tags.join(' #') : ''}${t.ticket ? ` | ticket ${t.ticket.number}${t.ticket.system ? ' (' + t.ticket.system + ')' : ''}${t.ticket.status ? ' [' + t.ticket.status + ']' : ''}${t.ticket.description ? ': ' + t.ticket.description.slice(0, 160) : ''}` : ''}`);
    const today = T.dayKey(now);
    const mins = s.timeLog.filter((e) => e.date === today).reduce((a, e) => a + e.minutes, 0);
    const context = [
      `Now: ${now.toLocaleString()}`,
      `Open tasks (${open.length}):`,
      ...lines,
      `Done today: ${s.game.doneByDay[today] || 0} (goal ${s.settings.dailyGoal}). Streak: ${s.game.streak} days. Level XP: ${s.game.xp}.`,
      `Timesheet today: ${s.timesheet.daily[today] ? 'updated' : 'NOT updated yet'}; logged ${T.minutesToText(mins)} today. Weekly timesheet this week: ${s.timesheet.weekly[T.weekKey(now)] ? 'submitted' : 'not submitted'}.`,
    ].join('\n');
    return ai.chat({
      apiKey: getApiKey(),
      model: s.settings.ai.model,
      name: s.settings.companion.name,
      personality: s.settings.companion.personality,
      history,
      context,
    });
  });

  ipcMain.handle('ai:decompose', async (_e, taskId) => {
    const s = S();
    const task = s.tasks.find((t) => t.id === taskId) || (s.teamTasks || []).find((t) => t.id === taskId);
    if (!task) throw new Error('Task not found.');
    const key = getApiKey();
    if (key) {
      try {
        const res = await ai.decompose({ apiKey: key, model: s.settings.ai.model, task });
        if (res.steps && res.steps.length) return { ...res, source: 'ai' };
      } catch {}
    }
    return { steps: I.offlineDecompose(task), estimateMinutes: null, source: 'offline' };
  });

  ipcMain.handle('ai:draft-update', async (_e, taskId) => {
    const s = S();
    const task = s.tasks.find((t) => t.id === taskId) || (s.teamTasks || []).find((t) => t.id === taskId);
    if (!task) throw new Error('Task not found.');
    const mins = (s.timeLog || []).filter((e) => e.taskId === task.id).reduce((a, e) => a + e.minutes, 0);
    const key = getApiKey();
    if (key) {
      try {
        const text = await ai.draftUpdate({ apiKey: key, model: s.settings.ai.model, task, minutes: mins, notes: task.notes });
        if (text) return { text, source: 'ai' };
      } catch {}
    }
    return { text: I.offlineClientUpdate(task, s.timeLog), source: 'offline' };
  });

  ipcMain.handle('webhook:test', async () => {
    return sendWebhooks(S().settings.webhooks, 'test', {
      title: '🔔 Task Tracker Webhook Test',
      text: 'Your Slack / Teams webhook connection is working!',
    });
  });

  ipcMain.handle('clipboard:read', () => ({ text: clipboard.readText() || '' }));

  ipcMain.on('companion:interactive', (_e, v) => {
    if (!companionWin || companionWin.isDestroyed()) return;
    if (v) companionWin.setIgnoreMouseEvents(false);
    else companionWin.setIgnoreMouseEvents(true, { forward: true });
  });
  ipcMain.on('companion:focus', () => companionWin && companionWin.focus());
  ipcMain.on('companion:drag-start', () => {
    const pt = screen.getCursorScreenPoint();
    const b = companionWin.getBounds();
    drag = { dx: pt.x - b.x, dy: pt.y - b.y };
  });
  ipcMain.on('companion:drag-end', () => {
    drag = null;
    const b = companionWin.getBounds();
    store.state.settings.companion.pos = { x: b.x, y: b.y };
    store.save();
  });
  ipcMain.on('companion:hide-for', (_e, minutes) => hideCompanionFor(minutes));
  let chatLayout = { chat: false, expanded: false, resizeBase: null };
  function applyCompanionChatBounds(w, h) {
    if (!companionWin || companionWin.isDestroyed()) return;
    const cur = companionWin.getBounds();
    const area = screen.getDisplayNearestPoint({ x: cur.x + cur.width, y: cur.y + cur.height }).workArea;
    const nw = Math.min(Math.max(300, Math.round(w)), area.width - 20);
    const nh = Math.min(Math.max(360, Math.round(h)), area.height - 20);
    const right = cur.x + cur.width;
    const bottom = cur.y + cur.height;
    const nx = Math.max(area.x + 10, Math.min(right - nw, area.x + area.width - nw - 10));
    const ny = Math.max(area.y + 10, Math.min(bottom - nh, area.y + area.height - nh));
    companionWin.setBounds({ x: Math.round(nx), y: Math.round(ny), width: nw, height: nh });
  }
  ipcMain.on('companion:layout', (_e, l = {}) => {
    if (!companionWin || companionWin.isDestroyed()) return;
    const wasChat = chatLayout.chat;
    chatLayout.chat = !!l.chat;
    if (chatLayout.chat && !wasChat) {
      const saved = store.state.settings.companion.chatSize || { w: 420, h: 580 };
      applyCompanionChatBounds(saved.w, saved.h);
    } else if (!chatLayout.chat && wasChat) {
      chatLayout.expanded = false;
      companionWin.setBounds(companionBounds());
    }
  });
  ipcMain.on('companion:expand-chat', (_e, v) => {
    if (!chatLayout.chat) return;
    chatLayout.expanded = !!v;
    if (chatLayout.expanded) applyCompanionChatBounds(660, 720);
    else {
      const saved = store.state.settings.companion.chatSize || { w: 420, h: 580 };
      applyCompanionChatBounds(saved.w, saved.h);
    }
  });
  ipcMain.on('companion:resize-chat', (_e, d = {}) => {
    if (!companionWin || companionWin.isDestroyed()) return;
    if (d.phase === 'start' || !chatLayout.resizeBase) {
      chatLayout.expanded = false;
      chatLayout.resizeBase = companionWin.getBounds();
    }
    if (d.phase === 'move' || d.phase === 'end') {
      const w = chatLayout.resizeBase.width - (d.dx || 0);
      const h = chatLayout.resizeBase.height - (d.dy || 0);
      applyCompanionChatBounds(w, h);
      if (d.phase === 'end') {
        const b = companionWin.getBounds();
        store.state.settings.companion.chatSize = { w: b.width, h: b.height };
        store.save();
        chatLayout.resizeBase = null;
      }
    }
  });
  ipcMain.handle('companion:choose-avatar', async () => {
    const { filePaths } = await dialog.showOpenDialog({
      title: 'Choose your 3D avatar',
      filters: [{ name: '3D avatar (.vrm, .glb)', extensions: ['vrm', 'glb'] }],
      properties: ['openFile'],
    });
    if (!filePaths || !filePaths[0]) return false;
    const target = path.join(app.getPath('userData'), 'avatar.vrm');
    fs.copyFileSync(filePaths[0], target);
    runAction('setSettings', { companion: { vrmFile: 'avatar.vrm', vrmName: path.basename(filePaths[0]), vrmVersion: Date.now() } });
    companionWin && companionWin.webContents.send('companion:reload-avatar');
    return true;
  });
  ipcMain.handle('companion:reset-avatar', () => {
    runAction('setSettings', { companion: { vrmFile: '' } });
    companionWin && companionWin.webContents.send('companion:reload-avatar');
    return true;
  });
  ipcMain.handle('companion:avatar-url', () => {
    const f = S().settings.companion.vrmFile;
    if (!f) return null;
    const p = path.join(app.getPath('userData'), f);
    return fs.existsSync(p) ? pathToFileURL(p).href + '?v=' + (S().settings.companion.vrmVersion || 0) : null;
  });
}

// ---------- self test ----------
function seedDemo() {
  const now = new Date();
  const at = (days, h, m) => {
    const d = T.addDays(now, days);
    d.setHours(h, m, 0, 0);
    return d.toISOString();
  };
  const add = (text, extra = {}) => runAction('addTask', { ...P.parseQuickAdd(text, now), ...extra });
  add('Check Payex Integration Error every mon wed fri 10am !high #payex');
  add('Prepare sprint demo !high #work', { due: at(0, 15, 0), subtasks: ['Slides', 'Demo script', 'Rehearse'] });
  add('Review pull requests #work', { due: at(0, 11, 30) });
  add('Pay electricity bill !high #home', { due: at(-1, 18, 0) });
  add('Standup every weekday 9:30 #work');
  add('Book dentist appointment !low #health', { due: at(2, 23, 59) });
  add('Plan weekend trip #personal', { due: at(4, 23, 59) });
  const t = add('Write project report #work', { due: at(1, 17, 0), status: 'doing' });
  runAction('logTime', { taskId: t.id, minutes: 95, source: 'focus' });
  runAction('logTime', { taskId: store.state.tasks[1].id, minutes: 50, source: 'manual' });
  const done = add('Reply to client email #work');
  runAction('setStatus', { id: done.id, status: 'done' });
  for (let i = 1; i < 60; i++) {
    const k = T.dayKey(T.addDays(now, -i));
    store.state.game.doneByDay[k] = Math.max(0, Math.round(Math.sin(i) * 3 + 3));
  }
}

async function runSelfTest() {
  seedDemo();
  const outDir = process.env.TT_SHOT_DIR || path.join(os.tmpdir(), 'tt-shots');
  fs.mkdirSync(outDir, { recursive: true });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  await wait(5000);
  notify({
    kind: 'timesheet',
    title: '🕒 Update your timesheet',
    body: 'Today: 2h 25m logged',
    say: "Time to update today's timesheet! You logged 2 hours 25 minutes today.",
    mood: 'happy',
    gesture: 'clipboard',
    buttons: [
      { label: '✅ Updated', action: { type: 'timesheet-done', kind: 'daily' } },
      { label: '⏰ Snooze 15m', action: { type: 'timesheet-snooze', minutes: 15 } },
    ],
  });
  await wait(2500);
  const shot = async (win, name) => {
    if (!win || win.isDestroyed()) return;
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(outDir, name + '.png'), img.toPNG());
  };
  await shot(companionWin, 'companion');
  for (const view of (process.env.TT_VIEWS || 'today,board,planner,timesheet,insights,badges,settings').split(',')) {
    trackerWin.webContents.send('navigate', { view });
    await wait(900);
    await shot(trackerWin, 'tracker-' + view);
  }
  console.log('SELFTEST_SHOTS ' + outDir);
  console.log('SELFTEST_PROBLEMS ' + selftestLog.length);
  selftestLog.forEach((l) => console.log(l));
  quitting = true;
  app.quit();
}

// ---------- team mode ----------
function enterTeamMode() {
  if (scheduler) scheduler.stop(); // the team server sends the reminders
  broadcastState();
  applySettings();
}

function leaveTeamMode() {
  if (scheduler && !SELFTEST) scheduler.start();
  broadcastState();
  applySettings();
}

function createTeamClient() {
  const canEncrypt = () => safeStorage.isEncryptionAvailable();
  team = new TeamClient({
    dir: app.getPath('userData'),
    encrypt: (s) => (canEncrypt() ? 'enc:' + safeStorage.encryptString(s).toString('base64') : ''), // never stored in plain text
    decrypt: (s) => {
      try {
        return s && s.startsWith('enc:') ? safeStorage.decryptString(Buffer.from(s.slice(4), 'base64')) : '';
      } catch {
        return '';
      }
    },
    onState: () => { broadcastState(); applySettings(); },
    onAlert: (alert) => notify(alert),
    onEvent: (ev) => broadcast('event', ev),
    onStatus: (status, info) => {
      if (status === 'signed-out') {
        leaveTeamMode();
        if (info !== 'quiet') notify({ kind: 'team', title: '👥 Signed out of the team server', body: 'Sign in again in Settings → Team server.', mood: 'worried', gesture: 'shrug' });
      } else broadcastState();
    },
  });
  team.load();
}

// ---------- start ----------
app.whenReady().then(() => {
  store = new Store(app.getPath('userData'));
  store.load();
  createTeamClient();
  registerIpc();
  createTracker(!process.argv.includes('--hidden'));
  createCompanion();
  buildTray();
  startCursorFeed();
  scheduler = new Scheduler(store, notify);
  if (teamMode()) team.start().catch(() => team.listen()); // shows the offline copy until the server answers
  else if (!SELFTEST) scheduler.start();
  if (!SELFTEST) startMailCheck();
  if (!globalShortcut.register('CommandOrControl+Shift+Space', () => (quickWin ? quickWin.close() : createQuickAdd()))) {
    console.warn('Quick-add hotkey is in use by another app.');
  }
  const url = process.argv.find((a) => a.startsWith(PROTOCOL + '://'));
  if (url) setTimeout(() => handleProtocolUrl(url), 1500);
  if (SELFTEST) runSelfTest();
});

app.on('window-all-closed', (e) => {
  // keep running in the tray
});

app.on('before-quit', () => {
  quitting = true;
  if (store) store.flush();
  if (team) team.stop();
  globalShortcut.unregisterAll();
});

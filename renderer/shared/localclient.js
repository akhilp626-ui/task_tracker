/* Personal version of the `tt` bridge, for hosting the tracker as plain files (GitHub Pages).
   Everything runs in the browser: the same task logic (main/actions.js) and reminders (main/scheduler.js)
   as the desktop app, and the data is saved in this browser only (localStorage). No sign-in, no team.
   Only active when env.js sets TT_LOCAL (tools/build-pages.js does that). */
(function () {
  if (window.tt || !window.TT_LOCAL) return;
  const KEY = 'tt_local_state';
  const here = document.currentScript ? document.currentScript.src : location.href;
  const SITE = new URL('../../', here); // the site's top folder (works under github.io/<repo>/)
  const ICON = new URL('assets/icon.png', SITE).href;
  const listeners = { state: [], event: [], navigate: [], alert: [], cursor: [], reload: [], chat: [] };
  const inFrame = window.parent !== window; // Todo's frame inside the tracker page
  let peerWin = inFrame ? window.parent : null;
  const post = (msg) => { if (peerWin) peerWin.postMessage({ tt: true, ...msg }, location.origin); };
  const emit = (k, d, fromPeer) => {
    listeners[k].forEach((f) => f(d));
    if (!fromPeer && (k === 'state' || k === 'event')) post({ kind: k, data: d });
  };
  const on = (k) => (f) => { listeners[k].push(f); return () => {}; };
  const clone = (o) => JSON.parse(JSON.stringify(o));

  // ---------- the app's own modules, bundled by tools/build-pages.js ----------
  let mods = null;
  function modules() {
    if (mods) return mods;
    const factories = window.__ttModules || {};
    const cache = {};
    const req = (p) => {
      if (p === 'crypto') return { randomUUID: () => crypto.randomUUID() };
      if (p === 'fs' || p === 'path') return {};
      if (p.includes('time.js')) return window.TTTime;
      if (p.includes('parse.js')) return window.TTParse;
      if (p.includes('game.js')) return window.TTGame;
      if (p.includes('insights.js')) return window.TTInsights;
      const name = p.replace(/^.*\//, '').replace(/\.js$/, '');
      if (cache[name]) return cache[name].exports;
      if (!factories[name]) throw new Error('Missing module ' + p);
      const module = { exports: {} };
      cache[name] = module;
      factories[name](req, module, module.exports);
      return module.exports;
    };
    mods = { actions: req('actions'), store: req('store'), scheduler: req('scheduler') };
    return mods;
  }

  // ---------- data saved in this browser ----------
  let state = null;
  const undoStack = [];
  function load() {
    const { defaultState, deepMerge } = modules().store;
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch {}
    return saved ? deepMerge(defaultState(), saved) : defaultState();
  }
  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch (e) {
      emit('event', { type: 'alert', alert: { title: '⚠️ Could not save', body: 'This browser has no room left to save your tasks. Export a backup in Settings.' } });
    }
  }
  function ensure() {
    if (!state) state = load();
    return state;
  }

  function runAction(name, payload) {
    ensure();
    const { actions, NO_UNDO } = modules().actions;
    if (!actions[name]) throw new Error('Unknown action ' + name);
    const events = [];
    if (!NO_UNDO.has(name)) {
      undoStack.push(JSON.stringify(state));
      if (undoStack.length > 30) undoStack.shift();
    }
    const result = actions[name](state, payload || {}, events);
    save();
    emit('state', clone(state));
    events.forEach((ev) => emit('event', ev));
    return result;
  }

  // ---------- reminders, checked in this tab (like the desktop app does in the background) ----------
  function browserNotify(alert) {
    if (!('Notification' in window) || Notification.permission !== 'granted' || !document.hidden) return;
    try {
      const n = new Notification(alert.title || 'Task Tracker', { body: alert.body || alert.say || '', icon: ICON, tag: alert.id });
      n.onclick = () => { window.focus(); if (alert.taskId) emit('navigate', { taskId: alert.taskId }); };
    } catch {}
  }
  function handleAlert(alert) {
    if (!alert.say) alert.say = String(alert.title || '').replace(/^\W+\s*/, '') + (alert.body ? ': ' + alert.body : '');
    browserNotify(alert);
    emit('event', { type: 'alert', alert }, true); // the tracker page shows it
    post({ kind: 'alert', data: alert }); // Todo says it
  }
  function startReminders() {
    const { Scheduler } = modules().scheduler;
    const store = { get state() { return ensure(); }, save: () => { save(); emit('state', clone(state)); } };
    const sched = new Scheduler(store, handleAlert);
    const tick = () => { try { sched.tick(); } catch (e) { console.warn('Reminder check failed', e); } };
    setTimeout(tick, 3000);
    setInterval(tick, 20000);
  }

  let lastState = null;
  listeners.state.push((s) => { lastState = s; });

  async function alertAction(a) {
    if (!a) return;
    const run = (n, p) => window.tt.action(n, p);
    switch (a.type) {
      case 'task-done': return run('setStatus', { id: a.id, status: 'done' });
      case 'task-snooze': return run('snoozeTask', { id: a.id, minutes: a.minutes || 10 });
      case 'timesheet-done': return run('markTimesheet', { kind: a.kind || 'daily' });
      case 'timesheet-snooze': return run('snoozeTimesheet', { minutes: a.minutes || 15 });
      case 'timesheet-open': {
        const url = lastState && lastState.settings.timesheet.url;
        if (url) window.tt.openUrl(url);
        else window.tt.openTracker('timesheet');
        return;
      }
      case 'open': return window.tt.openTracker(a.id ? null : 'today', a.id);
      case 'open-view': return window.tt.openTracker(a.view || 'today');
    }
  }

  // ---------- messages between the tracker page and Todo's frame (same site only) ----------
  const pending = new Map();
  let rpcId = 0;
  window.addEventListener('message', (e) => {
    if (e.origin !== location.origin || !e.data || !e.data.tt) return;
    const m = e.data;
    if (m.kind === 'state') { lastState = m.data; listeners.state.forEach((f) => f(m.data)); }
    else if (m.kind === 'event') listeners.event.forEach((f) => f(m.data));
    else if (m.kind === 'alert') listeners.alert.forEach((f) => f(m.data));
    else if (m.kind === 'cursor') listeners.cursor.forEach((f) => f(m.data));
    else if (m.kind === 'navigate') listeners.navigate.forEach((f) => f(m.data));
    else if (m.kind === 'open-chat') listeners.chat.forEach((f) => f());
    else if (m.kind === 'rpc' && !inFrame) {
      // Todo's frame asks the tracker page, which owns the data, to run an action
      let reply;
      try { reply = { result: runAction(m.name, m.payload) }; } catch (err) { reply = { error: err.message }; }
      post({ kind: 'rpc-result', id: m.id, ...reply });
    } else if (m.kind === 'rpc-result' && pending.has(m.id)) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      m.error ? p.reject(new Error(m.error)) : p.resolve(m.result);
    } else if (window.__ttDock) window.__ttDock(m); // tracker page: interactive, drag, layout, hide
  });
  if (inFrame) {
    window.addEventListener('pointermove', (e) => listeners.cursor.forEach((f) => f({ x: e.clientX, y: e.clientY, w: innerWidth, h: innerHeight })));
  } else {
    // the same tracker open in another tab changed the data
    window.addEventListener('storage', (e) => {
      if (e.key !== KEY || !e.newValue) return;
      state = load();
      emit('state', clone(state));
    });
  }

  function download(name, text) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  function pickFile() {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'application/json,.json';
      input.onchange = () => resolve(input.files[0] || null);
      input.click();
    });
  }

  window.tt = {
    web: true, // a browser: Todo sits in the corner of the page
    local: true, // personal version: data stays in this browser
    inFrame,
    setPeer: (w) => { peerWin = w; },
    getState: async () => {
      if (inFrame) {
        try { return clone(load()); } catch { return clone(ensure()); }
      }
      return clone(ensure());
    },
    action: async (name, payload) => {
      if (!inFrame) return runAction(name, payload);
      return new Promise((resolve, reject) => {
        const id = ++rpcId;
        pending.set(id, { resolve, reject });
        post({ kind: 'rpc', id, name, payload });
      });
    },
    undo: async () => {
      if (inFrame) return false;
      const s = undoStack.pop();
      if (!s) return false;
      state = JSON.parse(s);
      save();
      emit('state', clone(state));
      return true;
    },
    onState: on('state'),
    onEvent: on('event'),
    onNavigate: on('navigate'),
    openTracker: (view, taskId) => {
      if (inFrame) post({ kind: 'navigate', data: { view, taskId } });
      else listeners.navigate.forEach((f) => f({ view, taskId }));
    },
    openUrl: (u) => { if (/^https?:\/\//i.test(u)) window.open(u, '_blank', 'noopener'); },
    copy: (t) => navigator.clipboard && navigator.clipboard.writeText(t),
    testNotification: async () => {
      if (!('Notification' in window)) return alert('This browser does not support notifications.');
      const p = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission;
      if (p === 'granted') new Notification('🔔 Task Tracker', { body: 'Notifications are on. You will get reminders while the app is open.', icon: ICON });
      else alert('Notifications are blocked for this site. Allow them in your browser settings.');
    },
    exportData: async () => {
      download(`task-tracker-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(ensure(), null, 2));
      return true;
    },
    importData: async () => {
      const file = await pickFile();
      if (!file) return false;
      const data = JSON.parse(await file.text());
      if (!data || !Array.isArray(data.tasks)) throw new Error('This is not a Task Tracker backup.');
      if (!confirm('Replace the tasks in this browser with the backup?')) return false;
      undoStack.push(JSON.stringify(ensure()));
      state = modules().store.deepMerge(modules().store.defaultState(), data);
      save();
      emit('state', clone(state));
      return true;
    },
    quickAddClose: () => {},
    emit: (e) => emit('event', e),
    alertAction,
    aiChat: async () => { throw new Error('Chat with Todo is available in the desktop app.'); },
    aiSetKey: async () => false,
    aiDecompose: async (taskId) => {
      const t = ensure().tasks.find((x) => x.id === taskId);
      return { steps: t ? window.TTInsights.offlineDecompose(t) : [], estimateMinutes: null, source: 'offline' };
    },
    aiDraftUpdate: async (taskId) => {
      const t = ensure().tasks.find((x) => x.id === taskId);
      return { text: t ? window.TTInsights.offlineClientUpdate(t, state.timeLog) : '', source: 'offline' };
    },
    testWebhook: async () => ({ sent: 0 }),
    readClipboard: async () => { try { return { text: await navigator.clipboard.readText() }; } catch { return { text: '' }; } },
    api: async (m, p) => {
      if (p.startsWith('/api/calendar')) return { connected: false, events: [], suggestions: [] };
      if (p === '/api/mail') return { configured: {}, connected: null, pending: null, local: true };
      throw new Error('This needs the team server.');
    },
    companion: {
      setInteractive: (v) => post({ kind: 'interactive', v }),
      dragStart: () => post({ kind: 'drag-start' }),
      dragMove: (dx, dy) => post({ kind: 'drag-move', dx, dy }),
      dragEnd: () => post({ kind: 'drag-end' }),
      hideFor: (minutes) => post({ kind: 'hide', minutes }),
      layout: (l) => post({ kind: 'layout', ...l }),
      resizeChat: (d) => post({ kind: 'resize-chat', ...d }),
      expandChat: (v) => post({ kind: 'expand-chat', v }),
      chooseAvatar: async () => false,
      resetAvatar: async () => false,
      avatarUrl: async () => null,
      focusInput: () => {},
      onAlert: on('alert'),
      onCursor: on('cursor'),
      onSay: on('event'),
      onReloadAvatar: on('reload'),
      onOpenChat: on('chat'),
    },
    isSelfTest: false,
  };

  if (!inFrame) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startReminders);
    else startReminders();
    if ('serviceWorker' in navigator) navigator.serviceWorker.register(new URL('sw.js', SITE)).catch(() => {});
  }
})();

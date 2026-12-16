/* Web version of the `tt` bridge: talks to the Task Tracker server over HTTP.
   Only active when the page is served by server/server.js (env.js sets TT_SERVER). */
(function () {
  if (window.tt || !window.TT_SERVER) return;
  const listeners = { state: [], event: [], navigate: [], alert: [], cursor: [], reload: [], chat: [] };
  const inFrame = window.parent !== window; // Todo's frame inside the tracker page
  const peer = inFrame ? window.parent : null; // set to the Todo frame by the tracker page
  let peerWin = peer;
  const post = (msg) => { if (peerWin) peerWin.postMessage({ tt: true, ...msg }, location.origin); };
  // state and events are shared between the tracker page and Todo's frame
  const emit = (k, d, fromPeer) => {
    listeners[k].forEach((f) => f(d));
    if (!fromPeer && (k === 'state' || k === 'event')) post({ kind: k, data: d });
  };
  const on = (k) => (f) => { listeners[k].push(f); return () => {}; };

  async function call(method, url, body) {
    const res = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: body !== undefined ? { 'Content-Type': 'application/json', 'X-TT': '1' } : { 'X-TT': '1' },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    let data = null;
    try { data = await res.json(); } catch {}
    if (res.status === 401) { location.href = '/login'; throw new Error('Please sign in.'); }
    if (res.status === 403 && data && data.error === 'PASSWORD_CHANGE_REQUIRED') { location.href = '/login?change=1'; throw new Error('Please change your password.'); }
    // a 404 with no answer of ours: the server is older than these screens
    if (res.status === 404 && !(data && data.error)) throw new Error('This needs a newer team server. Ask your administrator to restart it (npm run server).');
    if (!res.ok) throw new Error((data && data.error) || `Request failed (${res.status})`);
    return data;
  }

  let refreshTimer = null;
  function refreshSoon() {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(async () => emit('state', await call('GET', '/api/state')), 250);
  }

  function browserNotify(alert) {
    if (inFrame) return;
    if (!('Notification' in window) || Notification.permission !== 'granted' || !document.hidden) return;
    try {
      const n = new Notification(alert.title || 'Task Tracker', { body: alert.body || alert.say || '', icon: '/assets/icon.png', tag: alert.id });
      n.onclick = () => { window.focus(); if (alert.taskId) emit('navigate', { taskId: alert.taskId }); };
    } catch {}
  }

  function connect() {
    const es = new EventSource('/api/stream');
    es.addEventListener('changed', refreshSoon);
    es.addEventListener('users', refreshSoon);
    ['focus', 'challenges'].forEach((k) => es.addEventListener(k, () => emit('event', { type: 'team-' + k }, true)));
    es.addEventListener('focus-react', (e) => {
      try { emit('event', { type: 'focus-react', ...JSON.parse(e.data) }, true); } catch {}
    });
    es.addEventListener('alert', (e) => {
      const alert = JSON.parse(e.data);
      browserNotify(alert);
      if (inFrame) {
        if (!alert.say) alert.say = alert.title.replace(/^\W+\s*/, '') + (alert.body ? ': ' + alert.body : '');
        listeners.alert.forEach((f) => f(alert));
      } else emit('event', { type: 'alert', alert }, true);
      refreshSoon();
    });
    es.onerror = () => {
      if (es.readyState === EventSource.CLOSED) setTimeout(connect, 5000);
    };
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

  // messages between the tracker page and Todo's frame (same site only)
  window.addEventListener('message', (e) => {
    if (e.origin !== location.origin || !e.data || !e.data.tt) return;
    const m = e.data;
    if (m.kind === 'state') { lastState = m.data; listeners.state.forEach((f) => f(m.data)); }
    else if (m.kind === 'event') listeners.event.forEach((f) => f(m.data));
    else if (m.kind === 'cursor') listeners.cursor.forEach((f) => f(m.data));
    else if (m.kind === 'navigate') listeners.navigate.forEach((f) => f(m.data));
    else if (m.kind === 'open-chat') listeners.chat.forEach((f) => f());
    else if (window.__ttDock) window.__ttDock(m); // tracker page: interactive, drag, layout, hide
  });
  if (inFrame) {
    // when the pointer is over the frame itself, feed Todo directly
    window.addEventListener('pointermove', (e) => listeners.cursor.forEach((f) => f({ x: e.clientX, y: e.clientY, w: innerWidth, h: innerHeight })));
  }

  const QKEY = 'tt_offline_queue';
  const loadQ = () => { try { return JSON.parse(localStorage.getItem(QKEY) || '[]'); } catch { return []; } };
  const saveQ = (q) => { try { localStorage.setItem(QKEY, JSON.stringify(q)); } catch {} };
  async function flushQueue() {
    if (inFrame) return 0;
    const q = loadQ();
    if (!q.length) return 0;
    let sent = 0;
    while (q.length) {
      const item = q[0];
      try {
        const r = await call('POST', '/api/action', { name: item.name, payload: item.payload });
        q.shift();
        saveQ(q);
        sent++;
        lastState = r.state;
      } catch (e) {
        if (e.message && /Failed to fetch|NetworkError|Load failed|fetch/i.test(e.message)) break;
        q.shift();
        saveQ(q);
      }
    }
    if (sent && lastState) emit('state', lastState);
    return sent;
  }
  if (!inFrame) window.addEventListener('online', () => { flushQueue().then((n) => n && emit('event', { type: 'queue-flushed', count: n })); });

  window.tt = {
    web: true,
    inFrame,
    setPeer: (w) => { peerWin = w; },
    getState: async () => {
      await flushQueue();
      const s = await call('GET', '/api/state');
      connect();
      return s;
    },
    action: async (name, payload) => {
      try {
        await flushQueue();
        const r = await call('POST', '/api/action', { name, payload });
        emit('state', r.state);
        (r.events || []).forEach((ev) => emit('event', ev));
        return r.result;
      } catch (err) {
        const net = err instanceof TypeError || /Failed to fetch|NetworkError|Load failed/i.test(err.message || '');
        if (!net || inFrame) throw err;
        const q = loadQ();
        q.push({ name, payload, queuedAt: new Date().toISOString() });
        saveQ(q);
        emit('event', { type: 'queued-offline', count: q.length });
        return null;
      }
    },
    queueCount: () => loadQ().length,
    undo: async () => {
      const r = await call('POST', '/api/undo', {});
      emit('state', r.state);
      return r.ok;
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
      if (p === 'granted') new Notification('🔔 Task Tracker', { body: 'Notifications are on. You will get reminders while the app is open in a tab.', icon: '/assets/icon.png' });
      else alert('Notifications are blocked for this site. Allow them in your browser settings.');
    },
    exportData: async () => { location.href = '/api/export'; return true; },
    importData: async () => { throw new Error('Import is only available in the desktop app.'); },
    quickAddClose: () => {},
    emit: (e) => emit('event', e),
    alertAction,
    aiChat: async () => { throw new Error('Chat with Todo is available in the desktop app.'); },
    aiSetKey: async () => false,
    aiDecompose: (taskId) => call('POST', '/api/ai/decompose', { taskId }),
    aiDraftUpdate: (taskId) => call('POST', '/api/ai/draft-update', { taskId }),
    testWebhook: () => call('POST', '/api/webhook/test', {}),
    readClipboard: async () => { try { return { text: await navigator.clipboard.readText() }; } catch { return { text: '' }; } },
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

    // web-only
    logout: async () => { await call('POST', '/api/logout', {}); location.href = '/login'; },
    changePassword: (current, next) => call('POST', '/api/password', { current, next }),
    updateProfile: (p) => call('PATCH', '/api/me', p),
    api: (method, path, body) => call(method, path, body),
    dashboard: (days, team) => call('GET', `/api/dashboard?days=${encodeURIComponent(days || 30)}&team=${encodeURIComponent(team || '')}`),
    admin: {
      users: () => call('GET', '/api/admin/users'),
      create: (u) => call('POST', '/api/admin/users', u),
      update: (id, patch) => call('PATCH', '/api/admin/users/' + encodeURIComponent(id), patch),
      resetPassword: (id, password) => call('POST', `/api/admin/users/${encodeURIComponent(id)}/password`, { password }),
      remove: (id) => call('DELETE', '/api/admin/users/' + encodeURIComponent(id)),
      roles: () => call('GET', '/api/admin/roles'),
      createRole: (r) => call('POST', '/api/admin/roles', r),
      updateRole: (id, patch) => call('PATCH', '/api/admin/roles/' + encodeURIComponent(id), patch),
      deleteRole: (id) => call('DELETE', '/api/admin/roles/' + encodeURIComponent(id)),
    },
  };

  if (!inFrame && 'serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
})();

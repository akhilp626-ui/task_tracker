/* Browser preview only: when the page is opened outside the desktop app (no `tt` bridge),
   this provides an in-memory stand-in that runs the real actions.js logic.
   Inside the Electron app the preload defines `tt` first and this file does nothing. */
(function () {
  if (window.tt) return;
  const listeners = { state: [], event: [], navigate: [], alert: [], cursor: [], say: [], reload: [], chat: [] };
  const emit = (k, d) => listeners[k].forEach((f) => f(d));
  let state = null;
  let actionsMod = null;
  const undo = [];

  async function boot() {
    await new Promise((resolve, reject) => {
      const sc = document.createElement('script');
      sc.src = '/__mock/actions.js';
      sc.onload = resolve;
      sc.onerror = reject;
      document.head.appendChild(sc);
    });
    const module = { exports: {} };
    const req = (p) => {
      if (p === 'crypto') return { randomUUID: () => crypto.randomUUID() };
      if (p.includes('time.js')) return window.TTTime;
      if (p.includes('parse.js')) return window.TTParse;
      if (p.includes('game.js')) return window.TTGame;
      if (p.includes('insights.js')) return window.TTInsights;
      throw new Error('mock require ' + p);
    };
    window.__ttActionsFactory(req, module, module.exports);
    actionsMod = module.exports;
    const saved = sessionStorage.getItem('tt-mock');
    state = saved ? JSON.parse(saved) : defaultState();
    if (!saved) seed();
  }

  function defaultState() {
    return {
      tasks: [], timeLog: [], reminders: [], notifications: [],
      timesheet: { daily: {}, weekly: {}, snoozeUntil: null },
        game: { xp: 140, coins: 120, streak: 4, bestStreak: 6, lastDoneDay: null, badges: ['first_task', 'streak_3'], doneByDay: {}, focusSessions: 3, timesheetStreak: 2, kudosReceived: 0, standups: 0, ownedItems: [], equippedDesk: [], streakFreezes: 1, bounties: { day: null, claimed: [] }, bountiesClaimed: 0 },
      templates: [
        { id: 'tpl1', name: 'Incident Triage', icon: '🚨', title: 'Investigate & resolve client incident', priority: 'high', estimateMinutes: 45, tags: ['support'], subtasks: ['Check error logs', 'Reproduce issue', 'Apply fix / workaround', 'Update client'], ticketSystem: 'Acme', slaHours: 4, dueOffsetDays: 0 },
      ],
      meta: { created: new Date().toISOString(), dismissedTips: [] },
      stats: { moves: [] }, standups: {}, moods: {},
      settings: {
        theme: 'auto', dailyGoal: 5, sound: true, dnd: false, quietEnabled: true, quietStart: '22:00', quietEnd: '07:00',
        morningSummary: '09:00', streakSaver: '20:00', focusMinutes: 25, breakMinutes: 5, startWithWindows: false,
        timesheet: { dailyEnabled: true, dailyTime: '17:30', dailyDays: [1, 2, 3, 4, 5], weeklyEnabled: true, weeklyDay: 5, weeklyTime: '16:00', repeatMinutes: 30, workdayEnd: '21:00', url: '' },
        profile: { gender: '', shareFocus: true }, moodCheckin: true, standupCard: true, calendar: { icsUrl: '' },
        companion: { enabled: true, character: 'bear', look: 'auto', outfit: 'auto', hoodieColor: '', deskMode: false, name: 'Todo', personality: 'cheerful', size: 'small', voice: '', rate: 1, pitch: 1.15, volume: 1, mute: true, vrmFile: '' },
        ai: { hasKey: false, model: 'claude-opus-5-5' },
        webhooks: { slackUrl: '', teamsUrl: '', onStandup: true, onSlaWarn: true, onChallengeWin: true },
        workdayMinutes: 480,
        tickets: { systems: [{ id: 's1', name: 'Acme', url: 'https://acme.service-now.com/nav_to.do?uri=incident.do?sysparm_query=number={id}' }] },
      },
    };
  }

  function run(name, payload) {
    const events = [];
    if (!actionsMod.NO_UNDO.has(name)) undo.push(JSON.stringify(state));
    const r = actionsMod.actions[name](state, payload || {}, events);
    sessionStorage.setItem('tt-mock', JSON.stringify(state));
    emit('state', JSON.parse(JSON.stringify(state)));
    events.forEach((e) => emit('event', e));
    return r;
  }

  function seed() {
    const T = window.TTTime, P = window.TTParse, now = new Date();
    const at = (d, h, m) => { const x = T.addDays(now, d); x.setHours(h, m, 0, 0); return x.toISOString(); };
    const add = (t, extra = {}) => run('addTask', { ...P.parseQuickAdd(t, now), ...extra });
    add('Check Payex Integration Error every mon wed fri 10am !high #payex');
    add('Prepare sprint demo !high #work', { due: at(0, 15, 0), subtasks: ['Slides', 'Demo script', 'Rehearse'] });
    add('Review pull requests #work', { due: at(0, 11, 30) });
    add('Pay electricity bill !high #home', { due: at(-1, 18, 0) });
    add('Standup every weekday 9:30 #work');
    add('Book dentist appointment !low #health', { due: at(2, 23, 59) });
    add('INC0012345 Customer cannot log in to portal !high @Acme', { due: at(0, 16, 0), ticket: { number: 'INC0012345', system: 'Acme', status: 'In progress', description: 'Users get error 500 after entering OTP since this morning.' } });
    const t = add('Write project report #work', { due: at(1, 17, 0), status: 'doing' });
    run('logTime', { taskId: t.id, minutes: 95, source: 'focus' });
    for (let i = 1; i < 90; i++) state.game.doneByDay[T.dayKey(T.addDays(now, -i))] = Math.max(0, Math.round(Math.sin(i * 1.3) * 3 + 2));
    undo.length = 0;
  }

  const ready = boot();
  const on = (k) => (f) => { listeners[k].push(f); return () => {}; };
  window.__ttMock = true;
  window.tt = {
    getState: async () => { await ready; return JSON.parse(JSON.stringify(state)); },
    action: async (n, p) => { await ready; return run(n, p); },
    undo: async () => { const s = undo.pop(); if (!s) return false; state = JSON.parse(s); emit('state', state); return true; },
    onState: on('state'), onEvent: on('event'), onNavigate: on('navigate'),
    openTracker: () => {}, openUrl: (u) => window.open(u), copy: (t) => navigator.clipboard && navigator.clipboard.writeText(t),
    testNotification: () => emit('alert', { title: '🔔 Test', say: 'Hi! This is what my reminders look like.', mood: 'happy', gesture: 'wave', buttons: [] }),
    api: async (m, p) => { if (p.startsWith('/api/calendar')) return { connected: false, events: [], suggestions: [] }; if (p === '/api/mail') return { configured: {}, connected: null, pending: null, local: true }; throw new Error('This needs the team server.'); },
    exportData: async () => false, importData: async () => false, quickAddClose: () => {},
    emit: (e) => emit('event', e), alertAction: async (a) => { if (a.type === 'timesheet-done') run('markTimesheet', { kind: a.kind }); },
    aiChat: async () => { throw new Error('AI chat works in the desktop app.'); }, aiSetKey: async () => false,
    aiDecompose: async (taskId) => {
      await ready;
      const t = state.tasks.find((x) => x.id === taskId);
      return { steps: t ? window.TTInsights.offlineDecompose(t) : [], estimateMinutes: null, source: 'offline' };
    },
    aiDraftUpdate: async (taskId) => {
      await ready;
      const t = state.tasks.find((x) => x.id === taskId);
      return { text: t ? window.TTInsights.offlineClientUpdate(t, state.timeLog) : '', source: 'offline' };
    },
    testWebhook: async () => ({ sent: 0 }),
    readClipboard: async () => { try { return { text: await navigator.clipboard.readText() }; } catch { return { text: '' }; } },
    companion: {
      setInteractive: () => {}, dragStart: () => {}, dragEnd: () => {}, hideFor: () => {},
      resizeChat: () => {}, expandChat: () => {},
      chooseAvatar: async () => false, resetAvatar: async () => false, avatarUrl: async () => null, focusInput: () => {},
      onAlert: on('alert'), onCursor: on('cursor'), onSay: on('say'), onReloadAvatar: on('reload'), onOpenChat: on('chat'),
    },
    isSelfTest: false,
  };
  // feed cursor positions like the desktop app does
  addEventListener('mousemove', (e) => emit('cursor', { x: e.clientX, y: e.clientY, w: innerWidth, h: innerHeight }));
  window.__ttMockAlert = (a) => emit('alert', a);
  window.__ttMockNav = (v) => emit('navigate', { view: v });
})();

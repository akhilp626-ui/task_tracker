// Every change to the data goes through these actions (one place for game rules and undo).
const crypto = require('crypto');
const T = require('../renderer/shared/time.js');
const P = require('../renderer/shared/parse.js');
const G = require('../renderer/shared/game.js');
const I = require('../renderer/shared/insights.js');

const id = () => crypto.randomUUID().slice(0, 12);
const clone = (o) => JSON.parse(JSON.stringify(o));

function normalizeRecur(r) {
  if (!r) return null;
  if (typeof r === 'string') return { freq: r, days: [], interval: 1 };
  return { freq: r.freq || 'weekly', days: (r.days || []).map(Number).sort(), interval: Math.max(1, Number(r.interval) || 1) };
}

function normalizeTicket(t) {
  if (!t) return null;
  const n = {
    number: String(t.number || '').trim(),
    system: String(t.system || '').trim(),
    url: String(t.url || '').trim(),
    description: String(t.description || '').trim(),
    status: String(t.status || '').trim(),
    slaDue: t.slaDue && !isNaN(new Date(t.slaDue)) ? new Date(t.slaDue).toISOString() : null, // resolve-by time agreed with the client
  };
  if (n.url && !/^https?:\/\//i.test(n.url)) n.url = '';
  return n.number || n.description || n.url ? n : null;
}

function newTask(data) {
  return {
    id: id(),
    title: (data.title || 'Untitled task').trim(),
    notes: data.notes || '',
    due: data.due || null,
    priority: data.priority || 'medium',
    tags: data.tags || [],
    status: data.status || 'todo',
    subtasks: (data.subtasks || []).map((s) => ({ id: id(), title: s.title || s, done: !!s.done, assigneeId: s.assigneeId || null })),
    // multi-user (web server) fields; unused in the single-user desktop app
    ownerId: data.ownerId || null,
    assigneeId: data.assigneeId || null,
    recur: normalizeRecur(data.recur),
    remindBefore: data.remindBefore ?? null,
    ticket: normalizeTicket(data.ticket),
    notified: { early: false, due: false },
    snoozeUntil: null,
    createdAt: new Date().toISOString(),
    completedAt: null,
    order: Date.now(),
  };
}

function minutesOn(state, day) {
  return state.timeLog.filter((e) => e.date === day).reduce((a, e) => a + e.minutes, 0);
}

function award(state, events, badgeId) {
  if (state.game.badges.includes(badgeId)) return;
  state.game.badges.push(badgeId);
  const b = G.BADGES.find((x) => x.id === badgeId);
  if (b) events.push({ type: 'badge', badge: b });
}

function onComplete(state, task, events) {
  const now = new Date();
  const g = state.game;
  const before = G.levelFromXp(g.xp);
  const xp = G.XP_BY_PRIORITY[task.priority] || 20;
  g.xp += xp;
  const today = T.dayKey(now);
  g.doneByDay[today] = (g.doneByDay[today] || 0) + 1;
  g.highDone = (g.highDone || 0) + (task.priority === 'high' ? 1 : 0);

  // streak
  if (g.lastDoneDay !== today) {
    const yesterday = T.dayKey(T.addDays(now, -1));
    g.streak = g.lastDoneDay === yesterday ? g.streak + 1 : 1;
    g.lastDoneDay = today;
    g.bestStreak = Math.max(g.bestStreak, g.streak);
  }
  const after = G.levelFromXp(g.xp);
  events.push({ type: 'task-completed', task: { id: task.id, title: task.title, priority: task.priority }, xp, streak: g.streak });
  if (after > before) events.push({ type: 'level-up', level: after, rank: G.rank(after) });
  const doneToday = g.doneByDay[today];
  if (doneToday === state.settings.dailyGoal) {
    events.push({ type: 'goal-reached', count: doneToday });
    award(state, events, 'goal_crusher');
  }

  award(state, events, 'first_task');
  if (task.ticket && task.ticket.slaDue && now <= new Date(task.ticket.slaDue)) {
    g.slaKept = (g.slaKept || 0) + 1;
    if (g.slaKept >= 5) award(state, events, 'sla_keeper');
  }
  if (now.getHours() < 9) award(state, events, 'early_bird');
  if (now.getHours() >= 22) award(state, events, 'night_owl');
  if (doneToday >= 10) award(state, events, 'speed_runner');
  if (g.streak >= 3) award(state, events, 'streak_3');
  if (g.streak >= 10) award(state, events, 'streak_10');
  if (g.highDone >= 20) award(state, events, 'high_roller');
  if (after >= 5) award(state, events, 'level_5');
  if (after >= 10) award(state, events, 'level_10');
  if (!state.tasks.some((t) => t.status !== 'done')) award(state, events, 'zero_inbox');

  // recurring: create the next one
  if (task.recur) {
    const nextDue = P.nextOccurrence(task.due || now.toISOString(), task.recur);
    const next = newTask({ ...task, due: nextDue, status: 'todo', subtasks: task.subtasks.map((s) => ({ title: s.title, assigneeId: s.assigneeId })) });
    state.tasks.push(next);
    events.push({ type: 'recurring-next', title: next.title, due: nextDue });
  }
}

function findTask(state, taskId) {
  const t = state.tasks.find((x) => x.id === taskId);
  if (!t) throw new Error('Task not found');
  return t;
}

const actions = {
  addTask(state, data, events) {
    const t = newTask(data);
    state.tasks.push(t);
    events.push({ type: 'task-added', task: { id: t.id, title: t.title } });
    return t;
  },

  updateTask(state, { id: taskId, patch }) {
    const t = findTask(state, taskId);
    const p = { ...patch };
    if ('recur' in p) p.recur = normalizeRecur(p.recur);
    if ('ticket' in p) p.ticket = normalizeTicket({ ...(t.ticket || {}), ...(p.ticket || {}) });
    if ('due' in p && p.due !== t.due) {
      // remember how tasks get moved (weekday to weekday) for smart suggestions
      if (t.due && p.due && t.status !== 'done') {
        state.stats = state.stats || { moves: [] };
        state.stats.moves.push({ key: I.keyOf(t.title), title: t.title, from: new Date(t.due).getDay(), to: new Date(p.due).getDay(), at: new Date().toISOString() });
        state.stats.moves = state.stats.moves.slice(-200);
      }
      t.notified = { early: false, due: false };
      t.snoozeUntil = null;
    }
    if ('ticket' in p && p.ticket && t.ticket && p.ticket.slaDue !== t.ticket.slaDue) t.notified = { ...t.notified, slaWarn: false, slaBreach: false };
    if ('remindBefore' in p) t.notified.early = false;
    Object.assign(t, p);
    return t;
  },

  setStatus(state, { id: taskId, status }, events) {
    const t = findTask(state, taskId);
    const was = t.status;
    t.status = status;
    if (status === 'done' && was !== 'done') {
      t.completedAt = new Date().toISOString();
      onComplete(state, t, events);
    } else if (status !== 'done' && was === 'done') {
      t.completedAt = null;
    }
    return t;
  },

  toggleDone(state, { id: taskId }, events) {
    const t = findTask(state, taskId);
    return actions.setStatus(state, { id: taskId, status: t.status === 'done' ? 'todo' : 'done' }, events);
  },

  deleteTask(state, { id: taskId }) {
    state.tasks = state.tasks.filter((t) => t.id !== taskId);
    return true;
  },

  reorder(state, { ids }) {
    const base = Date.now();
    ids.forEach((tid, i) => {
      const t = state.tasks.find((x) => x.id === tid);
      if (t) t.order = base + i;
    });
    return true;
  },

  addSubtask(state, { id: taskId, title, assigneeId }) {
    const t = findTask(state, taskId);
    t.subtasks.push({ id: id(), title, done: false, assigneeId: assigneeId || null });
    return t;
  },

  assignTask(state, { id: taskId, assigneeId }, events) {
    const t = findTask(state, taskId);
    t.assigneeId = assigneeId || null;
    t.notified = { early: false, due: false };
    events.push({ type: 'task-assigned', task: { id: t.id, title: t.title }, assigneeId: t.assigneeId });
    return t;
  },

  assignSubtask(state, { id: taskId, subId, assigneeId }) {
    const t = findTask(state, taskId);
    const s = t.subtasks.find((x) => x.id === subId);
    if (!s) throw new Error('Subtask not found');
    s.assigneeId = assigneeId || null;
    return t;
  },

  toggleSubtask(state, { id: taskId, subId }, events) {
    const t = findTask(state, taskId);
    const s = t.subtasks.find((x) => x.id === subId);
    if (s) {
      s.done = !s.done;
      if (s.done) state.game.xp += 2;
      s.doneAt = s.done ? new Date().toISOString() : null;
    }
    if (t.subtasks.length && t.subtasks.every((x) => x.done) && t.status !== 'done') {
      events.push({ type: 'subtasks-done', task: { id: t.id, title: t.title } });
    }
    return t;
  },

  deleteSubtask(state, { id: taskId, subId }) {
    const t = findTask(state, taskId);
    t.subtasks = t.subtasks.filter((x) => x.id !== subId);
    return t;
  },

  snoozeTask(state, { id: taskId, minutes }) {
    const t = findTask(state, taskId);
    t.snoozeUntil = new Date(Date.now() + minutes * 60000).toISOString();
    t.snoozes = (t.snoozes || 0) + 1;
    return t;
  },

  logTime(state, { taskId, minutes, date, source, note }, events) {
    const entry = {
      id: id(),
      taskId: taskId || null,
      minutes: Math.max(1, Math.round(minutes)),
      date: date || T.dayKey(),
      source: source || 'manual',
      note: note || '',
      at: new Date().toISOString(),
    };
    state.timeLog.push(entry);
    if (source === 'focus') {
      state.game.focusSessions = (state.game.focusSessions || 0) + 1;
      state.game.xp += 5;
      if (state.game.focusSessions >= 10) award(state, events, 'focus_master');
    }
    events.push({ type: 'time-logged', minutes: entry.minutes });
    return entry;
  },

  deleteTimeEntry(state, { entryId }) {
    state.timeLog = state.timeLog.filter((e) => e.id !== entryId);
    return true;
  },

  markTimesheet(state, { kind, key }, events) {
    const ts = state.timesheet;
    const now = new Date();
    if (kind === 'weekly') {
      ts.weekly[key || T.weekKey(now)] = now.toISOString();
      events.push({ type: 'timesheet-done', kind: 'weekly' });
    } else {
      const day = key || T.dayKey(now);
      const wasDone = !!ts.daily[day];
      ts.daily[day] = now.toISOString();
      if (!wasDone && day === T.dayKey(now)) {
        // on-time streak: count consecutive scheduled days updated
        const days = state.settings.timesheet.dailyDays;
        let streak = 0;
        for (let i = 0; i < 60; i++) {
          const d = T.addDays(now, -i);
          if (!days.includes(d.getDay())) continue;
          if (ts.daily[T.dayKey(d)]) streak++;
          else break;
        }
        state.game.timesheetStreak = streak;
        state.game.xp += 15;
        if (streak >= 5) award(state, events, 'timesheet_hero');
      }
      events.push({ type: 'timesheet-done', kind: 'daily', minutes: minutesOn(state, day) });
    }
    ts.snoozeUntil = null;
    return true;
  },

  unmarkTimesheet(state, { kind, key }) {
    if (kind === 'weekly') delete state.timesheet.weekly[key];
    else delete state.timesheet.daily[key];
    return true;
  },

  snoozeTimesheet(state, { minutes }) {
    state.timesheet.snoozeUntil = new Date(Date.now() + minutes * 60000).toISOString();
    return true;
  },

  addReminder(state, { text, everyMinutes, at }) {
    const r = {
      id: id(),
      text,
      everyMinutes: everyMinutes || null,
      next: at || new Date(Date.now() + (everyMinutes || 60) * 60000).toISOString(),
    };
    state.reminders.push(r);
    return r;
  },

  deleteReminder(state, { id: rid }) {
    state.reminders = state.reminders.filter((r) => r.id !== rid);
    return true;
  },

  addTicketSystem(state, { name, url }) {
    if (!name) throw new Error('Give the system a name');
    if (url && !/^https?:\/\//i.test(url)) throw new Error('The link must start with http:// or https://');
    state.settings.tickets.systems.push({ id: id(), name: name.trim(), url: (url || '').trim() });
    return true;
  },

  deleteTicketSystem(state, { id: sid }) {
    state.settings.tickets.systems = state.settings.tickets.systems.filter((x) => x.id !== sid);
    return true;
  },

  setSettings(state, patch) {
    const merge = (a, b) => {
      for (const k of Object.keys(b)) {
        if (b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) && a[k] && typeof a[k] === 'object') merge(a[k], b[k]);
        else a[k] = b[k];
      }
    };
    if (patch.ai) delete patch.ai.apiKeyEnc; // key is set through ai:setKey only
    merge(state.settings, patch);
    return state.settings;
  },

  // morning stand-up: what I did, what I'll do, what's blocking me
  saveStandup(state, { day, yesterday, today, blockers }, events) {
    const k = day || T.dayKey();
    state.standups = state.standups || {};
    const first = !state.standups[k];
    const clip = (s) => String(s || '').slice(0, 2000);
    state.standups[k] = { yesterday: clip(yesterday), today: clip(today), blockers: clip(blockers), at: new Date().toISOString() };
    if (first) {
      state.game.standups = (state.game.standups || 0) + 1;
      state.game.xp += 5;
      if (state.game.standups >= 5) award(state, events, 'standup_star');
      events.push({ type: 'standup-posted' });
    }
    // keep two months
    const cut = T.dayKey(T.addDays(new Date(), -60));
    for (const d of Object.keys(state.standups)) if (d < cut) delete state.standups[d];
    return state.standups[k];
  },

  // private mood check-in (1 = rough ... 5 = great)
  setMood(state, { day, mood }, events) {
    const m = Math.round(Number(mood));
    if (!(m >= 1 && m <= 5)) throw new Error('Pick a mood from 1 to 5.');
    state.moods = state.moods || {};
    state.moods[day || T.dayKey()] = m;
    const cut = T.dayKey(T.addDays(new Date(), -90));
    for (const d of Object.keys(state.moods)) if (d < cut) delete state.moods[d];
    events.push({ type: 'mood', mood: m });
    return m;
  },
  skipMood(state, { day }) {
    state.moods = state.moods || {};
    state.moods[day || T.dayKey()] = 0; // 0 = skipped today, never counted
    return true;
  },

  dismissTip(state, { id: tipId }) {
    state.meta.dismissedTips = [...new Set([...(state.meta.dismissedTips || []), String(tipId)])].slice(-200);
    return true;
  },

  clearNotifications(state) {
    state.notifications = [];
    return true;
  },

  importData(state, data) {
    if (!data || !Array.isArray(data.tasks)) throw new Error('This file is not a Task Tracker backup.');
    const keepKey = state.settings.ai.apiKeyEnc;
    Object.keys(state).forEach((k) => delete state[k]);
    Object.assign(state, clone(data));
    if (state.settings && state.settings.ai) state.settings.ai.apiKeyEnc = keepKey;
    return true;
  },
};

// Actions that should not create an undo point
const NO_UNDO = new Set(['setSettings', 'clearNotifications', 'snoozeTask', 'snoozeTimesheet', 'reorder', 'setMood', 'skipMood', 'dismissTip']);

module.exports = { actions, NO_UNDO, newTask, minutesOn, clone };

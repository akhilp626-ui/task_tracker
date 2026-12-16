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
    estimateMinutes: data.estimateMinutes ? Math.max(1, Math.min(1440, Math.round(Number(data.estimateMinutes)))) : null,
    blockedBy: Array.isArray(data.blockedBy) ? [...new Set(data.blockedBy.filter(Boolean).map(String))] : [],
    waitingOn: String(data.waitingOn || '').trim().slice(0, 120),
    attachments: Array.isArray(data.attachments) ? data.attachments.slice(0, 3) : [],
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
  const coins = (G.COINS_BY_PRIORITY && G.COINS_BY_PRIORITY[task.priority]) || 10;
  g.xp += xp;
  g.coins = (g.coins || 0) + coins;
  const today = T.dayKey(now);
  g.doneByDay[today] = (g.doneByDay[today] || 0) + 1;
  g.highDone = (g.highDone || 0) + (task.priority === 'high' ? 1 : 0);

  // streak (with automatic Streak Freeze protection for 1 missed day)
  if (g.lastDoneDay !== today) {
    const yesterday = T.dayKey(T.addDays(now, -1));
    const twoDaysAgo = T.dayKey(T.addDays(now, -2));
    if (g.lastDoneDay === yesterday) {
      g.streak = (g.streak || 0) + 1;
    } else if (g.lastDoneDay === twoDaysAgo && (g.streak || 0) > 0 && (g.streakFreezes || 0) > 0) {
      g.streakFreezes--;
      g.streak = (g.streak || 0) + 1;
      events.push({ type: 'streak-frozen', streak: g.streak, left: g.streakFreezes });
    } else {
      g.streak = 1;
    }
    g.lastDoneDay = today;
    g.bestStreak = Math.max(g.bestStreak || 0, g.streak);
  }
  const after = G.levelFromXp(g.xp);
  const bonusCoins = after > before ? 25 : 0;
  if (bonusCoins) g.coins += bonusCoins;
  events.push({ type: 'task-completed', task: { id: task.id, title: task.title, priority: task.priority }, xp, coins: coins + bonusCoins, streak: g.streak });
  if (after > before) events.push({ type: 'level-up', level: after, rank: G.rank(after) });
  const doneToday = g.doneByDay[today];
  if (doneToday === state.settings.dailyGoal) {
    g.coins += 15;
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

  // notify if completing this task unblocked any dependent open tasks
  for (const dep of state.tasks) {
    if (dep.status !== 'done' && Array.isArray(dep.blockedBy) && dep.blockedBy.includes(task.id)) {
      if (!I.isBlocked(dep, state.tasks)) {
        events.push({ type: 'task-unblocked', task: { id: dep.id, title: dep.title } });
      }
    }
  }

  // recurring: create the next one
  if (task.recur) {
    const nextDue = P.nextOccurrence(task.due || now.toISOString(), task.recur);
    const next = newTask({ ...task, due: nextDue, status: 'todo', blockedBy: [], waitingOn: '', subtasks: task.subtasks.map((s) => ({ title: s.title, assigneeId: s.assigneeId })) });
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
      state.game.coins = (state.game.coins || 0) + 5;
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
      events.push({ type: 'standup-posted', standup: state.standups[k] });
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

  addSubtasksBulk(state, { id: taskId, titles }) {
    const t = findTask(state, taskId);
    const existing = new Set(t.subtasks.map((s) => s.title.toLowerCase()));
    (Array.isArray(titles) ? titles : []).forEach((raw) => {
      const title = String(raw || '').trim().slice(0, 160);
      if (title && !existing.has(title.toLowerCase())) {
        existing.add(title.toLowerCase());
        t.subtasks.push({ id: id(), title, done: false, assigneeId: null });
      }
    });
    return t;
  },

  addAttachment(state, { id: taskId, name, dataUrl }) {
    const t = findTask(state, taskId);
    const url = String(dataUrl || '');
    if (!/^data:image\/(png|jpeg|webp|gif);base64,/i.test(url) || url.length > 450000) {
      throw new Error('Attachment must be an image under 350 KB.');
    }
    t.attachments = Array.isArray(t.attachments) ? t.attachments : [];
    if (t.attachments.length >= 3) throw new Error('Maximum 3 screenshots per task.');
    const att = { id: id(), name: String(name || 'screenshot.png').slice(0, 80), dataUrl: url, at: new Date().toISOString() };
    t.attachments.push(att);
    return att;
  },

  deleteAttachment(state, { id: taskId, attId }) {
    const t = findTask(state, taskId);
    t.attachments = (t.attachments || []).filter((a) => a.id !== attId);
    return t;
  },

  // ---------- templates / playbooks ----------
  saveTemplate(state, tpl) {
    state.templates = Array.isArray(state.templates) ? state.templates : [];
    const name = String((tpl && tpl.name) || (tpl && tpl.title) || '').trim().slice(0, 80);
    if (!name) throw new Error('Give the playbook a name.');
    const item = {
      id: tpl.id && state.templates.some((x) => x.id === tpl.id) ? tpl.id : id(),
      name,
      icon: String(tpl.icon || '📋').slice(0, 6),
      title: String(tpl.title || name).trim().slice(0, 160),
      priority: ['high', 'medium', 'low'].includes(tpl.priority) ? tpl.priority : 'medium',
      estimateMinutes: tpl.estimateMinutes ? Math.max(1, Math.min(1440, Math.round(Number(tpl.estimateMinutes)))) : null,
      tags: Array.isArray(tpl.tags) ? tpl.tags.map((g) => String(g).trim().toLowerCase()).filter(Boolean) : [],
      notes: String(tpl.notes || '').slice(0, 4000),
      subtasks: (Array.isArray(tpl.subtasks) ? tpl.subtasks : []).map((s) => String(typeof s === 'string' ? s : s.title || '').trim()).filter(Boolean).slice(0, 20),
      ticketSystem: String(tpl.ticketSystem || '').trim().slice(0, 60),
      slaHours: tpl.slaHours ? Math.max(1, Math.min(720, Number(tpl.slaHours))) : null,
      dueOffsetDays: tpl.dueOffsetDays !== undefined && tpl.dueOffsetDays !== '' && tpl.dueOffsetDays !== null ? Math.max(0, Math.min(365, Number(tpl.dueOffsetDays))) : null,
    };
    const idx = state.templates.findIndex((x) => x.id === item.id);
    if (idx >= 0) state.templates[idx] = item;
    else state.templates.push(item);
    return item;
  },

  deleteTemplate(state, { id: tplId }) {
    state.templates = (state.templates || []).filter((x) => x.id !== tplId);
    return true;
  },

  applyTemplate(state, { id: tplId, due, ticketNumber }, events) {
    const tpl = (state.templates || []).find((x) => x.id === tplId);
    if (!tpl) throw new Error('Playbook not found.');
    const now = new Date();
    let taskDue = due || null;
    if (!taskDue && tpl.dueOffsetDays !== null && tpl.dueOffsetDays !== undefined) {
      const d = T.addDays(now, tpl.dueOffsetDays);
      d.setHours(17, 0, 0, 0);
      taskDue = d.toISOString();
    }
    let ticket = null;
    if (tpl.ticketSystem || ticketNumber || tpl.slaHours) {
      ticket = {
        number: String(ticketNumber || '').trim().toUpperCase(),
        system: tpl.ticketSystem || '',
        slaDue: tpl.slaHours ? new Date(now.getTime() + tpl.slaHours * 3600000).toISOString() : null,
      };
    }
    const t = newTask({
      title: ticket && ticket.number ? `${ticket.number} ${tpl.title}` : tpl.title,
      priority: tpl.priority,
      estimateMinutes: tpl.estimateMinutes,
      tags: [...tpl.tags],
      notes: tpl.notes,
      due: taskDue,
      subtasks: tpl.subtasks.map((s) => ({ title: s })),
      ticket,
    });
    state.tasks.push(t);
    events.push({ type: 'task-added', task: { id: t.id, title: t.title } });
    return t;
  },

  // ---------- shop & daily bounties ----------
  buyShopItem(state, { id: itemId }, events) {
    const item = (G.SHOP_ITEMS || []).find((x) => x.id === itemId);
    if (!item) throw new Error('Shop item not found.');
    const g = state.game;
    g.coins = g.coins || 0;
    g.ownedItems = Array.isArray(g.ownedItems) ? g.ownedItems : [];
    g.equippedDesk = Array.isArray(g.equippedDesk) ? g.equippedDesk : [];
    if (item.kind !== 'consumable' && g.ownedItems.includes(item.id)) throw new Error('You already own this item.');
    if (g.coins < item.cost) throw new Error(`Need ${item.cost} coins (you have ${g.coins}).`);
    g.coins -= item.cost;
    if (item.kind === 'consumable') {
      if (item.id === 'streak_freeze') g.streakFreezes = (g.streakFreezes || 0) + 1;
    } else {
      g.ownedItems.push(item.id);
      if (item.kind === 'desk' && !g.equippedDesk.includes(item.id)) g.equippedDesk.push(item.id);
      if (item.kind === 'hoodie') state.settings.companion.hoodieColor = item.color;
      if (item.kind === 'prop') state.settings.companion.outfit = item.propId;
      if (g.ownedItems.length >= 5) award(state, events, 'collector');
    }
    events.push({ type: 'shop-bought', item });
    return { item, coins: g.coins };
  },

  equipShopItem(state, { id: itemId, on }) {
    const item = (G.SHOP_ITEMS || []).find((x) => x.id === itemId);
    if (!item) throw new Error('Item not found.');
    const g = state.game;
    if (!(g.ownedItems || []).includes(item.id)) throw new Error('Buy this item first.');
    if (item.kind === 'desk') {
      g.equippedDesk = Array.isArray(g.equippedDesk) ? g.equippedDesk : [];
      if (on === false) g.equippedDesk = g.equippedDesk.filter((x) => x !== item.id);
      else if (!g.equippedDesk.includes(item.id)) g.equippedDesk.push(item.id);
    } else if (item.kind === 'hoodie') {
      state.settings.companion.hoodieColor = on === false ? '' : item.color;
    } else if (item.kind === 'prop') {
      state.settings.companion.outfit = on === false ? 'auto' : item.propId;
    }
    return true;
  },

  claimBounty(state, { id: bountyId }, events) {
    const now = new Date();
    const today = T.dayKey(now);
    const list = G.dailyBounties(state, now);
    const b = list.find((x) => x.id === bountyId);
    if (!b) throw new Error('Bounty not found today.');
    if (!b.done) throw new Error('Finish the bounty goal first.');
    if (b.claimed) throw new Error('Already claimed today.');
    const g = state.game;
    if (!g.bounties || g.bounties.day !== today) g.bounties = { day: today, claimed: [] };
    g.bounties.claimed.push(b.id);
    const before = G.levelFromXp(g.xp);
    g.xp += b.xp;
    g.coins = (g.coins || 0) + b.coins;
    g.bountiesClaimed = (g.bountiesClaimed || 0) + 1;
    if (g.bountiesClaimed >= 10) award(state, events, 'bounty_hunter');
    const after = G.levelFromXp(g.xp);
    if (after > before) events.push({ type: 'level-up', level: after, rank: G.rank(after) });
    events.push({ type: 'bounty-claimed', bounty: b });
    return { xp: b.xp, coins: b.coins };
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

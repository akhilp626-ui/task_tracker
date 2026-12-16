// Multi-user Task Tracker server: sign-in, roles, shared and assigned tasks, live updates, reminders.
// Serves the same tracker screens used by the desktop app, for browsers and phones.
//   node server/server.js            (PORT, DATA_DIR, TZ and COOKIE_SECURE can be set in the environment)
const path = require('path');
const fs = require('fs');
const express = require('express');
const { DB, checkPassword, validatePassword } = require('./db.js');
const { actions } = require('../main/actions.js');
const { Scheduler } = require('../main/scheduler.js');
const { sendWebhooks } = require('../main/webhook.js');
const I = require('../renderer/shared/insights.js');

const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.PORT) || 8080;
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
const COOKIE = 'tt_session';
// On Cloudflare (cloudflare/worker.js) the database is the Durable Object's own SQLite storage.
const ON_CLOUDFLARE = !!globalThis.__TT_DB_DRIVER;
const db = new DB(globalThis.__TT_DB_DRIVER || path.join(DATA_DIR, 'tracker.db'));

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  });
  next();
});
app.use(express.json({ limit: '1mb' }));

// ---------------- helpers ----------------
const clone = (o) => JSON.parse(JSON.stringify(o));
const can = (u, perm) => db.perms(u).includes(perm);
const isPrivileged = (u) => can(u, 'team');
const usersById = () => new Map(db.listUsers().map((x) => [x.id, x]));

// Privacy: a member sees only their own work. A manager sees the people they look after:
// everyone in their team, or everyone when no team is set for the manager. The administrator sees everyone.
function manages(u, otherId, users) {
  if (!otherId || !can(u, 'team')) return false;
  if (can(u, 'all') || !u.team) return true;
  const o = users.get(otherId);
  return !!o && o.team === u.team;
}
const people = (t) => [t.ownerId, t.assigneeId, ...(t.subtasks || []).map((s) => s.assigneeId)].filter(Boolean);
const involved = (u, t) => t.ownerId === u.id || t.assigneeId === u.id || (t.subtasks || []).some((s) => s.assigneeId === u.id);
const oversees = (u, t, users) => people(t).some((id) => id !== u.id && manages(u, id, users));
const canSee = (u, t, users = usersById()) => involved(u, t) || oversees(u, t, users);
const isMine = (u, t) => (t.assigneeId ? t.assigneeId === u.id : t.ownerId === u.id);
const canEdit = (u, t, users = usersById()) => t.ownerId === u.id || t.assigneeId === u.id || (isPrivileged(u) && oversees(u, t, users));
const canDelete = (u, t, users = usersById()) => t.ownerId === u.id || (isPrivileged(u) && oversees(u, t, users));

// Someone who only has a subtask on another person's task sees that task and their own subtasks, not the others'.
function redactFor(u, t, users) {
  if (t.ownerId === u.id || t.assigneeId === u.id || oversees(u, t, users)) return t;
  const mine = t.subtasks.filter((s) => s.assigneeId === u.id);
  return { ...t, subtasks: mine, hiddenSubtasks: t.subtasks.length - mine.length, notes: '' };
}

function readCookie(req, name) {
  const m = (req.headers.cookie || '').split(';').map((x) => x.trim()).find((x) => x.startsWith(name + '='));
  return m ? decodeURIComponent(m.slice(name.length + 1)) : null;
}

function setSessionCookie(req, res, token, maxAgeSec) {
  const secure = process.env.COOKIE_SECURE === 'true' || req.secure;
  res.append('Set-Cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure ? '; Secure' : ''}`);
}

// Names for assigning work go to everyone; email, role and team only to the managers who look after that person.
function userDirectory(viewer) {
  const users = usersById();
  return [...users.values()].filter((x) => x.active).map((x) =>
    x.id === viewer.id || manages(viewer, x.id, users)
      ? { id: x.id, name: x.name, username: x.username, role: x.role, roleName: roleName(x.role), team: x.team, profile: x.profile, managed: x.id !== viewer.id }
      : { id: x.id, name: x.name, profile: { avatar: x.profile.avatar || '', color: x.profile.color || '' } }); // others: name and picture only
}

// What one user sees: their personal data, their own/assigned tasks, and the team tasks they may view.
// Has the code on disk changed since this server started? Then the pages (always read fresh from disk)
// may ask for things this running copy doesn't know yet, so people are told to restart it.
const CODE_FILES = () => ['server', 'main', 'renderer/shared'].flatMap((d) => {
  try { return fs.readdirSync(path.join(ROOT, d)).filter((f) => f.endsWith('.js')).map((f) => path.join(ROOT, d, f)); } catch { return []; }
});
const codeStamp = () => Math.max(0, ...CODE_FILES().map((f) => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } }));
const STARTED_CODE = codeStamp();
let outdatedCache = { at: 0, value: false };
function serverOutdated() {
  if (Date.now() - outdatedCache.at > 30000) outdatedCache = { at: Date.now(), value: codeStamp() > STARTED_CODE + 1000 };
  return outdatedCache.value;
}

function stateFor(u) {
  const personal = db.personal(u.id);
  const users = usersById();
  const visible = db.allTasks().filter((t) => canSee(u, t, users)).map((t) => redactFor(u, t, users));
  return {
    ...personal,
    tasks: visible.filter((t) => isMine(u, t)),
    teamTasks: visible.filter((t) => !isMine(u, t)),
    me: { id: u.id, name: u.name, username: u.username, role: u.role, roleName: roleName(u.role), perms: db.perms(u), team: u.team || '', profile: db.publicUser(u).profile },
    users: userDirectory(u),
    web: true,
    serverOutdated: serverOutdated(),
  };
}

// ---------------- auth ----------------
const failures = new Map(); // key -> {count, until}
function tooManyAttempts(key) {
  const f = failures.get(key);
  return f && f.count >= 5 && f.until > Date.now();
}
function noteFailure(key) {
  const f = failures.get(key) || { count: 0, until: 0 };
  f.count = f.until < Date.now() && f.count >= 5 ? 1 : f.count + 1;
  f.until = Date.now() + 10 * 60000;
  failures.set(key, f);
}

function auth(req, res, next) {
  const u = db.sessionUser(readCookie(req, COOKIE));
  if (!u) return res.status(401).json({ error: 'Please sign in.' });
  req.user = u;
  next();
}

// Requests that change data must be JSON with our header: browsers will not send that cross-site without permission.
function sameSite(req, res, next) {
  // the custom header can't be sent cross-site without permission; changes with a body must also be JSON
  const needsJson = req.method !== 'GET' && req.method !== 'DELETE';
  if (req.method !== 'GET' && (req.get('x-tt') !== '1' || (needsJson && !req.is('application/json')))) return res.status(403).json({ error: 'Bad request origin.' });
  next();
}

function passwordChanged(req, res, next) {
  if (req.user.must_change) return res.status(403).json({ error: 'PASSWORD_CHANGE_REQUIRED' });
  next();
}

const roleName = (id) => (db.role(id) || { name: id }).name;
function adminOnly(req, res, next) {
  if (!can(req.user, 'users')) return res.status(403).json({ error: 'Only an administrator can do this.' });
  next();
}

const api = express.Router();
api.use(sameSite);

api.post('/login', (req, res) => {
  const { username, password } = req.body || {};
  const key = `${req.ip}|${String(username || '').toLowerCase()}`;
  if (tooManyAttempts(key)) return res.status(429).json({ error: 'Too many attempts. Try again in 10 minutes.' });
  const u = db.userByName(username);
  if (!u || !u.active || !checkPassword(password, u.password)) {
    noteFailure(key);
    return res.status(401).json({ error: 'Wrong user name or password.' });
  }
  failures.delete(key);
  const days = 14;
  setSessionCookie(req, res, db.createSession(u.id, days), days * 86400);
  res.json({ user: db.publicUser(u) });
});

api.post('/logout', (req, res) => {
  db.deleteSession(readCookie(req, COOKIE));
  setSessionCookie(req, res, '', 0);
  res.json({ ok: true });
});

api.use(auth);

api.get('/me', (req, res) => res.json({ user: db.publicUser(req.user) }));

api.post('/password', (req, res) => {
  const { current, next: pw } = req.body || {};
  if (!checkPassword(current, req.user.password)) return res.status(400).json({ error: 'Your current password is wrong.' });
  try {
    validatePassword(pw);
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }
  db.setPassword(req.user.id, pw, false);
  db.deleteSessionsFor(req.user.id, readCookie(req, COOKIE)); // sign out other devices
  res.json({ ok: true });
});

api.use(passwordChanged);

api.get('/state', (req, res) => res.json(stateFor(req.user)));
api.get('/users', (req, res) => res.json(userDirectory(req.user)));

// everyone edits their own profile
api.patch('/me', (req, res) => {
  try {
    const user = db.updateProfile(req.user.id, req.body || {});
    broadcastAll('users');
    res.json({ user });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// ---------------- actions on tasks and personal data ----------------
const undoStacks = new Map(); // userId -> [{personal, tasks: {id: before|null}}]
const BLOCKED = new Set(['importData']);

function notifyUser(userId, alert) {
  const p = db.personal(userId);
  alert.id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  alert.at = new Date().toISOString();
  p.notifications.unshift({ id: alert.id, at: alert.at, title: alert.title, body: alert.body, kind: alert.kind });
  p.notifications = p.notifications.slice(0, 50);
  db.savePersonal(userId, p);
  if (alert.kind === 'sla') sendWebhooks(p.settings && p.settings.webhooks, 'sla', { title: alert.title, text: alert.body || alert.say || '' });
  sendTo(userId, 'alert', alert);
}

function runUserAction(u, name, payload) {
  if (!Object.prototype.hasOwnProperty.call(actions, name) || BLOCKED.has(name)) throw new Error('Unknown action.');
  const personal = db.personal(u.id);
  const users = usersById();
  const visible = db.allTasks().filter((t) => canSee(u, t, users));
  const before = new Map(visible.map((t) => [t.id, JSON.stringify(t)]));
  const state = { ...personal, tasks: clone(visible) };
  const events = [];
  const result = actions[name](state, payload || {}, events);

  const validAssignee = (id) => !id || (users.get(id) && users.get(id).active);
  const after = new Map(state.tasks.map((t) => [t.id, t]));
  const changes = []; // {id, before, after}
  const alerts = [];

  db.transaction(() => {
    for (const [id, t] of after) {
      const old = before.has(id) ? JSON.parse(before.get(id)) : null;
      if (old && JSON.stringify(t) === before.get(id)) continue;
      if (!old) {
        // a new task: owned by the person who created it (a recurring copy keeps its owner)
        const fromRecurring = name === 'setStatus' || name === 'toggleDone';
        if (!fromRecurring || !t.ownerId) t.ownerId = u.id;
      } else if (!canEdit(u, old, users)) {
        // someone with only a subtask may tick their own subtasks and nothing else
        const probe = clone(t);
        probe.subtasks.forEach((s) => {
          const o = old.subtasks.find((x) => x.id === s.id);
          if (o && o.assigneeId === u.id) { s.done = o.done; s.doneAt = o.doneAt; }
        });
        if (JSON.stringify(probe) !== JSON.stringify(old)) throw new Error('You can only tick the subtasks assigned to you on this task.');
      } else if (old.ownerId !== t.ownerId) {
        throw new Error('The owner of a task cannot be changed.');
      }
      if (!validAssignee(t.assigneeId) || t.subtasks.some((s) => !validAssignee(s.assigneeId))) throw new Error('That person is not an active user.');
      db.saveTask(t);
      changes.push({ id, before: old, after: t });

      // tell people about what concerns them
      if (t.assigneeId && t.assigneeId !== u.id && (!old || old.assigneeId !== t.assigneeId)) {
        alerts.push([t.assigneeId, { kind: 'assigned', title: `📥 ${u.name} assigned you a task`, body: t.title, taskId: t.id }]);
      }
      t.subtasks.forEach((s) => {
        const o = old && old.subtasks.find((x) => x.id === s.id);
        if (s.assigneeId && s.assigneeId !== u.id && (!o || o.assigneeId !== s.assigneeId)) {
          alerts.push([s.assigneeId, { kind: 'assigned', title: `📥 ${u.name} gave you a subtask`, body: `${s.title} (in "${t.title}")`, taskId: t.id }]);
        }
        if (o && s.done && !o.done && t.ownerId !== u.id) {
          alerts.push([t.ownerId, { kind: 'done', title: `☑️ ${u.name} finished a subtask`, body: `${s.title} (in "${t.title}")`, taskId: t.id }]);
        }
      });
      if (old && t.status === 'done' && old.status !== 'done' && t.ownerId !== u.id) {
        alerts.push([t.ownerId, { kind: 'done', title: `✅ ${u.name} finished a task`, body: t.title, taskId: t.id }]);
      }
    }
    for (const [id, raw] of before) {
      if (after.has(id)) continue;
      const old = JSON.parse(raw);
      if (!canDelete(u, old, users)) throw new Error('Only the person who created this task (or a manager) can delete it.');
      db.deleteTask(id);
      changes.push({ id, before: old, after: null });
    }
    const p = { ...state };
    delete p.tasks;
    db.savePersonal(u.id, p);
  });

  if (name !== 'setSettings' && name !== 'clearNotifications') {
    const stack = undoStacks.get(u.id) || [];
    stack.push({ personal, tasks: changes.map((c) => ({ id: c.id, before: c.before })) });
    if (stack.length > 30) stack.shift();
    undoStacks.set(u.id, stack);
  }
  alerts.forEach(([uid, a]) => notifyUser(uid, a));
  for (const ev of events) {
    if (ev.type === 'standup-posted' && ev.standup) {
      const su = ev.standup;
      sendWebhooks(personal.settings && personal.settings.webhooks, 'standup', {
        title: `📣 Stand-up from ${u.name}`,
        text: `Yesterday:\n${su.yesterday || '-'}\n\nToday:\n${su.today || '-'}${su.blockers ? `\n\nBlockers:\n${su.blockers}` : ''}`,
      });
    }
  }
  if (changes.length) broadcastChange(u.id);
  return { result: result && typeof result === 'object' ? clone(result) : result, events };
}

api.post('/action', (req, res) => {
  const { name, payload } = req.body || {};
  try {
    const out = runUserAction(req.user, String(name), payload);
    res.json({ ...out, state: stateFor(req.user) });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

api.post('/undo', (req, res) => {
  const stack = undoStacks.get(req.user.id) || [];
  const last = stack.pop();
  if (!last) return res.json({ ok: false, state: stateFor(req.user) });
  db.transaction(() => {
    db.savePersonal(req.user.id, last.personal);
    for (const c of last.tasks) {
      const current = db.task(c.id);
      if (current && !canEdit(req.user, current)) continue;
      if (c.before) db.saveTask(c.before);
      else db.deleteTask(c.id);
    }
  });
  broadcastChange(req.user.id);
  res.json({ ok: true, state: stateFor(req.user) });
});

api.get('/export', (req, res) => {
  const s = stateFor(req.user);
  res.set('Content-Disposition', `attachment; filename="task-tracker-${new Date().toISOString().slice(0, 10)}.json"`);
  res.json({ ...s, users: undefined });
});

// ---------------- team features: kudos, focus room, challenges, stand-ups, mood, calendar ----------------
const social = require('./social.js').install(api, {
  db, usersById, manages, canSee, can, notifyUser,
  broadcastAll: (t) => broadcastAll(t),
  broadcastChange: (id) => broadcastChange(id),
  sendTo: (uid, type, data) => sendTo(uid, type, data),
  onChallengeWon: (c, p) => {
    const creator = db.personal(c.createdBy);
    sendWebhooks(creator.settings && creator.settings.webhooks, 'challenge', {
      title: c.kind === 'boss' ? `🐉 Team Boss Defeated: ${p.label}!` : `🏆 Team Challenge Won: ${p.label}`,
      text: `${p.people} teammates completed it together!`,
    });
  },
});

api.post('/ai/decompose', (req, res) => {
  const t = db.task(String((req.body || {}).taskId || ''));
  if (!t || !canSee(req.user, t)) return res.status(404).json({ error: 'Task not found.' });
  res.json({ steps: I.offlineDecompose(t), estimateMinutes: null, source: 'offline' });
});
api.post('/ai/draft-update', (req, res) => {
  const t = db.task(String((req.body || {}).taskId || ''));
  if (!t || !canSee(req.user, t)) return res.status(404).json({ error: 'Task not found.' });
  const p = db.personal(req.user.id);
  res.json({ text: I.offlineClientUpdate(t, p.timeLog || []), source: 'offline' });
});
api.post('/webhook/test', async (req, res) => {
  const p = db.personal(req.user.id);
  res.json(await sendWebhooks(p.settings && p.settings.webhooks, 'test', { title: '🔔 Task Tracker Webhook Test', text: `Triggered by ${req.user.name}` }));
});

// ---------------- mailbox (read-only) for task suggestions ----------------
const mailRoutes = require('./mailroutes.js').install(app, api, { db, dataDir: DATA_DIR, notifyUser });
let mailChecking = false;

// ---------------- manager dashboard ----------------
const T = require('../renderer/shared/time.js');

function dashboard(viewer, { days = 30, team = '' } = {}) {
  const users = usersById();
  const now = new Date();
  const today = T.dayKey(now);
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - (days - 1));
  const startKey = T.dayKey(start);
  const inPeriod = (iso) => iso && new Date(iso) >= start;

  // the people this manager looks after (and themselves)
  const scope = [...users.values()].filter((x) => x.active && (x.id === viewer.id || manages(viewer, x.id, users)) && (!team || (x.team || '') === team));
  const ids = new Set(scope.map((x) => x.id));
  const tasks = db.allTasks().filter((t) => canSee(viewer, t, users));
  const holder = (t) => t.assigneeId || t.ownerId;
  const workdays = []; // Mon–Fri in the period, up to today
  for (let d = new Date(start); T.dayKey(d) <= today; d.setDate(d.getDate() + 1)) if (d.getDay() >= 1 && d.getDay() <= 5) workdays.push(T.dayKey(d));

  const minutesByTask = new Map();
  const perPerson = scope.map((x) => {
    const p = db.personal(x.id);
    const log = (p.timeLog || []).filter((e) => e.date >= startKey && e.date <= today);
    log.forEach((e) => e.taskId && minutesByTask.set(e.taskId, (minutesByTask.get(e.taskId) || 0) + e.minutes));
    const mine = tasks.filter((t) => holder(t) === x.id);
    const open = mine.filter((t) => t.status !== 'done');
    const done = mine.filter((t) => t.status === 'done' && inPeriod(t.completedAt));
    const withDue = done.filter((t) => t.due);
    const daily = (p.timesheet && p.timesheet.daily) || {};
    const subs = tasks.flatMap((t) => t.subtasks.filter((s) => s.assigneeId === x.id && !s.done));
    return {
      id: x.id, name: x.name, team: x.team || '', role: x.role, roleName: roleName(x.role),
      open: open.length,
      inProgress: open.filter((t) => t.status === 'doing').length,
      overdue: open.filter((t) => T.isOverdue(t, now)).length,
      dueToday: open.filter((t) => t.due && T.dayKey(t.due) === today).length,
      openSubtasks: subs.length,
      done: done.length,
      onTime: withDue.length ? Math.round((withDue.filter((t) => new Date(t.completedAt) <= new Date(t.due)).length / withDue.length) * 100) : null,
      minutes: log.reduce((a, e) => a + e.minutes, 0),
      timesheetDays: workdays.filter((k) => daily[k]).length,
      lastActive: [...done.map((t) => t.completedAt), ...log.map((e) => e.at)].sort().pop() || null,
    };
  });

  const scoped = tasks.filter((t) => ids.has(holder(t)));
  const byDay = [];
  for (let d = new Date(start); T.dayKey(d) <= today; d.setDate(d.getDate() + 1)) {
    const k = T.dayKey(d);
    byDay.push({ day: k, done: scoped.filter((t) => t.status === 'done' && t.completedAt && T.dayKey(t.completedAt) === k).length });
  }
  const teams = new Map();
  for (const r of perPerson) {
    const k = r.team || 'No team';
    const g = teams.get(k) || { team: k, people: 0, open: 0, overdue: 0, done: 0, minutes: 0 };
    g.people++; g.open += r.open; g.overdue += r.overdue; g.done += r.done; g.minutes += r.minutes;
    teams.set(k, g);
  }
  const name = (id) => (users.get(id) || {}).name || '—';
  const openTasks = scoped.filter((t) => t.status !== 'done').map((t) => ({
    id: t.id, title: t.title, person: name(holder(t)), personId: holder(t), team: (users.get(holder(t)) || {}).team || '',
    owner: name(t.ownerId), status: t.status, priority: t.priority, due: t.due, overdue: T.isOverdue(t, now),
    ageDays: Math.floor((now - new Date(t.createdAt)) / 86400000),
    subtasks: [t.subtasks.filter((s) => s.done).length, t.subtasks.length],
    ticket: t.ticket ? t.ticket.number : '', recur: !!t.recur, minutes: minutesByTask.get(t.id) || 0,
  }));
  const sum = (k) => perPerson.reduce((a, r) => a + r[k], 0);
  const allDone = scoped.filter((t) => t.status === 'done' && inPeriod(t.completedAt) && t.due);
  return {
    days, team, workdays: workdays.length,
    teamsAvailable: [...new Set([...users.values()].filter((x) => x.active && manages(viewer, x.id, users)).map((x) => x.team || ''))].sort(),
    totals: {
      people: perPerson.length, open: sum('open'), overdue: sum('overdue'), done: sum('done'), minutes: sum('minutes'),
      onTime: allDone.length ? Math.round((allDone.filter((t) => new Date(t.completedAt) <= new Date(t.due)).length / allDone.length) * 100) : null,
    },
    byDay, people: perPerson, teams: [...teams.values()], tasks: openTasks,
  };
}

api.get('/dashboard', (req, res) => {
  if (!isPrivileged(req.user)) return res.status(403).json({ error: 'Dashboards are for managers.' });
  const days = [7, 30, 90].includes(Number(req.query.days)) ? Number(req.query.days) : 30;
  res.json(dashboard(req.user, { days, team: String(req.query.team || '').slice(0, 40) }));
});

// ---------------- administrator: users and roles ----------------
api.get('/admin/users', adminOnly, (req, res) => res.json(db.listUsers()));
api.post('/admin/users', adminOnly, (req, res) => {
  try {
    const body = req.body || {};
    const created = db.createUser(body);
    if (['female', 'male'].includes(body.gender)) {
      const p = db.personal(created.id);
      p.settings.profile = { ...(p.settings.profile || {}), gender: body.gender };
      db.savePersonal(created.id, p);
    }
    res.json(created);
    broadcastAll('users');
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});
api.patch('/admin/users/:id', adminOnly, (req, res) => {
  try {
    const { name, role, active, team } = req.body || {};
    res.json(db.updateUser(req.params.id, { name, role, active, team }, req.user.id));
    broadcastAll('users');
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});
api.delete('/admin/users/:id', adminOnly, (req, res) => {
  try {
    const name = db.deleteUser(req.params.id, req.user.id);
    undoStacks.delete(req.params.id);
    res.json({ ok: true, name });
    broadcastAll('users');
    broadcastAll('changed');
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// roles: built-in Administrator / Manager / Member, plus roles the administrators add
const roleRoute = (fn) => (req, res) => {
  try {
    res.json(fn(req));
    broadcastAll('users');
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
};
api.get('/admin/roles', adminOnly, (req, res) => res.json(db.listRoles()));
api.post('/admin/roles', adminOnly, roleRoute((req) => db.createRole(req.body || {})));
api.patch('/admin/roles/:id', adminOnly, roleRoute((req) => db.updateRole(req.params.id, req.body || {})));
api.delete('/admin/roles/:id', adminOnly, roleRoute((req) => { db.deleteRole(req.params.id); return { ok: true }; }));

api.post('/admin/users/:id/password', adminOnly, (req, res) => {
  const u = db.userById(req.params.id);
  if (!u) return res.status(404).json({ error: 'User not found.' });
  const pw = (req.body || {}).password;
  if (typeof pw !== 'string' || pw.length < 8) return res.status(400).json({ error: 'Temporary password must be at least 8 characters.' });
  db.setPassword(u.id, pw, u.id !== req.user.id);
  db.deleteSessionsFor(u.id, u.id === req.user.id ? readCookie(req, COOKIE) : null);
  res.json({ ok: true });
});

// ---------------- live updates (server-sent events) ----------------
const streams = new Map(); // userId -> Set(res)
api.get('/stream', (req, res) => {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  res.write('retry: 5000\n\n');
  const set = streams.get(req.user.id) || new Set();
  set.add(res);
  streams.set(req.user.id, set);
  req.on('close', () => set.delete(res));
  keepStreamsAlive();
});
function sendTo(userId, type, data) {
  for (const res of streams.get(userId) || []) res.write(`event: ${type}\ndata: ${JSON.stringify(data || {})}\n\n`);
}
function broadcastChange(fromUserId) {
  for (const uid of streams.keys()) sendTo(uid, 'changed', { by: fromUserId });
}
function broadcastAll(type) {
  for (const uid of streams.keys()) sendTo(uid, type, {});
}
// A ping every 25 s keeps open streams from timing out. The timer runs only while someone is
// connected, so on Cloudflare the server can sleep when nobody has the app open.
let pingTimer = null;
const openStreams = () => [...streams.values()].reduce((n, set) => n + set.size, 0);
function keepStreamsAlive() {
  if (pingTimer) return;
  pingTimer = setInterval(() => {
    if (!openStreams()) {
      clearInterval(pingTimer);
      pingTimer = null;
      return;
    }
    for (const set of streams.values()) for (const res of set) res.write(': ping\n\n');
  }, 25000);
}

// anything else under /api: a clear answer instead of a bare 404 page
api.use((req, res) => res.status(404).json({ error: serverOutdated() ? 'The team server is running an older version. Restart it (npm run server) to use this.' : 'Unknown request.' }));

app.use('/api', api);

// ---------------- reminders for every user ----------------
function reminderTick() {
  for (const pu of db.listUsers()) {
    if (!pu.active) continue;
    const u = db.userById(pu.id);
    const personal = db.personal(u.id);
    const mine = db.allTasks().filter((t) => isMine(u, t));
    const before = new Map(mine.map((t) => [t.id, JSON.stringify(t)]));
    const fakeStore = { state: { ...personal, tasks: mine }, save() {} };
    const alerts = [];
    new Scheduler(fakeStore, (a) => alerts.push(a)).tick();
    const s = fakeStore.state;
    for (const t of s.tasks) if (before.get(t.id) !== JSON.stringify(t)) db.saveTask(t);
    const p = { ...s };
    delete p.tasks;
    db.savePersonal(u.id, p);
    alerts.forEach((a) => notifyUser(u.id, a));
  }
  db.pruneSessions();
  social.checkChallenges();
  if (!mailChecking) {
    mailChecking = true;
    mailRoutes.checkAll().finally(() => { mailChecking = false; });
  }
}
if (!ON_CLOUDFLARE) setInterval(reminderTick, 30000); // on Cloudflare a Durable Object alarm runs it every minute

// ---------------- pages ----------------
const noCache = (res) => res.set('Cache-Control', 'no-cache');
app.get('/', (req, res) => res.redirect(db.sessionUser(readCookie(req, COOKIE)) ? '/renderer/tracker/index.html' : '/login'));
app.get('/login', (req, res) => { noCache(res); res.sendFile(path.join(ROOT, 'renderer/web/login.html')); });
app.get('/renderer/shared/env.js', (req, res) => { noCache(res); res.type('js').send('window.TT_SERVER = true;'); });
app.get('/sw.js', (req, res) => { noCache(res); res.sendFile(path.join(ROOT, 'renderer/web/sw.js')); });
app.get('/manifest.webmanifest', (req, res) => res.type('application/manifest+json').sendFile(path.join(ROOT, 'renderer/web/manifest.webmanifest')));
app.use('/renderer/tracker', express.static(path.join(ROOT, 'renderer/tracker'), { setHeaders: noCache }));
app.use('/renderer/shared', express.static(path.join(ROOT, 'renderer/shared'), { setHeaders: noCache }));
app.use('/renderer/web', express.static(path.join(ROOT, 'renderer/web'), { setHeaders: noCache }));
app.use('/assets', express.static(path.join(ROOT, 'assets')));
// Todo, the 3D companion, and only the library files it needs
app.use('/renderer/companion', express.static(path.join(ROOT, 'renderer/companion'), { setHeaders: noCache }));
app.use('/node_modules/three/build', express.static(path.join(ROOT, 'node_modules/three/build')));
app.use('/node_modules/three/examples/jsm', express.static(path.join(ROOT, 'node_modules/three/examples/jsm')));
app.use('/node_modules/@pixiv/three-vrm/lib', express.static(path.join(ROOT, 'node_modules/@pixiv/three-vrm/lib')));
const STARTED_AT = new Date().toISOString();
app.get('/healthz', (req, res) => {
  const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
  res.json(local ? { ok: true, app: 'task-tracker', pid: process.pid, started: STARTED_AT, outdated: serverOutdated() } : { ok: true });
});

// Windows lets a second program open a port that is already in use without any error, and the first one
// keeps getting every request. So look first: if something already answers on this port, stop and say so.
async function portInUse(port) {
  for (const host of ['127.0.0.1', '[::1]']) {
    try {
      const r = await fetch(`http://${host}:${port}/healthz`, { signal: AbortSignal.timeout(1500) });
      return { yes: true, info: await r.json().catch(() => ({})) };
    } catch {}
  }
  return { yes: false };
}

if (require.main === module || process.env.TT_LISTEN) {
  (async () => {
    const used = await portInUse(PORT);
    if (used.yes) {
      const i = used.info || {};
      console.error(`\n  ✖ Port ${PORT} is already used by another program${i.pid ? ` (a Task Tracker server, process ${i.pid}, started ${new Date(i.started).toLocaleString()})` : ''}.`);
      console.error('    Stop it first (Ctrl+C in its window, or close that terminal), then run "npm run server" again.');
      if (i.pid) console.error(`    To stop it from PowerShell:  Stop-Process -Id ${i.pid}`);
      console.error(`    Or use another port:  $env:PORT=8090; npm run server\n`);
      process.exit(1);
    }
    const server = app.listen(PORT, () => {
      console.log(`Task Tracker server on http://localhost:${PORT}  (data: ${DATA_DIR}, time zone: ${Intl.DateTimeFormat().resolvedOptions().timeZone})`);
    });
    server.on('error', (e) => {
      console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. Stop the other server first.` : e.message);
      process.exit(1);
    });
  })();
}

module.exports = { app, db, reminderTick };

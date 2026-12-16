// Team features: kudos, focus room, challenges, stand-ups, team mood and calendar.
// Privacy: people only ever see others' names and pictures here, except managers, who see
// stand-ups of the people they look after and *totals* of team mood (never one person's mood).
const T = require('../renderer/shared/time.js');
const G = require('../renderer/shared/game.js');
const ICS = require('../main/ics.js');

const MIN_MOOD_ANSWERS = 3; // a day's team mood is shown only with at least this many answers

function install(api, ctx) {
  const { db, usersById, manages, canSee, can, notifyUser, broadcastAll, broadcastChange, sendTo, onChallengeWon } = ctx;
  const holder = (t) => t.assigneeId || t.ownerId;
  const pic = (u) => (u.profile && u.profile.avatar) || '👤';
  const award = (userId, badgeId, xp = 0, coins = 0) => {
    const p = db.personal(userId);
    if (xp) p.game.xp += xp;
    if (coins) p.game.coins = (p.game.coins || 0) + coins;
    const fresh = badgeId && !p.game.badges.includes(badgeId);
    if (fresh) p.game.badges.push(badgeId);
    db.savePersonal(userId, p);
    const b = fresh && G.BADGES.find((x) => x.id === badgeId);
    if (b) notifyUser(userId, { kind: 'badge', title: `${b.icon} New badge: ${b.name}`, body: b.desc, say: `New badge unlocked: ${b.name}! ${b.icon}`, mood: 'happy', gesture: 'clap' });
  };
  const scopeOf = (viewer, users = usersById()) => [...users.values()].filter((x) => x.active && (x.id === viewer.id || manages(viewer, x.id, users)));
  const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });

  // ---------- kudos ----------
  api.post('/kudos', (req, res) => {
    const u = req.user;
    const t = db.task(String((req.body || {}).taskId || ''));
    const users = usersById();
    if (!t || !canSee(u, t, users)) return bad(res, 'Task not found.', 404);
    const to = holder(t);
    if (!to || to === u.id) return bad(res, "You can't give kudos for your own work.");
    if (t.status !== 'done') return bad(res, 'Kudos are for finished tasks.');
    t.kudos = Array.isArray(t.kudos) ? t.kudos : [];
    const had = t.kudos.findIndex((k) => k.from === u.id);
    const p = db.personal(to);
    if (had >= 0) {
      t.kudos.splice(had, 1);
      p.game.kudosReceived = Math.max(0, (p.game.kudosReceived || 0) - 1);
      db.savePersonal(to, p);
    } else {
      t.kudos.push({ from: u.id, at: new Date().toISOString() });
      p.game.kudosReceived = (p.game.kudosReceived || 0) + 1;
      p.game.xp += 5;
      db.savePersonal(to, p);
      notifyUser(to, { kind: 'kudos', taskId: t.id, title: `👏 ${u.name} gave you kudos`, body: t.title, say: `${u.name} says great job on "${t.title}"! 👏`, mood: 'happy', gesture: 'clap' });
      if (p.game.kudosReceived >= 5) award(to, 'appreciated');
    }
    db.saveTask(t);
    broadcastChange(u.id);
    res.json({ kudos: t.kudos.length, given: had < 0 });
  });

  // ---------- focus room ----------
  const focusing = new Map(); // userId -> {since, endsAt}
  const live = () => {
    const now = Date.now();
    for (const [id, f] of focusing) if (new Date(f.endsAt) <= now) focusing.delete(id);
    return focusing;
  };
  api.get('/focus', (req, res) => {
    const users = usersById();
    const list = [...live()].map(([id, f]) => ({ id, f, u: users.get(id) })).filter((x) => x.u && x.u.active)
      .filter((x) => x.id === req.user.id || db.personal(x.id).settings.profile.shareFocus !== false)
      .map((x) => ({ id: x.id, name: x.u.name, avatar: pic(x.u), since: x.f.since, endsAt: x.f.endsAt, me: x.id === req.user.id }));
    res.json(list);
  });
  api.post('/focus', (req, res) => {
    const b = req.body || {};
    let endsAt;
    if (b.endsAt && !isNaN(new Date(b.endsAt))) {
      const ms = new Date(b.endsAt).getTime() - Date.now();
      if (!(ms >= 60000 && ms <= 180 * 60000)) return bad(res, 'Focus for 1 to 180 minutes.');
      endsAt = new Date(b.endsAt).toISOString();
    } else {
      const m = Math.round(Number(b.minutes));
      if (!(m >= 1 && m <= 180)) return bad(res, 'Focus for 1 to 180 minutes.');
      endsAt = new Date(Date.now() + m * 60000).toISOString();
    }
    focusing.set(req.user.id, { since: new Date().toISOString(), endsAt });
    broadcastAll('focus');
    res.json({ ok: true, endsAt });
  });
  api.post('/focus/react', (req, res) => {
    const emoji = String((req.body || {}).emoji || '');
    if (!['☕', '💪', '🔥', '👋', '🎧'].includes(emoji)) return bad(res, 'Pick a reaction.');
    const payload = { from: req.user.name, fromId: req.user.id, emoji, at: new Date().toISOString() };
    for (const [uid] of live()) {
      if (uid !== req.user.id && sendTo) sendTo(uid, 'focus-react', payload);
    }
    res.json({ ok: true });
  });
  api.delete('/focus', (req, res) => {
    focusing.delete(req.user.id);
    broadcastAll('focus');
    res.json({ ok: true });
  });

  // ---------- team challenges & boss fights ----------
  db.db.exec('CREATE TABLE IF NOT EXISTS challenges (id TEXT PRIMARY KEY, data TEXT NOT NULL)');
  const allChallenges = () => db.db.prepare('SELECT data FROM challenges').all().map((r) => JSON.parse(r.data));
  const saveChallenge = (c) => db.db.prepare('INSERT INTO challenges (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data').run(c.id, JSON.stringify(c));
  const KINDS = {
    finish: { label: (c) => `Finish ${c.target} tasks together`, unit: 'tasks' },
    clear_overdue: { label: () => 'Clear every overdue task', unit: 'overdue left' },
    timesheet: { label: () => 'Everyone updates their timesheet every workday', unit: '%' },
    boss: { label: (c) => c.title || `Defeat Backlog Boss (${c.target} HP)`, unit: 'HP left' },
  };
  const members = (c, users) => [...users.values()].filter((x) => x.active && (!c.team || (x.team || '') === c.team));
  const overdueOf = (ids, tasks, now) => tasks.filter((t) => t.status !== 'done' && ids.has(holder(t)) && T.isOverdue(t, now)).length;
  function progress(c, users = usersById(), tasks = db.allTasks()) {
    const now = new Date();
    const people = members(c, users);
    const ids = new Set(people.map((x) => x.id));
    const ended = T.dayKey(now) > c.endDay;
    let value, pct, extra = {};
    if (c.kind === 'finish') {
      value = tasks.filter((t) => t.status === 'done' && ids.has(holder(t)) && t.completedAt && T.dayKey(t.completedAt) >= c.startDay && T.dayKey(t.completedAt) <= c.endDay).length;
      pct = Math.min(100, Math.round((value / c.target) * 100));
    } else if (c.kind === 'clear_overdue') {
      value = overdueOf(ids, tasks, now);
      pct = c.startOverdue ? Math.round(((c.startOverdue - Math.min(value, c.startOverdue)) / c.startOverdue) * 100) : value ? 0 : 100;
    } else if (c.kind === 'boss') {
      const dmgBy = new Map();
      const hit = (uid, amt) => dmgBy.set(uid, (dmgBy.get(uid) || 0) + amt);
      tasks.filter((t) => t.status === 'done' && ids.has(holder(t)) && t.completedAt && T.dayKey(t.completedAt) >= c.startDay && T.dayKey(t.completedAt) <= c.endDay)
        .forEach((t) => {
          let dmg = t.priority === 'high' ? 35 : t.priority === 'low' ? 15 : 20;
          if (t.ticket && t.ticket.slaDue && new Date(t.completedAt) <= new Date(t.ticket.slaDue)) dmg += 15;
          hit(holder(t), dmg);
        });
      for (const x of people) {
        const logs = (db.personal(x.id).timeLog || []).filter((e) => e.source === 'focus' && e.date >= c.startDay && e.date <= c.endDay);
        if (logs.length) hit(x.id, logs.length * 15);
      }
      const totalDmg = [...dmgBy.values()].reduce((a, b) => a + b, 0);
      const hpMax = Math.max(50, Number(c.target) || 500);
      value = Math.max(0, hpMax - totalDmg);
      pct = Math.min(100, Math.round((totalDmg / hpMax) * 100));
      const contributors = [...dmgBy.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5)
        .map(([id, damage]) => { const u = users.get(id); return { id, name: u ? u.name : 'Teammate', avatar: u ? pic(u) : '👤', damage }; });
      extra = { hpMax, damage: totalDmg, bossIcon: c.bossIcon || '🐉', contributors };
    } else {
      const days = [];
      for (let d = new Date(c.startDay + 'T12:00'); T.dayKey(d) <= c.endDay && T.dayKey(d) <= T.dayKey(now); d.setDate(d.getDate() + 1)) if (d.getDay() >= 1 && d.getDay() <= 5) days.push(T.dayKey(d));
      const need = days.length * people.length;
      const got = people.reduce((a, x) => { const daily = db.personal(x.id).timesheet.daily || {}; return a + days.filter((k) => daily[k]).length; }, 0);
      value = need ? Math.round((got / need) * 100) : 0;
      pct = value;
    }
    const won = c.kind === 'timesheet' ? ended && pct >= 100 : pct >= 100;
    return { ...c, ...extra, label: c.title || KINDS[c.kind].label(c), people: people.length, value, pct, won, status: won ? 'won' : ended ? 'ended' : 'active' };
  }
  const canManage = (u, c) => c.createdBy === u.id || can(u, 'all');
  const sees = (u, c) => !c.team || (u.team || '') === c.team || (can(u, 'team') && (can(u, 'all') || !u.team || u.team === c.team));
  function checkChallenges() {
    const users = usersById();
    const tasks = db.allTasks();
    for (const c of allChallenges()) {
      if (c.awarded) continue;
      const p = progress(c, users, tasks);
      if (!p.won) continue;
      c.awarded = new Date().toISOString();
      saveChallenge(c);
      const isBoss = c.kind === 'boss';
      for (const x of members(c, users)) {
        award(x.id, isBoss ? 'boss_slayer' : 'team_player', 50, isBoss ? 50 : 25);
        if (isBoss) award(x.id, 'team_player', 0, 0);
        notifyUser(x.id, {
          kind: 'challenge',
          title: isBoss ? `🐉 Boss defeated: ${p.label}!` : `🏆 Challenge won: ${p.label}`,
          body: isBoss ? '+50 XP & +50 Coins for everyone!' : '+50 XP & +25 Coins for everyone on the team',
          say: isBoss ? `Victory! The team defeated "${p.label}"! 🐉🏆` : `We did it! The team won the challenge "${p.label}"! 🏆`,
          mood: 'happy', gesture: 'dance',
        });
      }
      if (onChallengeWon) onChallengeWon(c, p, users);
    }
  }
  api.get('/challenges', (req, res) => {
    checkChallenges();
    const users = usersById();
    const tasks = db.allTasks();
    const cut = T.dayKey(T.addDays(new Date(), -14));
    res.json(allChallenges().filter((c) => sees(req.user, c) && c.endDay >= cut).map((c) => ({ ...progress(c, users, tasks), mine: canManage(req.user, c) })).sort((a, b) => (a.status === 'active') - (b.status === 'active') || a.endDay.localeCompare(b.endDay)).reverse());
  });
  api.post('/challenges', (req, res) => {
    const u = req.user;
    if (!can(u, 'team')) return bad(res, 'Only managers can start team challenges.', 403);
    const b = req.body || {};
    if (!KINDS[b.kind]) return bad(res, 'Choose a kind of challenge.');
    const endDay = String(b.endDay || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(endDay) || endDay < T.dayKey()) return bad(res, 'Choose an end date from today on.');
    const team = can(u, 'all') ? String(b.team || '').trim().slice(0, 60) : u.team || '';
    const target = Math.round(Number(b.target) || 0);
    if ((b.kind === 'finish' || b.kind === 'boss') && !(target >= 1 && target <= 50000)) return bad(res, b.kind === 'boss' ? 'Set the boss HP (50–50000).' : 'Set how many tasks to finish.');
    const bossIcon = ['🐉', '👾', '🤖', '🦖', '👹'].includes(b.bossIcon) ? b.bossIcon : '🐉';
    const c = { id: require('crypto').randomUUID(), kind: b.kind, title: String(b.title || '').trim().slice(0, 80), target, bossIcon, team, startDay: T.dayKey(), endDay, createdBy: u.id, createdAt: new Date().toISOString() };
    if (c.kind === 'clear_overdue') c.startOverdue = overdueOf(new Set(members(c, usersById()).map((x) => x.id)), db.allTasks(), new Date());
    saveChallenge(c);
    for (const x of members(c, usersById())) if (x.id !== u.id) notifyUser(x.id, { kind: 'challenge', title: `🏁 New team challenge`, body: c.title || KINDS[c.kind].label(c), say: `${u.name} started a team challenge: ${c.title || KINDS[c.kind].label(c)}. Let's go! 💪`, mood: 'happy', gesture: 'point' });
    broadcastAll('challenges');
    res.json(progress(c));
  });
  api.delete('/challenges/:id', (req, res) => {
    const c = allChallenges().find((x) => x.id === req.params.id);
    if (!c || !sees(req.user, c)) return bad(res, 'Challenge not found.', 404);
    if (!canManage(req.user, c)) return bad(res, 'Only the person who started it can remove it.', 403);
    db.db.prepare('DELETE FROM challenges WHERE id = ?').run(c.id);
    broadcastAll('challenges');
    res.json({ ok: true });
  });

  // ---------- stand-ups (managers read the people they look after) ----------
  api.get('/standups', (req, res) => {
    if (!can(req.user, 'team')) return bad(res, 'Only managers can see the team stand-up.', 403);
    const day = /^\d{4}-\d{2}-\d{2}$/.test(req.query.day || '') ? req.query.day : T.dayKey();
    res.json(scopeOf(req.user).map((x) => ({ id: x.id, name: x.name, avatar: pic(x), team: x.team || '', status: (x.profile && x.profile.status) || '', standup: db.personal(x.id).standups[day] || null }))
      .sort((a, b) => !!b.standup - !!a.standup || a.name.localeCompare(b.name)));
  });

  // ---------- team mood: totals only ----------
  api.get('/mood-trend', (req, res) => {
    if (!can(req.user, 'team')) return bad(res, 'Only managers can see team mood.', 403);
    const days = Math.min(60, Math.max(7, Number(req.query.days) || 14));
    const people = scopeOf(req.user).map((x) => db.personal(x.id).moods || {});
    const out = [];
    for (let i = days - 1; i >= 0; i--) {
      const k = T.dayKey(T.addDays(new Date(), -i));
      const vals = people.map((m) => m[k]).filter((v) => v >= 1 && v <= 5);
      const enough = vals.length >= MIN_MOOD_ANSWERS;
      out.push({ day: k, answers: vals.length, avg: enough ? Math.round((vals.reduce((a, v) => a + v, 0) / vals.length) * 10) / 10 : null, counts: enough ? [1, 2, 3, 4, 5].map((n) => vals.filter((v) => v === n).length) : null });
    }
    res.json({ people: people.length, minAnswers: MIN_MOOD_ANSWERS, days: out });
  });

  // ---------- calendar ----------
  api.get('/calendar', async (req, res) => {
    const p = db.personal(req.user.id);
    const url = p.settings.calendar && p.settings.calendar.icsUrl;
    if (!url) return res.json({ connected: false, events: [], suggestions: [] });
    const from = new Date(req.query.from || T.startOfWeek(new Date()));
    const to = new Date(req.query.to || T.addDays(from, 14));
    if (isNaN(from) || isNaN(to) || to - from > 62 * 86400000) return bad(res, 'Bad date range.');
    try {
      const events = ICS.parseIcs(await ICS.fetchIcs(url), from, to);
      const titles = db.allTasks().filter((t) => holder(t) === req.user.id).map((t) => t.title);
      const dismissed = new Set(p.meta.dismissedTips || []);
      const suggestions = ICS.taskSuggestions(events, titles).filter((s) => !dismissed.has(s.key));
      res.json({ connected: true, events, suggestions });
    } catch (e) {
      res.json({ connected: true, error: e.message, events: [], suggestions: [] });
    }
  });

  return { checkChallenges };
}

module.exports = { install };

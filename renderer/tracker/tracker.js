/* Task Tracker main window */
const T = window.TTTime;
const P = window.TTParse;
const G = window.TTGame;
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const PRI_W = { high: 3, medium: 2, low: 1 };
const PRI_ICON = { high: '🔴', medium: '🟡', low: '🟢' };

let S = null; // app state from main
const ui = { view: 'today', tag: null, search: '', priority: '', selected: null, drawer: null, tsWeek: 0, lastXp: null };

const VIEWS = {
  today: ['Today', () => new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })],
  upcoming: ['Upcoming', () => 'Next 14 days'],
  all: ['All tasks', () => 'Everything that is still open'],
  board: ['Board', () => 'Drag cards between columns'],
  planner: ['Week planner', () => 'Drag tasks onto a day to reschedule'],
  completed: ['Completed', () => 'Nice work 🎉'],
  recurring: ['Recurring', () => 'Tasks that repeat by themselves'],
  tickets: ['Client tickets', () => 'Tasks linked to client ticketing systems'],
  timesheet: ['Timesheet', () => 'Log your time and never miss an update'],
  insights: ['Insights', () => 'How you are doing'],
  badges: ['Badges', () => 'Your trophy shelf'],
  settings: ['Settings', () => 'Make it yours'],
  suggest: ['Suggestions', () => 'Tasks from your calendar and email, and tips from your habits'],
  profile: ['My profile', () => (S.web ? 'How your team sees you' : 'About you')],
  assigned: ['Assigned to me', () => 'Tasks and subtasks other people gave you'],
  team: ['Team', () => 'What everyone is working on'],
  users: ['Users & roles', () => 'Add people and choose what they can do'],
  dashboard: ['Dashboard', () => (S.me && S.me.team && !has('all') ? `Team ${S.me.team}` : 'Your team at a glance')],
};

// ---------------- boot ----------------
(async function init() {
  S = await tt.getState();
  ui.lastXp = S.game.xp;
  $('#logoutBtn').addEventListener('click', signOut);
  tt.onState((s) => {
    S = s;
    render();
  });
  tt.onEvent(handleEvent);
  tt.onNavigate(({ view, taskId }) => {
    if (view) setView(view);
    if (taskId) openDrawer(taskId);
  });
  bindStatic();
  render();
  setInterval(() => renderSidebar(), 60000);
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
})();

const act = (name, payload) => tt.action(name, payload).catch((e) => toast('⚠️ ' + e.message));

// ---------------- helpers ----------------
const ROLE_NAMES = { admin: 'Administrator', manager: 'Manager', member: 'Member' };
// permissions come from the server; an older server only sends the role, so fall back to the built-in roles
const BUILTIN_PERMS = { admin: ['users', 'team', 'all'], manager: ['team'], member: [] };
const myPerms = () => (S && S.me ? S.me.perms || BUILTIN_PERMS[S.me.role] || [] : []);
const has = (perm) => !!(S && S.web && myPerms().includes(perm));
const roleLabel = () => (S.me.roleName || ROLE_NAMES[S.me.role] || S.me.role);
const PERM_INFO = {
  users: ['Manage users and roles', 'Add, edit and delete people; create roles'],
  team: ['See the team\'s work', 'See and edit the work of the people they look after, with dashboards'],
  all: ['Everyone, not just their team', 'Look after everyone, whatever team they are in'],
};
function allTasks() {
  return S.teamTasks ? S.tasks.concat(S.teamTasks) : S.tasks;
}
function userName(id) {
  if (!S.users) return '';
  if (S.me && id === S.me.id) return 'Me';
  const u = S.users.find((x) => x.id === id);
  return u ? u.name : 'Former user';
}
function userOptions(selected, noneLabel) {
  return `<option value="">${noneLabel}</option>` + S.users.map((u) => `<option value="${u.id}" ${u.id === selected ? 'selected' : ''}>${esc(u.id === S.me.id ? u.name + ' (me)' : u.name)}</option>`).join('');
}
function findUser(token) {
  const q = String(token || '').toLowerCase();
  if (!q || !S.users) return null;
  const un = (u) => (u.username || '').toLowerCase(); // members only get names of other people
  return S.users.find((u) => un(u) === q) ||
    S.users.find((u) => (un(u) && un(u).startsWith(q)) || u.name.toLowerCase().startsWith(q)) || null;
}
function mySubtasks() {
  // subtasks given to me inside tasks that are not mine
  if (!S.web) return [];
  const out = [];
  allTasks().forEach((t) => {
    if (S.tasks.includes(t)) return;
    t.subtasks.forEach((sub) => { if (sub.assigneeId === S.me.id) out.push({ task: t, sub }); });
  });
  return out;
}
function openTasks() {
  return S.tasks.filter((t) => t.status !== 'done');
}

function passesFilters(t) {
  if (ui.tag && !t.tags.includes(ui.tag)) return false;
  if (ui.priority && t.priority !== ui.priority) return false;
  if (ui.search) {
    const q = ui.search.toLowerCase();
    const tk = t.ticket ? `${t.ticket.number} ${t.ticket.system} ${t.ticket.description}`.toLowerCase() : '';
    if (!(t.title.toLowerCase().includes(q) || t.notes.toLowerCase().includes(q) || t.tags.some((x) => x.includes(q)) || tk.includes(q))) return false;
  }
  return true;
}

function sortTasks(list) {
  return list.sort((a, b) => {
    const da = a.due ? T.dayKey(a.due) : '9999';
    const db = b.due ? T.dayKey(b.due) : '9999';
    if (da !== db) return da < db ? -1 : 1;
    return (a.order || 0) - (b.order || 0) || PRI_W[b.priority] - PRI_W[a.priority];
  });
}

function minutesForTask(id) {
  return S.timeLog.filter((e) => e.taskId === id).reduce((a, e) => a + e.minutes, 0);
}

function minutesOn(day) {
  return S.timeLog.filter((e) => e.date === day).reduce((a, e) => a + e.minutes, 0);
}

function taskTitle(id) {
  const t = allTasks().find((x) => x.id === id);
  return t ? P.ticketLabel(t) : id ? '(deleted task)' : 'General';
}

function setByPath(path, value) {
  const keys = path.split('.');
  const patch = {};
  let o = patch;
  keys.forEach((k, i) => {
    if (i === keys.length - 1) o[k] = value;
    else o = o[k] = {};
  });
  return patch;
}

function getByPath(obj, path) {
  return path.split('.').reduce((o, k) => (o ? o[k] : undefined), obj);
}

function ticketChip(t) {
  if (!t.ticket || !t.ticket.number) return '';
  const url = P.ticketUrl(t.ticket, S.settings.tickets.systems);
  const label = `🎫 ${esc(t.ticket.number)}${t.ticket.system ? ` · ${esc(t.ticket.system)}` : ''}${t.ticket.status ? ` · ${esc(t.ticket.status)}` : ''}`;
  return url
    ? `<span class="chip ticket link" data-act="ticket-open" data-url="${esc(url)}" title="Open ticket in browser">${label} ↗</span>`
    : `<span class="chip ticket" title="${esc(t.ticket.description || '')}">${label}</span>`;
}

// ---------------- theme & sidebar ----------------
function applyTheme() {
  let t = S.settings.theme;
  if (t === 'auto') t = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  document.documentElement.dataset.theme = t;
}

function renderSidebar() {
  const now = new Date();
  const h = now.getHours();
  $('#greeting').textContent = (h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening') + ' 👋';
  const lp = G.levelProgress(S.game.xp);
  $('#levelNum').textContent = lp.level;
  $('#levelRank').textContent = G.rank(lp.level);
  $('#levelXp').textContent = `${lp.current} / ${lp.needed} XP`;
  $('#xpFill').style.width = Math.round(lp.pct * 100) + '%';
  $('#streak').textContent = '🔥 ' + S.game.streak;
  if ($('#coinCount')) $('#coinCount').textContent = S.game.coins || 0;
  const freezes = S.game.streakFreezes || 0;
  if ($('#freezePill')) {
    $('#freezePill').classList.toggle('hidden', !freezes);
    $('#freezeCount').textContent = freezes;
  }

  const open = openTasks();
  const todayCount = open.filter((t) => T.isDueToday(t, now) || T.isOverdue(t, now) || t.status === 'doing').length;
  $('#cnt-today').textContent = todayCount || '';
  $('#cnt-upcoming').textContent = open.filter((t) => t.due && T.dayKey(t.due) > T.dayKey(now)).length || '';
  $('#cnt-all').textContent = open.length || '';
  $('#cnt-recurring').textContent = open.filter((t) => t.recur).length || '';
  $('#cnt-tickets').textContent = open.filter((t) => t.ticket).length || '';
  if (S.web) {
    const n = open.filter((t) => t.ownerId !== S.me.id).length + mySubtasks().filter((x) => !x.sub.done && x.task.status !== 'done').length;
    $('#cnt-assigned').textContent = n || '';
    $('#cnt-team').textContent = (S.teamTasks || []).filter((t) => t.status !== 'done').length || '';
  }

  const done = S.game.doneByDay[T.dayKey(now)] || 0;
  const goal = S.settings.dailyGoal;
  $('#goalText').textContent = `${done} of ${goal} done${done >= goal ? ' 🎉' : ''}`;
  $('#goalRing').style.strokeDashoffset = 113 - 113 * Math.min(1, done / goal);

  // timesheet dot
  const cfg = S.settings.timesheet;
  const needTs = cfg.dailyEnabled && cfg.dailyDays.includes(now.getDay()) && now >= T.atTime(cfg.dailyTime) && !S.timesheet.daily[T.dayKey(now)];
  $('#ts-dot').classList.toggle('hidden', !needTs);

  const tags = [...new Set(S.tasks.flatMap((t) => t.tags))].sort();
  $('#tagList').innerHTML = tags.length
    ? tags.map((t) => `<button class="tag-btn ${ui.tag === t ? 'active' : ''}" data-tag="${esc(t)}">#${esc(t)}</button>`).join('')
    : '<span class="muted" style="font-size:12px;padding:0 6px">Add #tags to tasks</span>';

  $$('#nav button').forEach((b) => b.classList.toggle('active', b.dataset.view === ui.view));
  const unseen = S.notifications.length && S.notifications[0].at > (localStorage.bellSeen || '');
  $('#bellDot').classList.toggle('hidden', !unseen);
}

// ---------------- Todo in the web version ----------------
function syncTodoDock() {
  const on = S.settings.companion.enabled;
  let dock = $('#todoDock');
  if (!on) {
    if (dock) dock.classList.add('hidden');
    document.body.classList.remove('has-dock');
    $('#todoPill') && $('#todoPill').classList.add('hidden');
    return;
  }
  if (!dock) dock = createTodoDock();
  document.body.classList.toggle('has-dock', !dock.classList.contains('hidden'));
  if (!dock.classList.contains('user-hidden')) dock.classList.remove('hidden');
  ['small', 'medium', 'large'].forEach((sz) => dock.classList.toggle('size-' + sz, S.settings.companion.size === sz));
}

function createTodoDock() {
  const dock = document.createElement('div');
  dock.id = 'todoDock';
  dock.className = 'todo-dock';
  dock.innerHTML = '<iframe src="../companion/index.html" title="Todo, your companion" allow="autoplay"></iframe><button class="todo-hide" title="Hide Todo">–</button>';
  document.body.appendChild(dock);
  const pill = document.createElement('button');
  pill.id = 'todoPill';
  pill.className = 'todo-pill hidden';
  pill.textContent = '🧑 ' + S.settings.companion.name;
  document.body.appendChild(pill);
  const frame = dock.querySelector('iframe');
  if (window.matchMedia('(pointer: coarse)').matches) dock.classList.add('touch');
  frame.addEventListener('load', () => tt.setPeer(frame.contentWindow));
  try {
    const pos = JSON.parse(localStorage.todoPos || 'null');
    if (pos) { dock.style.right = pos.r + 'px'; dock.style.bottom = pos.b + 'px'; }
  } catch {}
  const hide = (minutes) => {
    dock.classList.add('hidden', 'user-hidden');
    pill.textContent = '🧑 ' + S.settings.companion.name;
    pill.classList.remove('hidden');
    if (minutes) setTimeout(show, minutes * 60000);
  };
  const show = () => {
    dock.classList.remove('hidden', 'user-hidden');
    pill.classList.add('hidden');
  };
  dock.querySelector('.todo-hide').addEventListener('click', () => hide());
  pill.addEventListener('click', show);
  let base = null;
  let resizeBase = null;
  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  const applyChatSize = (on) => {
    if (!on) { dock.style.width = ''; dock.style.height = ''; dock.classList.remove('expanded'); return; }
    if (dock.classList.contains('expanded')) return;
    try {
      const saved = JSON.parse(localStorage.todoChatSize || 'null');
      if (saved && saved.w && saved.h) {
        dock.style.width = clamp(saved.w, 300, innerWidth - 24) + 'px';
        dock.style.height = clamp(saved.h, 340, innerHeight - 24) + 'px';
      }
    } catch {}
  };
  window.__ttDock = (m) => {
    if (m.kind === 'interactive') dock.classList.toggle('live', !!m.v);
    else if (m.kind === 'drag-start') base = { r: parseFloat(getComputedStyle(dock).right), b: parseFloat(getComputedStyle(dock).bottom) };
    else if (m.kind === 'drag-move' && base) {
      dock.style.right = clamp(base.r - m.dx, 0, innerWidth - 80) + 'px';
      dock.style.bottom = clamp(base.b - m.dy, 0, innerHeight - 120) + 'px';
    } else if (m.kind === 'drag-end') {
      base = null;
      localStorage.todoPos = JSON.stringify({ r: parseFloat(dock.style.right) || 16, b: parseFloat(dock.style.bottom) || 16 });
    } else if (m.kind === 'layout') {
      dock.classList.toggle('big', !!(m.chat || m.bubble));
      dock.classList.toggle('chatting', !!m.chat);
      applyChatSize(!!m.chat);
    } else if (m.kind === 'expand-chat') {
      dock.classList.toggle('expanded', !!m.v);
      if (!m.v) applyChatSize(true);
    } else if (m.kind === 'resize-chat') {
      if (m.phase === 'start' || !resizeBase) {
        dock.classList.remove('expanded');
        resizeBase = { w: dock.offsetWidth, h: dock.offsetHeight };
      }
      if (m.phase === 'move' || m.phase === 'end') {
        const w = clamp(resizeBase.w - m.dx, 300, innerWidth - 24);
        const h = clamp(resizeBase.h - m.dy, 340, innerHeight - 24);
        dock.style.width = w + 'px';
        dock.style.height = h + 'px';
        if (m.phase === 'end') {
          localStorage.todoChatSize = JSON.stringify({ w, h });
          resizeBase = null;
        }
      }
    } else if (m.kind === 'hide') hide(m.minutes);
  };
  // Todo's eyes follow the pointer anywhere on the page; this also tells Todo when the pointer is over it
  document.addEventListener('pointermove', (e) => {
    if (!frame.contentWindow) return;
    const r = frame.getBoundingClientRect();
    frame.contentWindow.postMessage({ tt: true, kind: 'cursor', data: { x: e.clientX - r.left, y: e.clientY - r.top, w: r.width, h: r.height } }, location.origin);
  });
  return dock;
}

// S.web: signed in to a team server (browser, phone or Windows app). tt.web: running in a browser.
function applyModeClasses() {
  document.body.classList.toggle('team', !!S.web);
  document.body.classList.toggle('is-admin', has('users'));
  const mgr = has('team');
  document.body.classList.toggle('is-mgr', mgr);
  // members see only their own work: the "Team" list becomes the tasks they gave to others
  VIEWS.team = mgr ? ['Team', () => 'What the people you look after are working on'] : ['Given to others', () => 'Tasks and subtasks you gave to other people'];
  $('#teamNavLabel').textContent = mgr ? 'Team' : 'Given to others';
  document.body.classList.toggle('web', !!tt.web);
  if (S.web) {
    $('#meName').textContent = S.me.name;
    const mp = myProfile();
    $('#meAvatar').textContent = mp.avatar || '👤';
    $('#meAvatar').style.background = mp.color || '';
    $('#meRole').textContent = roleLabel() + ' · ' + S.me.username;
    $('#logoutBtn').title = tt.web ? 'Sign out' : 'Disconnect from the team server';
  }
  if ((!S.web && ['assigned', 'team', 'users', 'dashboard'].includes(ui.view)) || (ui.view === 'dashboard' && !mgr)) ui.view = 'today';
}

async function signOut() {
  if (!tt.web && !confirm('Disconnect from the team server? Your own tasks on this PC come back, and you can sign in again any time in Settings.')) return;
  try {
    await tt.logout();
    toast('👋 Disconnected. Showing the tasks saved on this PC.');
  } catch (e) {
    toast('⚠️ ' + e.message);
  }
}

// ---------------- render ----------------
// The team server is running older code than these screens: say so plainly (new features would fail).
function serverOutdatedBanner() {
  let b = document.getElementById('serverOutdated');
  const qCount = (S.teamConn && S.teamConn.queued) || (tt.queueCount ? tt.queueCount() : 0);
  if (!S.serverOutdated && !qCount) { if (b) b.remove(); return; }
  if (!b) {
    b = document.createElement('div');
    b.id = 'serverOutdated';
    b.className = 'server-outdated';
    b.setAttribute('role', 'status');
    document.querySelector('.main').prepend(b);
  }
  if (S.serverOutdated) {
    b.innerHTML = has('users')
      ? '⚠️ The team server is running an older version than these screens, so some features won\'t work. <b>Restart it</b>: stop it with Ctrl+C and run <code>npm run server</code>.'
      : '⚠️ The team server needs a restart to finish updating, so some features may not work yet. Please tell your administrator.';
  } else {
    b.innerHTML = `📡 Offline mode: <b>${qCount}</b> change${qCount === 1 ? '' : 's'} queued — will sync automatically when reconnected.`;
  }
}

function render() {
  if (!S) return;
  applyModeClasses();
  if (tt.web) syncTodoDock();
  applyTheme();
  renderSidebar();
  serverOutdatedBanner();
  const [title, sub] = VIEWS[ui.view];
  $('#viewTitle').textContent = title;
  $('#viewSub').textContent = sub();
  const listy = ['today', 'upcoming', 'all', 'board', 'planner', 'completed', 'recurring', 'tickets', 'team'].includes(ui.view);
  document.body.classList.remove('nav-open');
  $('#quickAddBox').classList.toggle('hidden', !listy);
  const c = $('#content');
  const scroll = c.scrollTop;
  const fn = {
    today: () => funTodayTop() + viewToday(), suggest: viewSuggest, upcoming: viewUpcoming, all: viewAll, completed: viewCompleted, recurring: viewRecurring, board: viewBoard,
    planner: viewPlanner, tickets: viewTickets, profile: viewProfile, dashboard: viewDashboard, timesheet: () => recapPanel() + viewTimesheet(), assigned: viewAssigned, team: viewTeam, users: viewUsers, insights: () => viewInsights() + wrappedPanel(), badges: () => viewBadges() + wardrobePanel(), settings: viewSettings,
  }[ui.view];
  c.innerHTML = fn();
  // the chart is drawn at the width of its panel so labels stay readable; measure once and redraw if needed
  const ch = ui.view === 'dashboard' && c.querySelector('.chart');
  if (ch && Math.abs(ch.clientWidth - (ui.chartW || 560)) > 24) {
    ui.chartW = ch.clientWidth;
    c.innerHTML = fn();
  }
  c.scrollTop = scroll;
  if (ui.view === 'settings') fillVoices();
  if (ui.view === 'users') loadUsers();
  renderDrawer();
}

// ---------------- my profile ----------------
const AVATARS = ['😀', '😎', '🤓', '🧑‍💻', '👩‍💻', '👨‍💻', '🦸', '🧙', '🥷', '🧑‍🚀', '🐱', '🐶', '🦊', '🐼', '🐨', '🦁', '🐯', '🐸', '🦉', '🐙', '🌟', '🚀', '⚡', '🔥', '🌈', '🍀', '☕', '🎧', '🎯', '💎'];
const COLORS = ['#ede9fe', '#dbeafe', '#dcfce7', '#fef3c7', '#fee2e2', '#fce7f3', '#e0f2fe', '#f1f5f9'];
const STATUSES = ['🟢 Available', '🎯 Focusing', '📅 In a meeting', '🏠 Working from home', '🤒 Out sick', '🏖️ On leave'];
function myProfile() {
  if (S.web && S.me) return { ...(S.me.profile || {}), name: S.me.name };
  return { ...(S.settings.profile || {}) };
}
function userAvatar(id) {
  if (S.me && id === S.me.id) return myProfile().avatar || '👤';
  const u = (S.users || []).find((x) => x.id === id);
  return (u && u.profile && u.profile.avatar) || '👤';
}
async function saveProfile(patch) {
  try {
    if (S.web) await tt.updateProfile(patch);
    else await act('setSettings', { profile: patch });
    toast('✅ Profile saved');
    if (S.web && tt.web) S = await tt.getState().catch(() => S);
    render();
  } catch (err) {
    toast('⚠️ ' + err.message);
    render();
  }
}
function viewProfile() {
  const p = myProfile();
  const pf = (key, label, attrs = '', hint = '') => `<label class="fg"><span>${label}${hint ? ` <small>${hint}</small>` : ''}</span><input class="input" data-prof="${key}" value="${esc(p[key] || '')}" ${attrs}/></label>`;
  const status = p.status || '';
  const card = `<div class="panel profile-card">
      <div class="pc-avatar" style="${p.color ? `background:${esc(p.color)}` : ''}">${esc(p.avatar || '👤')}</div>
      <div class="pc-body">
        <div class="pc-name">${esc(p.name || (S.web ? '' : 'Your name'))}</div>
        <div class="muted">${esc([p.title, S.web && S.me.team ? 'Team ' + S.me.team : ''].filter(Boolean).join(' · ') || 'Add a job title below')}</div>
        ${status ? `<div class="chip pc-status">${esc(status)}</div>` : ''}
        ${p.about ? `<p class="pc-about">${esc(p.about)}</p>` : ''}
      </div>
      <div class="pc-stats">
        <div><b>${G.levelFromXp(S.game.xp)}</b><span>level</span></div>
        <div><b>${S.game.streak || 0}🔥</b><span>day streak</span></div>
        <div><b>${(S.game.badges || []).length}</b><span>badges</span></div>
      </div>
    </div>`;
  const pics = `<div class="panel"><h3>🖼️ Picture</h3>
      <div class="emoji-grid">${AVATARS.map((a) => `<button class="${a === p.avatar ? 'on' : ''}" data-act="prof-avatar" data-v="${a}" aria-label="Use ${a}">${a}</button>`).join('')}</div>
      <div class="swatches">${COLORS.map((c) => `<button class="${c === p.color ? 'on' : ''}" style="background:${c}" data-act="prof-color" data-v="${c}" aria-label="Background colour"></button>`).join('')}</div>
    </div>`;
  const about = `<div class="panel"><h3>✏️ About you</h3>
      <div class="form-grid">
        ${pf('name', 'Display name', 'maxlength="80" autocomplete="name"')}
        ${pf('title', 'Job title', 'maxlength="60" placeholder="e.g. Payments engineer"')}
        ${S.web ? pf('phone', 'Phone', 'maxlength="30" inputmode="tel" placeholder="+91 98765 43210"', '(your manager can see it)') : ''}
        <label class="fg"><span>You are <small>(Todo's look and voice)</small></span><select data-set="profile.gender">${[['', 'Prefer not to say'], ['female', 'Female'], ['male', 'Male']].map(([v, l]) => `<option value="${v}" ${v === ((S.settings.profile || {}).gender || '') ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        ${S.web ? `<label class="fg"><span>Show me in the focus room</span><label class="switch"><input type="checkbox" data-set="profile.shareFocus" ${(S.settings.profile || {}).shareFocus !== false ? 'checked' : ''}/><span></span></label></label>` : ''}
        <label class="fg wide"><span>Status</span><input class="input" data-prof="status" value="${esc(status)}" maxlength="60" placeholder="What are you up to?"/></label>
        <label class="fg wide" style="grid-column:1/-1"><span>About me</span><textarea class="input" data-prof="about" rows="3" maxlength="300" placeholder="What you work on, how people can best reach you…">${esc(p.about || '')}</textarea></label>
      </div>
      <div class="status-presets">${STATUSES.map((x) => `<button class="chip-btn ${x === status ? 'on' : ''}" data-act="prof-status" data-v="${esc(x)}">${esc(x)}</button>`).join('')}${status ? '<button class="chip-btn" data-act="prof-status" data-v="">✕ Clear</button>' : ''}</div>
      <div class="muted" style="font-size:12px;margin-top:10px">Changes save as you go.${S.web ? ' Your team sees your name and picture; your manager also sees your title, phone, status and about.' : ''}</div>
    </div>`;
  const account = S.web ? `<div class="panel"><h3>🔐 Account</h3>
      <div class="kv"><span>Email (user name)</span><b>${esc(S.me.username)}</b></div>
      <div class="kv"><span>Role</span><b>${esc(roleLabel())}</b></div>
      <div class="kv"><span>Team</span><b>${esc(S.me.team || '—')}</b></div>
      <div class="muted" style="font-size:12px;margin:4px 0 12px">Your email, role and team are set by an administrator.</div>
      <label class="lbl">Change password</label>
      <div class="row"><input id="pwCur" class="input" type="password" placeholder="Current password" autocomplete="current-password" style="flex:1;min-width:140px"/><input id="pwNew" class="input" type="password" placeholder="New (8+ characters)" autocomplete="new-password" style="flex:1;min-width:140px"/><button class="btn small" data-act="change-pass">Save</button></div>
    </div>` : '';
  return `<div class="profile-page">${card}<div class="grid-2 profile-grid">${about}<div>${pics}${account}</div></div></div>`;
}

function setView(v) {
  ui.view = v;
  ui.selected = null;
  ui.drawer = null;
  $('#content').scrollTop = 0;
  render();
}

function taskRow(t) {
  const now = new Date();
  const overdue = T.isOverdue(t, now);
  const subs = t.subtasks.length;
  const subsDone = t.subtasks.filter((s) => s.done).length;
  const mins = minutesForTask(t.id);
  const blocked = I.isBlocked(t, allTasks());
  const blockers = blocked ? I.blockerSummary(t, allTasks()) : [];
  const meta = [];
  if (t.ticket && t.ticket.number) meta.push(ticketChip(t));
  if (t.ticket && t.ticket.slaDue) meta.push(slaChip(t));
  if (blocked) meta.push(`<span class="chip blocked" title="${esc(blockers.join(', '))}">⏳ ${esc(t.waitingOn ? 'Waiting: ' + t.waitingOn : 'Blocked')}</span>`);
  const kb = kudosBits(t);
  if (kb) meta.push(kb);
  if (S.web) {
    if (t.assigneeId && t.assigneeId !== S.me.id) meta.push(`<span class="chip person">${esc(userAvatar(t.assigneeId))} ${esc(userName(t.assigneeId))}</span>`);
    if (t.ownerId && t.ownerId !== S.me.id) meta.push(`<span class="chip person">📥 from ${esc(userName(t.ownerId))}</span>`);
    const others = new Set(t.subtasks.filter((x) => x.assigneeId && x.assigneeId !== S.me.id).map((x) => x.assigneeId));
    if (others.size) meta.push(`<span class="chip person" title="Subtasks given to others">👥 ${[...others].map(userName).map(esc).join(', ')}</span>`);
  }
  if (t.due) meta.push(`<span class="chip ${overdue ? 'overdue' : ''}">${overdue ? '⚠️' : '📅'} ${esc(T.fmtDue(t.due, now))}</span>`);
  if (t.estimateMinutes) meta.push(`<span class="chip">📐 ~${T.minutesToText(t.estimateMinutes)}</span>`);
  if (t.recur) meta.push(`<span class="chip accent">🔁 ${esc(P.describeRecur(t.recur))}</span>`);
  if (t.status === 'doing') meta.push('<span class="chip accent">▶ In progress</span>');
  if (subs) meta.push(`<span class="chip"><span class="sub-bar"><i style="width:${(subsDone / subs) * 100}%"></i></span> ${subsDone}/${subs}</span>`);
  if (mins) meta.push(`<span class="chip">⏱ ${T.minutesToText(mins)}</span>`);
  if (t.attachments && t.attachments.length) meta.push(`<span class="chip">📎 ${t.attachments.length}</span>`);
  if (t.remindBefore) meta.push(`<span class="chip">🔔 ${t.remindBefore >= 60 ? t.remindBefore / 60 + 'h' : t.remindBefore + 'm'} before</span>`);
  t.tags.forEach((g) => meta.push(`<span class="chip">#${esc(g)}</span>`));
  return `<div class="task p-${t.priority} ${t.status === 'done' ? 'done' : ''} ${ui.selected === t.id ? 'selected' : ''}" data-id="${t.id}" draggable="true">
    <button class="check" data-act="toggle" title="Complete (Space)">✓</button>
    <div class="task-main" data-act="open">
      <div class="task-title">${esc(t.title)}</div>
      ${t.ticket && t.ticket.description ? `<div class="ticket-desc">${esc(t.ticket.description)}</div>` : ''}
      ${meta.length ? `<div class="task-meta">${meta.join('')}</div>` : ''}
    </div>
    <div class="task-actions">
      ${t.status !== 'done' ? '<button class="mini" data-act="focus" title="Start focus timer">▶ Focus</button><button class="mini" data-act="log15" title="Log 15 minutes">+15m</button>' : ''}
      <button class="mini" data-act="delete" title="Delete">🗑</button>
    </div>
  </div>`;
}

function group(title, list, icon = '') {
  if (!list.length) return '';
  return `<div class="group-title">${icon} ${esc(title)} <span class="count">${list.length}</span></div><div class="task-list" data-group="${esc(title)}">${list.map(taskRow).join('')}</div>`;
}

function empty(icon, title, text) {
  return `<div class="empty"><div class="big">${icon}</div><h3>${title}</h3><div>${text}</div></div>`;
}

function viewToday() {
  const now = new Date();
  const open = openTasks().filter(passesFilters);
  const overdue = sortTasks(open.filter((t) => T.isOverdue(t, now) && !T.isDueToday(t, now)));
  const today = sortTasks(open.filter((t) => T.isDueToday(t, now)));
  const doing = sortTasks(open.filter((t) => t.status === 'doing' && !today.includes(t) && !overdue.includes(t)));
  const doneToday = S.tasks.filter((t) => t.status === 'done' && t.completedAt && T.dayKey(t.completedAt) === T.dayKey(now) && passesFilters(t));
  if (!overdue.length && !today.length && !doing.length) {
    return empty(doneToday.length ? '🏖️' : '🌤️', doneToday.length ? 'All done for today!' : 'Nothing due today',
      doneToday.length ? `You finished ${doneToday.length} task${doneToday.length > 1 ? 's' : ''}. Enjoy the rest of your day!` : 'Add a task above, or press <b>N</b>.') + group('Done today', doneToday, '✅');
  }
  const cap = I.dailyCapacity(openTasks(), S.settings.workdayMinutes || 480, now);
  const capColor = cap.pct > 100 ? 'var(--high)' : cap.pct > 80 ? 'var(--medium)' : 'var(--accent)';
  const capBar = cap.taskCount ? `<div class="cap-bar" title="Estimated workload for Today (${cap.explicitCount} with explicit estimates; others estimated at 30m)">
    <span>⚖️ Today's workload: <b>${T.minutesToText(cap.plannedMinutes)}</b> / ${T.minutesToText(cap.capacityMinutes)} (${cap.pct}%)</span>
    <div class="cap-track"><i style="width:${Math.min(100, cap.pct)}%;background:${capColor}"></i></div>
  </div>` : '';
  return `<div class="row" style="justify-content:space-between;align-items:center;margin-top:6px;flex-wrap:wrap">
      ${capBar || '<span></span>'}
      <div class="row">
        ${overdue.length ? `<button class="btn ghost small" data-act="triage">🧹 Morning triage (${overdue.length})</button>` : ''}
        <button class="btn ghost small" data-act="playbooks">📋 Playbooks</button>
        <button class="btn small" data-act="whatnext">🎲 What should I do next?</button>
      </div>
    </div>` +
    group('Overdue', overdue, '⚠️') + group('In progress', doing, '▶') + group('Today', today, '☀️') + group('Done today', doneToday, '✅');
}

function viewUpcoming() {
  const now = new Date();
  const open = openTasks().filter(passesFilters).filter((t) => t.due && T.dayKey(t.due) > T.dayKey(now));
  if (!open.length) return empty('📅', 'Nothing coming up', 'Tasks with future due dates show up here.');
  const days = {};
  sortTasks(open).forEach((t) => {
    const k = T.dayKey(t.due);
    (days[k] = days[k] || []).push(t);
  });
  return Object.keys(days).sort().map((k) => group(T.fmtDue(T.fromDayKey(k).toISOString(), now).replace(/ \d.*$/, '') + ' · ' + T.fromDayKey(k).toLocaleDateString([], { month: 'short', day: 'numeric' }), days[k], '📅')).join('');
}

function viewAll() {
  const now = new Date();
  const open = openTasks().filter(passesFilters);
  if (!open.length) return empty('📋', 'No open tasks', 'Your list is clear. Add something new above!');
  const later = open.filter((t) => t.due && !T.isOverdue(t, now) && !T.isDueToday(t, now));
  return group('Overdue', sortTasks(open.filter((t) => T.isOverdue(t, now) && !T.isDueToday(t, now))), '⚠️') +
    group('Today', sortTasks(open.filter((t) => T.isDueToday(t, now))), '☀️') +
    group('Later', sortTasks(later), '📅') +
    group('No date', sortTasks(open.filter((t) => !t.due)), '🗒️');
}

function viewRecurring() {
  const list = S.tasks.filter((t) => t.recur && t.status !== 'done').filter(passesFilters).sort((a, b) => (a.due || '9').localeCompare(b.due || '9'));
  const help = `<div class="panel" style="margin-bottom:14px"><div class="muted" style="font-size:13px">Click <b>🔁 Repeat</b> in the add bar above, or type it, e.g. <code>Check Payex Integration Error every mon wed fri 10am</code>, <code>Timesheet every weekday 6pm</code>, <code>Backup every month</code>. When you finish one, the next one appears on the next chosen day. To change or stop a repeat, open the task and use <b>Repeat</b>.</div></div>`;
  if (!list.length) return help + empty('🔁', 'No repeating tasks yet', 'Add one with the 🔁 Repeat button above.');
  return help + group('Repeating tasks', list, '🔁');
}

function viewCompleted() {
  const done = S.tasks.filter((t) => t.status === 'done').filter(passesFilters).sort((a, b) => (b.completedAt || '').localeCompare(a.completedAt || ''));
  if (!done.length) return empty('🏁', 'Nothing completed yet', 'Finish a task to see it here, and earn XP!');
  return group('Completed', done.slice(0, 200), '✅');
}

function cardHtml(t, inPlanner) {
  const now = new Date();
  const subs = t.subtasks.length;
  return `<div class="card p-${t.priority}" draggable="true" data-id="${t.id}">
    <div class="task-title" data-act="open">${esc(t.title)}</div>
    <div class="task-meta">
      ${ticketChip(t)}${t.ticket && t.ticket.slaDue ? slaChip(t) : ''}
      ${t.due ? `<span class="chip ${T.isOverdue(t, now) ? 'overdue' : ''}" title="${esc(T.fmtDue(t.due, now))}">${esc(inPlanner ? new Date(t.due).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : T.fmtDue(t.due, now))}</span>` : ''}
      ${t.recur ? '<span class="chip accent">🔁</span>' : ''}
      ${subs ? `<span class="chip">${t.subtasks.filter((s) => s.done).length}/${subs}</span>` : ''}
      ${t.tags.map((g) => `<span class="chip">#${esc(g)}</span>`).join('')}
    </div></div>`;
}

function viewBoard() {
  const cols = [['todo', '📝 To do'], ['doing', '⚡ In progress'], ['done', '✅ Done']];
  const now = Date.now();
  return `<div class="board">${cols.map(([st, label]) => {
    let list = S.tasks.filter((t) => t.status === st).filter(passesFilters);
    if (st === 'done') list = list.filter((t) => now - new Date(t.completedAt || 0) < 7 * 86400000);
    sortTasks(list);
    return `<div class="column" data-drop-status="${st}"><h3>${label}<span class="muted">${list.length}</span></h3>${list.map(cardHtml).join('') || '<div class="muted" style="padding:20px;text-align:center">Drop tasks here</div>'}</div>`;
  }).join('')}</div>`;
}

function viewPlanner() {
  const start = T.startOfWeek(new Date());
  const todayKey = T.dayKey();
  const open = openTasks().filter(passesFilters);
  plannerCalendarLoad(start);
  let html = '<div class="planner">';
  for (let i = 0; i < 7; i++) {
    const d = T.addDays(start, i);
    const k = T.dayKey(d);
    const list = sortTasks(open.filter((t) => t.due && T.dayKey(t.due) === k));
    const estTotal = list.reduce((a, t) => a + (Number(t.estimateMinutes) || 0), 0);
    html += `<div class="day-col ${k === todayKey ? 'today' : ''}" data-drop-day="${k}">
      <h4>${d.toLocaleDateString([], { weekday: 'short' })} <small>${d.getDate()}</small>${estTotal ? `<span class="day-est">~${T.minutesToText(estTotal)}</span>` : ''}</h4>
      ${calBlocks(k)}${list.map((t) => cardHtml(t, true)).join('')}
      <div class="time-slots">
        <div class="slot-drop" data-drop-day="${k}" data-drop-hour="9">🌅 9 AM</div>
        <div class="slot-drop" data-drop-day="${k}" data-drop-hour="14">☀️ 2 PM</div>
        <div class="slot-drop" data-drop-day="${k}" data-drop-hour="17">🌆 5 PM</div>
      </div></div>`;
  }
  html += '</div>';
  const unscheduled = sortTasks(open.filter((t) => !t.due));
  if (unscheduled.length) html += `<div class="group-title">🗒️ Unscheduled: drag onto a day or time block</div><div class="row">${unscheduled.map((t) => `<div style="width:220px">${cardHtml(t)}</div>`).join('')}</div>`;
  return html;
}

// ---------------- people: assigned to me, team, users ----------------
function viewAssigned() {
  const fromOthers = sortTasks(openTasks().filter((t) => t.ownerId !== S.me.id).filter(passesFilters));
  const subs = mySubtasks().filter((x) => x.task.status !== 'done');
  const subHtml = subs.length ? `<div class="group-title">🧩 Subtasks for me <span class="count">${subs.length}</span></div><div class="task-list">${subs.map(({ task, sub }) => `
    <div class="task p-${task.priority} ${sub.done ? 'done' : ''}" data-id="${task.id}">
      <button class="check ${sub.done ? 'on' : ''}" data-act="subtoggle" data-sub="${sub.id}" title="Tick subtask">✓</button>
      <div class="task-main" data-act="open"><div class="task-title">${esc(sub.title)}</div>
        <div class="task-meta"><span class="chip">in “${esc(task.title)}”</span><span class="chip person">📥 from ${esc(userName(task.ownerId))}</span>${task.due ? `<span class="chip">📅 ${esc(T.fmtDue(task.due))}</span>` : ''}</div></div>
    </div>`).join('')}</div>` : '';
  if (!fromOthers.length && !subs.length) return empty('📥', 'Nothing assigned to you', 'When someone gives you a task or a subtask, it shows up here and in Today.');
  return group('Tasks for me', fromOthers, '📥') + subHtml;
}

function viewTeam() {
  if (!S.web) return '';
  ui.teamPerson = ui.teamPerson || '';
  const tasks = allTasks().filter((t) => t.status !== 'done').filter(passesFilters);
  const byPerson = {};
  tasks.forEach((t) => {
    const who = t.assigneeId || t.ownerId;
    if (ui.teamPerson && who !== ui.teamPerson) return;
    (byPerson[who] = byPerson[who] || []).push(t);
  });
  const picker = `<div class="row" style="margin:6px 0 4px"><select id="teamPerson">${userOptions(ui.teamPerson, 'Everyone')}</select>
    <span class="muted" style="font-size:12px">${!has('team') ? 'Only your own work is shown: tasks you gave to others, and tasks you share a subtask on.' : 'You see the work of the people you look after.'} Assign with <b>&gt;name</b> in quick add.</span></div>`;
  const ids = Object.keys(byPerson).sort((a, b) => (a === S.me.id ? -1 : b === S.me.id ? 1 : userName(a).localeCompare(userName(b))));
  // finished by others in the last 7 days: say great job with kudos
  const weekAgo = T.dayKey(T.addDays(new Date(), -7));
  const finished = allTasks().filter((t) => t.status === 'done' && t.completedAt && T.dayKey(t.completedAt) >= weekAgo && (t.assigneeId || t.ownerId) !== S.me.id && (!ui.teamPerson || (t.assigneeId || t.ownerId) === ui.teamPerson))
    .sort((a, b) => b.completedAt.localeCompare(a.completedAt)).slice(0, 30);
  return picker + (ids.map((id) => group(userName(id), sortTasks(byPerson[id]), '👤')).join('') || empty('👥', 'No open team tasks', 'Give someone a task: open a task and choose <b>Assigned to</b>, or type <b>&gt;name</b> in quick add.')) +
    group('Finished this week · give kudos', finished, '👏');
}

// ---------------- manager dashboard ----------------
let dash = null; // last answer from the server
let dashKey = '';
function loadDashboard(force) {
  const key = `${ui.dashDays || 30}|${ui.dashTeam || ''}`;
  if (!force && dash && dashKey === key) return;
  dashKey = key;
  tt.dashboard(ui.dashDays || 30, ui.dashTeam || '')
    .then((d) => { dash = d; if (ui.view === 'dashboard') render(); })
    .catch((e) => toast('⚠️ ' + e.message));
}
const ago = (iso) => {
  if (!iso) return '—';
  const days = Math.floor((new Date(T.dayKey()) - new Date(T.dayKey(iso))) / 86400000);
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : days + 'd ago';
};
const hrs = (m) => (m >= 60 ? (m / 60).toFixed(m >= 600 ? 0 : 1) + 'h' : m + 'm');
const shortDay = (k) => T.fromDayKey(k).toLocaleDateString([], { day: 'numeric', month: 'short' });

function viewDashboard() {
  if (!has('team')) return empty('🔒', 'Managers only', 'Dashboards show the work of the people a manager looks after.');
  loadDashboard();
  ui.dashTab = ui.dashTab || 'overview';
  const d = dash;
  const seg = (k, v, label) => `<button class="${String(ui[k] || (k === 'dashDays' ? 30 : 'overview')) === String(v) ? 'on' : ''}" data-dash="${k}" data-v="${v}">${label}</button>`;
  const teams = d ? d.teamsAvailable.filter(Boolean) : [];
  const bar = `<div class="dash-filters">
      <div class="segmented">${seg('dashTab', 'overview', 'Overview')}${seg('dashTab', 'people', 'People')}${seg('dashTab', 'teams', 'Teams')}${seg('dashTab', 'tasks', 'Tasks')}${seg('dashTab', 'standups', 'Stand-ups')}${seg('dashTab', 'mood', 'Mood')}${seg('dashTab', 'challenges', 'Challenges')}</div>
      <div class="segmented">${seg('dashDays', 7, '7 days')}${seg('dashDays', 30, '30 days')}${seg('dashDays', 90, '90 days')}</div>
      ${teams.length > 1 ? `<select id="dashTeam"><option value="">All teams</option>${teams.map((t) => `<option ${ui.dashTeam === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>` : ''}
      <button class="mini" data-dash="refresh" title="Refresh">↻</button>
    </div>`;
  if (ui.dashTab === 'standups') return bar + dashStandups();
  if (ui.dashTab === 'mood') return bar + dashMood();
  if (ui.dashTab === 'challenges') return bar + dashChallenges();
  if (!d) return bar + '<div class="muted" style="padding:30px">Loading…</div>';
  const body = { overview: dashOverview, people: dashPeople, teams: dashTeams, tasks: dashTasks }[ui.dashTab](d);
  return bar + body;
}

function dashOverview(d) {
  const t = d.totals;
  const tile = (label, value, sub = '', warn = false) => `<div class="kpi ${warn ? 'warn' : ''}"><div class="kpi-label">${label}</div><div class="kpi-value">${value}</div><div class="kpi-sub">${sub}</div></div>`;
  const tiles = `<div class="kpis">
    ${tile('Open tasks', t.open, `${t.people} ${t.people === 1 ? 'person' : 'people'}`)}
    ${tile(t.overdue ? '⚠️ Overdue' : 'Overdue', t.overdue, t.overdue ? 'need attention' : 'all on track ✓', t.overdue > 0)}
    ${tile('Finished', t.done, `last ${d.days} days`)}
    ${tile('Time logged', hrs(t.minutes), `last ${d.days} days`)}
    ${tile('On time', t.onTime == null ? '–' : t.onTime + '%', 'of finished tasks with a due date')}
  </div>`;
  // tasks finished per day: one series, bars from a zero baseline
  const max = Math.max(1, ...d.byDay.map((x) => x.done));
  // drawn at roughly its real size so the text stays sharp and readable on phones too
  const W = Math.max(280, Math.round(ui.chartW || 560)), H = 170, padL = 26, padB = 20, n = d.byDay.length;
  const bw = (W - padL) / n;
  const yTicks = [0, Math.ceil(max / 2), max].filter((v, i, a) => a.indexOf(v) === i);
  const y = (v) => H - padB - (v / max) * (H - padB - 8);
  const labelEvery = Math.max(1, Math.ceil(n / Math.max(2, Math.floor((W - padL) / 64)))); // about one label per 64px
  const showLabel = (i) => i % labelEvery === 0 && (i === n - 1 || n - 1 - i >= labelEvery / 2 || i === 0) || (i === n - 1 && (n - 1) % labelEvery >= labelEvery / 2);
  const bars = d.byDay.map((x, i) => {
    const h = H - padB - y(x.done);
    const bx = padL + i * bw + Math.max(1, bw * 0.15);
    const w = Math.max(2, bw * 0.7);
    return `<g class="bar-hit" data-tip="${esc(shortDay(x.day))}: ${x.done} finished"><rect x="${padL + i * bw}" y="0" width="${bw}" height="${H - padB}" fill="transparent"/>
      ${x.done ? `<path d="M${bx},${H - padB} v${-(h - 4)} q0,-4 4,-4 h${w - 8} q4,0 4,4 v${h - 4} z" class="bar"/>` : ''}</g>
      ${showLabel(i) ? `<text x="${i === n - 1 ? W - 1 : i === 0 ? padL : padL + i * bw + bw / 2}" y="${H - 5}" class="ax" text-anchor="${i === n - 1 ? 'end' : i === 0 ? 'start' : 'middle'}">${esc(shortDay(x.day))}</text>` : ''}`;
  }).join('');
  const grid = yTicks.map((v) => `<line x1="${padL}" x2="${W}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${padL - 6}" y="${y(v) + 4}" class="ax" text-anchor="end">${v}</text>`).join('');
  const chart = `<div class="panel"><h3>✅ Tasks finished per day</h3>
    <svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Tasks finished per day, last ${d.days} days">${grid}${bars}</svg>
    <details class="as-table"><summary>Show as a table</summary><table class="ts-table"><thead><tr><th>Day</th><th>Finished</th></tr></thead><tbody>${d.byDay.slice().reverse().map((x) => `<tr><td>${esc(shortDay(x.day))}</td><td>${x.done}</td></tr>`).join('')}</tbody></table></details></div>`;
  // workload: open tasks per person, overdue named in text
  const people = d.people.slice().sort((a, b) => b.open - a.open).slice(0, 12);
  const pmax = Math.max(1, ...people.map((p) => p.open));
  const load = `<div class="panel"><h3>📦 Open work by person</h3>${people.length ? people.map((p) => `
      <div class="hbar" data-dash="person" data-v="${p.id}" title="Show ${esc(p.name)}'s tasks">
        <span class="hbar-name">${esc(p.name)}</span>
        <span class="hbar-track"><span class="hbar-fill" style="width:${(p.open / pmax) * 100}%"></span></span>
        <span class="hbar-val">${p.open}${p.overdue ? ` <span class="od">⚠️ ${p.overdue} overdue</span>` : ''}</span>
      </div>`).join('') : '<div class="muted">No one to show yet.</div>'}</div>`;
  return tiles + `<div class="dash-grid">${chart}${load}</div>`;
}

function sortRows(rows, key, dir) {
  return rows.slice().sort((a, b) => {
    const x = a[key], y = b[key];
    const c = typeof x === 'number' || typeof y === 'number' ? (x ?? -1) - (y ?? -1) : String(x || '').localeCompare(String(y || ''));
    return dir === 'asc' ? c : -c;
  });
}
function th(table, key, label) {
  const s = ui['sort_' + table] || {};
  return `<th class="sortable" data-sort="${table}" data-key="${key}">${label}${s.key === key ? (s.dir === 'asc' ? ' ▲' : ' ▼') : ''}</th>`;
}

function dashPeople(d) {
  const s = ui.sort_people || { key: 'overdue', dir: 'desc' };
  const rows = sortRows(d.people, s.key, s.dir);
  if (!rows.length) return empty('👥', 'No people yet', 'Ask the administrator to add people to your team.');
  return `<div class="panel"><div class="table-wrap"><table class="ts-table dash-table"><thead><tr>
      ${th('people', 'name', 'Person')}${th('people', 'team', 'Team')}${th('people', 'open', 'Open')}${th('people', 'inProgress', 'In progress')}${th('people', 'overdue', 'Overdue')}${th('people', 'dueToday', 'Due today')}${th('people', 'openSubtasks', 'Open subtasks')}${th('people', 'done', `Finished (${d.days}d)`)}${th('people', 'onTime', 'On time')}${th('people', 'minutes', 'Time logged')}${th('people', 'timesheetDays', 'Timesheet days')}${th('people', 'lastActive', 'Last active')}
    </tr></thead><tbody>${rows.map((p) => `<tr class="clickable" data-dash="person" data-v="${p.id}">
      <td><b>${esc(p.name)}</b>${p.role !== 'member' ? ` <span class="chip">${esc(p.roleName || p.role)}</span>` : ''}</td><td>${esc(p.team || '—')}</td>
      <td>${p.open}</td><td>${p.inProgress}</td><td>${p.overdue ? `<span class="od">⚠️ ${p.overdue}</span>` : '0'}</td><td>${p.dueToday}</td><td>${p.openSubtasks}</td>
      <td>${p.done}</td><td>${p.onTime == null ? '–' : p.onTime + '%'}</td><td>${hrs(p.minutes)}</td>
      <td>${p.timesheetDays}/${d.workdays}${p.timesheetDays < d.workdays ? '' : ' ✓'}</td>
      <td title="${p.lastActive ? esc(new Date(p.lastActive).toLocaleString()) : ''}">${ago(p.lastActive)}</td></tr>`).join('')}</tbody></table></div>
    <div class="muted" style="font-size:12px;margin-top:8px">Click a person to see their open tasks. Timesheet = working days (Mon–Fri) they marked their timesheet as updated.</div></div>`;
}

function dashTeams(d) {
  const s = ui.sort_teams || { key: 'open', dir: 'desc' };
  const rows = sortRows(d.teams, s.key, s.dir);
  const max = Math.max(1, ...rows.map((r) => r.done));
  return `<div class="panel"><div class="table-wrap"><table class="ts-table dash-table"><thead><tr>
      ${th('teams', 'team', 'Team')}${th('teams', 'people', 'People')}${th('teams', 'open', 'Open')}${th('teams', 'overdue', 'Overdue')}${th('teams', 'done', `Finished (${d.days}d)`)}${th('teams', 'minutes', 'Time logged')}
    </tr></thead><tbody>${rows.map((r) => `<tr class="${r.team !== 'No team' ? 'clickable' : ''}" ${r.team !== 'No team' && d.teamsAvailable.length > 1 ? `data-dash="team" data-v="${esc(r.team)}"` : ''}>
      <td><b>${esc(r.team)}</b></td><td>${r.people}</td><td>${r.open}</td><td>${r.overdue ? `<span class="od">⚠️ ${r.overdue}</span>` : '0'}</td>
      <td><span class="cell-bar"><span style="width:${(r.done / max) * 100}%"></span></span> ${r.done}</td><td>${hrs(r.minutes)}</td></tr>`).join('')}</tbody></table></div>
    <div class="muted" style="font-size:12px;margin-top:8px">The administrator sets each person's team in Users &amp; roles.</div></div>`;
}

function dashTasks(d) {
  const s = ui.sort_tasks || { key: 'due', dir: 'asc' };
  let rows = d.tasks;
  if (ui.dashPerson) rows = rows.filter((t) => t.personId === ui.dashPerson);
  if (ui.dashStatus === 'overdue') rows = rows.filter((t) => t.overdue);
  else if (ui.dashStatus) rows = rows.filter((t) => t.status === ui.dashStatus);
  rows = sortRows(rows.map((t) => ({ ...t, due: t.due || '9999' })), s.key, s.dir);
  const people = [...new Map(d.tasks.map((t) => [t.personId, t.person])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const STATUS = { todo: 'To do', doing: '▶ In progress' };
  return `<div class="row" style="margin-bottom:10px">
      <select id="dashPerson"><option value="">Everyone</option>${people.map(([id, nm]) => `<option value="${id}" ${ui.dashPerson === id ? 'selected' : ''}>${esc(nm)}</option>`).join('')}</select>
      <select id="dashStatus"><option value="">Any status</option><option value="overdue" ${ui.dashStatus === 'overdue' ? 'selected' : ''}>⚠️ Overdue</option><option value="todo" ${ui.dashStatus === 'todo' ? 'selected' : ''}>To do</option><option value="doing" ${ui.dashStatus === 'doing' ? 'selected' : ''}>In progress</option></select>
      <span class="muted" style="font-size:13px">${rows.length} open ${rows.length === 1 ? 'task' : 'tasks'}</span></div>
    <div class="panel">${rows.length ? `<div class="table-wrap"><table class="ts-table dash-table"><thead><tr>
      ${th('tasks', 'title', 'Task')}${th('tasks', 'person', 'Person')}${th('tasks', 'team', 'Team')}${th('tasks', 'status', 'Status')}${th('tasks', 'priority', 'Priority')}${th('tasks', 'due', 'Due')}${th('tasks', 'ageDays', 'Age')}${th('tasks', 'minutes', 'Time')}<th>Steps</th>
    </tr></thead><tbody>${rows.map((t) => `<tr class="clickable" data-id="${t.id}" data-act="open">
      <td><b>${esc(t.title)}</b>${t.ticket ? ` <span class="chip ticket">🎫 ${esc(t.ticket)}</span>` : ''}${t.recur ? ' 🔁' : ''}</td>
      <td>${esc(t.person)}</td><td>${esc(t.team || '—')}</td><td>${STATUS[t.status] || esc(t.status)}</td><td><span class="chip ${t.priority}">${PRI_ICON[t.priority]} ${t.priority}</span></td>
      <td>${t.due === '9999' ? '—' : t.overdue ? `<span class="od">⚠️ ${esc(T.fmtDue(t.due))}</span>` : esc(T.fmtDue(t.due))}</td>
      <td>${t.ageDays}d</td><td>${t.minutes ? hrs(t.minutes) : '—'}</td><td>${t.subtasks[1] ? t.subtasks[0] + '/' + t.subtasks[1] : '—'}</td></tr>`).join('')}</tbody></table></div>` : '<div class="muted">Nothing matches.</div>'}</div>`;
}

// ---------------- Windows app: sign in to a team server ----------------
function teamStatusRow() {
  const st = (S.teamConn || {}).status;
  const label = st === 'offline' ? '🟠 Offline: showing the last copy, changes need a connection' : '🟢 Connected: live updates and reminders from the team server';
  return `<div class="field"><label>Connection<small>${label}</small></label></div>`;
}

function teamSignInPanel() {
  const tc = S.teamConn || {};
  if (ui.teamStep === 'newpass') {
    return `<div class="panel"><h3>👥 Team server</h3>
      <div class="muted" style="font-size:13px;margin-bottom:8px">Welcome! Please choose your own password before you continue.</div>
      <div class="row"><input id="tmNew1" class="input" type="password" placeholder="New password (8+ characters)" autocomplete="new-password" style="flex:1"/>
        <input id="tmNew2" class="input" type="password" placeholder="Repeat it" autocomplete="new-password" style="flex:1"/>
        <button class="btn small" data-act="team-newpass">Save</button></div></div>`;
  }
  return `<div class="panel"><h3>👥 Team server</h3>
    <div class="muted" style="font-size:13px;margin-bottom:8px">Sign in to your team's Task Tracker server to share tasks, assign work, and get team reminders here and from ${esc(S.settings.companion.name)}. The tasks saved on this PC stay here and come back if you disconnect.</div>
    <div class="row"><input id="tmUrl" class="input" placeholder="Server address, e.g. https://tasks.example.com" value="${esc(tc.url || '')}" style="flex:1;min-width:220px"/></div>
    <div class="row" style="margin-top:8px"><input id="tmUser" class="input" placeholder="User name (your email)" autocomplete="username" value="${esc(tc.username || '')}" style="flex:1"/>
      <input id="tmPass" class="input" type="password" placeholder="Password" autocomplete="current-password" style="flex:1"/>
      <button class="btn small" data-act="team-connect">Sign in</button></div>
  </div>`;
}

let adminUsers = null;
let adminRoles = null;
async function loadUsers() {
  if (!has('users')) return;
  try {
    [adminUsers, adminRoles] = await Promise.all([tt.admin.users(), tt.admin.roles()]);
    const box = $('#usersTable');
    if (box) box.innerHTML = usersTable();
    const rb = $('#rolesTable');
    if (rb) rb.innerHTML = rolesTable();
    const sel = $('#nuRole');
    if (sel) { const v = sel.value; sel.innerHTML = roleOptions(v || 'member'); }
  } catch (e) {
    toast('⚠️ ' + e.message);
  }
}
const roleOptions = (sel) => (adminRoles || [{ id: 'member', name: 'Member' }, { id: 'manager', name: 'Manager' }, { id: 'admin', name: 'Administrator' }])
  .map((r) => `<option value="${esc(r.id)}" ${r.id === sel ? 'selected' : ''}>${esc(r.name)}</option>`).join('');

function usersTable() {
  if (!adminUsers) return '<div class="muted">Loading…</div>';
  return `<div class="table-wrap"><table class="ts-table users-table"><thead><tr><th>Name</th><th>Team</th><th>User name</th><th>Role</th><th>Active</th><th></th></tr></thead><tbody>${adminUsers.map((u) => {
    const me = u.id === S.me.id;
    return `<tr data-uid="${u.id}">
      <td data-label="Name"><input class="input" data-ufield="name" value="${esc(u.name)}"/></td>
      <td data-label="Team"><input class="input" data-ufield="team" list="teamNames" value="${esc(u.team || '')}" placeholder="e.g. Payments"/></td>
      <td data-label="User name" class="uname">${esc(u.username)}${me ? ' <span class="chip">you</span>' : ''}${u.mustChange ? ' <span class="chip" title="Has not set their own password yet">new</span>' : ''}</td>
      <td data-label="Role"><select data-ufield="role" ${me ? 'disabled title="Another administrator can change your role"' : ''}>${roleOptions(u.role)}</select></td>
      <td data-label="Active">${me ? 'Yes' : `<label class="switch"><input type="checkbox" data-ufield="active" ${u.active ? 'checked' : ''}/><span></span></label>`}</td>
      <td class="row-actions">${me ? '' : '<button class="mini" data-act="user-reset" title="Give a new temporary password" aria-label="Reset password">🔑<span class="lbl"> Reset</span></button><button class="mini danger" data-act="user-delete" title="Delete this user" aria-label="Delete user">🗑<span class="lbl"> Delete</span></button>'}</td>
    </tr>`;
  }).join('')}</tbody></table></div><datalist id="teamNames">${[...new Set(adminUsers.map((u) => u.team).filter(Boolean))].map((t) => `<option value="${esc(t)}">`).join('')}</datalist>`;
}

function rolesTable() {
  if (!adminRoles) return '<div class="muted">Loading…</div>';
  const count = (id) => (adminUsers || []).filter((u) => u.role === id).length;
  const perms = Object.keys(PERM_INFO);
  return `<div class="table-wrap"><table class="ts-table users-table roles-table"><thead><tr><th>Role</th>${perms.map((p) => `<th title="${esc(PERM_INFO[p][1])}">${esc(PERM_INFO[p][0])}</th>`).join('')}<th>People</th><th></th></tr></thead><tbody>${adminRoles.map((r) => `
    <tr data-rid="${esc(r.id)}">
      <td class="rname">${r.builtin ? `<b>${esc(r.name)}</b> <span class="chip">built-in</span>` : `<input class="input" data-rfield="name" value="${esc(r.name)}"/>`}</td>
      ${perms.map((p) => `<td data-label="${esc(PERM_INFO[p][0])}"><label class="switch"><input type="checkbox" data-rperm="${p}" ${r.perms.includes(p) ? 'checked' : ''} ${r.id === 'admin' ? 'disabled' : ''}/><span></span></label></td>`).join('')}
      <td data-label="People">${count(r.id)}</td>
      <td class="row-actions">${r.builtin ? '' : '<button class="mini danger" data-act="role-delete">🗑 Delete</button>'}</td>
    </tr>`).join('')}</tbody></table></div>`;
}

function viewUsers() {
  if (!has('users')) return empty('🔒', 'Administrators only', 'Only an administrator can manage users and roles.');
  return `<div class="panel"><h3>➕ Add a user</h3>
      <div class="form-grid">
        <label class="fg wide"><span>Email (their user name)</span><input id="nuEmail" class="input" type="email" placeholder="name@company.com" autocomplete="off"/></label>
        <label class="fg"><span>Full name</span><input id="nuName" class="input" placeholder="e.g. Ravi Kumar"/></label>
        <label class="fg"><span>Team</span><input id="nuTeam" class="input" list="teamNames" placeholder="e.g. Payments"/></label>
        <label class="fg"><span>Role</span><select id="nuRole">${roleOptions('member')}</select></label>
        <label class="fg"><span>Gender <small>(Todo's look)</small></span><select id="nuGender"><option value="">Not set</option><option value="female">Female</option><option value="male">Male</option></select></label>
        <label class="fg wide"><span>Temporary password <small>(8+ characters)</small></span><div class="row" style="flex-wrap:nowrap"><input id="nuPass" class="input" placeholder="Type one or generate" style="flex:1;min-width:0"/><button class="btn ghost small" data-act="user-genpass">🎲 Generate</button></div></label>
      </div>
      <div class="row" style="margin-top:12px;justify-content:space-between">
        <div class="muted" style="font-size:12px;flex:1;min-width:200px">Give them the address of this site, their email and the temporary password. They choose their own password when they first sign in.</div>
        <button class="btn" data-act="user-add">➕ Add user</button></div>
    </div>
    <div class="panel"><h3>👥 Users</h3><div id="usersTable">${usersTable()}</div>
    </div>
    <div class="panel"><h3>🎭 Roles</h3><div id="rolesTable">${rolesTable()}</div>
      <div class="row" style="margin-top:10px"><input id="nrName" class="input" placeholder="New role, e.g. Team lead" style="flex:1;min-width:160px"/>
        ${Object.keys(PERM_INFO).map((p) => `<label class="perm-check" title="${esc(PERM_INFO[p][1])}"><input type="checkbox" data-nrperm="${p}"/> ${esc(PERM_INFO[p][0])}</label>`).join('')}
        <button class="btn small" data-act="role-add">Add role</button></div>
      <div class="muted" style="font-size:12px;margin-top:8px"><b>Member</b>: sees only their own work (their tasks, tasks given to them, tasks they give to others), never other people's details. <b>Manager</b>: also sees, edits and gets dashboards for the people in their <b>team</b> (or everyone if the manager has no team). <b>Administrator</b>: everything, plus users and roles.</div>
    </div>`;
}
function genPassword() {
  const a = new Uint8Array(9);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => 'abcdefghjkmnpqrstuvwxyzACDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 55]).join('');
}

// ---------------- client tickets ----------------
function viewTickets() {
  const systems = S.settings.tickets.systems;
  const withTicket = S.tasks.filter((t) => t.ticket).filter(passesFilters);
  // tickets with the nearest resolve-by (SLA) time come first
  const slaAt = (t) => (t.ticket && t.ticket.slaDue ? new Date(t.ticket.slaDue).getTime() : Infinity);
  const open = sortTasks(withTicket.filter((t) => t.status !== 'done')).sort((a, b) => slaAt(a) - slaAt(b));
  const closed = withTicket.filter((t) => t.status === 'done').sort((a, b) => (b.completedAt || '').localeCompare(a.completedAt || '')).slice(0, 30);
  const groups = {};
  open.forEach((t) => {
    const k = t.ticket.system || 'No system';
    (groups[k] = groups[k] || []).push(t);
  });
  const form = `<div class="panel ticket-form"><h3>🎫 New ticket task</h3>
    <div class="row">
      <input id="tkNumber" class="input" placeholder="Ticket number, e.g. INC0012345" style="width:210px" />
      ${systems.length ? `<select id="tkSystem"><option value="">System…</option>${systems.map((x) => `<option>${esc(x.name)}</option>`).join('')}</select>` : '<input id="tkSystem" class="input" placeholder="Client / system" style="width:150px" />'}
      <input id="tkTitle" class="input" placeholder="Short title" style="flex:1;min-width:200px" />
    </div>
    <textarea id="tkDesc" class="input" placeholder="Ticket description (what the client reported, steps, notes…)" style="width:100%;margin-top:8px;min-height:70px"></textarea>
    <div class="row" style="margin-top:8px">
      <select id="tkPriority"><option value="high">🔴 High</option><option value="medium" selected>🟡 Medium</option><option value="low">🟢 Low</option></select>
      <input id="tkDue" class="input" type="datetime-local" />
      <input id="tkUrl" class="input" placeholder="Ticket link (optional)" style="flex:1;min-width:180px" />
      <button class="btn" data-act="ticket-add">Add ticket</button>
    </div>
    ${systems.length ? '' : '<div class="muted" style="font-size:12px;margin-top:6px">Tip: add your clients\' ticketing systems in <a href="#" data-act="goto-settings">Settings</a> so ticket numbers open with one click.</div>'}
  </div>`;
  const list = Object.keys(groups).sort().map((k) => group(k, groups[k], '🏢')).join('') ||
    empty('🎫', 'No open client tickets', 'Add one above, or type a ticket number in quick add, e.g. <b>INC0012345 Fix login @acme</b>.');
  return form + list + group('Recently closed', closed, '✅');
}

// ---------------- timesheet ----------------
function timesheetSummary(dayKeys, title) {
  const byTask = {};
  S.timeLog.filter((e) => dayKeys.includes(e.date)).forEach((e) => {
    const k = taskTitle(e.taskId);
    byTask[k] = (byTask[k] || 0) + e.minutes;
  });
  const total = Object.values(byTask).reduce((a, b) => a + b, 0);
  const lines = Object.entries(byTask).sort((a, b) => b[1] - a[1]).map(([k, m]) => `- ${k}: ${T.minutesToText(m)}`);
  return `${title}\n${lines.join('\n') || '- (no time logged)'}\nTotal: ${T.minutesToText(total)}`;
}

function viewTimesheet() {
  const now = new Date();
  const today = T.dayKey(now);
  const cfg = S.settings.timesheet;
  const doneToday = S.timesheet.daily[today];
  const mins = minutesOn(today);
  const wk = T.weekKey(now);
  const weekDone = S.timesheet.weekly[wk];
  const ws = T.addDays(T.startOfWeek(now), ui.tsWeek * 7);
  const weekDays = [...Array(7)].map((_, i) => T.dayKey(T.addDays(ws, i)));
  const weekMins = weekDays.reduce((a, k) => a + minutesOn(k), 0);
  const scheduledToday = cfg.dailyDays.includes(now.getDay());

  // last 14 days dots
  let dots = '';
  for (let i = 13; i >= 0; i--) {
    const d = T.addDays(now, -i);
    const k = T.dayKey(d);
    const sched = cfg.dailyDays.includes(d.getDay());
    const ok = !!S.timesheet.daily[k];
    const before = S.meta && S.meta.created && k < T.dayKey(S.meta.created);
    const cls = ok ? 'ok' : !sched || before ? 'off' : k < today ? 'miss' : '';
    dots += `<div class="day-dot" title="${d.toDateString()}"><i class="${cls}">${ok ? '✓' : cls === 'miss' ? '!' : ''}</i>${T.DAY_NAMES[d.getDay()].slice(0, 2)}</div>`;
  }

  const entries = S.timeLog.filter((e) => e.date === today).sort((a, b) => b.at.localeCompare(a.at));
  const taskOptions = S.tasks.filter((t) => t.status !== 'done' || (t.completedAt && now - new Date(t.completedAt) < 14 * 86400000))
    .map((t) => `<option value="${t.id}">${esc(P.ticketLabel(t))}</option>`).join('');

  // week grid
  const rows = {};
  S.timeLog.filter((e) => weekDays.includes(e.date)).forEach((e) => {
    const k = e.taskId || '_';
    rows[k] = rows[k] || Array(7).fill(0);
    rows[k][weekDays.indexOf(e.date)] += e.minutes;
  });
  const colTotals = weekDays.map((k) => minutesOn(k));
  const grid = `<table><thead><tr><th>Task</th>${weekDays.map((k) => `<th class="num">${T.fromDayKey(k).toLocaleDateString([], { weekday: 'short' })} ${T.fromDayKey(k).getDate()}</th>`).join('')}<th class="num">Total</th></tr></thead><tbody>
    ${Object.entries(rows).map(([id, arr]) => `<tr><td>${esc(taskTitle(id === '_' ? null : id))}</td>${arr.map((m) => `<td class="num">${m ? T.minutesToText(m) : '<span class="muted">–</span>'}</td>`).join('')}<td class="num"><b>${T.minutesToText(arr.reduce((a, b) => a + b, 0))}</b></td></tr>`).join('') || `<tr><td colspan="9" class="muted" style="text-align:center;padding:20px">No time logged this week yet. Use the focus timer or add an entry.</td></tr>`}
    <tr class="total"><td>Total</td>${colTotals.map((m) => `<td class="num">${m ? T.minutesToText(m) : '–'}</td>`).join('')}<td class="num">${T.minutesToText(weekMins)}</td></tr></tbody></table>`;

  const status = doneToday
    ? `<div class="ts-icon ok">✅</div><div style="flex:1"><div class="stat">Timesheet updated</div><div class="muted">Today at ${T.fmtTime(doneToday)} · ${T.minutesToText(mins)} logged · 🕒 ${S.game.timesheetStreak || 0}-day on-time streak</div></div>
       <button class="btn ghost small" data-act="ts-unmark">Undo</button>`
    : `<div class="ts-icon ${scheduledToday && now >= T.atTime(cfg.dailyTime) ? 'warn' : ''}">🕒</div><div style="flex:1"><div class="stat">${scheduledToday ? "Today's timesheet isn't updated yet" : 'No timesheet due today'}</div><div class="muted">${T.minutesToText(mins)} logged today${cfg.dailyEnabled && scheduledToday ? ` · reminder at ${cfg.dailyTime}, then every ${cfg.repeatMinutes} min until done` : ''}</div></div>
       <button class="btn" data-act="ts-mark">✅ Mark as updated</button>`;

  return `<div class="panel"><div class="ts-hero">${status}</div>
      <div class="row" style="margin-top:14px">
        <button class="btn ghost small" data-act="ts-copy-day">📋 Copy today's summary</button>
        <button class="btn ghost small" data-act="ts-copy-week">📋 Copy week summary</button>
        ${cfg.url ? '<button class="btn ghost small" data-act="ts-open">🔗 Open timesheet site</button>' : '<button class="btn ghost small" data-act="goto-settings">🔗 Add your timesheet site link</button>'}
        <button class="btn ghost small" data-act="ts-snooze">⏰ Snooze reminders 1h</button>
      </div></div>

    <div class="grid-2" style="margin-top:16px">
      <div class="panel"><h3>🗓️ Weekly timesheet</h3>
        <div class="row"><div style="flex:1"><div class="stat" style="font-size:22px">${weekDone ? '✅ Submitted' : 'Not submitted'}</div>
        <div class="muted">${T.minutesToText(ui.tsWeek === 0 ? weekMins : weekDays.reduce((a, k) => a + minutesOn(k), 0))} this week · reminder ${cfg.weeklyEnabled ? T.DAY_NAMES[cfg.weeklyDay % 7] + ' ' + cfg.weeklyTime : 'off'}</div></div>
        ${weekDone ? '<button class="btn ghost small" data-act="ts-unmark-week">Undo</button>' : '<button class="btn small" data-act="ts-mark-week">✅ Mark submitted</button>'}</div>
      </div>
      <div class="panel"><h3>📆 Last 14 days</h3><div class="day-dots">${dots}</div>
        <div class="muted" style="font-size:12px;margin-top:8px">✓ updated · ! missed · dashed = no timesheet that day</div></div>
    </div>

    <div class="panel" style="margin-top:16px"><h3>➕ Log time</h3>
      <div class="row">
        <select id="tsTask" style="flex:2;min-width:200px"><option value="">General / other</option>${taskOptions}</select>
        <input id="tsDur" class="input" placeholder="e.g. 1h 30m" style="width:120px" />
        <input id="tsDate" class="input" type="date" value="${today}" style="width:160px" />
        <input id="tsNote" class="input" placeholder="Note (optional)" style="flex:2;min-width:160px" />
        <button class="btn" data-act="ts-add">Add</button>
      </div>
      ${entries.length ? `<table style="margin-top:12px"><thead><tr><th>Today's entries</th><th>Source</th><th class="num">Time</th><th></th></tr></thead><tbody>
        ${entries.map((e) => `<tr><td>${esc(taskTitle(e.taskId))}${e.note ? ` <span class="muted">· ${esc(e.note)}</span>` : ''}</td><td>${e.source === 'focus' ? '⏱ Focus' : '✍️ Manual'}</td><td class="num">${T.minutesToText(e.minutes)}</td><td class="num"><button class="x" data-act="ts-del" data-entry="${e.id}">✕</button></td></tr>`).join('')}
        <tr class="total"><td>Total</td><td></td><td class="num">${T.minutesToText(mins)}</td><td></td></tr></tbody></table>` : '<div class="muted" style="margin-top:10px">No entries today yet.</div>'}
    </div>

    <div class="panel" style="margin-top:16px">
      <div class="row" style="justify-content:space-between"><h3 style="margin:0">📊 Week of ${ws.toLocaleDateString([], { month: 'short', day: 'numeric' })}</h3>
      <div class="row"><button class="mini" data-act="ts-prev">◀ Prev</button>${ui.tsWeek ? '<button class="mini" data-act="ts-this">This week</button>' : ''}<button class="mini" data-act="ts-next">Next ▶</button></div></div>
      <div style="margin-top:10px;overflow:auto">${grid}</div>
    </div>`;
}

// ---------------- insights ----------------
function viewInsights() {
  const now = new Date();
  const dbd = S.game.doneByDay;
  // heatmap: 20 weeks
  const start = T.addDays(T.startOfWeek(now), -19 * 7);
  const max = Math.max(1, ...Object.values(dbd));
  let cells = '';
  for (let i = 0; i < 140; i++) {
    const d = T.addDays(start, i);
    const v = d > now ? -1 : dbd[T.dayKey(d)] || 0;
    const a = v <= 0 ? 0 : 0.25 + 0.75 * (v / max);
    cells += `<i title="${d.toDateString()}: ${Math.max(0, v)} done" style="${v > 0 ? `background:var(--accent);opacity:${a.toFixed(2)}` : v < 0 ? 'opacity:.3' : ''}"></i>`;
  }
  // per week, last 8
  const weeks = [];
  for (let w = 7; w >= 0; w--) {
    const ws = T.addDays(T.startOfWeek(now), -w * 7);
    let n = 0;
    for (let i = 0; i < 7; i++) n += dbd[T.dayKey(T.addDays(ws, i))] || 0;
    weeks.push({ label: ws.toLocaleDateString([], { month: 'short', day: 'numeric' }), n });
  }
  const wmax = Math.max(1, ...weeks.map((w) => w.n));
  // time by tag
  const byTag = {};
  S.timeLog.forEach((e) => {
    const t = allTasks().find((x) => x.id === e.taskId);
    const tags = t && t.tags.length ? t.tags : ['untagged'];
    tags.forEach((g) => (byTag[g] = (byTag[g] || 0) + e.minutes));
  });
  const tagMax = Math.max(1, ...Object.values(byTag));
  // productive hours
  const hours = Array(24).fill(0);
  S.tasks.filter((t) => t.completedAt).forEach((t) => hours[new Date(t.completedAt).getHours()]++);
  const hmax = Math.max(1, ...hours);
  const bestHour = hours.indexOf(Math.max(...hours));
  // recap
  const ws = T.startOfWeek(now);
  let weekDone = 0;
  let weekMins = 0;
  for (let i = 0; i < 7; i++) {
    const k = T.dayKey(T.addDays(ws, i));
    weekDone += dbd[k] || 0;
    weekMins += minutesOn(k);
  }
  const tsDays = Object.keys(S.timesheet.daily).filter((k) => k >= T.dayKey(ws)).length;
  return `<div class="grid-3">
      <div class="panel recap"><div class="stat-label">This week</div><div class="stat">${weekDone} tasks</div><div class="stat-label">finished so far 🎉</div></div>
      <div class="panel"><div class="stat-label">Time logged this week</div><div class="stat">${T.minutesToText(weekMins)}</div><div class="stat-label">${tsDays} timesheet update${tsDays === 1 ? '' : 's'}</div></div>
      <div class="panel"><div class="stat-label">Streak</div><div class="stat">🔥 ${S.game.streak} days</div><div class="stat-label">Best: ${S.game.bestStreak} days · ${S.game.focusSessions || 0} focus sessions</div></div>
    </div>
    <div class="panel" style="margin-top:16px"><h3>🟩 Activity (last 20 weeks)</h3><div class="heatmap">${cells}</div></div>
    <div class="grid-2" style="margin-top:16px">
      <div class="panel"><h3>📈 Tasks finished per week</h3><div class="bars">${weeks.map((w) => `<div class="bar" title="${w.n} tasks"><small>${w.n}</small><i style="height:${(w.n / wmax) * 100}%"></i><small>${w.label}</small></div>`).join('')}</div></div>
      <div class="panel"><h3>🏷️ Time by tag</h3>${Object.entries(byTag).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([g, m]) => `<div class="hbar"><span class="lab">#${esc(g)}</span><span class="trk"><i style="width:${(m / tagMax) * 100}%"></i></span><span>${T.minutesToText(m)}</span></div>`).join('') || '<div class="muted">Log time to see where it goes.</div>'}</div>
    </div>
    <div class="panel" style="margin-top:16px"><h3>⏰ Most productive time of day ${hours.some((x) => x) ? `<span class="muted" style="font-weight:400">· around ${bestHour % 12 || 12} ${bestHour < 12 ? 'AM' : 'PM'}</span>` : ''}</h3>
      <div class="bars" style="height:110px">${hours.map((n, h) => `<div class="bar" title="${n} tasks at ${h}:00"><i style="height:${(n / hmax) * 100}%"></i><small>${h % 3 === 0 ? h : ''}</small></div>`).join('')}</div></div>`;
}

function viewBadges() {
  const lvl = G.levelFromXp(S.game.xp);
  return `<div class="badges">${G.BADGES.map((b) => {
    const has = S.game.badges.includes(b.id);
    return `<div class="badge-card ${has ? '' : 'locked'}"><div class="ico">${b.icon}</div><b>${b.name}</b><small>${b.desc}</small></div>`;
  }).join('')}</div>`;
}

// ---------------- settings ----------------
function sw(path, label, hint = '') {
  return `<div class="field"><label>${label}${hint ? `<small>${hint}</small>` : ''}</label><label class="switch"><input type="checkbox" data-set="${path}" ${getByPath(S.settings, path) ? 'checked' : ''}/><span></span></label></div>`;
}
function inp(path, label, type = 'text', hint = '', attrs = '') {
  return `<div class="field"><label>${label}${hint ? `<small>${hint}</small>` : ''}</label><input class="input" type="${type}" data-set="${path}" value="${esc(getByPath(S.settings, path))}" ${attrs} style="width:${type === 'text' || type === 'url' ? '220px' : '130px'}"/></div>`;
}
function sel(path, label, options, hint = '') {
  const v = String(getByPath(S.settings, path));
  return `<div class="field"><label>${label}${hint ? `<small>${hint}</small>` : ''}</label><select data-set="${path}">${options.map(([val, l]) => `<option value="${val}" ${String(val) === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>`;
}
function dayPicker(path, label) {
  const days = getByPath(S.settings, path) || [];
  return `<div class="field"><label>${label}</label><div class="daypick" data-days="${path}">${[1, 2, 3, 4, 5, 6, 0].map((d) => `<button class="${days.includes(d) ? 'on' : ''}" data-day="${d}">${T.DAY_NAMES[d].slice(0, 2)}</button>`).join('')}</div></div>`;
}

function viewSettings() {
  const s = S.settings;
  const lvl = G.levelFromXp(S.game.xp);
  const themes = [['auto', 'Auto (Windows)'], ['light', 'Light'], ['dark', 'Dark'], ['ocean', 'Ocean']];
  themes.push(['sunset', lvl >= 6 ? 'Sunset' : 'Sunset 🔒 Lv 6'], ['forest', lvl >= 8 ? 'Forest' : 'Forest 🔒 Lv 8']);
  const account = S.web ? `<div class="panel"><h3>🔐 Account</h3>
      <div class="field"><label>Signed in as<small>${esc(S.me.username)} · ${esc(roleLabel())}${tt.web ? '' : ' · ' + esc((S.teamConn || {}).url || '')}</small></label><button class="btn ghost small" data-act="logout">${tt.web ? 'Sign out' : 'Disconnect'}</button></div>
      <div class="field"><label>Profile and password<small>Your name, picture, status and password</small></label><button class="btn small" data-act="open-profile">🙂 My profile</button></div>
      ${tt.web ? '<div class="field"><label>Phone & browser notifications<small>Reminders pop up while Task Tracker is open in a tab or installed app</small></label><button class="btn small" data-act="test-notify">Turn on</button></div>' : teamStatusRow()}
    </div>` : tt.web ? '' : teamSignInPanel();
  return `<div class="settings">
    ${account}
    <div class="panel"><h3>🎨 Look & feel</h3>
      ${sel('theme', 'Theme', themes)}
      ${inp('dailyGoal', 'Daily goal', 'number', 'Tasks per day', 'min="1" max="50"')}
      ${sw('sound', 'Sounds', 'Soft chime when you finish tasks')}
      ${tt.web ? '' : sw('startWithWindows', 'Start with Windows', 'Works in the installed app')}
    </div>

    <div class="panel"><h3>🕒 Timesheet reminders</h3>
      ${sw('timesheet.dailyEnabled', 'Daily reminder')}
      ${inp('timesheet.dailyTime', 'Daily reminder time', 'time')}
      ${dayPicker('timesheet.dailyDays', 'Remind on')}
      ${sw('timesheet.weeklyEnabled', 'Weekly reminder')}
      ${sel('timesheet.weeklyDay', 'Weekly reminder day', [[1, 'Monday'], [2, 'Tuesday'], [3, 'Wednesday'], [4, 'Thursday'], [5, 'Friday'], [6, 'Saturday'], [7, 'Sunday']])}
      ${inp('timesheet.weeklyTime', 'Weekly reminder time', 'time')}
      ${sel('timesheet.repeatMinutes', 'Remind again every', [[15, '15 minutes'], [30, '30 minutes'], [60, '1 hour'], [120, '2 hours']], 'Until you mark it done')}
      ${inp('timesheet.workdayEnd', 'Stop reminding after', 'time')}
      ${inp('timesheet.url', 'Timesheet website', 'url', 'Opened by the 🔗 button', 'placeholder="https://..."')}
    </div>

    <div class="panel"><h3>🔔 Notifications</h3>
      ${sw('dnd', 'Do not disturb', 'Pause all reminders')}
      ${sw('quietEnabled', 'Quiet hours')}
      ${inp('quietStart', 'Quiet from', 'time')}
      ${inp('quietEnd', 'Quiet until', 'time')}
      ${inp('morningSummary', 'Morning summary', 'time')}
      ${inp('streakSaver', 'Streak saver reminder', 'time')}
      <div class="field"><label>Try it</label><button class="btn small" data-act="test-notify">Send test notification</button></div>
      <div class="field" style="display:block"><label>Repeating reminders <small>Add one by chatting with ${esc(s.companion.name)}: "remind me to drink water every 2 hours"</small></label>
        ${S.reminders.map((r) => `<div class="sub-item"><span>⏰ ${esc(r.text)} <span class="muted">${r.everyMinutes ? '· every ' + T.minutesToText(r.everyMinutes) : '· ' + new Date(r.next).toLocaleString()}</span></span><button class="x" data-act="del-reminder" data-rid="${r.id}">✕</button></div>`).join('') || '<div class="muted" style="font-size:12px">None yet</div>'}
      </div>
    </div>

    <div class="panel"><h3>🧑 ${esc(s.companion.name)}, your companion</h3>
      ${sw('companion.enabled', tt.web ? 'Show Todo' : 'Show on desktop')}
      ${sel('profile.gender', 'You are', [['', 'Prefer not to say'], ['female', 'Female'], ['male', 'Male']], 'Only used to choose how Todo looks and sounds')}
      ${sel('companion.character', `${esc(s.companion.name)} is a`, [['bear', '🐻 Bear'], ['anime', '✨ Anime'], ['office', '💼 Office'], ['casual', '🧥 Casual'], ['hoodie', '🖤 Hoodie'], ['sunny', '🌞 Sunny'], ['support', '🎧 Support'], ['executive', '🕴️ Executive'], ['consultant', '☕ Consultant'], ['developer', '💻 Developer'], ['designer', '🎨 Designer'], ['creative', '🧢 Creative'], ['lawyer', '⚖️ Lawyer']])}
      ${sel('companion.look', `${esc(s.companion.name)} looks`, [['auto', 'Like me'], ['female', 'Female'], ['male', 'Male']])}
      ${inp('companion.name', 'Name', 'text')}
      ${sel('companion.personality', 'Personality', [['cheerful', 'Cheerful 😊'], ['calm', 'Calm 😌'], ['sassy', 'Sassy 😏']])}
      ${sel('companion.size', 'Size', [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']])}
      <div class="field stack"><label>3D avatar<small>${s.companion.vrmFile ? `Using your avatar: ${esc(s.companion.vrmName || s.companion.vrmFile)}${tt.web ? ' (saved in this browser)' : ''}` : 'Uses the built-in character above. Or upload your own 3D avatar: a .vrm file (VRoid Studio, free; Todo moves and talks) or a .glb model.'}</small></label>
        <div class="row"><button class="btn small" data-act="choose-avatar">${s.companion.vrmFile ? 'Change…' : 'Upload .vrm / .glb…'}</button>${s.companion.vrmFile ? '<button class="btn ghost small" data-act="reset-avatar">Use built-in</button>' : ''}</div></div>
      ${sw('companion.mute', 'Mute voice', 'Speech bubbles only')}
      <div class="field"><label>Voice</label><select data-set="companion.voice" id="voiceSel" style="max-width:220px"><option value="">Default voice</option></select></div>
      ${inp('companion.rate', 'Speaking speed', 'range', '', 'min="0.6" max="1.6" step="0.05"')}
      ${inp('companion.pitch', 'Voice pitch', 'range', '', 'min="0.5" max="2" step="0.05"')}
      ${sw('companion.deskMode', 'Desk mode', 'Show Todo at a mini desk even outside Focus mode')}
      <div class="field"><label>Test</label><button class="btn small" data-act="test-voice">▶ Say hello</button></div>
    </div>

    <div class="panel"><h3>🎫 Client ticketing systems</h3>
      <div class="muted" style="font-size:13px;margin-bottom:8px">Add each client's system with a link template. Use <b>{id}</b> where the ticket number goes, e.g. <code>https://acme.service-now.com/nav_to.do?uri=incident.do?sysparm_query=number={id}</code> or <code>https://client.atlassian.net/browse/{id}</code>.</div>
      ${s.tickets.systems.map((x) => `<div class="sub-item"><span>🏢 <b>${esc(x.name)}</b> <span class="muted" style="font-size:12px">${esc(x.url || 'no link')}</span></span><button class="x" data-act="del-system" data-sid="${x.id}">✕</button></div>`).join('') || '<div class="muted" style="font-size:12px">No systems yet</div>'}
      <div class="row" style="margin-top:8px"><input id="sysName" class="input" placeholder="Name, e.g. Acme" style="width:120px"/><input id="sysUrl" class="input" placeholder="Link template with {id}" style="flex:1"/><button class="btn small" data-act="add-system">Add</button></div>
      <div class="muted" style="font-size:12px;margin-top:6px">In quick add, type <b>@Acme</b> to pick the system.</div>
    </div>

    <div class="panel desktop-only"><h3>💬 AI chat (optional)</h3>
      <div class="muted" style="font-size:13px;margin-bottom:8px">${esc(s.companion.name)} understands built-in commands offline. Add your own Anthropic API key for full conversations and day planning. The key is stored encrypted on this PC.</div>
      <div class="field"><label>API key<small>${s.ai.hasKey ? '✅ Key saved' : 'Not set'}</small></label><div class="row"><input id="apiKey" class="input" type="password" placeholder="sk-ant-..." style="width:180px"/><button class="btn small" data-act="save-key">Save</button>${s.ai.hasKey ? '<button class="btn ghost small" data-act="clear-key">Remove</button>' : ''}</div></div>
      ${inp('ai.model', 'Model', 'text')}
    </div>

    <div class="panel"><h3>🧩 Daily extras</h3>
      ${sw('moodCheckin', 'Mood check-in', 'A private one-tap question each morning')}
      ${sw('standupCard', 'Stand-up card', 'Yesterday, today and blockers on workday mornings')}
      ${inp('calendar.icsUrl', 'Calendar link', 'url', 'Private ICS link from Outlook or Google: meetings show in the Week planner and Suggestions', 'placeholder="https://…ics"')}
    </div>

    <div class="panel"><h3>⏱️ Focus timer &amp; capacity</h3>
      ${inp('focusMinutes', 'Focus length (minutes)', 'number', '', 'min="5" max="120"')}
      ${inp('breakMinutes', 'Break length (minutes)', 'number', '', 'min="1" max="60"')}
      ${sel('workdayMinutes', 'Workday length', [[360, '6 hours'], [420, '7 hours'], [480, '8 hours'], [540, '9 hours'], [600, '10 hours']], 'Used for Today\'s workload capacity bar')}
    </div>

    <div class="panel"><h3>🔗 Slack &amp; Teams webhooks</h3>
      <div class="muted" style="font-size:13px;margin-bottom:8px">Post stand-ups, urgent SLA warnings, and challenge wins to a Slack or Microsoft Teams incoming webhook.</div>
      ${inp('webhooks.slackUrl', 'Slack webhook URL', 'url', '', 'placeholder="https://hooks.slack.com/services/..."')}
      ${inp('webhooks.teamsUrl', 'Teams webhook URL', 'url', '', 'placeholder="https://...webhook.office.com/..."')}
      ${sw('webhooks.onStandup', 'Send morning stand-ups')}
      ${sw('webhooks.onSlaWarn', 'Send SLA warnings & breaches')}
      ${sw('webhooks.onChallengeWin', 'Send team challenge & boss wins')}
      <div class="field"><label>Test</label><button class="btn small" data-act="test-webhook">🔔 Send test message</button></div>
    </div>

    <div class="panel"><h3>💾 Backup</h3>
      <div class="row"><button class="btn small" data-act="export">⬇ Export backup</button>${S.web ? '' : '<button class="btn ghost small" data-act="import">⬆ Import backup</button>'}</div>
      <div class="muted" style="font-size:12px;margin-top:8px">Keyboard: N new task · / search · Ctrl+K commands · Space complete · Del delete · Ctrl+Z undo · F focus · Ctrl+Shift+Space quick add from anywhere</div>
    </div>
  </div>`;
}

function fillVoices() {
  const selEl = $('#voiceSel');
  if (!selEl) return;
  const fill = () => {
    const voices = speechSynthesis.getVoices();
    const cur = S.settings.companion.voice;
    selEl.innerHTML = '<option value="">Default voice</option>' + voices.map((v) => `<option value="${esc(v.name)}" ${v.name === cur ? 'selected' : ''}>${esc(v.name)}</option>`).join('');
  };
  fill();
  speechSynthesis.onvoiceschanged = fill;
}

// ---------------- drawer ----------------
function openDrawer(id) {
  if (ui.drawer !== id) ui.showTicket = false;
  ui.drawer = id;
  ui.selected = id;
  render();
  setTimeout(() => $('#drawer .title-input') && $('#drawer .title-input').focus(), 50);
}

function closeDrawer() {
  ui.drawer = null;
  renderDrawer();
}

function renderDrawer() {
  const d = $('#drawer');
  const t = ui.drawer && allTasks().find((x) => x.id === ui.drawer);
  document.body.classList.toggle('drawer-open', !!t);
  if (!t) {
    d.classList.remove('open');
    return;
  }
  // don't re-render while typing in the drawer
  if (d.classList.contains('open') && d.dataset.id === t.id && d.contains(document.activeElement) && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName) && document.activeElement.id !== 'subInput') {
    return;
  }
  d.dataset.id = t.id;
  const dueVal = t.due ? toLocalInput(t.due) : '';
  const r = t.recur || { freq: '', days: [], interval: 1 };
  const logs = S.timeLog.filter((e) => e.taskId === t.id).sort((a, b) => b.at.localeCompare(a.at));
  d.innerHTML = `<div class="drawer-inner">
    <div class="drawer-head"><span class="chip ${t.priority}">${PRI_ICON[t.priority]} ${t.priority}</span><button class="x" data-dact="close" title="Close (Esc)">✕</button></div>
    <input class="title-input" data-field="title" value="${esc(t.title)}" />
    <div class="row">
      <button class="btn small" data-dact="toggle">${t.status === 'done' ? '↩ Reopen' : '✓ Complete'}</button>
      ${t.status !== 'done' ? '<button class="btn ghost small" data-dact="focus">▶ Focus</button>' : ''}
      <select data-field="status"><option value="todo" ${t.status === 'todo' ? 'selected' : ''}>📝 To do</option><option value="doing" ${t.status === 'doing' ? 'selected' : ''}>⚡ In progress</option><option value="done" ${t.status === 'done' ? 'selected' : ''}>✅ Done</option></select>
    </div>
    ${S.web ? `<div class="row"><div style="flex:1"><label class="lbl">Assigned to</label><select data-field="assignee">${userOptions(t.assigneeId, t.ownerId === S.me.id ? 'Me (not assigned)' : userName(t.ownerId) + ' (creator)')}</select></div></div>` : ''}
    ${ticketSection(t)}
    <div><label class="lbl">Due</label><input class="input" type="datetime-local" data-field="due" value="${dueVal}" /></div>
    <div class="row"><div style="flex:1"><label class="lbl">Priority</label><select data-field="priority"><option value="high" ${t.priority === 'high' ? 'selected' : ''}>🔴 High</option><option value="medium" ${t.priority === 'medium' ? 'selected' : ''}>🟡 Medium</option><option value="low" ${t.priority === 'low' ? 'selected' : ''}>🟢 Low</option></select></div>
      <div style="flex:1"><label class="lbl">Remind me</label><select data-field="remindBefore">${[[0, 'At due time'], [5, '5 min before'], [10, '10 min before'], [15, '15 min before'], [30, '30 min before'], [60, '1 hour before'], [1440, '1 day before']].map(([v, l]) => `<option value="${v}" ${(t.remindBefore || 0) === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div></div>
    <div><label class="lbl">Estimate (minutes) ${t.estimateMinutes ? `· ~${T.minutesToText(t.estimateMinutes)}` : ''}</label>
      <div class="row"><input class="input" type="number" min="0" max="1440" data-field="estimateMinutes" value="${t.estimateMinutes || ''}" placeholder="e.g. 30" style="width:100px"/>
        ${[15, 30, 60, 120].map((m) => `<button class="mini" data-dact="set-est" data-min="${m}">${T.minutesToText(m)}</button>`).join('')}</div>
    </div>
    <div><label class="lbl">Dependencies / Waiting on</label>
      <div class="row">
        <select data-field="blockedBy" style="flex:1"><option value="">No blocking task</option>${openTasks().filter((x) => x.id !== t.id).map((x) => `<option value="${x.id}" ${(t.blockedBy || []).includes(x.id) ? 'selected' : ''}>🔒 ${esc(x.title.slice(0, 50))}</option>`).join('')}</select>
        <input class="input" data-field="waitingOn" value="${esc(t.waitingOn || '')}" placeholder="⏳ Waiting on… (e.g. client)" style="flex:1" />
      </div>
    </div>
    <div class="row">
      <button class="btn ghost small" data-dact="ai-decompose">✨ Break into steps</button>
      <button class="btn ghost small" data-dact="ai-draft">✉️ Draft client update</button>
      <button class="btn ghost small" data-dact="save-tpl">📋 Save as playbook</button>
    </div>
    <div><label class="lbl">Repeat</label>
      <div class="row"><select data-field="recurFreq" style="flex:1"><option value="">Does not repeat</option><option value="daily" ${r.freq === 'daily' ? 'selected' : ''}>Daily</option><option value="weekly" ${r.freq === 'weekly' ? 'selected' : ''}>Weekly</option><option value="monthly" ${r.freq === 'monthly' ? 'selected' : ''}>Monthly</option></select>
      ${r.freq ? `<span class="muted">every</span><input class="input" type="number" min="1" max="30" data-field="recurInterval" value="${r.interval || 1}" style="width:64px"/><span class="muted">${r.freq === 'daily' ? 'day(s)' : r.freq === 'weekly' ? 'week(s)' : 'month(s)'}</span>` : ''}</div>
      ${r.freq === 'weekly' ? `<div class="daypick" style="margin-top:8px" data-recur-days>${[1, 2, 3, 4, 5, 6, 0].map((dd) => `<button class="${(r.days || []).includes(dd) ? 'on' : ''}" data-day="${dd}">${T.DAY_NAMES[dd].slice(0, 2)}</button>`).join('')}</div><div class="muted" style="font-size:12px;margin-top:4px">${esc(P.describeRecur(t.recur))}. Pick days, e.g. Mon, Wed, Fri</div>` : ''}
    </div>
    <div><label class="lbl">Tags</label><input class="input" data-field="tags" value="${esc(t.tags.join(', '))}" placeholder="work, payex" /></div>
    <div><label class="lbl">Notes <small class="muted">(Ctrl+V to paste a screenshot)</small></label><textarea data-field="notes" placeholder="Add details…">${esc(t.notes)}</textarea></div>
    ${(t.attachments && t.attachments.length) ? `<div class="att-grid">${t.attachments.map((a) => `<div class="att-item"><img src="${a.dataUrl}" alt="${esc(a.name)}" title="${esc(a.name)}" data-dact="att-zoom" data-att="${a.id}" /><button class="x" data-dact="att-del" data-att="${a.id}" title="Remove">✕</button></div>`).join('')}</div>` : ''}
    <div><label class="lbl">Subtasks ${t.subtasks.length ? `(${t.subtasks.filter((s) => s.done).length}/${t.subtasks.length})` : ''}</label>
      ${t.subtasks.map((s) => `<div class="sub-item ${s.done ? 'done' : ''}"><button class="check ${s.done ? 'on' : ''}" data-dact="sub-toggle" data-sub="${s.id}">✓</button><span>${esc(s.title)}</span>${S.web ? `<select class="sub-who" data-sub-assign="${s.id}" title="Give this subtask to">${userOptions(s.assigneeId, '👤 Anyone')}</select>` : ''}<button class="x" data-dact="sub-del" data-sub="${s.id}">✕</button></div>`).join('')}
      <input class="input" id="subInput" placeholder="${S.web ? '+ Add a step, e.g. Check logs >cara, and press Enter' : '+ Add a step and press Enter'}" style="margin-top:6px" /></div>
    <div><label class="lbl">Time spent: ${T.minutesToText(minutesForTask(t.id))}</label>
      <div class="row"><button class="mini" data-dact="log" data-min="15">+15m</button><button class="mini" data-dact="log" data-min="30">+30m</button><button class="mini" data-dact="log" data-min="60">+1h</button></div>
      ${logs.slice(0, 6).map((e) => `<div class="sub-item"><span class="muted">${e.date} · ${e.source === 'focus' ? '⏱ focus' : '✍️ manual'}</span><b>${T.minutesToText(e.minutes)}</b><button class="x" data-dact="log-del" data-entry="${e.id}">✕</button></div>`).join('')}
    </div>
    <div class="muted" style="font-size:12px">Created ${S.web && t.ownerId ? 'by ' + esc(userName(t.ownerId)) + ' · ' : ''}${new Date(t.createdAt).toLocaleString()}${t.completedAt ? ' · Completed ' + new Date(t.completedAt).toLocaleString() : ''}</div>
    <button class="btn ghost small" data-dact="delete" style="color:var(--high)">🗑 Delete task</button>
  </div>`;
  d.classList.add('open');
}

function ticketSection(t) {
  const tk = t.ticket || {};
  const systems = S.settings.tickets.systems;
  const url = P.ticketUrl(t.ticket, systems);
  const statuses = ['', 'New', 'In progress', 'Waiting for client', 'On hold', 'Resolved', 'Closed'];
  if (!t.ticket && !ui.showTicket) {
    return `<div><button class="btn ghost small" data-dact="ticket-show">🎫 Link a client ticket</button></div>`;
  }
  return `<div class="ticket-box"><label class="lbl">🎫 Client ticket</label>
    <div class="row">
      <input class="input" data-tfield="number" value="${esc(tk.number || '')}" placeholder="Ticket number" style="flex:1" />
      ${systems.length
        ? `<select data-tfield="system" style="flex:1"><option value="">System…</option>${systems.map((x) => `<option ${x.name.toLowerCase() === String(tk.system || '').toLowerCase() ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}${tk.system && !systems.some((x) => x.name.toLowerCase() === tk.system.toLowerCase()) ? `<option selected>${esc(tk.system)}</option>` : ''}</select>`
        : `<input class="input" data-tfield="system" value="${esc(tk.system || '')}" placeholder="Client / system" style="flex:1" />`}
    </div>
    <div class="row" style="margin-top:6px">
      <select data-tfield="status" style="flex:1">${statuses.map((x) => `<option value="${x}" ${x === (tk.status || '') ? 'selected' : ''}>${x || 'Ticket status…'}</option>`).join('')}</select>
      <input class="input" data-tfield="url" value="${esc(tk.url || '')}" placeholder="Link (optional)" style="flex:1" />
    </div>
    <textarea data-tfield="description" placeholder="Ticket description…" style="margin-top:6px">${esc(tk.description || '')}</textarea>
    <div class="row" style="margin-top:6px;align-items:center"><label class="lbl" style="margin:0">⏳ Resolve by (SLA)</label><input class="input" type="datetime-local" data-tfield="slaDue" value="${tk.slaDue ? toLocalInput(tk.slaDue) : ''}" style="flex:1;min-width:170px"/>${slaChip(t)}</div>
    <div class="row" style="margin-top:6px">
      ${url ? `<button class="btn small" data-dact="ticket-open" data-url="${esc(url)}">↗ Open ticket</button>` : ''}
      ${tk.number ? '<button class="btn ghost small" data-dact="ticket-copy">📋 Copy details</button>' : ''}
      ${t.ticket ? '<button class="btn ghost small" data-dact="ticket-remove">Unlink</button>' : ''}
    </div></div>`;
}

function toLocalInput(iso) {
  const d = new Date(iso);
  return `${d.getFullYear()}-${T.pad(d.getMonth() + 1)}-${T.pad(d.getDate())}T${T.pad(d.getHours())}:${T.pad(d.getMinutes())}`;
}

function drawerFieldChange(field, el) {
  const t = allTasks().find((x) => x.id === ui.drawer);
  if (!t) return;
  let patch = {};
  if (field === 'title') patch.title = el.value.trim() || t.title;
  else if (field === 'notes') patch.notes = el.value;
  else if (field === 'due') patch.due = el.value ? new Date(el.value).toISOString() : null;
  else if (field === 'priority') patch.priority = el.value;
  else if (field === 'remindBefore') patch.remindBefore = Number(el.value) || null;
  else if (field === 'estimateMinutes') patch.estimateMinutes = el.value ? Math.max(1, Math.min(1440, Math.round(Number(el.value)))) : null;
  else if (field === 'blockedBy') patch.blockedBy = el.value ? [el.value] : [];
  else if (field === 'waitingOn') patch.waitingOn = el.value.trim();
  else if (field === 'tags') patch.tags = el.value.split(/[,\s#]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
  else if (field === 'status') return act('setStatus', { id: t.id, status: el.value });
  else if (field === 'assignee') {
    return act('assignTask', { id: t.id, assigneeId: el.value || null }).then(() => el.value && el.value !== S.me.id && toast(`📤 Assigned to ${userName(el.value)}`));
  }
  else if (field === 'recurFreq') {
    patch.recur = el.value ? { freq: el.value, days: el.value === 'weekly' && t.due ? [new Date(t.due).getDay()] : [], interval: 1 } : null;
    if (el.value && !t.due) {
      const d = new Date();
      d.setHours(23, 59, 0, 0);
      patch.due = d.toISOString();
    }
  } else if (field === 'recurInterval') patch.recur = { ...t.recur, interval: Math.max(1, Number(el.value) || 1) };
  act('updateTask', { id: t.id, patch });
}

// ---------------- task actions ----------------
function completeTask(id, el) {
  const t = allTasks().find((x) => x.id === id);
  if (!t) return;
  if (t.status !== 'done' && el) {
    el.classList.add('completing');
    setTimeout(() => act('toggleDone', { id }), 380);
  } else act('toggleDone', { id });
}

function deleteTask(id) {
  const t = allTasks().find((x) => x.id === id);
  if (!t) return;
  act('deleteTask', { id });
  if (ui.drawer === id) closeDrawer();
  toast(`🗑 Deleted "${t.title}"`, 'Undo', () => tt.undo());
}

function logTime(taskId, minutes) {
  act('logTime', { taskId, minutes, source: 'manual' });
  toast(`⏱ Logged ${T.minutesToText(minutes)}`, 'Undo', () => tt.undo());
}

// ---------------- events from main ----------------
function handleEvent(ev) {
  funEvent(ev);
  if (ev.type === 'task-completed') {
    chime();
    toast(`✅ ${ev.task.title} · +${ev.xp} XP`, 'Undo', () => tt.undo());
    burst(40);
  } else if (ev.type === 'level-up') {
    toast(`⭐ Level up! You're now level ${ev.level}: ${ev.rank}`);
    confetti(220);
    chime(true);
  } else if (ev.type === 'goal-reached') {
    toast(`🎯 Daily goal reached! ${ev.count} tasks done`);
    confetti(260);
    chime(true);
  } else if (ev.type === 'badge') {
    toast(`🏆 New badge: ${ev.badge.icon} ${ev.badge.name}`);
    burst(80);
  } else if (ev.type === 'timesheet-done') {
    toast(ev.kind === 'weekly' ? '🗓️ Weekly timesheet marked as submitted' : '🕒 Timesheet marked as updated · +15 XP');
    burst(50);
  } else if (ev.type === 'start-focus') {
    startFocus(ev.taskId);
  } else if (ev.type === 'alert' && tt.web) {
    const a = ev.alert;
    toast(`${a.title}${a.body ? ' · ' + a.body : ''}`, a.taskId ? 'Open' : undefined, a.taskId ? () => openDrawer(a.taskId) : undefined);
    chime();
  } else if (ev.type === 'recurring-next') {
    toast(`🔁 Next one scheduled: ${T.fmtDue(ev.due)}`);
  } else if (ev.type === 'task-unblocked') {
    toast(`🔓 Unblocked: "${ev.task.title}"`, 'Open', () => openDrawer(ev.task.id));
  } else if (ev.type === 'streak-frozen') {
    toast(`🧊 Streak Freeze protected your ${ev.streak}-day streak! (${ev.left} left)`);
  } else if (ev.type === 'queued-offline') {
    toast(`📡 Offline — queued ${ev.count} change${ev.count === 1 ? '' : 's'} to sync later`);
    serverOutdatedBanner();
  } else if (ev.type === 'queue-flushed') {
    toast(`✅ Synced ${ev.count} offline change${ev.count === 1 ? '' : 's'}`);
    serverOutdatedBanner();
  }
}

// ---------------- static bindings ----------------
function bindStatic() {
  $('#menuBtn').addEventListener('click', () => document.body.classList.toggle('nav-open'));
  $('#navBackdrop').addEventListener('click', () => document.body.classList.remove('nav-open'));
  $('#nav').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-view]');
    if (b) setView(b.dataset.view);
  });
  document.querySelectorAll('[data-view-link]').forEach((el) => el.addEventListener('click', () => setView(el.dataset.viewLink)));
  $('#tagList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tag]');
    if (!b) return;
    ui.tag = ui.tag === b.dataset.tag ? null : b.dataset.tag;
    render();
  });
  $('#search').addEventListener('input', (e) => {
    ui.search = e.target.value.trim();
    if (!['today', 'upcoming', 'all', 'completed', 'board', 'planner', 'tickets'].includes(ui.view)) ui.view = 'all';
    render();
  });
  $('#filterPriority').addEventListener('change', (e) => {
    ui.priority = e.target.value;
    render();
  });

  // quick add: repeat picker
  const DAYS = [1, 2, 3, 4, 5, 6, 0];
  const drawRepeat = () => {
    const r = ui.qaRecur;
    $('#qaRepeat').classList.toggle('on', !!r);
    $('#qaRepeatLabel').textContent = r ? P.describeRecur(r) + (ui.qaTime ? ' · ' + ui.qaTime : '') : 'Repeat';
    const kind = !r ? '' : r.freq === 'weekly' && (r.days || []).join() === '1,2,3,4,5' ? 'weekdays' : r.freq;
    const opt = (k, label) => `<button type="button" class="${kind === k ? 'on' : ''}" data-rk="${k}">${label}</button>`;
    $('#qaRepeatPop').innerHTML = `<div class="qa-pop-row">${opt('', 'Does not repeat')}${opt('daily', 'Every day')}${opt('weekdays', 'Weekdays')}${opt('weekly', 'Chosen days')}${opt('monthly', 'Every month')}</div>
      ${r && r.freq === 'weekly' ? `<div class="daypick" style="margin-top:8px">${DAYS.map((d) => `<button type="button" class="${(r.days || []).includes(d) ? 'on' : ''}" data-rd="${d}">${T.DAY_NAMES[d].slice(0, 3)}</button>`).join('')}</div>` : ''}
      ${r ? `<div class="qa-pop-row" style="margin-top:8px"><label class="muted">At</label><input type="time" id="qaRepeatTime" class="input" value="${ui.qaTime || '10:00'}" style="width:120px"/><button type="button" class="btn small" data-rk="done">Done</button></div>` : ''}`;
  };
  ui.qaTime = '10:00';
  $('#qaRepeat').addEventListener('click', () => {
    $('#qaRepeatPop').classList.toggle('hidden');
    drawRepeat();
  });
  $('#qaRepeatPop').addEventListener('change', (e) => {
    if (e.target.id === 'qaRepeatTime') { ui.qaTime = e.target.value; drawRepeat(); }
  });
  $('#qaRepeatPop').addEventListener('click', (e) => {
    const k = e.target.closest('[data-rk]');
    const d = e.target.closest('[data-rd]');
    if (k) {
      const v = k.dataset.rk;
      if (v === 'done') { $('#qaRepeatPop').classList.add('hidden'); return qa.focus(); }
      ui.qaRecur = !v ? null : v === 'weekdays' ? { freq: 'weekly', days: [1, 2, 3, 4, 5], interval: 1 } : v === 'weekly' ? { freq: 'weekly', days: [1, 3, 5], interval: 1 } : { freq: v, days: [], interval: 1 };
      if (!v) $('#qaRepeatPop').classList.add('hidden');
    } else if (d) {
      const days = new Set(ui.qaRecur.days || []);
      const n = Number(d.dataset.rd);
      days.has(n) ? days.delete(n) : days.add(n);
      if (!days.size) return toast('⚠️ Pick at least one day');
      ui.qaRecur = { ...ui.qaRecur, days: [...days].sort() };
    }
    drawRepeat();
  });
  // first due date of a repeating task picked with the button: the next matching day at the chosen time
  const firstDue = (recur, time) => {
    const [h, m] = (time || '10:00').split(':').map(Number);
    const c = new Date();
    c.setHours(h, m, 0, 0);
    const fits = recur.freq !== 'weekly' || !(recur.days || []).length || recur.days.includes(c.getDay());
    if (c > new Date() && fits) return c.toISOString();
    if (recur.freq === 'weekly' && (recur.days || []).length) return P.nextOccurrence(c.toISOString(), recur);
    if (recur.freq === 'monthly' || recur.freq === 'weekly') return c > new Date() ? c.toISOString() : P.nextOccurrence(c.toISOString(), { freq: 'daily', interval: 1 });
    return P.nextOccurrence(c.toISOString(), recur);
  };

  // quick add
  const qa = $('#quickAdd');
  $('#qaPlaybooks').addEventListener('click', openPlaybooksModal);
  const renderQaChips = (clipText = '') => {
    if (!qa.value.trim()) {
      $('#qaChips').innerHTML = clipText ? `<button type="button" class="chip accent" id="qaClipBtn" style="cursor:pointer;border:0">📋 Paste "${esc(clipText.slice(0, 42))}"</button>` : '';
      const cb = $('#qaClipBtn');
      if (cb) cb.onclick = () => { qa.value = clipText; renderQaChips(); qa.focus(); };
      return;
    }
    const p = P.parseQuickAdd(qa.value);
    const chips = [];
    if (p.due) chips.push(`<span class="chip accent">📅 ${esc(T.fmtDue(p.due))}</span>`);
    if (p.estimateMinutes) chips.push(`<span class="chip">📐 ~${esc(T.minutesToText(p.estimateMinutes))}</span>`);
    if (p.recur) chips.push(`<span class="chip accent">🔁 ${esc(P.describeRecur(p.recur))}</span>`);
    if (qa.value.includes('!')) chips.push(`<span class="chip ${p.priority}">${PRI_ICON[p.priority]} ${p.priority}</span>`);
    p.tags.forEach((t) => chips.push(`<span class="chip">#${esc(t)}</span>`));
    if (p.ticket) chips.push(`<span class="chip ticket">🎫 ${esc(p.ticket.number || '')}${p.ticket.system ? ' · ' + esc(p.ticket.system) : ''}</span>`);
    if (p.remindBefore) chips.push(`<span class="chip">🔔 ${p.remindBefore}m before</span>`);
    if (p.assignTo && S.web) { const u = findUser(p.assignTo); chips.push(`<span class="chip person">👤 ${u ? esc(u.name) : '? ' + esc(p.assignTo)}</span>`); }
    $('#qaChips').innerHTML = chips.join('');
  };
  qa.addEventListener('input', () => renderQaChips());
  qa.addEventListener('focus', () => {
    if (qa.value.trim() || !tt.readClipboard) return;
    tt.readClipboard().then((r) => {
      const txt = String((r && r.text) || '').trim().replace(/\s+/g, ' ');
      if (txt && txt.length >= 4 && txt.length <= 140 && P.parseQuickAdd(txt).ticket) renderQaChips(txt);
    }).catch(() => {});
  });
  qa.addEventListener('keydown', async (e) => {
    if (e.key === 'Enter' && qa.value.trim()) {
      const p = P.parseQuickAdd(qa.value);
      if (!p.title) return;
      if (p.assignTo && S.web) {
        const u = findUser(p.assignTo);
        if (!u) return toast(`⚠️ No user matches "${p.assignTo}"`);
        p.assigneeId = u.id === S.me.id ? null : u.id;
      }
      delete p.assignTo;
      if (ui.qaRecur && !p.recur) p.recur = ui.qaRecur;
      if (p.recur && !p.due) p.due = firstDue(p.recur, ui.qaRecur ? ui.qaTime : '10:00');
      if ((ui.view === 'today' || ui.view === 'recurring') && !p.due && !p.recur) {
        const d = new Date();
        d.setHours(23, 59, 0, 0);
        p.due = d.toISOString();
      }
      await act('addTask', p);
      qa.value = '';
      $('#qaChips').innerHTML = '';
      ui.qaRecur = null;
      $('#qaRepeatPop').classList.add('hidden');
      drawRepeat();
      toast(`➕ Added "${p.title}"${p.recur ? ' · 🔁 ' + P.describeRecur(p.recur) : ''}${p.due ? ' · ' + T.fmtDue(p.due) : ''}${p.assigneeId ? ' · for ' + userName(p.assigneeId) : ''}`);
    } else if (e.key === 'Escape') qa.blur();
  });

  // chart hover readout (works with mouse, pen and touch)
  const tip = document.createElement('div');
  tip.className = 'chart-tip hidden';
  document.body.appendChild(tip);
  const showTip = (e) => {
    const g = e.target.closest && e.target.closest('[data-tip]');
    if (!g) return tip.classList.add('hidden');
    tip.textContent = g.dataset.tip;
    tip.classList.remove('hidden');
    tip.style.left = Math.min(innerWidth - tip.offsetWidth - 8, e.clientX + 12) + 'px';
    tip.style.top = e.clientY - 34 + 'px';
  };
  $('#content').addEventListener('pointermove', showTip);
  $('#content').addEventListener('pointerdown', showTip);
  $('#content').addEventListener('pointerleave', () => tip.classList.add('hidden'));

  // content clicks
  $('#content').addEventListener('click', onContentClick);
  $('#content').addEventListener('change', onSettingChange);
  $('#content').addEventListener('input', (e) => {
    if (e.target.type === 'range') onSettingChange(e);
  });
  $('#content').addEventListener('dblclick', (e) => {
    const row = e.target.closest('[data-id]');
    if (row) openDrawer(row.dataset.id);
  });

  // drawer
  const dr = $('#drawer');
  dr.addEventListener('click', onDrawerClick);
  dr.addEventListener('change', (e) => {
    if (e.target.dataset.subAssign) return act('assignSubtask', { id: ui.drawer, subId: e.target.dataset.subAssign, assigneeId: e.target.value || null });
    const tf = e.target.dataset.tfield;
    if (tf) return act('updateTask', { id: ui.drawer, patch: { ticket: { [tf]: tf === 'slaDue' ? (e.target.value ? new Date(e.target.value).toISOString() : null) : e.target.value } } });
    const f = e.target.dataset.field;
    if (f && f !== 'title' && f !== 'notes' && f !== 'tags' && f !== 'waitingOn' && f !== 'estimateMinutes') drawerFieldChange(f, e.target);
  });
  dr.addEventListener('focusout', (e) => {
    const f = e.target.dataset.field;
    if (f === 'title' || f === 'notes' || f === 'tags' || f === 'waitingOn' || f === 'estimateMinutes') drawerFieldChange(f, e.target);
  });
  dr.addEventListener('paste', (e) => {
    if (!ui.drawer || !e.clipboardData || !e.clipboardData.items) return;
    const item = [...e.clipboardData.items].find((x) => x.type && x.type.startsWith('image/'));
    if (!item) return;
    e.preventDefault();
    const blob = item.getAsFile();
    if (!blob) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = async () => {
        const maxW = 1000;
        const scale = img.width > maxW ? maxW / img.width : 1;
        const cv = document.createElement('canvas');
        cv.width = Math.round(img.width * scale);
        cv.height = Math.round(img.height * scale);
        cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
        const dataUrl = cv.toDataURL('image/jpeg', 0.8);
        try {
          await act('addAttachment', { id: ui.drawer, name: `screenshot-${Date.now().toString().slice(-4)}.jpg`, dataUrl });
          toast('📎 Screenshot attached');
        } catch (err) { toast('⚠️ ' + err.message); }
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(blob);
  });
  dr.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.id === 'subInput' && e.target.value.trim()) {
      let title = e.target.value.trim();
      let assigneeId = null;
      const m = S.web && title.match(/\s>\s?([\w.@+-]+)$/);
      if (m) {
        const u = findUser(m[1]);
        if (u) { assigneeId = u.id; title = title.slice(0, m.index).trim(); }
      }
      e.target.value = '';
      act('addSubtask', { id: ui.drawer, title, assigneeId }).then(() => $('#subInput') && $('#subInput').focus());
    } else if (e.key === 'Enter' && e.target.dataset.field === 'title') e.target.blur();
  });

  bindDragDrop();
  bindKeyboard();
  bindPalette();
  bindFocus();

  $('#bellBtn').addEventListener('click', (e) => {
    e.stopPropagation();
    const p = $('#bellPanel');
    p.classList.toggle('hidden');
    localStorage.bellSeen = new Date().toISOString();
    p.innerHTML = `<div class="row" style="justify-content:space-between;padding:4px 8px"><b>Notifications</b>${S.notifications.length ? '<button class="mini" id="clearBell">Clear</button>' : ''}</div>` +
      (S.notifications.map((n) => `<div class="bell-item"><b>${esc(n.title)}</b><small>${esc(n.body || '')} · ${new Date(n.at).toLocaleString([], { hour: 'numeric', minute: '2-digit', month: 'short', day: 'numeric' })}</small></div>`).join('') || '<div class="muted" style="padding:16px;text-align:center">No notifications yet</div>');
    const c = $('#clearBell');
    if (c) c.onclick = () => { act('clearNotifications'); p.classList.add('hidden'); };
    renderSidebar();
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#bellPanel')) $('#bellPanel').classList.add('hidden');
  });
  $('#paletteBtn').addEventListener('click', openPalette);
}

async function onContentClick(e) {
  const dz = e.target.closest('[data-dash]');
  if (dz && ui.view === 'dashboard') {
    const k = dz.dataset.dash, v = dz.dataset.v;
    if (k === 'refresh') return loadDashboard(true);
    if (k === 'person') { ui.dashPerson = v; ui.dashStatus = ''; ui.dashTab = 'tasks'; return render(); }
    if (k === 'team') { ui.dashTeam = v; ui.dashTab = 'people'; loadDashboard(); return render(); }
    ui[k] = k === 'dashDays' ? Number(v) : v;
    if (k === 'dashDays') loadDashboard();
    return render();
  }
  const so = e.target.closest('[data-sort]');
  if (so) {
    const key = 'sort_' + so.dataset.sort;
    const cur = ui[key] || {};
    ui[key] = { key: so.dataset.key, dir: cur.key === so.dataset.key && cur.dir === 'desc' ? 'asc' : 'desc' };
    return render();
  }
  const el = e.target.closest('[data-act]');
  if (!el) {
    const row = e.target.closest('.task[data-id]');
    if (row) {
      ui.selected = row.dataset.id;
      $$('.task.selected').forEach((x) => x.classList.remove('selected'));
      row.classList.add('selected');
    }
    return;
  }
  if (el.dataset.act.startsWith('fun-')) return funAct(el);
  const row = el.closest('[data-id]');
  const id = row && row.dataset.id;
  const a = el.dataset.act;
  const now = new Date();
  switch (a) {
    case 'ticket-open': e.stopPropagation(); return tt.openUrl(el.dataset.url);
    case 'subtoggle': return act('toggleSubtask', { id, subId: el.dataset.sub });
    case 'logout': return signOut();
    case 'team-connect': {
      const url = $('#tmUrl').value.trim();
      const user = $('#tmUser').value.trim();
      const pw = $('#tmPass').value;
      if (!url || !user || !pw) return toast('⚠️ Enter the server address, your user name and password');
      el.disabled = true;
      try {
        const r = await tt.team.connect(url, user, pw);
        if (r.mustChange) {
          ui.teamPw = pw; // kept in memory only for the next step
          ui.teamStep = 'newpass';
          return render();
        }
        ui.teamStep = null;
        toast(`👥 Signed in as ${r.name}. You're now working with your team.`);
        return setView('today');
      } catch (err) {
        el.disabled = false;
        return toast('⚠️ ' + err.message);
      }
    }
    case 'team-newpass': {
      if ($('#tmNew1').value !== $('#tmNew2').value) return toast('⚠️ The new passwords do not match');
      try {
        await tt.changePassword(ui.teamPw, $('#tmNew1').value);
        ui.teamPw = null;
        ui.teamStep = null;
        toast("🔐 Password saved. You're now working with your team.");
        return setView('today');
      } catch (err) {
        return toast('⚠️ ' + err.message);
      }
    }
    case 'change-pass': {
      try {
        await tt.changePassword($('#pwCur').value, $('#pwNew').value);
        $('#pwCur').value = $('#pwNew').value = '';
        return toast('🔐 Password changed. Other devices were signed out.');
      } catch (err) {
        return toast('⚠️ ' + err.message);
      }
    }
    case 'user-genpass': $('#nuPass').value = genPassword(); return;
    case 'prof-avatar': return saveProfile({ avatar: el.dataset.v });
    case 'prof-color': return saveProfile({ color: el.dataset.v });
    case 'prof-status': return saveProfile({ status: el.dataset.v });
    case 'open-profile': return setView('profile');
    case 'user-add': {
      try {
        const u = await tt.admin.create({ username: $('#nuEmail').value.trim(), name: $('#nuName').value.trim(), role: $('#nuRole').value, team: $('#nuTeam').value.trim(), gender: $('#nuGender').value, password: $('#nuPass').value });
        toast(`👤 Added ${u.name}. Share their temporary password with them.`);
        $('#nuEmail').value = $('#nuName').value = $('#nuPass').value = '';
        return loadUsers();
      } catch (err) {
        return toast('⚠️ ' + err.message);
      }
    }
    case 'user-delete': {
      const uid = el.closest('[data-uid]').dataset.uid;
      const u = (adminUsers || []).find((x) => x.id === uid);
      if (!u || !confirm(`Delete ${u.name} (${u.username})?\n\nThis cannot be undone. Their sign-in and personal data (timesheet, time log, XP) are removed. Tasks they created move to you, and work given to them goes back to whoever created it.\n\nTo keep their history, switch "Active" off instead.`)) return;
      try {
        await tt.admin.remove(uid);
        toast(`🗑 Deleted ${u.name}`);
        return loadUsers();
      } catch (err) {
        return toast('⚠️ ' + err.message);
      }
    }
    case 'role-add': {
      const perms = [...document.querySelectorAll('[data-nrperm]')].filter((x) => x.checked).map((x) => x.dataset.nrperm);
      try {
        const r = await tt.admin.createRole({ name: $('#nrName').value.trim(), perms });
        toast(`🎭 Added the role "${r.name}". Choose it for people in the Users list.`);
        $('#nrName').value = '';
        document.querySelectorAll('[data-nrperm]').forEach((x) => (x.checked = false));
        return loadUsers();
      } catch (err) {
        return toast('⚠️ ' + err.message);
      }
    }
    case 'role-delete': {
      const rid = el.closest('[data-rid]').dataset.rid;
      const r = (adminRoles || []).find((x) => x.id === rid);
      if (!r || !confirm(`Delete the role "${r.name}"?`)) return;
      try {
        await tt.admin.deleteRole(rid);
        toast(`🗑 Deleted the role "${r.name}"`);
        return loadUsers();
      } catch (err) {
        return toast('⚠️ ' + err.message);
      }
    }
    case 'user-reset': {
      const uid = el.closest('[data-uid]').dataset.uid;
      const pw = genPassword();
      try {
        await tt.admin.resetPassword(uid, pw);
        tt.copy(pw);
        return toast(`🔑 New temporary password: ${pw} (copied)`);
      } catch (err) {
        return toast('⚠️ ' + err.message);
      }
    }
    case 'ticket-add': {
      const number = $('#tkNumber').value.trim();
      const desc = $('#tkDesc').value.trim();
      const title = $('#tkTitle').value.trim() || (desc ? desc.split(/[.\n]/)[0].slice(0, 80) : number ? 'Ticket ' + number : '');
      if (!number && !title) return toast('⚠️ Enter a ticket number or a title');
      const due = $('#tkDue').value ? new Date($('#tkDue').value).toISOString() : null;
      await act('addTask', {
        title, due, priority: $('#tkPriority').value, tags: [],
        ticket: { number, system: $('#tkSystem').value.trim(), description: desc, url: $('#tkUrl').value.trim(), status: 'New' },
      });
      return toast(`🎫 Added ticket ${number || title}`);
    }
    case 'add-system': {
      const name = $('#sysName').value.trim();
      if (!name) return toast('⚠️ Enter a name for the system');
      await act('addTicketSystem', { name, url: $('#sysUrl').value.trim() });
      return toast(`🏢 Added ${name}`);
    }
    case 'del-system': return act('deleteTicketSystem', { id: el.dataset.sid });
    case 'toggle': return completeTask(id, row);
    case 'open': return openDrawer(id);
    case 'delete': return deleteTask(id);
    case 'focus': return startFocus(id);
    case 'log15': return logTime(id, 15);
    case 'whatnext': return whatNext();
    case 'triage': return openTriageModal();
    case 'playbooks': return openPlaybooksModal();
    case 'ts-mark': return act('markTimesheet', { kind: 'daily' });
    case 'ts-unmark': return act('unmarkTimesheet', { kind: 'daily', key: T.dayKey(now) });
    case 'ts-mark-week': return act('markTimesheet', { kind: 'weekly' });
    case 'ts-unmark-week': return act('unmarkTimesheet', { kind: 'weekly', key: T.weekKey(now) });
    case 'ts-snooze': act('snoozeTimesheet', { minutes: 60 }); return toast('⏰ Timesheet reminders snoozed for 1 hour');
    case 'ts-open': return tt.openUrl(S.settings.timesheet.url);
    case 'goto-settings': return setView('settings');
    case 'ts-copy-day':
      tt.copy(timesheetSummary([T.dayKey(now)], `Timesheet – ${now.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}`));
      return toast('📋 Today\'s summary copied');
    case 'ts-copy-week': {
      const ws = T.addDays(T.startOfWeek(now), ui.tsWeek * 7);
      const days = [...Array(7)].map((_, i) => T.dayKey(T.addDays(ws, i)));
      const perDay = days.map((k) => `${T.fromDayKey(k).toLocaleDateString([], { weekday: 'short', day: 'numeric' })}: ${T.minutesToText(minutesOn(k))}`).join('\n');
      tt.copy(timesheetSummary(days, `Weekly timesheet – week of ${ws.toLocaleDateString([], { day: 'numeric', month: 'short' })}`) + '\n\nBy day:\n' + perDay);
      return toast('📋 Week summary copied');
    }
    case 'ts-add': {
      const minutes = P.parseDuration($('#tsDur').value);
      if (!minutes) return toast('⚠️ Enter a duration like 45m or 1h 30m');
      await act('logTime', { taskId: $('#tsTask').value || null, minutes, date: $('#tsDate').value || T.dayKey(), note: $('#tsNote').value, source: 'manual' });
      return toast(`⏱ Logged ${T.minutesToText(minutes)}`);
    }
    case 'ts-del': return act('deleteTimeEntry', { entryId: el.dataset.entry });
    case 'ts-prev': ui.tsWeek--; return render();
    case 'ts-next': ui.tsWeek++; return render();
    case 'ts-this': ui.tsWeek = 0; return render();
    case 'test-notify': return tt.testNotification();
    case 'test-voice': return tt.emit({ type: 'say', text: `Hi! I'm ${S.settings.companion.name}. I'll keep you on track today!`, gesture: 'wave', mood: 'happy' });
    case 'choose-avatar':
      try {
        if (await tt.companion.chooseAvatar()) toast('🧑 New avatar loaded');
      } catch (e) {
        toast('⚠️ ' + e.message);
      }
      return;
    case 'reset-avatar': await tt.companion.resetAvatar(); return toast('Back to the built-in character');
    case 'save-key': {
      const v = $('#apiKey').value.trim();
      if (!v) return toast('⚠️ Paste your API key first');
      await tt.aiSetKey(v);
      return toast('🔐 API key saved securely');
    }
    case 'clear-key': await tt.aiSetKey(''); return toast('API key removed');
    case 'export': if (await tt.exportData()) toast('💾 Backup exported'); return;
    case 'import': if (await tt.importData()) toast('✅ Backup imported'); return;
    case 'del-reminder': return act('deleteReminder', { id: el.dataset.rid });
    case 'test-webhook': {
      try {
        const r = await tt.testWebhook();
        return toast(r && r.sent ? `🔔 Sent test message to ${r.sent} webhook(s)` : '⚠️ Add a valid https:// Slack or Teams webhook URL first');
      } catch (err) { return toast('⚠️ ' + err.message); }
    }
  }
}

function onSettingChange(e) {
  const el = e.target;
  if (el.id === 'teamPerson') { ui.teamPerson = el.value; return render(); }
  if (el.id === 'suDay') { ui.suDay = el.value || ''; return render(); }
  if (['dashTeam', 'dashPerson', 'dashStatus'].includes(el.id)) {
    ui[el.id] = el.value;
    if (el.id === 'dashTeam') { ui.dashPerson = ''; loadDashboard(); }
    return render();
  }
  if ((el.dataset.rfield || el.dataset.rperm) && S.web) {
    const rid = el.closest('[data-rid]').dataset.rid;
    const patch = el.dataset.rfield ? { name: el.value } : { perms: [...el.closest('tr').querySelectorAll('[data-rperm]')].filter((x) => x.checked).map((x) => x.dataset.rperm) };
    return tt.admin.updateRole(rid, patch).then((r) => { toast(`✅ Saved the role "${r.name}"`); loadUsers(); }).catch((err) => { toast('⚠️ ' + err.message); loadUsers(); });
  }
  if (el.dataset.ufield && S.web) {
    const uid = el.closest('[data-uid]').dataset.uid;
    const f = el.dataset.ufield;
    const v = f === 'active' ? el.checked : el.value;
    return tt.admin.update(uid, { [f]: v }).then((u) => { toast(`✅ Saved ${u.name}`); loadUsers(); }).catch((err) => { toast('⚠️ ' + err.message); loadUsers(); });
  }
  if (el.dataset.prof) {
    const key = el.dataset.prof;
    const v = el.value.trim();
    if (v === (myProfile()[key] || '')) return;
    return saveProfile({ [key]: v });
  }
  const path = el.dataset.set;
  if (!path) return;
  let v;
  if (el.type === 'checkbox') v = el.checked;
  else if (el.type === 'number' || el.type === 'range') v = Number(el.value);
  else if (['timesheet.weeklyDay', 'timesheet.repeatMinutes'].includes(path)) v = Number(el.value);
  else v = el.value;
  if (path === 'theme' && ((v === 'sunset' && G.levelFromXp(S.game.xp) < 6) || (v === 'forest' && G.levelFromXp(S.game.xp) < 8))) {
    toast('🔒 Keep finishing tasks to unlock this theme!');
    el.value = S.settings.theme;
    return;
  }
  act('setSettings', setByPath(path, v));
}

async function onDrawerClick(e) {
  const day = e.target.closest('[data-recur-days] [data-day]');
  const t = allTasks().find((x) => x.id === ui.drawer);
  if (day && t) {
    const d = Number(day.dataset.day);
    const days = new Set(t.recur.days || []);
    days.has(d) ? days.delete(d) : days.add(d);
    return act('updateTask', { id: t.id, patch: { recur: { ...t.recur, days: [...days] } } });
  }
  const el = e.target.closest('[data-dact]');
  if (!el || !t) return;
  switch (el.dataset.dact) {
    case 'close': ui.showTicket = false; return closeDrawer();
    case 'ticket-show': ui.showTicket = true; return renderDrawer();
    case 'ticket-open': return tt.openUrl(el.dataset.url);
    case 'ticket-copy': {
      const tk = t.ticket;
      tt.copy(`[${tk.number}]${tk.system ? ' (' + tk.system + ')' : ''} ${t.title}${tk.status ? '\nStatus: ' + tk.status : ''}${tk.description ? '\n' + tk.description : ''}\nTime spent: ${T.minutesToText(minutesForTask(t.id))}`);
      return toast('📋 Ticket details copied');
    }
    case 'ticket-remove': ui.showTicket = false; act('updateTask', { id: t.id, patch: { ticket: null } }); return;
    case 'toggle': return completeTask(t.id);
    case 'focus': return startFocus(t.id);
    case 'delete': return deleteTask(t.id);
    case 'sub-toggle': return act('toggleSubtask', { id: t.id, subId: el.dataset.sub });
    case 'sub-del': return act('deleteSubtask', { id: t.id, subId: el.dataset.sub });
    case 'log': return logTime(t.id, Number(el.dataset.min));
    case 'log-del': return act('deleteTimeEntry', { entryId: el.dataset.entry });
    case 'set-est': return act('updateTask', { id: t.id, patch: { estimateMinutes: Number(el.dataset.min) } });
    case 'ai-decompose': {
      el.disabled = true;
      const oldTxt = el.textContent;
      el.textContent = '✨ Thinking…';
      try {
        const r = await tt.aiDecompose(t.id);
        if (r && r.steps && r.steps.length) {
          await act('addSubtasksBulk', { id: t.id, titles: r.steps });
          if (r.estimateMinutes && !t.estimateMinutes) await act('updateTask', { id: t.id, patch: { estimateMinutes: r.estimateMinutes } });
          toast(`✨ Added ${r.steps.length} subtasks`);
        } else toast('🤔 Could not generate new steps');
      } catch (err) { toast('⚠️ ' + err.message); }
      el.disabled = false;
      el.textContent = oldTxt;
      return;
    }
    case 'ai-draft': {
      el.disabled = true;
      try {
        const r = await tt.aiDraftUpdate(t.id);
        const box = $('#modalBox');
        $('#modal').classList.remove('hidden');
        box.innerHTML = `<div class="row" style="justify-content:space-between;align-items:center;margin-bottom:8px"><h3 style="margin:0">✉️ Client status update</h3><button class="x" id="duClose">✕</button></div>
          <textarea id="duText" class="input" rows="8" style="width:100%;text-align:left">${esc((r && r.text) || '')}</textarea>
          <div class="row" style="justify-content:flex-end;margin-top:10px"><button class="btn small" id="duCopy">📋 Copy</button></div>`;
        $('#duClose').onclick = () => $('#modal').classList.add('hidden');
        $('#duCopy').onclick = () => { tt.copy($('#duText').value); toast('📋 Update copied'); $('#modal').classList.add('hidden'); };
      } catch (err) { toast('⚠️ ' + err.message); }
      el.disabled = false;
      return;
    }
    case 'save-tpl': {
      const name = prompt('Playbook name:', t.title) || '';
      if (!name.trim()) return;
      await act('saveTemplate', {
        name: name.trim(), title: t.title, priority: t.priority, estimateMinutes: t.estimateMinutes || null,
        tags: t.tags, notes: t.notes, subtasks: t.subtasks.map((s) => s.title),
        ticketSystem: t.ticket ? t.ticket.system : '',
      });
      return toast(`📋 Saved playbook "${name.trim()}"`);
    }
    case 'att-del': return act('deleteAttachment', { id: t.id, attId: el.dataset.att });
    case 'att-zoom': {
      const att = (t.attachments || []).find((a) => a.id === el.dataset.att);
      if (!att) return;
      $('#modalBox').innerHTML = `<img src="${att.dataUrl}" style="max-width:100%;max-height:75vh;border-radius:10px"/><div style="margin-top:8px"><button class="btn small" onclick="document.getElementById('modal').classList.add('hidden')">Close</button></div>`;
      $('#modal').classList.remove('hidden');
      return;
    }
  }
}

// settings day pickers
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-days] [data-day]');
  if (!b) return;
  const path = b.closest('[data-days]').dataset.days;
  const d = Number(b.dataset.day);
  const days = new Set(getByPath(S.settings, path));
  days.has(d) ? days.delete(d) : days.add(d);
  act('setSettings', setByPath(path, [...days].sort()));
});

// ---------------- drag & drop ----------------
function bindDragDrop() {
  const c = $('#content');
  let dragId = null;
  c.addEventListener('dragstart', (e) => {
    const el = e.target.closest('[data-id]');
    if (!el) return;
    dragId = el.dataset.id;
    el.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', dragId);
  });
  c.addEventListener('dragend', (e) => {
    const el = e.target.closest('[data-id]');
    if (el) el.classList.remove('dragging');
    $$('.over').forEach((x) => x.classList.remove('over'));
  });
  c.addEventListener('dragover', (e) => {
    const zone = e.target.closest('[data-drop-status],[data-drop-day],.task-list');
    if (!zone) return;
    e.preventDefault();
    $$('.over').forEach((x) => x !== zone && x.classList.remove('over'));
    if (!zone.classList.contains('task-list')) zone.classList.add('over');
    // live reorder inside a list
    if (zone.classList.contains('task-list')) {
      const dragging = $('.task.dragging');
      const after = [...zone.querySelectorAll('.task:not(.dragging)')].find((el) => e.clientY < el.getBoundingClientRect().top + el.offsetHeight / 2);
      if (dragging && dragging.parentElement === zone) zone.insertBefore(dragging, after || null);
    }
  });
  c.addEventListener('drop', (e) => {
    e.preventDefault();
    const id = dragId || e.dataTransfer.getData('text/plain');
    const st = e.target.closest('[data-drop-status]');
    const day = e.target.closest('[data-drop-day]');
    const list = e.target.closest('.task-list');
    if (st) act('setStatus', { id, status: st.dataset.dropStatus });
    else if (day) {
      const t = allTasks().find((x) => x.id === id);
      const d = T.fromDayKey(day.dataset.dropDay);
      if (day.dataset.dropHour) {
        d.setHours(Number(day.dataset.dropHour), 0, 0, 0);
      } else if (t && t.due) {
        const old = new Date(t.due);
        d.setHours(old.getHours(), old.getMinutes(), 0, 0);
      } else d.setHours(23, 59, 0, 0);
      act('updateTask', { id, patch: { due: d.toISOString() } });
      toast(`📅 Scheduled for ${d.toLocaleDateString([], { weekday: 'short' })}${day.dataset.dropHour ? ' ' + T.fmtTime(d) : ''}`);
    } else if (list) {
      act('reorder', { ids: $$('.task', list).map((x) => x.dataset.id) });
    }
    dragId = null;
  });
}

// ---------------- keyboard ----------------
function bindKeyboard() {
  document.addEventListener('keydown', (e) => {
    const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName);
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      return openPalette();
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !typing) {
      e.preventDefault();
      tt.undo().then((ok) => toast(ok ? '↩ Undone' : 'Nothing to undo'));
      return;
    }
    if (e.key === 'Escape') {
      if (!$('#palette').classList.contains('hidden')) return closePalette();
      if (!$('#modal').classList.contains('hidden')) return $('#modal').classList.add('hidden');
      if (typing) return document.activeElement.blur();
      if (ui.drawer) return closeDrawer();
    }
    if (typing) return;
    const rows = $$('#content .task[data-id]');
    const idx = rows.findIndex((r) => r.dataset.id === ui.selected);
    if (e.key === 'n' || e.key === 'N') {
      e.preventDefault();
      if ($('#quickAddBox').classList.contains('hidden')) setView('today');
      $('#quickAdd').focus();
    } else if (e.key === '/') {
      e.preventDefault();
      $('#search').focus();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = rows[Math.max(0, Math.min(rows.length - 1, idx + (e.key === 'ArrowDown' ? 1 : -1)))];
      if (next) {
        ui.selected = next.dataset.id;
        rows.forEach((r) => r.classList.toggle('selected', r === next));
        next.scrollIntoView({ block: 'nearest' });
      }
    } else if (ui.selected && e.key === ' ') {
      e.preventDefault();
      completeTask(ui.selected, rows[idx]);
    } else if (ui.selected && e.key === 'Delete') deleteTask(ui.selected);
    else if (ui.selected && e.key === 'Enter') openDrawer(ui.selected);
    else if (ui.selected && (e.key === 'f' || e.key === 'F')) startFocus(ui.selected);
  });
}

// ---------------- command palette ----------------
let palItems = [];
let palIdx = 0;
function bindPalette() {
  const input = $('#paletteInput');
  input.addEventListener('input', renderPalette);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { palIdx = Math.min(palItems.length - 1, palIdx + 1); renderPalette(true); e.preventDefault(); }
    if (e.key === 'ArrowUp') { palIdx = Math.max(0, palIdx - 1); renderPalette(true); e.preventDefault(); }
    if (e.key === 'Enter' && palItems[palIdx]) { const it = palItems[palIdx]; closePalette(); it.run(); }
  });
  $('#palette').addEventListener('click', (e) => {
    if (e.target.id === 'palette') return closePalette();
    const it = e.target.closest('[data-i]');
    if (it) { const item = palItems[Number(it.dataset.i)]; closePalette(); item.run(); }
  });
}
function openPalette() {
  $('#palette').classList.remove('hidden');
  $('#paletteInput').value = '';
  palIdx = 0;
  renderPalette();
  $('#paletteInput').focus();
}
function closePalette() {
  $('#palette').classList.add('hidden');
}
function renderPalette(keepIdx) {
  const q = $('#paletteInput').value.toLowerCase().trim();
  const cmds = [
    { icon: '➕', label: 'New task', run: () => { setView('today'); $('#quickAdd').focus(); } },
    { icon: '🎲', label: 'What should I do next?', run: whatNext },
    { icon: '🧹', label: 'Morning triage (clear overdue)', run: openTriageModal },
    { icon: '📋', label: 'Task Playbooks (SOP templates)', run: openPlaybooksModal },
    { icon: '🛍️', label: 'Todo\'s Shop & Wardrobe', run: () => setView('badges') },
    { icon: '✨', label: 'Monthly Wrapped & Insights', run: () => setView('insights') },
    { icon: '🕒', label: 'Mark today\'s timesheet as updated', run: () => act('markTimesheet', { kind: 'daily' }) },
    { icon: '🗓️', label: 'Mark weekly timesheet as submitted', run: () => act('markTimesheet', { kind: 'weekly' }) },
    { icon: '↩', label: 'Undo', run: () => tt.undo() },
    { icon: '🌗', label: 'Toggle dark mode', run: () => act('setSettings', { theme: document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark' }) },
    { icon: '💬', label: `Chat with ${S.settings.companion.name}`, run: () => tt.emit({ type: 'open-chat' }) },
    ...Object.entries(VIEWS).map(([k, [label]]) => ({ icon: '→', label: 'Go to ' + label, run: () => setView(k) })),
  ];
  const tasks = S.tasks.filter((t) => t.status !== 'done').map((t) => ({ icon: PRI_ICON[t.priority], label: P.ticketLabel(t), hint: t.due ? T.fmtDue(t.due) : '', run: () => openDrawer(t.id) }));
  palItems = [...cmds, ...tasks].filter((x) => !q || x.label.toLowerCase().includes(q)).slice(0, 30);
  if (!keepIdx) palIdx = 0;
  $('#paletteList').innerHTML = palItems.map((x, i) => `<div class="pal-item ${i === palIdx ? 'active' : ''}" data-i="${i}"><span>${x.icon}</span>${esc(x.label)}<small>${esc(x.hint || '')}</small></div>`).join('') || '<div class="muted" style="padding:14px">No matches</div>';
  const a = $('.pal-item.active');
  if (a) a.scrollIntoView({ block: 'nearest' });
}

// ---------------- what next (slot machine) ----------------
function pickNext() {
  const now = new Date();
  const open = openTasks();
  if (!open.length) return null;
  const score = (t) => {
    let s = PRI_W[t.priority] * 10;
    if (T.isOverdue(t, now)) s += 25;
    if (t.due) s += Math.max(0, 20 - (new Date(t.due) - now) / 3600000);
    if (t.status === 'doing') s += 8;
    return s;
  };
  return open.sort((a, b) => score(b) - score(a))[0];
}
function whatNext() {
  const pick = pickNext();
  const box = $('#modalBox');
  $('#modal').classList.remove('hidden');
  if (!pick) {
    box.innerHTML = '<div style="font-size:44px">🏖️</div><h2>Nothing left to do!</h2><button class="btn" id="yayBtn">Yay</button>';
    $('#yayBtn').onclick = () => $('#modal').classList.add('hidden');
    return;
  }
  const titles = openTasks().map((t) => t.title);
  box.innerHTML = `<div style="font-size:40px">🎰</div><div class="muted">Picking your next task…</div><div class="slot" id="slot"></div><div id="slotBtns" class="row hidden" style="justify-content:center"><button class="btn" id="slotFocus">▶ Start focus</button><button class="btn ghost" id="slotOpen">Open</button><button class="btn ghost" id="slotAgain">Not now</button></div>`;
  let i = 0;
  let delay = 50;
  const spin = () => {
    $('#slot').textContent = titles[i++ % titles.length];
    delay *= 1.12;
    if (delay < 380) setTimeout(spin, delay);
    else {
      $('#slot').textContent = '👉 ' + pick.title;
      $('#slotBtns').classList.remove('hidden');
      burst(30);
      $('#slotFocus').onclick = () => { $('#modal').classList.add('hidden'); startFocus(pick.id); };
      $('#slotOpen').onclick = () => { $('#modal').classList.add('hidden'); openDrawer(pick.id); };
      $('#slotAgain').onclick = () => $('#modal').classList.add('hidden');
    }
  };
  spin();
}

// ---------------- focus timer & ambient soundscapes ----------------
const focus = { taskId: null, total: 0, left: 0, running: false, phase: 'focus', timer: null, started: 0 };
const ambient = { mode: 'off', vol: 0.3, stopFn: null };

function stopAmbient() {
  if (ambient.stopFn) { try { ambient.stopFn(); } catch {} ambient.stopFn = null; }
}

function startAmbient(mode) {
  stopAmbient();
  ambient.mode = mode;
  $$('#focusSoundBar [data-sound]').forEach((b) => b.classList.toggle('on', b.dataset.sound === mode));
  if (mode === 'off') return;
  try {
    audioCtx = audioCtx || new AudioContext();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const master = audioCtx.createGain();
    master.gain.value = ambient.vol * 0.35;
    master.connect(audioCtx.destination);
    ambient.master = master;

    const nodes = [];
    const timers = [];
    const makeNoise = (brown) => {
      const len = audioCtx.sampleRate * 2;
      const buf = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
      const data = buf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        if (brown) { last = (last + 0.02 * w) / 1.02; data[i] = last * 3.2; }
        else data[i] = w;
      }
      const src = audioCtx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      return src;
    };

    if (mode === 'brown' || mode === 'rain' || mode === 'cafe') {
      const src = makeNoise(mode === 'brown');
      const filter = audioCtx.createBiquadFilter();
      filter.type = mode === 'rain' ? 'bandpass' : 'lowpass';
      filter.frequency.value = mode === 'rain' ? 1100 : mode === 'cafe' ? 520 : 340;
      if (mode === 'rain') filter.Q.value = 0.7;
      src.connect(filter).connect(master);
      src.start();
      nodes.push(src);
      if (mode === 'cafe') {
        // Gentle warm café murmur modulation
        const lfo = audioCtx.createOscillator();
        const lfoGain = audioCtx.createGain();
        lfo.frequency.value = 0.25;
        lfoGain.gain.value = 180;
        lfo.connect(lfoGain).connect(filter.frequency);
        lfo.start();
        nodes.push(lfo);
      }
    } else if (mode === 'lofi') {
      // Soft ambient lo-fi chord drone (Cmaj9 pad)
      [130.81, 196.0, 246.94, 293.66].forEach((freq) => {
        const osc = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        const lp = audioCtx.createBiquadFilter();
        osc.type = 'triangle';
        osc.frequency.value = freq;
        lp.type = 'lowpass';
        lp.frequency.value = 420;
        g.gain.value = 0.08;
        osc.connect(lp).connect(g).connect(master);
        osc.start();
        nodes.push(osc);
      });
    }

    ambient.stopFn = () => {
      timers.forEach(clearInterval);
      nodes.forEach((n) => { try { n.stop(); n.disconnect(); } catch {} });
      try { master.disconnect(); } catch {}
    };
  } catch {}
}

function bindFocus() {
  $('#focusPause').onclick = () => {
    focus.running = !focus.running;
    $('#focusPause').textContent = focus.running ? '⏸ Pause' : '▶ Resume';
  };
  $('#focusStop').onclick = () => stopFocus(true);
  $('#focusSoundBar').addEventListener('click', (e) => {
    const b = e.target.closest('[data-sound]');
    if (b) startAmbient(b.dataset.sound);
  });
  $('#focusSoundVol').addEventListener('input', (e) => {
    ambient.vol = Number(e.target.value) || 0.3;
    if (ambient.master) ambient.master.gain.value = ambient.vol * 0.35;
  });
  $('#focusCoopBar').addEventListener('click', (e) => {
    const b = e.target.closest('[data-freact]');
    if (!b || !teamMode()) return;
    tt.api('POST', '/api/focus/react', { emoji: b.dataset.freact }).then(() => toast(`Sent ${b.dataset.freact} to Focus Room`)).catch(() => {});
  });
}
function startFocus(taskId, minutes, exactSeconds, endsAtIso) {
  const t = allTasks().find((x) => x.id === taskId) || (minutes ? { id: null, title: 'Focus session with the team', status: '' } : null);
  if (!t) return;
  const mins = minutes || S.settings.focusMinutes;
  focus.taskId = t.id;
  focus.phase = 'focus';
  focus.total = focus.left = exactSeconds || mins * 60;
  focusShare(mins, endsAtIso);
  focus.running = true;
  focus.elapsed = 0;
  $('#focusLabel').textContent = endsAtIso ? '🤝 Co-op Focus' : '🎯 Focus';
  $('#focusTask').textContent = t.title;
  $('#focusPause').textContent = '⏸ Pause';
  $('#focusCoopBar').classList.toggle('hidden', !teamMode());
  $('#focus').classList.remove('hidden');
  tt.emit({ type: 'focus-start', title: t.title, minutes: Math.max(1, Math.round(focus.left / 60)) });
  if (t.status === 'todo') act('setStatus', { id: t.id, status: 'doing' });
  clearInterval(focus.timer);
  focus.timer = setInterval(tickFocus, 1000);
  drawFocus();
}
function tickFocus() {
  if (!focus.running) return;
  focus.left--;
  if (focus.phase === 'focus') focus.elapsed++;
  if (focus.left <= 0) {
    if (focus.phase === 'focus') {
      act('logTime', { taskId: focus.taskId, minutes: Math.max(1, Math.round(focus.elapsed / 60)), source: 'focus' });
      tt.emit({ type: 'focus-done', minutes: Math.max(1, Math.round(focus.elapsed / 60)) });
      focusShare(0);
      chime(true);
      confetti(120);
      focus.phase = 'break';
      focus.total = focus.left = S.settings.breakMinutes * 60;
      focus.elapsed = 0;
      $('#focusLabel').textContent = '☕ Break time';
    } else {
      chime();
      return stopFocus(false);
    }
  }
  drawFocus();
}
function drawFocus() {
  const m = Math.floor(focus.left / 60);
  const s = focus.left % 60;
  $('#focusTime').textContent = `${T.pad(m)}:${T.pad(s)}`;
  $('#focusRing').style.strokeDashoffset = 603 * (1 - focus.left / focus.total);
  document.title = `${T.pad(m)}:${T.pad(s)} · ${focus.phase === 'focus' ? 'Focus' : 'Break'}`;
}
function stopFocus(logPartial) {
  clearInterval(focus.timer);
  stopAmbient();
  startAmbient('off');
  if (logPartial && focus.phase === 'focus' && focus.elapsed >= 60) {
    act('logTime', { taskId: focus.taskId, minutes: Math.round(focus.elapsed / 60), source: 'focus' });
    toast(`⏱ Logged ${T.minutesToText(Math.round(focus.elapsed / 60))} of focus`);
  }
  tt.emit({ type: 'focus-stop' });
  if (focus.phase === 'focus') focusShare(0);
  $('#focus').classList.add('hidden');
  document.title = 'Task Tracker';
}

// ---------------- toasts, sound, confetti ----------------
function toast(text, btnLabel, onBtn) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = `<span>${esc(text)}</span>${btnLabel ? `<button>${esc(btnLabel)}</button>` : ''}`;
  if (btnLabel) el.querySelector('button').onclick = () => { onBtn(); el.remove(); };
  $('#toasts').appendChild(el);
  while ($('#toasts').children.length > 3) $('#toasts').firstChild.remove();
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 260); }, 4200);
}

let audioCtx;
function chime(big) {
  if (!S.settings.sound) return;
  try {
    audioCtx = audioCtx || new AudioContext();
    const notes = big ? [523.25, 659.25, 783.99, 1046.5] : [659.25, 987.77];
    notes.forEach((f, i) => {
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      const t0 = audioCtx.currentTime + i * 0.09;
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(0.12, t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.5);
      o.connect(g).connect(audioCtx.destination);
      o.start(t0);
      o.stop(t0 + 0.55);
    });
  } catch {}
}

const cv = $('#confetti');
const cx = cv.getContext('2d');
let parts = [];
let raf = null;
function resizeCv() { cv.width = innerWidth; cv.height = innerHeight; }
addEventListener('resize', resizeCv);
resizeCv();
function spawn(n, x, y, spread) {
  const colors = ['#7c5cff', '#ec4899', '#f59e0b', '#10b981', '#38bdf8', '#f43f5e'];
  for (let i = 0; i < n; i++) {
    parts.push({
      x: x ?? Math.random() * cv.width, y: y ?? -10,
      vx: (Math.random() - 0.5) * spread, vy: y != null ? -Math.random() * 9 - 3 : Math.random() * 3 + 2,
      r: Math.random() * 6 + 4, c: colors[i % colors.length], a: Math.random() * Math.PI, va: (Math.random() - 0.5) * 0.3, life: 1,
    });
  }
  if (!raf) loop();
}
function confetti(n) { spawn(n, null, null, 4); }
function burst(n) { spawn(n, innerWidth / 2, innerHeight * 0.7, 12); }
function loop() {
  cx.clearRect(0, 0, cv.width, cv.height);
  parts.forEach((p) => {
    p.vy += 0.18; p.x += p.vx; p.y += p.vy; p.a += p.va; p.vx *= 0.99; p.life -= 0.006;
    cx.save(); cx.translate(p.x, p.y); cx.rotate(p.a); cx.globalAlpha = Math.max(0, p.life);
    cx.fillStyle = p.c; cx.fillRect(-p.r / 2, -p.r / 4, p.r, p.r / 2); cx.restore();
  });
  parts = parts.filter((p) => p.y < cv.height + 20 && p.life > 0);
  raf = parts.length ? requestAnimationFrame(loop) : (cx.clearRect(0, 0, cv.width, cv.height), null);
}

// redraw the dashboard chart for the new width
let dashResize = null;
addEventListener('resize', () => {
  if (ui.view !== 'dashboard') return;
  clearTimeout(dashResize);
  dashResize = setTimeout(render, 200);
});

/* Extra features of the tracker screen: mood check-in, stand-up, focus room, challenges, kudos,
   weekly recap, smart suggestions (calendar, email, habits), ticket SLA, Todo's wardrobe and calendar in the planner.
   Loaded just before tracker.js; uses its helpers (S, ui, act, esc, toast, render, ...) only once the app runs. */
const I = window.TTInsights;
const MOODS = [[1, '😫', 'Rough'], [2, '😕', 'Meh'], [3, '😐', 'Okay'], [4, '🙂', 'Good'], [5, '😄', 'Great']];
const fun = { focusRoom: [], challenges: null, cal: null, calKey: '', mail: [], loading: {}, mailbox: null, inbox: null };
const teamMode = () => !!(S && S.web && tt.api);
const isWorkday = (d = new Date()) => (S.settings.timesheet.dailyDays || [1, 2, 3, 4, 5]).includes(d.getDay());

async function funLoad(key, fn) {
  if (fun.loading[key]) return;
  fun.loading[key] = true;
  try {
    await fn();
  } catch (e) {
    console.warn(key, e.message);
  } finally {
    fun.loading[key] = false;
  }
  if (['today', 'suggest', 'planner', 'dashboard'].includes(ui.view)) render();
}
const loadFocusRoom = () => teamMode() && funLoad('focus', async () => { fun.focusRoom = await tt.api('GET', '/api/focus'); fun.focusAt = Date.now(); });
const loadChallenges = () => teamMode() && funLoad('challenges', async () => { fun.challenges = await tt.api('GET', '/api/challenges'); fun.challengesAt = Date.now(); });
function loadCalendar(from, to, force) {
  if (!tt.api) return;
  const key = from.toISOString() + '|' + to.toISOString() + '|' + (S.settings.calendar || {}).icsUrl;
  if (!force && fun.calKey === key && Date.now() - fun.calAt < 5 * 60000) return;
  fun.calKey = key;
  fun.calAt = Date.now();
  funLoad('cal', async () => { fun.cal = await tt.api('GET', `/api/calendar?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`); });
}
// ---------- mailbox ----------
const loadMailbox = () => tt.api && funLoad('mailbox', async () => {
  fun.mailboxAt = Date.now();
  try { fun.mailbox = await tt.api('GET', '/api/mail'); } catch (e) { fun.mailbox = { configured: {}, unavailable: e.message }; }
});
function loadInbox(force) {
  if (!tt.api || !fun.mailbox || !fun.mailbox.connected) return;
  if (!force && fun.inboxAt && Date.now() - fun.inboxAt < 10 * 60000) return;
  fun.inboxAt = Date.now();
  funLoad('inbox', async () => {
    try { fun.inbox = await tt.api('GET', '/api/mail/suggestions'); } catch (e) { fun.inbox = { error: e.message, suggestions: [] }; loadMailbox(); }
  });
}
let mailPoll = null;
function pollMailSignIn() {
  clearInterval(mailPoll);
  mailPoll = setInterval(async () => {
    try {
      fun.mailbox = await tt.api('GET', '/api/mail');
      const p = fun.mailbox.pending;
      if (fun.mailbox.connected || !p || p.state !== 'pending') {
        clearInterval(mailPoll);
        if (fun.mailbox.connected) { toast(`📬 Mailbox connected: ${fun.mailbox.connected.email}`); tt.emit({ type: 'say', text: "Your mailbox is connected! I'll look for requests in new emails and suggest them as tasks. I never add anything without you.", mood: 'happy', gesture: 'thumbs' }); loadInbox(true); }
        else if (p && p.state === 'error') toast('⚠️ ' + p.error);
      }
      if (ui.view === 'suggest') render();
    } catch { clearInterval(mailPoll); }
  }, 3000);
}

// refresh the live team bits every minute while the app is open
setInterval(() => {
  if (typeof S === 'undefined' || !S || document.hidden) return;
  if (ui.view === 'today') { loadFocusRoom(); if (Date.now() - (fun.challengesAt || 0) > 5 * 60000) loadChallenges(); }
}, 60000);

// ---------------- Today: cards on top ----------------
function funTodayTop() {
  if (!S) return '';
  const today = T.dayKey();
  let html = '';
  // 1. mood check-in (private)
  if (S.settings.moodCheckin !== false && (S.moods || {})[today] === undefined) {
    html += `<div class="panel fun-card mood-card"><div><b>How are you feeling today?</b><div class="muted small">Private: only you see your answer.${S.web ? ' Managers only ever see team totals.' : ''}</div></div>
      <div class="mood-row">${MOODS.map(([n, e, l]) => `<button data-act="fun-mood" data-v="${n}" title="${l}" aria-label="${l}">${e}<small>${l}</small></button>`).join('')}<button class="chip-btn" data-act="fun-mood-skip">Skip</button></div></div>`;
  }
  // 2. stand-up card on workday mornings
  const hidden = localStorage.ttStandupHidden === today;
  if (S.settings.standupCard !== false && isWorkday() && !(S.standups || {})[today] && !hidden && new Date().getHours() < 14) html += standupCard();
  // 3. focus room and challenges (team server)
  if (teamMode()) {
    if (!fun.focusAt) loadFocusRoom();
    if (!fun.challengesAt) loadChallenges();
    const others = (fun.focusRoom || []).filter((f) => !f.me);
    if (others.length) {
      html += `<div class="panel fun-card focus-room"><div><b>🎧 Focus room</b><div class="muted small">${others.length === 1 ? '1 person is' : others.length + ' people are'} focusing right now</div></div>
        <div class="fr-people">${others.map((f) => `<span class="fr-person" title="${esc(f.name)}">${esc(f.avatar)} ${esc(f.name.split(' ')[0])} <small>${Math.max(1, Math.round((new Date(f.endsAt) - Date.now()) / 60000))}m</small></span>`).join('')}</div>
        <button class="btn small" data-act="fun-join-focus" data-end="${esc(others[0].endsAt)}">Join them</button></div>`;
    }
    const active = (fun.challenges || []).filter((c) => c.status === 'active' || (c.status === 'won' && T.dayKey() <= c.endDay));
    if (active.length) html += `<div class="challenge-list">${active.slice(0, 3).map(challengeCard).join('')}</div>`;
  }
  // 4. suggestions teaser
  if (!fun.mailboxAt && tt.api) loadMailbox();
  else if (fun.mailbox && fun.mailbox.connected) loadInbox();
  const tips = I.suggestions(S).length + ((fun.cal && fun.cal.suggestions) || []).length + ((fun.inbox && fun.inbox.suggestions) || []).length;
  if (tips) html += `<button class="tip-teaser" data-act="fun-open-suggest">💡 ${tips} suggestion${tips === 1 ? '' : 's'} for you <span>See them →</span></button>`;
  if (S.settings.calendar && S.settings.calendar.icsUrl && !fun.cal) loadCalendar(T.startOfWeek(new Date()), T.addDays(T.startOfWeek(new Date()), 14));
  return html;
}

function lastWorkday() {
  for (let i = 1; i <= 7; i++) { const d = T.addDays(new Date(), -i); if (isWorkday(d)) return d; }
  return T.addDays(new Date(), -1);
}
function standupCard() {
  const prev = T.dayKey(lastWorkday());
  const doneBefore = S.tasks.filter((t) => t.status === 'done' && t.completedAt && T.dayKey(t.completedAt) === prev).map((t) => '- ' + t.title);
  const todayList = openTasks().filter((t) => (t.due && (T.isDueToday(t) || T.isOverdue(t))) || t.status === 'doing').slice(0, 8).map((t) => '- ' + t.title);
  return `<div class="panel fun-card standup"><h3>📣 Morning stand-up <small class="muted">${S.web ? 'Your manager sees it' : 'Copy it to your team chat'}</small></h3>
    <div class="standup-grid">
      <label><span>Yesterday I finished</span><textarea id="suYesterday" rows="3">${esc(doneBefore.join('\n'))}</textarea></label>
      <label><span>Today I'll work on</span><textarea id="suToday" rows="3">${esc(todayList.join('\n'))}</textarea></label>
      <label><span>Blockers</span><textarea id="suBlockers" rows="3" placeholder="Anything in your way? (optional)"></textarea></label>
    </div>
    <div class="row" style="margin-top:8px;justify-content:flex-end"><button class="btn ghost small" data-act="fun-standup-hide">Not today</button><button class="btn ghost small" data-act="fun-standup-copy">📋 Copy</button><button class="btn small" data-act="fun-standup-post">📣 Post stand-up</button></div></div>`;
}
const standupText = (y, t, b) => `Yesterday:\n${y || '-'}\n\nToday:\n${t || '-'}${b ? `\n\nBlockers:\n${b}` : ''}`;

function challengeCard(c) {
  const icon = c.status === 'won' ? '🏆' : c.kind === 'clear_overdue' ? '🧹' : c.kind === 'timesheet' ? '🕒' : '🏁';
  const detail = c.kind === 'finish' ? `${c.value} of ${c.target} tasks` : c.kind === 'clear_overdue' ? `${c.value} overdue left` : `${c.value}% of timesheets updated`;
  const daysLeft = Math.round((new Date(c.endDay + 'T23:59') - Date.now()) / 86400000);
  return `<div class="panel challenge ${c.status}"><div class="ch-top"><b>${icon} ${esc(c.label)}</b><span class="muted small">${c.status === 'won' ? 'Won! 🎉' : c.status === 'ended' ? 'Ended' : daysLeft <= 0 ? 'Ends today' : `${daysLeft} day${daysLeft === 1 ? '' : 's'} left`}</span></div>
    <div class="ch-bar" role="progressbar" aria-valuenow="${c.pct}" aria-valuemin="0" aria-valuemax="100"><i style="width:${c.pct}%"></i></div>
    <div class="muted small">${detail} · ${c.team ? 'Team ' + esc(c.team) : 'Everyone'} · ${c.people} people${c.mine ? ` · <button class="linkish" data-act="fun-challenge-del" data-id="${esc(c.id)}">Remove</button>` : ''}</div></div>`;
}

// ---------------- task rows: SLA and kudos ----------------
function slaChip(t) {
  const s = I.sla(t);
  if (!s) return '';
  const icon = { ok: '⏳', warn: '⚠️', serious: '🔥', breached: '🚨' }[s.level];
  return `<span class="chip sla sla-${s.level}" title="Resolve by ${esc(new Date(t.ticket.slaDue).toLocaleString())}">${icon} ${esc(s.text)}</span>`;
}
function kudosBits(t) {
  if (!S.web) return '';
  const k = t.kudos || [];
  const holder = t.assigneeId || t.ownerId;
  const mine = k.some((x) => x.from === S.me.id);
  if (t.status !== 'done') return '';
  if (holder === S.me.id) return k.length ? `<span class="chip kudos" title="${esc(k.map((x) => userName(x.from)).join(', '))}">👏 ${k.length}</span>` : '';
  return `<button class="chip kudos-btn ${mine ? 'on' : ''}" data-act="fun-kudos" title="${mine ? 'Take back your kudos' : `Say great job to ${esc(userName(holder))}`}">👏 ${k.length || ''}${mine ? ' You' : ' Kudos'}</button>`;
}

// ---------------- weekly recap (Timesheet) ----------------
function recapPanel() {
  const r = I.weeklyRecap(S);
  const wk = T.weekKey(new Date());
  const submitted = S.timesheet.weekly[wk];
  const tile = (v, l) => `<div class="kpi"><div class="kpi-value">${v}</div><div class="kpi-label">${l}</div></div>`;
  return `<div class="panel recap"><h3>📊 This week so far <small class="muted">${esc(new Date(r.from + 'T12:00').toLocaleDateString([], { day: 'numeric', month: 'short' }))} to ${esc(new Date(r.to + 'T12:00').toLocaleDateString([], { day: 'numeric', month: 'short' }))}</small></h3>
    <div class="kpis recap-kpis">${tile(r.done, 'finished')}${tile(r.onTimePct === null ? '–' : r.onTimePct + '%', 'on time')}${tile(T.minutesToText(r.minutes) || '0m', 'logged')}${tile('🔥 ' + r.streak, 'day streak')}${tile(r.busiest ? r.busiest.name.slice(0, 3) : '–', 'busiest day')}</div>
    ${r.topWork.length ? `<div class="recap-work">${r.topWork.map((w) => `<div class="hbar" style="cursor:default"><span class="hbar-name" title="${esc(w.title)}">${esc(w.title)}</span><div class="hbar-track"><i class="hbar-fill" style="width:${Math.round((w.minutes / r.topWork[0].minutes) * 100)}%"></i></div><span class="hbar-val">${T.minutesToText(w.minutes)}</span></div>`).join('')}</div>` : '<div class="muted small">No time logged yet this week. Use ▶ Focus on a task or add time below.</div>'}
    <div class="row" style="margin-top:12px;justify-content:flex-end"><button class="btn ghost small" data-act="fun-recap-copy">📋 Copy recap</button>${submitted ? '<span class="chip low">✅ Weekly timesheet submitted</span>' : '<button class="btn small" data-act="fun-recap-submit">🗓️ Copy and submit weekly timesheet</button>'}</div></div>`;
}

// ---------------- suggestions view ----------------
function viewSuggest() {
  const tips = I.suggestions(S);
  const cal = S.settings.calendar && S.settings.calendar.icsUrl;
  if (cal) loadCalendar(T.startOfWeek(new Date()), T.addDays(T.startOfWeek(new Date()), 14));
  const calSugs = (fun.cal && fun.cal.suggestions) || [];
  const sugRow = (s, i, src) => `<div class="sug-row" data-src="${src}" data-i="${i}">
      <div class="sug-main"><b>${esc(s.title)}</b><div class="muted small">${s.due ? '📅 ' + esc(T.fmtDue(s.due)) + ' · ' : ''}${s.priority === 'high' ? '🔴 High · ' : ''}${s.ticket && s.ticket.number ? '🎫 ' + esc(s.ticket.number) + ' · ' : ''}${esc(s.why || '')}</div></div>
      ${s.link ? '<button class="mini" data-act="fun-sug-open" title="Open the email">✉️ ↗</button>' : ''}<button class="btn small" data-act="fun-sug-add">➕ Add</button><button class="mini" data-act="fun-sug-ignore" title="Ignore">✕</button></div>`;
  return `<div class="suggest-page">
    <div class="panel"><h3>💡 Smart suggestions <small class="muted">from how you plan and finish your work</small></h3>
      ${tips.length ? tips.map((t) => `<div class="sug-row"><div class="sug-ico">${t.icon}</div><div class="sug-main">${esc(t.text)}</div>${t.apply ? `<button class="btn small" data-act="fun-tip-apply" data-id="${esc(t.id)}">${esc(t.applyLabel || 'Apply')}</button>` : ''}<button class="mini" data-act="fun-tip-dismiss" data-id="${esc(t.id)}" title="Dismiss">✕</button></div>`).join('')
        : '<div class="muted">Nothing to suggest right now. As you move, snooze and finish tasks, Todo learns your patterns and suggests better plans here.</div>'}
    </div>

    <div class="panel"><h3>📅 From your calendar</h3>
      ${!cal ? `<div class="muted small" style="margin-bottom:8px">Connect your calendar to see meetings in the Week planner and get tasks like "Prepare for steering committee". Use your calendar's private link: in Outlook, <b>Settings → Calendar → Shared calendars → Publish a calendar</b> (copy the ICS link); in Google Calendar, <b>Settings → your calendar → Secret address in iCal format</b>.</div>
          <div class="row"><input id="calUrl" class="input" placeholder="https://… .ics or webcal://…" style="flex:1;min-width:200px"/><button class="btn small" data-act="fun-cal-save">Connect</button></div>`
        : fun.cal && fun.cal.error ? `<div class="od">⚠️ ${esc(fun.cal.error)}</div><div class="row" style="margin-top:8px"><button class="btn ghost small" data-act="fun-cal-refresh">↻ Try again</button><button class="btn ghost small" data-act="fun-cal-remove">Disconnect</button></div>`
        : !fun.cal ? '<div class="muted">Reading your calendar…</div>'
        : `${calSugs.length ? calSugs.map((s, i) => sugRow(s, i, 'cal')).join('') : '<div class="muted">No new tasks from your next two weeks of meetings.</div>'}
          <div class="row" style="margin-top:8px"><span class="muted small" style="flex:1">${fun.cal.events.length} calendar item${fun.cal.events.length === 1 ? '' : 's'} in the next two weeks.</span><button class="btn ghost small" data-act="fun-cal-refresh">↻ Refresh</button><button class="btn ghost small" data-act="fun-cal-remove">Disconnect</button></div>`}
    </div>

    ${inboxPanel(sugRow)}

    <div class="panel"><h3>📨 From an email</h3>
      <div class="muted small" style="margin-bottom:8px">Paste an email (subject and body). Todo picks out what you're asked to do, with dates, ticket numbers and urgency. The email is read on this device only and is not saved.</div>
      <textarea id="mailText" class="input" rows="6" placeholder="Subject: Payex refunds failing&#10;&#10;Hi, could you check the failed refunds for INC0012345 by tomorrow 11am? It is urgent.">${esc(fun.mailText || '')}</textarea>
      <div class="row" style="margin-top:8px;justify-content:flex-end">${fun.mail.length ? '<button class="btn ghost small" data-act="fun-mail-addall">➕ Add all</button>' : ''}<button class="btn small" data-act="fun-mail-scan">🔍 Find tasks</button></div>
      ${fun.mail.map((s, i) => sugRow(s, i, 'mail')).join('')}
    </div></div>`;
}

// ---------------- Todo's wardrobe (Badges) ----------------
function wardrobePanel() {
  const have = I.unlockedOutfits(S);
  const pick = S.settings.companion.outfit || 'auto';
  const wearing = I.outfitFor(S);
  const card = (id, icon, name, how, unlocked) => `<button class="badge-card outfit ${unlocked ? '' : 'locked'} ${pick === id ? 'on' : ''}" ${unlocked ? `data-act="fun-outfit" data-v="${id}"` : 'disabled'} title="${esc(how)}"><div class="ico">${icon}</div><b>${esc(name)}</b><small>${unlocked ? (pick === id ? 'Wearing' : 'Tap to wear') : esc(how)}</small></button>`;
  return `<div class="group-title" style="margin-top:26px">👗 ${esc(S.settings.companion.name)}'s wardrobe <span class="count">${have.length}/${I.OUTFITS.length}</span></div>
    <div class="muted small" style="margin:-4px 0 10px">Wearing now: ${wearing ? esc((I.OUTFITS.find((o) => o.id === wearing) || { name: wearing }).name) : 'nothing'}. Seasonal outfits appear by themselves at the right time of year.</div>
    <div class="badges">${card('auto', '✨', 'Automatic', 'Seasonal outfit or the best one unlocked', true)}${card('none', '🙅', 'Nothing', '', true)}${I.OUTFITS.map((o) => card(o.id, o.icon, o.name, o.how, have.includes(o.id))).join('')}</div>`;
}

// ---------------- Week planner: calendar events ----------------
function calBlocks(dayKey) {
  if (!fun.cal || !fun.cal.events) return '';
  const evs = fun.cal.events.filter((e) => T.dayKey(e.start) === dayKey || (e.allDay && T.dayKey(e.start) <= dayKey && T.dayKey(new Date(new Date(e.end) - 1)) >= dayKey));
  return evs.map((e) => `<div class="cal-ev ${e.free ? 'free' : ''}" title="${esc(e.title)}${e.location ? ' · ' + esc(e.location) : ''}"><span>${e.allDay ? 'All day' : esc(new Date(e.start).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }))}</span> ${esc(e.title)}</div>`).join('');
}
function plannerCalendarLoad(start) {
  if (S.settings.calendar && S.settings.calendar.icsUrl) loadCalendar(start, T.addDays(start, 14));
}

// ---------------- Dashboard: stand-ups, mood, challenges ----------------
const dashFun = { standups: null, mood: null, day: null };
function dashStandups() {
  const day = ui.suDay || T.dayKey();
  if (dashFun.day !== day) { dashFun.day = day; dashFun.standups = null; funLoad('standups', async () => { dashFun.standups = await tt.api('GET', '/api/standups?day=' + day); }); }
  const list = dashFun.standups;
  const posted = list ? list.filter((x) => x.standup).length : 0;
  return `<div class="dash-filters"><input class="input" type="date" id="suDay" value="${esc(day)}" max="${T.dayKey()}"/><span class="muted small">${list ? `${posted} of ${list.length} posted` : ''}</span></div>
    ${!list ? '<div class="muted" style="padding:20px">Loading…</div>' : `<div class="standup-list">${list.map((p) => `<div class="panel su-person ${p.standup ? '' : 'missing'}">
      <div class="su-head"><span class="me-avatar">${esc(p.avatar)}</span><b>${esc(p.name)}</b>${p.team ? `<span class="chip">${esc(p.team)}</span>` : ''}${p.status ? `<span class="chip">${esc(p.status)}</span>` : ''}<span class="muted small" style="margin-left:auto">${p.standup ? esc(new Date(p.standup.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })) : 'Not posted'}</span></div>
      ${p.standup ? `<div class="su-cols"><div><small>Yesterday</small><pre>${esc(p.standup.yesterday || '–')}</pre></div><div><small>Today</small><pre>${esc(p.standup.today || '–')}</pre></div><div class="${p.standup.blockers ? 'blocker' : ''}"><small>${p.standup.blockers ? '⚠️ Blockers' : 'Blockers'}</small><pre>${esc(p.standup.blockers || 'None')}</pre></div></div>` : ''}
    </div>`).join('')}</div>`}`;
}
function dashMood() {
  if (!dashFun.mood) funLoad('mood', async () => { dashFun.mood = await tt.api('GET', '/api/mood-trend?days=14'); });
  const m = dashFun.mood;
  if (!m) return '<div class="muted" style="padding:20px">Loading…</div>';
  const shown = m.days.filter((d) => d.avg !== null);
  return `<div class="panel"><h3>🙂 Team mood, last 14 days</h3>
    <div class="muted small" style="margin-bottom:12px">Answers are private. You see a day's average only when at least ${m.minAnswers} people answered, so nobody's mood can be singled out. ${m.people} people in your view.</div>
    <div class="mood-chart">${m.days.map((d) => `<div class="mc-col" title="${esc(d.day)}: ${d.avg === null ? `${d.answers} answer${d.answers === 1 ? '' : 's'} (not enough to show)` : `average ${d.avg} from ${d.answers} answers`}">
      <div class="mc-bar-wrap">${d.avg === null ? '<div class="mc-none">·</div>' : `<span class="mc-val">${MOODS[Math.round(d.avg) - 1][1]}</span><div class="mc-bar" style="height:${(d.avg / 5) * 100}%"></div>`}</div>
      <small>${esc(new Date(d.day + 'T12:00').toLocaleDateString([], { weekday: 'narrow' }))}</small></div>`).join('')}</div>
    ${shown.length ? '' : '<div class="muted small" style="margin-top:8px">Not enough answers yet to show any day.</div>'}
    <details class="as-table"><summary>Show as a table</summary><table class="ts-table"><thead><tr><th>Day</th><th>Answers</th><th>Average (1–5)</th></tr></thead><tbody>${m.days.slice().reverse().map((d) => `<tr><td>${esc(d.day)}</td><td>${d.answers}</td><td>${d.avg === null ? 'not shown' : d.avg}</td></tr>`).join('')}</tbody></table></details></div>`;
}
function dashChallenges() {
  if (!fun.challengesAt) loadChallenges();
  const teams = (dash && dash.teamsAvailable ? dash.teamsAvailable.filter(Boolean) : []);
  const end = T.dayKey(T.addDays(new Date(), 4));
  return `<div class="panel"><h3>🏁 Start a team challenge</h3>
      <div class="form-grid">
        <label class="fg"><span>Challenge</span><select id="chKind"><option value="finish">Finish a number of tasks</option><option value="clear_overdue">Clear all overdue tasks</option><option value="timesheet">Everyone updates timesheets daily</option></select></label>
        <label class="fg"><span>Tasks to finish</span><input id="chTarget" class="input" type="number" min="1" value="20"/></label>
        <label class="fg"><span>Ends on</span><input id="chEnd" class="input" type="date" min="${T.dayKey()}" value="${end}"/></label>
        ${has('all') ? `<label class="fg"><span>Team</span><select id="chTeam"><option value="">Everyone</option>${teams.map((t) => `<option>${esc(t)}</option>`).join('')}</select></label>` : `<label class="fg"><span>Team</span><input class="input" disabled value="${esc(S.me.team || 'Everyone')}"/></label>`}
        <label class="fg wide" style="grid-column:1/-1"><span>Name <small>(optional)</small></span><input id="chTitle" class="input" maxlength="80" placeholder="e.g. Clear the decks before the holidays"/></label>
      </div>
      <div class="row" style="margin-top:10px;justify-content:flex-end"><button class="btn small" data-act="fun-challenge-add">🏁 Start challenge</button></div>
      <div class="muted small" style="margin-top:6px">Everyone in the team is told, sees progress on their Today screen, and gets +50 XP and the Team Player badge when you win.</div></div>
    <div class="challenge-list" style="margin-top:14px">${fun.challenges ? fun.challenges.map(challengeCard).join('') || '<div class="muted">No challenges yet.</div>' : '<div class="muted">Loading…</div>'}</div>`;
}

// ---------------- clicks ----------------
async function funAct(el) {
  const a = el.dataset.act;
  const today = T.dayKey();
  if ($('#mailText')) fun.mailText = $('#mailText').value; // survives redraws
  try {
    switch (a) {
      case 'fun-mood': {
        const m = Number(el.dataset.v);
        await act('setMood', { day: today, mood: m });
        const say = { 1: "I'm sorry today feels rough. Let's keep it light: pick just one small task, and take breaks. 💙", 2: "Thanks for telling me. One step at a time today, okay?", 3: 'Okay is okay! Let\'s find a good rhythm.', 4: 'Nice! Let\'s make it a good one. 💪', 5: 'Love that energy! Let\'s get things done! 🎉' }[m];
        tt.emit({ type: 'say', text: say, mood: m <= 2 ? 'calm' : 'happy', gesture: m >= 4 ? 'thumbs' : 'nod' });
        return;
      }
      case 'fun-mood-skip': return act('skipMood', { day: today });
      case 'fun-standup-hide': localStorage.ttStandupHidden = today; return render();
      case 'fun-standup-copy': tt.copy(standupText($('#suYesterday').value, $('#suToday').value, $('#suBlockers').value)); return toast('📋 Stand-up copied. Paste it in your team chat.');
      case 'fun-standup-post': {
        const su = { yesterday: $('#suYesterday').value, today: $('#suToday').value, blockers: $('#suBlockers').value };
        await act('saveStandup', { day: today, ...su });
        tt.copy(standupText(su.yesterday, su.today, su.blockers));
        toast(S.web ? '📣 Stand-up posted (and copied) · +5 XP' : '📣 Stand-up saved and copied · +5 XP');
        tt.emit({ type: 'say', text: su.blockers.trim() ? "Stand-up posted. I've noted your blocker, hope it clears up soon!" : 'Stand-up posted. Have a great day! ☀️', gesture: 'thumbs', mood: 'happy' });
        return;
      }
      case 'fun-join-focus': {
        const mins = Math.max(5, Math.round((new Date(el.dataset.end) - Date.now()) / 60000));
        return startFocus(ui.selected || null, mins);
      }
      case 'fun-challenge-del': await tt.api('DELETE', '/api/challenges/' + encodeURIComponent(el.dataset.id)); return loadChallenges();
      case 'fun-challenge-add': {
        await tt.api('POST', '/api/challenges', { kind: $('#chKind').value, target: Number($('#chTarget').value), endDay: $('#chEnd').value, team: $('#chTeam') ? $('#chTeam').value : '', title: $('#chTitle').value });
        toast('🏁 Challenge started. The team has been told!');
        return loadChallenges();
      }
      case 'fun-kudos': {
        const id = el.closest('[data-id]').dataset.id;
        const r = await tt.api('POST', '/api/kudos', { taskId: id });
        if (r.given) { toast('👏 Kudos sent!'); burst(30); }
        return;
      }
      case 'fun-recap-copy': tt.copy(I.recapText(I.weeklyRecap(S))); return toast('📋 Recap copied. Paste it into your timesheet.');
      case 'fun-recap-submit': {
        tt.copy(I.recapText(I.weeklyRecap(S)));
        const url = S.settings.timesheet.url;
        if (url) tt.openUrl(url);
        await act('markTimesheet', { kind: 'weekly' });
        return toast(url ? '📋 Recap copied and your timesheet opened. Marked as submitted.' : '📋 Recap copied. Marked as submitted.');
      }
      case 'fun-open-suggest': return setView('suggest');
      case 'fun-tip-apply': {
        const tip = I.suggestions(S).find((t) => t.id === el.dataset.id);
        if (!tip || !tip.apply) return;
        await act(tip.apply.name, tip.apply.payload);
        await act('dismissTip', { id: tip.id });
        return toast('✅ Done. ' + (tip.applyLabel || ''));
      }
      case 'fun-tip-dismiss': return act('dismissTip', { id: el.dataset.id });
      case 'fun-cal-save': {
        const url = $('#calUrl').value.trim();
        if (!/^(https|webcal):\/\//i.test(url)) return toast('⚠️ Paste the calendar link that starts with https:// or webcal://');
        await act('setSettings', { calendar: { icsUrl: url } });
        fun.cal = null;
        fun.calKey = '';
        toast('📅 Calendar connected. Reading it…');
        return render();
      }
      case 'fun-cal-refresh': fun.calKey = ''; fun.cal = null; return render();
      case 'fun-cal-remove': await act('setSettings', { calendar: { icsUrl: '' } }); fun.cal = null; return render();
      case 'fun-mail-scan': {
        const text = $('#mailText').value;
        fun.mail = I.emailTasks(text);
        fun.mailText = text;
        if (!fun.mail.length) toast("🤔 I couldn't find anything you're asked to do in that email.");
        return render();
      }
      case 'fun-mail-addall': {
        for (const s of fun.mail) await addSuggestion(s);
        toast(`➕ Added ${fun.mail.length} task${fun.mail.length === 1 ? '' : 's'}`);
        fun.mail = [];
        fun.mailText = '';
        return render();
      }
      case 'fun-sug-open': {
        const row = el.closest('.sug-row');
        const s = ((fun.inbox && fun.inbox.suggestions) || [])[Number(row.dataset.i)];
        if (s && /^https:\/\//.test(s.link)) tt.openUrl(s.link);
        return;
      }
      case 'fun-mbx-connect': {
        const r = await tt.api('POST', '/api/mail/connect', { provider: el.dataset.v });
        fun.mailbox = { ...(fun.mailbox || {}), pending: r };
        if (r.provider === 'google') tt.openUrl(r.url);
        pollMailSignIn();
        return render();
      }
      case 'fun-mbx-code': {
        const p = fun.mailbox && fun.mailbox.pending;
        if (!p) return;
        tt.copy(p.userCode);
        tt.openUrl(p.url);
        return toast('📋 Code copied. Paste it on the Microsoft page that just opened.');
      }
      case 'fun-mbx-cancel': clearInterval(mailPoll); fun.mailbox.pending = null; return render();
      case 'fun-mbx-check': loadInbox(true); return render();
      case 'fun-mbx-disconnect': {
        await tt.api('POST', '/api/mail/disconnect', {});
        fun.inbox = null;
        fun.mailbox = null;
        toast('📭 Mailbox disconnected');
        await loadMailbox();
        return;
      }
      case 'fun-mbx-secret': {
        await tt.api('POST', '/api/mail/secret', { secret: $('#gSecret').value });
        $('#gSecret').value = '';
        toast('🔒 Saved, encrypted on this PC');
        return loadMailbox();
      }
      case 'fun-sug-add':
      case 'fun-sug-ignore': {
        const row = el.closest('.sug-row');
        const list = row.dataset.src === 'mail' ? fun.mail : row.dataset.src === 'inbox' ? (fun.inbox && fun.inbox.suggestions) || [] : (fun.cal && fun.cal.suggestions) || [];
        const s = list[Number(row.dataset.i)];
        if (!s) return;
        if (a === 'fun-sug-add') { await addSuggestion(s); toast('➕ Added: ' + s.title); }
        list.splice(Number(row.dataset.i), 1);
        if (row.dataset.src === 'cal' || row.dataset.src === 'inbox') await act('dismissTip', { id: s.key });
        if ($('#mailText')) fun.mailText = $('#mailText').value;
        return render();
      }
      case 'fun-outfit': await act('setSettings', { companion: { outfit: el.dataset.v } }); return toast('👗 Outfit changed');
    }
  } catch (err) {
    toast('⚠️ ' + err.message);
  }
}
function addSuggestion(s) {
  const notes = s.why ? `From ${s.source === 'email' ? (s.subject ? `the email "${s.subject}"` : 'an email') : 'your calendar'}: ${s.why}${s.link ? '\n' + s.link : ''}` : '';
  return act('addTask', { title: s.title, due: s.due || null, priority: s.priority || 'medium', tags: [], ticket: s.ticket || null, notes });
}

// ---------------- Suggestions: from your inbox ----------------
function inboxPanel(sugRow) {
  if (!tt.api) return '';
  if (!fun.mailboxAt) { loadMailbox(); return '<div class="panel"><h3>📬 From your inbox</h3><div class="muted">Checking…</div></div>'; }
  const m = fun.mailbox || { configured: {} };
  const head = '<h3>📬 From your inbox <small class="muted">read-only: Todo only reads, never sends, moves or deletes mail</small></h3>';
  const p = m.pending;
  if (m.connected) {
    loadInbox();
    const box = fun.inbox;
    const list = (box && box.suggestions) || [];
    return `<div class="panel">${head}
      <div class="row" style="margin-bottom:8px;align-items:center"><span class="chip">${m.connected.provider === 'google' ? 'Gmail' : 'Outlook'} · ${esc(m.connected.email)}</span><span class="muted small" style="flex:1">${box && !box.error ? `Looked at ${box.scanned} email${box.scanned === 1 ? '' : 's'} from the last ${box.days} days.` : ''}</span>
        <button class="btn ghost small" data-act="fun-mbx-check">↻ Check now</button><button class="btn ghost small" data-act="fun-mbx-disconnect">Disconnect</button></div>
      ${!box ? '<div class="muted">Reading your inbox…</div>' : box.error ? `<div class="od">⚠️ ${esc(box.error)}</div>` : list.length ? list.map((s, i) => sugRow(s, i, 'inbox')).join('') : '<div class="muted">No requests found in your recent email. 🎉</div>'}
      <div style="margin-top:10px">${sw('mail.autoCheck', 'Tell me about new requests', 'Checks every 30 minutes, not in quiet hours')}${sel('mail.days', 'Look back', [['1', '1 day'], ['3', '3 days'], ['7', '1 week'], ['14', '2 weeks']])}</div></div>`;
  }
  if (p && p.state === 'pending' && p.provider === 'microsoft') {
    return `<div class="panel">${head}<div class="mbx-code"><div>To connect Outlook, open the Microsoft page and enter this code:</div>
      <div class="code">${esc(p.userCode)}</div>
      <div class="row" style="justify-content:center"><button class="btn small" data-act="fun-mbx-code">📋 Copy code and open Microsoft sign-in</button><button class="btn ghost small" data-act="fun-mbx-cancel">Cancel</button></div>
      <div class="muted small">Waiting for you to sign in… This page updates by itself.</div></div></div>`;
  }
  if (p && p.state === 'pending' && p.provider === 'google') {
    return `<div class="panel">${head}<div class="mbx-code"><div>Finish signing in to Google in the browser tab that opened.</div>
      <div class="row" style="justify-content:center"><a class="btn small" href="${esc(p.url)}" target="_blank" rel="noopener">Open Google sign-in again</a><button class="btn ghost small" data-act="fun-mbx-cancel">Cancel</button></div>
      <div class="muted small">Waiting… This page updates by itself.</div></div></div>`;
  }
  const c = m.configured || {};
  const err = p && p.state === 'error' ? `<div class="od" style="margin-bottom:8px">⚠️ ${esc(p.error)}</div>` : '';
  const buttons = `${c.microsoft ? '<button class="btn small" data-act="fun-mbx-connect" data-v="microsoft">Connect Outlook / Microsoft 365</button>' : ''}${c.google ? '<button class="btn small" data-act="fun-mbx-connect" data-v="google">Connect Gmail</button>' : ''}`;
  const intro = '<div class="muted small" style="margin-bottom:10px">Connect your mailbox and Todo finds requests in new email ("Can you send the report by Friday?") and suggests them as tasks, with dates, ticket numbers and urgency. Nothing is added until you press Add. Email text is read only to find requests and is never saved.</div>';
  if (m.local) {
    // Windows app on its own: the user registers the app once (README: "Connect your mailbox")
    return `<div class="panel">${head}${intro}${err}${buttons ? `<div class="row" style="margin-bottom:12px">${buttons}</div>` : ''}
      <details ${buttons ? '' : 'open'}><summary>Set up (one time)</summary>
        <div class="muted small" style="margin:8px 0">Microsoft and Google only let registered apps read mail, so register Task Tracker once in your own account. The README section <b>Connect your mailbox</b> walks you through it in about 5 minutes.</div>
        ${inp('mail.msClientId', 'Microsoft app (client) ID', 'text', 'From Azure portal → App registrations', 'placeholder="00000000-0000-…"')}
        ${inp('mail.msTenant', 'Microsoft tenant', 'text', 'organizations (work/school), common (also personal), or your tenant ID')}
        ${inp('mail.googleClientId', 'Google OAuth client ID', 'text', 'Google Cloud → Credentials → Desktop app', 'placeholder="…apps.googleusercontent.com"')}
        <div class="field"><label>Google client secret<small>${m.hasGoogleSecret ? '✅ Saved (encrypted on this PC)' : 'Not set'}</small></label><div class="row"><input id="gSecret" class="input" type="password" autocomplete="off" style="width:180px"/><button class="btn small" data-act="fun-mbx-secret">Save</button></div></div>
      </details></div>`;
  }
  return `<div class="panel">${head}${intro}${err}${buttons ? `<div class="row">${buttons}</div>` : `<div class="muted">Your administrator hasn't turned on mailbox connections on this server yet (see <b>Connect your mailbox</b> in the README).</div>`}</div>`;
}

// ---------------- events from the server and Todo ----------------
function funEvent(ev) {
  if (ev.type === 'team-focus') loadFocusRoom();
  else if (ev.type === 'team-challenges') loadChallenges();
}

// ---------------- focus room: tell the team ----------------
function focusShare(minutes) {
  if (!teamMode()) return;
  if (minutes) tt.api('POST', '/api/focus', { minutes }).then(loadFocusRoom).catch(() => {});
  else tt.api('DELETE', '/api/focus').then(loadFocusRoom).catch(() => {});
}

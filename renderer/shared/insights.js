/* Weekly recap, smart suggestions, ticket SLA and seasonal outfits. Shared by the main process, the server and the windows. */
(function (root, factory) {
  const api = factory(root.TTTime || (typeof require === 'function' ? require('./time.js') : null));
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TTInsights = api;
})(typeof self !== 'undefined' ? self : this, function (T) {
  const DAY = 86400000;
  const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  // ---------- weekly recap ----------
  // state: {tasks, timeLog, game}. Covers Monday of this week up to now.
  function weeklyRecap(state, now = new Date()) {
    const start = T.startOfWeek(now);
    const startKey = T.dayKey(start);
    const todayKey = T.dayKey(now);
    const inWeek = (iso) => iso && T.dayKey(iso) >= startKey && T.dayKey(iso) <= todayKey;
    const done = state.tasks.filter((t) => t.status === 'done' && inWeek(t.completedAt));
    const withDue = done.filter((t) => t.due);
    const onTime = withDue.filter((t) => new Date(t.completedAt) <= new Date(t.due)).length;
    const log = (state.timeLog || []).filter((e) => e.date >= startKey && e.date <= todayKey);
    const minutes = log.reduce((a, e) => a + e.minutes, 0);
    const byDay = {};
    done.forEach((t) => { const k = T.dayKey(t.completedAt); byDay[k] = (byDay[k] || 0) + 1; });
    let busiest = null;
    for (const [k, n] of Object.entries(byDay)) if (!busiest || n > busiest.count) busiest = { day: k, count: n };
    const minutesByTask = {};
    log.forEach((e) => { const k = e.taskId || '_'; minutesByTask[k] = (minutesByTask[k] || 0) + e.minutes; });
    const title = (id) => (state.tasks.find((t) => t.id === id) || {}).title || 'Other work';
    const topWork = Object.entries(minutesByTask).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([id, m]) => ({ title: id === '_' ? 'Other work' : title(id), minutes: m }));
    const tickets = done.filter((t) => t.ticket && t.ticket.number).map((t) => t.ticket.number);
    return {
      from: startKey,
      to: todayKey,
      done: done.length,
      doneTitles: done.map((t) => t.title),
      onTimePct: withDue.length ? Math.round((onTime / withDue.length) * 100) : null,
      minutes,
      streak: (state.game && state.game.streak) || 0,
      bestStreak: (state.game && state.game.bestStreak) || 0,
      busiest: busiest && { ...busiest, name: DAY_NAMES[new Date(busiest.day + 'T12:00').getDay()] },
      topWork,
      tickets,
      open: state.tasks.filter((t) => t.status !== 'done').length,
    };
  }

  function recapText(r) {
    const h = (m) => (m >= 60 ? `${Math.floor(m / 60)}h ${m % 60 ? (m % 60) + 'm' : ''}`.trim() : `${m}m`);
    const lines = [`Week ${r.from} to ${r.to}`, `Finished: ${r.done} task${r.done === 1 ? '' : 's'}${r.onTimePct !== null ? ` (${r.onTimePct}% on time)` : ''}`, `Time logged: ${h(r.minutes)}`];
    if (r.topWork.length) lines.push('', 'Time by work:', ...r.topWork.map((w) => `- ${w.title}: ${h(w.minutes)}`));
    if (r.tickets.length) lines.push('', 'Tickets closed: ' + r.tickets.join(', '));
    if (r.doneTitles.length) lines.push('', 'Done:', ...r.doneTitles.slice(0, 20).map((t) => '- ' + t));
    return lines.join('\n');
  }

  // ---------- smart suggestions ----------
  // Looks at how tasks get moved and snoozed and suggests a better plan.
  // state.stats.moves: [{key, title, from, to, at}] (weekday numbers); task.snoozes: count
  const keyOf = (title) => String(title || '').toLowerCase().replace(/\s+/g, ' ').trim();
  function suggestions(state, now = new Date()) {
    const out = [];
    const dismissed = new Set((state.meta && state.meta.dismissedTips) || []);
    const moves = ((state.stats && state.stats.moves) || []).filter((m) => now - new Date(m.at) < 60 * DAY);
    const open = state.tasks.filter((t) => t.status !== 'done');

    // 1. a repeating task that keeps moving from one weekday to another
    const groups = {};
    moves.forEach((m) => { if (m.from !== m.to) { const k = m.key + '|' + m.from + '|' + m.to; (groups[k] = groups[k] || { ...m, n: 0 }).n++; } });
    for (const g of Object.values(groups)) {
      if (g.n < 3) continue;
      const task = open.find((t) => t.recur && keyOf(t.title) === g.key && (t.recur.days || []).includes(g.from));
      if (!task) continue;
      const id = `move:${g.key}:${g.from}:${g.to}`;
      if (dismissed.has(id)) continue;
      const days = [...new Set(task.recur.days.map((d) => (d === g.from ? g.to : d)))].sort();
      out.push({
        id, icon: '📅', taskId: task.id,
        text: `You moved "${task.title}" from ${DAY_NAMES[g.from]} to ${DAY_NAMES[g.to]} ${g.n} times. Repeat it on ${DAY_NAMES[g.to]} instead?`,
        say: `I noticed you always move "${task.title}" from ${DAY_NAMES[g.from]} to ${DAY_NAMES[g.to]}. Shall I make it ${DAY_NAMES[g.to]}?`,
        apply: { name: 'updateTask', payload: { id: task.id, patch: { recur: { ...task.recur, days } } } },
        applyLabel: `Make it ${DAY_NAMES[g.to]}`,
      });
    }

    // 2. a task snoozed again and again
    for (const t of open) {
      if ((t.snoozes || 0) < 3) continue;
      const id = `snooze:${t.id}`;
      if (dismissed.has(id)) continue;
      out.push({
        id, icon: '😴', taskId: t.id,
        text: `"${t.title}" was snoozed ${t.snoozes} times. Move it to tomorrow morning, or split it into smaller steps?`,
        say: `"${t.title}" keeps getting snoozed. Want to move it to tomorrow morning?`,
        apply: { name: 'updateTask', payload: { id: t.id, patch: { due: tomorrowAt(now, 9), snoozes: 0 } } },
        applyLabel: 'Tomorrow 9 AM',
      });
    }

    // 3. one weekday is always overloaded with overdue work
    const lateByDay = {};
    state.tasks.filter((t) => t.status === 'done' && t.due && t.completedAt && new Date(t.completedAt) - new Date(t.due) > 3600000 && now - new Date(t.completedAt) < 45 * DAY)
      .forEach((t) => { const d = new Date(t.due).getDay(); lateByDay[d] = (lateByDay[d] || 0) + 1; });
    const worst = Object.entries(lateByDay).sort((a, b) => b[1] - a[1])[0];
    if (worst && worst[1] >= 4) {
      const id = `lateday:${worst[0]}`;
      if (!dismissed.has(id)) {
        out.push({ id, icon: '🧭', text: `${worst[1]} tasks due on a ${DAY_NAMES[worst[0]]} finished late in the last few weeks. Try planning lighter ${DAY_NAMES[worst[0]]}s.`, say: `${DAY_NAMES[worst[0]]}s seem to be your busiest days. Maybe plan a little less for them?` });
      }
    }

    // 4. too many open high-priority tasks
    const high = open.filter((t) => t.priority === 'high').length;
    if (high >= 6 && !dismissed.has('toomanyhigh:' + T.dayKey(now))) {
      out.push({ id: 'toomanyhigh:' + T.dayKey(now), icon: '🎯', text: `You have ${high} high-priority tasks open. When everything is urgent, nothing is: pick your top 3 for today.`, say: `You have ${high} high-priority tasks. Let's pick the top three for today.` });
    }
    return out;
  }

  function tomorrowAt(now, h) {
    const d = new Date(now);
    d.setDate(d.getDate() + 1);
    d.setHours(h, 0, 0, 0);
    return d.toISOString();
  }

  // ---------- ticket SLA ----------
  // returns {level: ok|warn|serious|breached, minutes (left, negative when late), text}
  function sla(task, now = new Date()) {
    const due = task && task.ticket && task.ticket.slaDue;
    if (!due || task.status === 'done') return null;
    const mins = Math.round((new Date(due) - now) / 60000);
    const fmt = (m) => { m = Math.abs(m); const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60; return d ? `${d}d ${h}h` : h ? `${h}h ${mm}m` : `${mm}m`; };
    if (mins < 0) return { level: 'breached', minutes: mins, text: `SLA breached ${fmt(mins)} ago` };
    if (mins <= 60) return { level: 'serious', minutes: mins, text: `SLA ${fmt(mins)} left` };
    if (mins <= 240) return { level: 'warn', minutes: mins, text: `SLA ${fmt(mins)} left` };
    return { level: 'ok', minutes: mins, text: `SLA ${fmt(mins)} left` };
  }

  // ---------- Todo's outfits ----------
  // Unlocked by level, streak, badges and the time of year.
  const OUTFITS = [
    { id: 'headphones', name: 'Headphones', icon: '🎧', how: 'Reach level 2', ok: (s) => lvl(s) >= 2 },
    { id: 'party_hat', name: 'Party hat', icon: '🥳', how: 'Reach level 4', ok: (s) => lvl(s) >= 4 },
    { id: 'cap', name: 'Sporty cap', icon: '🧢', how: 'Keep a 7-day streak', ok: (s) => (s.game.bestStreak || 0) >= 7 },
    { id: 'wizard_hat', name: 'Wizard hat', icon: '🧙', how: 'Earn the Focus Master badge', ok: (s) => s.game.badges.includes('focus_master') },
    { id: 'flower', name: 'Flower clip', icon: '🌸', how: 'Receive 5 kudos', ok: (s) => (s.game.kudosReceived || 0) >= 5 },
    { id: 'crown', name: 'Crown', icon: '👑', how: 'Reach level 10', ok: (s) => lvl(s) >= 10 },
    { id: 'santa_hat', name: 'Festive hat', icon: '🎅', how: 'December only', season: true, ok: (s, d) => d.getMonth() === 11 },
    { id: 'marigold', name: 'Marigold garland', icon: '🪔', how: 'Festival season (October to mid-November)', season: true, ok: (s, d) => d.getMonth() === 9 || (d.getMonth() === 10 && d.getDate() <= 15) },
    { id: 'new_year', name: 'New Year hat', icon: '🎆', how: 'First week of January', season: true, ok: (s, d) => d.getMonth() === 0 && d.getDate() <= 7 },
    { id: 'glasses', name: 'Round Glasses', icon: '🤓', how: 'Buy in Todo\'s Shop', ok: (s) => ((s.game && s.game.ownedItems) || []).includes('prop_glasses') },
    { id: 'halo', name: 'Angel Halo', icon: '😇', how: 'Buy in Todo\'s Shop', ok: (s) => ((s.game && s.game.ownedItems) || []).includes('prop_halo') },
  ];
  let G = null;
  const lvl = (s) => { G = G || (typeof require === 'function' ? require('./game.js') : self.TTGame); return G.levelFromXp(s.game.xp); };
  function unlockedOutfits(state, now = new Date()) { return OUTFITS.filter((o) => o.ok(state, now)).map((o) => o.id); }
  // what Todo wears: the user's pick if unlocked, otherwise a seasonal outfit, otherwise the best level prop
  function outfitFor(state, now = new Date()) {
    const pick = (state.settings.companion && state.settings.companion.outfit) || 'auto';
    const have = unlockedOutfits(state, now);
    if (pick === 'none') return null;
    if (pick !== 'auto' && have.includes(pick)) return pick;
    const seasonal = OUTFITS.find((o) => o.season && have.includes(o.id));
    if (seasonal) return seasonal.id === 'new_year' ? 'party_hat' : seasonal.id;
    for (const id of ['crown', 'party_hat', 'headphones']) if (have.includes(id)) return id;
    return null;
  }

  // ---------- tasks from an email ----------
  // Finds requests in pasted email text ("Can you send… by Friday?"). Runs on the user's device only.
  const ASK = /\b(can you|could you|would you|will you|please|kindly|pls|need you to|i need|we need|action( item)?s?:|todo:|to do:|make sure|don't forget|do not forget|remember to|follow up|follow-up|by (mon|tue|wed|thu|fri|sat|sun|today|tomorrow|eod|cob|end of)|asap|urgent|deadline|due)\b/i;
  const LEAD = /^(hi|hello|dear|thanks|thank you|regards|best|cheers)\b/i;
  function emailTasks(text, now = new Date()) {
    let P = null;
    P = typeof require === 'function' ? require('./parse.js') : self.TTParse;
    const raw = String(text || '').slice(0, 20000).replace(/\r/g, '');
    // drop quoted replies and signatures
    const body = raw.split(/\n(?:-{2,}\s*\n|_{5,}|on .{5,80} wrote:|from: .+\nsent: )/i)[0];
    const subject = (body.match(/^subject:\s*(.+)$/im) || [])[1] || '';
    const from = (body.match(/^from:\s*(.+)$/im) || [])[1] || '';
    const lines = body.split('\n').filter((l) => !/^(from|to|cc|sent|date|subject):/i.test(l.trim()) && !/^>/.test(l.trim()));
    const sentences = lines.join('\n').split(/(?<=[.?!])\s+|\n+/).map((x) => x.replace(/^[\s•*\-–\d.)]+/, '').trim()).filter((x) => x.length > 6 && x.length < 300);
    const out = [];
    const seen = new Set();
    for (const sentence of sentences) {
      if (!ASK.test(sentence) || LEAD.test(sentence)) continue;
      // "It is urgent." on its own raises the task before it
      if (/^(it'?s|it is|this is|that is)?\s*(very |really )?(urgent|asap|critical)[.!]*$/i.test(sentence)) {
        if (out.length) out[out.length - 1].priority = 'high';
        continue;
      }
      const parsed = P.parseQuickAdd(sentence.replace(/\?+$/, ''), now);
      let title = parsed.title
        .replace(/^(hi|hello)\b[^,]*,\s*/i, '')
        .replace(/^(also|and|so|then|finally),?\s+/i, '')
        .replace(/^(so\s+)?(can|could|would|will) you( please)?\s+/i, '')
        .replace(/^(please|kindly|pls)\s+/i, '')
        .replace(/^(i|we) need (you )?to\s+/i, '')
        .replace(/^(i|we) need\s+/i, 'Get ')
        .replace(/^need you to\s+/i, '')
        .replace(/^(action( item)?s?|todo|to do):\s*/i, '')
        .replace(/^(make sure|remember to|don't forget to|do not forget to)\s+/i, '')
        .replace(/\s*\b(asap|urgently|please)\b\s*/gi, ' ')
        .replace(/[\s,;:.!?]+$/, '')
        .replace(/\s+\b(for|by|on|at|before|until|till|in|the)$/i, '')
        .replace(/[\s,;:.!?]+$/, '')
        .trim();
      if (title.length < 4) continue;
      title = title.charAt(0).toUpperCase() + title.slice(1);
      const k = title.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({
        title: title.slice(0, 160),
        due: parsed.due,
        priority: /\b(asap|urgent|immediately|critical|p1|sev ?1)\b/i.test(sentence) ? 'high' : parsed.priority,
        ticket: parsed.ticket,
        why: sentence.slice(0, 200),
        source: 'email',
        key: 'mail:' + k,
      });
    }
    // nothing obvious: offer the subject as a follow-up
    if (!out.length && subject) out.push({ title: 'Reply: ' + subject.replace(/^(re|fw|fwd):\s*/gi, '').slice(0, 140), due: null, priority: 'medium', why: from ? 'Email from ' + from : 'Email', source: 'email', key: 'mail:subject' });
    return out.slice(0, 12);
  }

  // ---------- dependencies / waiting on ----------
  function isBlocked(task, allTasks = []) {
    if (!task || task.status === 'done') return false;
    if (task.waitingOn && String(task.waitingOn).trim()) return true;
    const ids = Array.isArray(task.blockedBy) ? task.blockedBy : [];
    if (!ids.length) return false;
    return ids.some((bid) => {
      const b = allTasks.find((x) => x.id === bid);
      return b && b.status !== 'done';
    });
  }

  function blockerSummary(task, allTasks = []) {
    const parts = [];
    if (task.waitingOn && String(task.waitingOn).trim()) parts.push(String(task.waitingOn).trim());
    (task.blockedBy || []).forEach((bid) => {
      const b = allTasks.find((x) => x.id === bid);
      if (b && b.status !== 'done') parts.push(b.title);
    });
    return parts;
  }

  // ---------- daily capacity ----------
  function dailyCapacity(tasks, workdayMinutes = 480, now = new Date()) {
    const todayKey = T.dayKey(now);
    const dueToday = (tasks || []).filter((t) => t.status !== 'done' && (T.isDueToday(t, now) || T.isOverdue(t, now)));
    const plannedMinutes = dueToday.reduce((sum, t) => sum + (Number(t.estimateMinutes) || 30), 0);
    const explicitCount = dueToday.filter((t) => Number(t.estimateMinutes) > 0).length;
    const cap = Math.max(60, Number(workdayMinutes) || 480);
    return { plannedMinutes, capacityMinutes: cap, pct: Math.round((plannedMinutes / cap) * 100), taskCount: dueToday.length, explicitCount };
  }

  // ---------- Monthly Wrapped ----------
  function monthlyWrapped(state, monthOffset = 0, now = new Date()) {
    const ref = new Date(now.getFullYear(), now.getMonth() + monthOffset, 1);
    const ym = `${ref.getFullYear()}-${String(ref.getMonth() + 1).padStart(2, '0')}`;
    const label = ref.toLocaleDateString([], { month: 'long', year: 'numeric' });
    const tasks = state.tasks || [];
    const done = tasks.filter((t) => t.status === 'done' && t.completedAt && T.dayKey(t.completedAt).startsWith(ym));
    const log = (state.timeLog || []).filter((e) => e.date && e.date.startsWith(ym));
    const minutes = log.reduce((a, e) => a + e.minutes, 0);
    const focusSessions = log.filter((e) => e.source === 'focus').length;

    const tagCounts = {};
    done.forEach((t) => (t.tags || []).forEach((g) => (tagCounts[g] = (tagCounts[g] || 0) + 1)));
    const topTag = Object.entries(tagCounts).sort((a, b) => b[1] - a[1])[0] || null;

    const clientCounts = {};
    done.filter((t) => t.ticket && t.ticket.system).forEach((t) => { const s = t.ticket.system; clientCounts[s] = (clientCounts[s] || 0) + 1; });
    const topClient = Object.entries(clientCounts).sort((a, b) => b[1] - a[1])[0] || null;

    const hours = Array(24).fill(0);
    done.forEach((t) => hours[new Date(t.completedAt).getHours()]++);
    const peakHour = hours.some((n) => n > 0) ? hours.indexOf(Math.max(...hours)) : null;

    const weekdays = Array(7).fill(0);
    done.forEach((t) => weekdays[new Date(t.completedAt).getDay()]++);
    const bestWeekday = weekdays.some((n) => n > 0) ? DAY_NAMES[weekdays.indexOf(Math.max(...weekdays))] : null;

    const slaTasks = done.filter((t) => t.ticket && t.ticket.slaDue);
    const slaKept = slaTasks.filter((t) => new Date(t.completedAt) <= new Date(t.ticket.slaDue)).length;
    const withDue = done.filter((t) => t.due);
    const onTime = withDue.filter((t) => new Date(t.completedAt) <= new Date(t.due)).length;

    return {
      ym, label,
      done: done.length,
      highDone: done.filter((t) => t.priority === 'high').length,
      minutes,
      focusSessions,
      topTag: topTag ? { name: topTag[0], count: topTag[1] } : null,
      topClient: topClient ? { name: topClient[0], count: topClient[1] } : null,
      peakHour,
      bestWeekday,
      onTimePct: withDue.length ? Math.round((onTime / withDue.length) * 100) : null,
      slaPct: slaTasks.length ? Math.round((slaKept / slaTasks.length) * 100) : null,
      ticketsClosed: done.filter((t) => t.ticket && t.ticket.number).length,
      kudosReceived: (state.game && state.game.kudosReceived) || 0,
      bestStreak: (state.game && state.game.bestStreak) || 0,
      xp: (state.game && state.game.xp) || 0,
      level: lvl(state),
    };
  }

  // ---------- offline task breakdown & client update helpers ----------
  function offlineDecompose(task) {
    const title = String((task && task.title) || '').trim();
    const notes = String((task && (task.notes || (task.ticket && task.ticket.description))) || '').trim();
    const existing = new Set(((task && task.subtasks) || []).map((s) => s.title.toLowerCase()));
    const steps = [];
    // If notes contain bullet/numbered lines or sentences, extract them first
    if (notes) {
      notes.split(/\n+/).map((l) => l.replace(/^[\s•*\-\d.)]+/, '').trim()).filter((l) => l.length > 4 && l.length < 120)
        .slice(0, 5).forEach((l) => steps.push(l.charAt(0).toUpperCase() + l.slice(1)));
    }
    if (steps.length < 2) {
      if (task && task.ticket && task.ticket.number) {
        steps.push(`Reproduce & review logs for ${task.ticket.number}`, 'Identify root cause / resolution steps', 'Verify fix & update ticket status', 'Send summary update to client');
      } else if (/report|doc|slides|demo|presentation|write/i.test(title)) {
        steps.push('Gather key data & outline points', 'Create first draft', 'Review, polish & share');
      } else if (/review|audit|check|test/i.test(title)) {
        steps.push('Check current status & recent errors', 'Document findings', 'Confirm follow-ups or sign off');
      } else {
        steps.push(`Scope requirements for "${title.slice(0, 40)}"`, 'Execute core work', 'Double-check & mark complete');
      }
    }
    return steps.filter((s) => !existing.has(s.toLowerCase())).slice(0, 6);
  }

  function offlineClientUpdate(task, timeLog = []) {
    const tk = task.ticket || {};
    const ref = tk.number ? `[${tk.number}] ` : '';
    const mins = (timeLog || []).filter((e) => e.taskId === task.id).reduce((a, e) => a + e.minutes, 0);
    const doneSubs = (task.subtasks || []).filter((s) => s.done).map((s) => s.title);
    const openSubs = (task.subtasks || []).filter((s) => !s.done).map((s) => s.title);
    const statusLabel = task.status === 'done' ? 'Completed / Resolved' : tk.status || (task.waitingOn ? `Waiting (${task.waitingOn})` : task.status === 'doing' ? 'In Progress' : 'Scheduled');
    const lines = [
      `Hi team,`,
      '',
      `Here is a quick update on ${ref}${task.title}:`,
      `• Current status: ${statusLabel}`,
    ];
    if (doneSubs.length) lines.push(`• Completed: ${doneSubs.join('; ')}`);
    if (openSubs.length && task.status !== 'done') lines.push(`• Next steps: ${openSubs.slice(0, 3).join('; ')}`);
    if (mins > 0) lines.push(`• Time invested so far: ${T.minutesToText(mins)}`);
    if (task.due && task.status !== 'done') lines.push(`• Target completion: ${T.fmtDue(task.due)}`);
    lines.push('', 'Please let me know if you need any additional details.', 'Best regards');
    return lines.join('\n');
  }

  return {
    weeklyRecap, recapText, suggestions, keyOf, sla, OUTFITS, unlockedOutfits, outfitFor, emailTasks, DAY_NAMES,
    isBlocked, blockerSummary, dailyCapacity, monthlyWrapped, offlineDecompose, offlineClientUpdate,
  };
});

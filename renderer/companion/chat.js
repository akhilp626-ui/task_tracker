// Todo's built-in (offline) chat commands.
const T = window.TTTime;
const P = window.TTParse;

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const PRI_W = { high: 3, medium: 2, low: 1 };

function open(S) {
  return S.tasks.filter((t) => t.status !== 'done');
}

function findTask(S, words) {
  const q = words.toLowerCase().replace(/^(the|my)\s+/, '').trim();
  if (!q) return null;
  const list = open(S);
  return (
    list.find((t) => t.ticket && t.ticket.number && t.ticket.number.toLowerCase() === q.replace(/^(ticket|tkt)\s*/, '')) ||
    list.find((t) => t.title.toLowerCase() === q) ||
    list.find((t) => t.title.toLowerCase().includes(q)) ||
    list.find((t) => q.split(/\s+/).every((w) => t.title.toLowerCase().includes(w)))
  );
}

function minutesOn(S, day) {
  return S.timeLog.filter((e) => e.date === day).reduce((a, e) => a + e.minutes, 0);
}

function listText(tasks, max = 4) {
  const names = tasks.slice(0, max).map((t) => `"${t.title}"`);
  const more = tasks.length > max ? ` and ${tasks.length - max} more` : '';
  if (names.length <= 1) return names.join('') + more;
  return names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] + more;
}

function nextTask(S) {
  const now = new Date();
  const I = window.TTInsights;
  const unblocked = open(S).filter((t) => !(I && I.isBlocked(t, S.tasks)));
  const pool = unblocked.length ? unblocked : open(S);
  const score = (t) => {
    let s = PRI_W[t.priority] * 10;
    if (T.isOverdue(t, now)) s += 25;
    if (t.due) s += Math.max(0, 20 - (new Date(t.due) - now) / 3600000);
    if (t.status === 'doing') s += 8;
    return s;
  };
  return pool.sort((a, b) => score(b) - score(a))[0];
}

/**
 * Returns {text, gesture, mood} or null when the command is not understood.
 * `api` = { action(name,payload), startFocus(taskId), openTracker(view) }
 */
function findUser(S, token) {
  const q = String(token || '').toLowerCase();
  if (!S.users || !q) return null;
  const un = (u) => (u.username || '').toLowerCase();
  return S.users.find((u) => un(u) === q) || S.users.find((u) => (un(u) && un(u).startsWith(q)) || u.name.toLowerCase().startsWith(q)) || null;
}
function userName(S, id) {
  const u = (S.users || []).find((x) => x.id === id);
  return u ? u.name : 'someone';
}

export async function handleCommand(input, S, api) {
  const raw = input.trim();
  const text = raw.toLowerCase().replace(/[?!.]+$/, '');
  const now = new Date();
  const name = S.settings.companion.name;
  let m;

  if (/^(hi|hello|hey|yo|good (morning|afternoon|evening))\b/.test(text)) {
    const todays = open(S).filter((t) => T.isDueToday(t, now) || T.isOverdue(t, now));
    return { text: `Hi there! 👋 You have ${todays.length} task${todays.length === 1 ? '' : 's'} for today. Ask me "what's next?" whenever you're ready.`, gesture: 'wave', mood: 'happy' };
  }

  if (/^(help|what can you do|commands)/.test(text)) {
    return {
      text: (S.users ? 'Try: "add Check logs >ravi tomorrow", "what\'s assigned to me", "what is ravi working on", ' : 'Try: ') + '"add INC0012345 fix login @acme tomorrow", "ticket INC0012345", "my tickets", "add call mom tomorrow 6pm", "add check Payex errors every mon wed fri 10am", "what\'s due today?", "what\'s next?", "done report", "log 2h on report", "did I update my timesheet?", "hours this week", "remind me to drink water every 2 hours", or "start focus".',
      gesture: 'clipboard',
      mood: 'happy',
    };
  }

  // add task
  if ((m = raw.match(/^(?:add|create|new task|todo|task)[:\s]+(.+)/i))) {
    const p = P.parseQuickAdd(m[1], now);
    if (!p.title) return { text: 'What should the task be called?', mood: 'surprised' };
    let forWho = '';
    if (p.assignTo) {
      const u = findUser(S, p.assignTo);
      if (!u) return { text: `I don't know anyone called "${p.assignTo}". Check the name and try again.`, mood: 'worried', gesture: 'shrug' };
      if (!S.me || u.id !== S.me.id) { p.assigneeId = u.id; forWho = ` for ${u.name}`; }
      delete p.assignTo;
    }
    await api.action('addTask', p);
    let when = forWho + (p.ticket && p.ticket.number ? ` (ticket ${p.ticket.number})` : '');
    when += p.due ? ` for ${T.fmtDue(p.due, now)}` : '';
    if (p.recur) when += `, repeating ${P.describeRecur(p.recur).toLowerCase()}`;
    return { text: `Done! I added "${p.title}"${when}. ✅`, gesture: 'thumbs', mood: 'happy' };
  }

  // reminders: "remind me to X every 2 hours" / "remind me to X at 6pm" / "in 30 minutes"
  if ((m = raw.match(/^remind me (?:to\s+)?(.+?)\s+every\s+(\d+)?\s*(minutes?|mins?|hours?|hrs?)\b/i))) {
    const n = Number(m[2] || 1);
    const minutes = /^h/i.test(m[3]) ? n * 60 : n;
    await api.action('addReminder', { text: m[1], everyMinutes: minutes });
    return { text: `Okay! I'll remind you to ${m[1]} every ${T.minutesToText(minutes)}. 💧`, gesture: 'thumbs', mood: 'happy' };
  }
  if ((m = raw.match(/^remind me (?:to\s+)?(.+)/i))) {
    const p = P.parseQuickAdd(m[1], now);
    if (p.recur || (p.due && p.hasTime)) {
      await api.action('addTask', { ...p, remindBefore: null });
      return { text: `Sure! I'll remind you about "${p.title}" ${p.recur ? P.describeRecur(p.recur).toLowerCase() : T.fmtDue(p.due, now)}.`, gesture: 'thumbs', mood: 'happy' };
    }
    if (p.due && !p.hasTime) {
      const at = new Date(p.due);
      at.setHours(9, 0, 0, 0);
      await api.action('addReminder', { text: p.title, at: at.toISOString() });
      return { text: `Okay, I'll remind you about "${p.title}" ${T.fmtDue(at.toISOString(), now)}.`, gesture: 'thumbs', mood: 'happy' };
    }
    return { text: 'When should I remind you? For example: "remind me to call John at 4pm" or "every 2 hours".', mood: 'surprised' };
  }

  // timesheet
  if (/timesheet/.test(text)) {
    const day = T.dayKey(now);
    const weekly = /week/.test(text);
    if (/(^|\s)(done|updated|submitted|filled|completed)$|i (have |just )?(updated|submitted|filled|did)|mark/.test(text)) {
      await api.action('markTimesheet', { kind: weekly ? 'weekly' : 'daily' });
      return { text: weekly ? 'Weekly timesheet marked as submitted. Have a great weekend! 🎉' : "Great job! Today's timesheet is marked as updated. 🕒✅", gesture: 'clap', mood: 'happy' };
    }
    if (/open|link|site/.test(text)) {
      if (S.settings.timesheet.url) api.openUrl(S.settings.timesheet.url);
      else api.openTracker('settings');
      return { text: S.settings.timesheet.url ? 'Opening your timesheet site! 🔗' : 'Add your timesheet link in Settings and I can open it for you.', gesture: 'point', mood: 'happy' };
    }
    const mins = minutesOn(S, day);
    const wk = T.weekKey(now);
    const d = S.timesheet.daily[day];
    const w = S.timesheet.weekly[wk];
    if (weekly) {
      return { text: w ? `Yes, your weekly timesheet is submitted. 👍` : `Not yet! Your weekly timesheet still needs submitting.`, gesture: w ? 'thumbs' : 'clipboard', mood: w ? 'happy' : 'worried' };
    }
    return d
      ? { text: `Yes! You updated today's timesheet at ${T.fmtTime(d)}. You logged ${T.minutesToText(mins)} today.`, gesture: 'thumbs', mood: 'happy' }
      : { text: `Not yet. You've logged ${T.minutesToText(mins)} today. Say "timesheet done" when you've updated it.`, gesture: 'clipboard', mood: 'worried' };
  }

  // log time: "log 2h on report", "log 30m report", "spent 1h on payex"
  if ((m = raw.match(/^(?:log|spent|add time)\s+([\d.]+\s*(?:h|hr|hrs|hours?|m|min|mins|minutes?)(?:\s*[\d]+\s*(?:m|min|mins|minutes?))?)\s*(?:on|for|to)?\s*(.*)$/i))) {
    const minutes = P.parseDuration(m[1].replace(/hours?|hrs?/i, 'h').replace(/minutes?|mins?/i, 'm'));
    const t = m[2] ? findTask(S, m[2]) : null;
    if (!minutes) return { text: 'How much time? For example "log 1h 30m on report".', mood: 'surprised' };
    await api.action('logTime', { taskId: t ? t.id : null, minutes, source: 'manual', note: t ? '' : m[2] });
    return { text: `Logged ${T.minutesToText(minutes)}${t ? ` on "${t.title}"` : ''}. ⏱`, gesture: 'thumbs', mood: 'happy' };
  }

  // hours
  if (/(how many )?hours?( did i)?( log(ged)?)?.*(today|this week|week)|time logged/.test(text)) {
    if (/week/.test(text)) {
      const start = T.startOfWeek(now);
      let total = 0;
      for (let i = 0; i < 7; i++) total += minutesOn(S, T.dayKey(T.addDays(start, i)));
      return { text: `You've logged ${T.minutesToText(total)} this week.`, gesture: 'clipboard', mood: 'happy' };
    }
    return { text: `You've logged ${T.minutesToText(minutesOn(S, T.dayKey(now)))} today.`, gesture: 'clipboard', mood: 'happy' };
  }

  // complete
  if ((m = raw.match(/^(?:mark\s+)?(?:done|complete|completed|finish|finished|tick)\s+(.+?)(?:\s+(?:as\s+)?done)?$/i)) || (m = raw.match(/^mark\s+(.+?)\s+(?:as\s+)?done$/i)) || (m = raw.match(/^i (?:finished|completed|did)\s+(.+)/i))) {
    const t = findTask(S, m[1]);
    if (!t) return { text: `Hmm, I couldn't find a task called "${m[1]}".`, mood: 'worried', gesture: 'shrug' };
    await api.action('setStatus', { id: t.id, status: 'done' });
    return { text: pick([`Woohoo! "${t.title}" is done! 🎉`, `Nice! Crossed off "${t.title}".`, `Another one bites the dust: "${t.title}"! 💪`]), gesture: 'clap', mood: 'happy' };
  }

  // client tickets: "my tickets", "ticket INC0012345", "tickets for acme"
  if ((m = text.match(/^(?:show |what'?s |what is )?(?:ticket|tkt)\s*#?\s*([a-z0-9][\w-]*\d[\w-]*)$/))) {
    const t = S.tasks.find((x) => x.ticket && x.ticket.number.toLowerCase() === m[1]);
    if (!t) return { text: `I couldn't find ticket ${m[1].toUpperCase()}.`, mood: 'worried', gesture: 'shrug' };
    const mins = S.timeLog.filter((e) => e.taskId === t.id).reduce((a, e) => a + e.minutes, 0);
    return {
      text: `Ticket ${t.ticket.number}${t.ticket.system ? ' for ' + t.ticket.system : ''}: "${t.title}". ${t.status === 'done' ? 'Done.' : t.ticket.status ? 'Status: ' + t.ticket.status + '.' : ''} ${t.due ? 'Due ' + T.fmtDue(t.due, now) + '.' : ''} ${mins ? 'Time spent: ' + T.minutesToText(mins) + '.' : ''}${t.ticket.description ? ' ' + t.ticket.description.slice(0, 140) : ''}`.replace(/\s+/g, ' ').trim(),
      gesture: 'clipboard', mood: 'happy',
    };
  }
  if (/(my |open |client )?tickets?( for (\w+))?$/.test(text) && /ticket/.test(text)) {
    const sys = (text.match(/for (\w+)/) || [])[1];
    const list = open(S).filter((t) => t.ticket && (!sys || (t.ticket.system || '').toLowerCase() === sys));
    if (!list.length) return { text: sys ? `No open tickets for ${sys}.` : 'You have no open client tickets. 🎉', gesture: 'thumbs', mood: 'happy' };
    const names = list.slice(0, 4).map((t) => `${t.ticket.number} (${t.title})`).join(', ');
    return { text: `${list.length} open ticket${list.length === 1 ? '' : 's'}${sys ? ' for ' + sys : ''}: ${names}${list.length > 4 ? ' and more' : ''}.`, gesture: 'clipboard', mood: 'happy' };
  }

  // team (web version): "what's assigned to me", "what is ravi working on", "tasks I gave"
  if (S.users && /assigned to me|for me|gave me|my assignments/.test(text)) {
    const tasks = open(S).filter((t) => t.ownerId && t.ownerId !== S.me.id);
    const subs = (S.teamTasks || []).flatMap((t) => t.subtasks.filter((x) => x.assigneeId === S.me.id && !x.done).map((x) => `${x.title} (in "${t.title}")`));
    if (!tasks.length && !subs.length) return { text: 'Nobody has given you anything right now. 🎉', gesture: 'thumbs', mood: 'happy' };
    const parts = tasks.slice(0, 4).map((t) => `"${t.title}" from ${userName(S, t.ownerId)}`).concat(subs.slice(0, 3));
    return { text: `You have ${tasks.length + subs.length} thing${tasks.length + subs.length === 1 ? '' : 's'} from others: ${parts.join(', ')}.`, gesture: 'clipboard', mood: 'happy' };
  }
  if (S.users && (m = text.match(/^what(?:'s| is) (\S+) (?:working on|doing)$/))) {
    const u = findUser(S, m[1]);
    if (!u) return { text: `I don't know anyone called "${m[1]}".`, mood: 'worried', gesture: 'shrug' };
    // privacy: only managers hear about the people they look after
    const seesTeam = S.me && (S.me.perms || { admin: ['team'], manager: ['team'] }[S.me.role] || []).includes('team');
    if (u.id !== S.me.id && (!seesTeam || !u.managed)) return { text: `Sorry, I keep everyone's work private. I can only tell you about your own tasks${seesTeam ? ' and the people you look after' : ''}. 🔒`, mood: 'calm', gesture: 'shrug' };
    const list = S.tasks.concat(S.teamTasks || []).filter((t) => t.status !== 'done' && (t.assigneeId || t.ownerId) === u.id);
    if (!list.length) return { text: `I can't see any open tasks for ${u.name}.`, gesture: 'shrug' };
    return { text: `${u.name} has ${list.length} open task${list.length === 1 ? '' : 's'}: ${list.slice(0, 4).map((t) => `"${t.title}"`).join(', ')}${list.length > 4 ? ' and more' : ''}.`, gesture: 'clipboard', mood: 'happy' };
  }

  // today / overdue / upcoming
  if (/overdue|late|missed/.test(text)) {
    const list = open(S).filter((t) => T.isOverdue(t, now));
    return list.length
      ? { text: `${list.length} overdue: ${listText(list)}. Want to tackle one now?`, gesture: 'point', mood: 'worried' }
      : { text: 'Nothing is overdue. You are on top of things! 😎', gesture: 'thumbs', mood: 'happy' };
  }
  if (/(due|have|on|do).*(today|now)|^today|what('?s| is) (up|on|due)|my tasks|agenda|schedule/.test(text)) {
    const list = open(S).filter((t) => T.isDueToday(t, now) || T.isOverdue(t, now));
    return list.length
      ? { text: `For today: ${listText(list)}.`, gesture: 'clipboard', mood: 'happy' }
      : { text: 'Nothing due today! Maybe plan something fun? 🌤️', gesture: 'shrug', mood: 'happy' };
  }
  if (/tomorrow/.test(text)) {
    const k = T.dayKey(T.addDays(now, 1));
    const list = open(S).filter((t) => t.due && T.dayKey(t.due) === k);
    return { text: list.length ? `Tomorrow: ${listText(list)}.` : 'Nothing planned for tomorrow yet.', gesture: 'clipboard', mood: 'happy' };
  }

  // time-boxed suggestion: "I have 20 minutes", "what fits in 30 mins?"
  if ((m = text.match(/(?:i have|got|fits? in|for)\s+(\d+)\s*(minutes?|mins?|m|hours?|hrs?|h)\b/))) {
    const n = Number(m[1]);
    const mins = /^h/i.test(m[2]) ? n * 60 : n;
    const I = window.TTInsights;
    const candidates = open(S)
      .filter((t) => !(I && I.isBlocked(t, S.tasks)))
      .filter((t) => (t.estimateMinutes || 30) <= mins)
      .sort((a, b) => PRI_W[b.priority] - PRI_W[a.priority]);
    if (!candidates.length) return { text: `None of your open tasks look shorter than ${T.minutesToText(mins)}, or you could knock out a quick subtask!`, gesture: 'shrug', mood: 'happy' };
    const top = candidates[0];
    return { text: `In ${T.minutesToText(mins)}, you can knock out "${top.title}"${top.estimateMinutes ? ` (~${T.minutesToText(top.estimateMinutes)})` : ''}! Want to start focus?`, gesture: 'point', mood: 'happy' };
  }

  // bounties & coins
  if (/bount|quest|coins|shop|freeze/.test(text)) {
    const G = window.TTGame;
    const bList = G && G.dailyBounties ? G.dailyBounties(S, now) : [];
    const doneCount = bList.filter((b) => b.done).length;
    const coins = (S.game && S.game.coins) || 0;
    const freezes = (S.game && S.game.streakFreezes) || 0;
    return {
      text: `You have ${coins} coins${freezes ? ` and ${freezes} Streak Freeze${freezes === 1 ? '' : 's'} 🧊` : ''}. Today's bounties: ${doneCount}/${bList.length} ready!`,
      gesture: 'clipboard', mood: 'happy',
    };
  }

  // what next
  if (/what.*(next|should i do|now)|next task|suggest|pick (one|a task)/.test(text)) {
    const t = nextTask(S);
    if (!t) return { text: 'Your list is empty. Time to relax! 🏖️', gesture: 'dance', mood: 'happy' };
    const why = T.isOverdue(t, now) ? 'it is overdue' : t.priority === 'high' ? "it's high priority" : t.due ? `it's due ${T.fmtDue(t.due, now)}` : 'it is a good one to get moving';
    return { text: `I'd do "${t.title}" next, because ${why}. Say "start focus" and I'll time it!`, gesture: 'point', mood: 'happy', focusTaskId: t.id };
  }

  // focus
  if ((m = text.match(/^(?:start )?focus(?: on)?\s*(.*)$/))) {
    const t = m[1] ? findTask(S, m[1]) : nextTask(S);
    if (!t) return { text: 'Which task should we focus on?', mood: 'surprised' };
    api.startFocus(t.id);
    return { text: `Focus mode on "${t.title}". You've got this! I'll stay quiet. 🤫`, gesture: 'nod', mood: 'calm' };
  }

  // stats
  if (/how (did|am) i|stats|progress|recap|score|level|streak/.test(text)) {
    const done = S.game.doneByDay[T.dayKey(now)] || 0;
    const start = T.startOfWeek(now);
    let week = 0;
    for (let i = 0; i < 7; i++) week += S.game.doneByDay[T.dayKey(T.addDays(start, i))] || 0;
    return {
      text: `Today: ${done}/${S.settings.dailyGoal} tasks. This week: ${week} tasks. Streak: ${S.game.streak} day${S.game.streak === 1 ? '' : 's'} 🔥, ${S.game.xp} XP total. ${done >= S.settings.dailyGoal ? 'Amazing!' : 'Keep going!'}`,
      gesture: done >= S.settings.dailyGoal ? 'dance' : 'thumbs',
      mood: 'happy',
    };
  }

  // feelings
  if (/lazy|tired|bored|unmotivated|can'?t focus|procrastinat|stressed|overwhelm/.test(text)) {
    const easiest = open(S).filter((t) => t.priority === 'low' || !t.subtasks.length).sort((a, b) => PRI_W[a.priority] - PRI_W[b.priority])[0];
    const pep = pick(['Small steps still count!', 'Just 10 minutes. You can stop after that if you want.', 'Future you will be so grateful!', "Let's start tiny and build momentum."]);
    return { text: easiest ? `${pep} Try the easy one: "${easiest.title}".` : pep, gesture: 'wave', mood: 'happy' };
  }

  if (/thank/.test(text)) return { text: pick(["You're welcome! 😊", 'Anytime!', 'Happy to help!']), gesture: 'nod', mood: 'happy' };
  if (/who are you|your name/.test(text)) return { text: `I'm ${name}, your task buddy! I remind you about tasks and timesheets, and cheer you on.`, gesture: 'wave', mood: 'happy' };
  if (/^(open|show)( the)? (tracker|app|tasks)/.test(text)) {
    api.openTracker();
    return { text: 'Opening your tracker!', gesture: 'point', mood: 'happy' };
  }
  return null;
}

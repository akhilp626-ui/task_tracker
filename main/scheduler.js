// Checks every 20 seconds what needs a reminder and hands alerts to main.js.
const T = require('../renderer/shared/time.js');
const { minutesOn } = require('./actions.js');
const I = require('../renderer/shared/insights.js');

const BTN = {
  done: (taskId) => ({ label: '✅ Done', action: { type: 'task-done', id: taskId } }),
  snooze: (taskId, m = 10) => ({ label: `⏰ Snooze ${m}m`, action: { type: 'task-snooze', id: taskId, minutes: m } }),
  open: (taskId) => ({ label: '📂 Open', action: { type: 'open', id: taskId } }),
  tsDone: (kind) => ({ label: '✅ Updated', action: { type: 'timesheet-done', kind } }),
  tsSnooze: () => ({ label: '⏰ Snooze 15m', action: { type: 'timesheet-snooze', minutes: 15 } }),
  tsOpen: () => ({ label: '🔗 Open timesheet', action: { type: 'timesheet-open' } }),
};

class Scheduler {
  constructor(store, notify) {
    this.store = store;
    this.notify = notify; // (alert) => void
    this.timer = null;
  }

  start() {
    this.stop();
    this.tick();
    this.timer = setInterval(() => this.tick(), 20000);
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }

  tick() {
    const state = this.store.state;
    const s = state.settings;
    const now = new Date();
    const quiet = s.dnd || T.inQuietHours(s, now);
    let changed = false;

    // 1. task reminders (skip tasks currently blocked / waiting on something)
    for (const t of state.tasks) {
      if (t.status === 'done' || !t.due || I.isBlocked(t, state.tasks)) continue;
      const due = new Date(t.due);
      const hasTime = !(due.getHours() === 23 && due.getMinutes() === 59);
      if (t.snoozeUntil) {
        if (new Date(t.snoozeUntil) <= now) {
          t.snoozeUntil = null;
          changed = true;
          if (!quiet) this.taskAlert(t, 'snooze');
        }
        continue;
      }
      if (t.remindBefore && !t.notified.early && hasTime) {
        const early = new Date(due.getTime() - t.remindBefore * 60000);
        if (now >= early && now < due) {
          t.notified.early = true;
          changed = true;
          if (!quiet) this.taskAlert(t, 'early');
        }
      }
      if (!t.notified.due && hasTime && now >= due) {
        t.notified.due = true;
        changed = true;
        // only shout about it if it became due recently
        if (!quiet && now - due < 6 * 3600000) this.taskAlert(t, 'due');
      }
    }

    // 1b. ticket SLA: warn an hour before, and when it is breached
    for (const t of state.tasks) {
      const s = I.sla(t, now);
      if (!s) continue;
      t.notified = t.notified || {};
      const tk = t.ticket.number ? `Ticket ${t.ticket.number}` : `"${t.title}"`;
      if (s.level === 'breached' && !t.notified.slaBreach) {
        t.notified.slaBreach = t.notified.slaWarn = true;
        changed = true;
        if (s.minutes > -360) this.notify({ kind: 'sla', taskId: t.id, title: `🚨 SLA breached: ${t.ticket.number || t.title}`, body: t.title, say: `${tk} just went past its SLA. Let the client know, or close it as soon as you can.`, mood: 'worried', gesture: 'point', buttons: [BTN.open(t.id), BTN.done(t.id)] });
      } else if (s.level === 'serious' && !t.notified.slaWarn) {
        t.notified.slaWarn = true;
        changed = true;
        if (!quiet) this.notify({ kind: 'sla', taskId: t.id, title: `⏳ ${s.text}: ${t.ticket.number || t.title}`, body: t.title, say: `Heads up: ${tk} has ${s.minutes} minutes left on its SLA.`, mood: 'surprised', gesture: 'point', buttons: [BTN.open(t.id), BTN.done(t.id)] });
      }
    }

    // 2. custom repeating reminders ("drink water every 2 hours")
    for (const r of state.reminders) {
      if (new Date(r.next) <= now) {
        if (!quiet) {
          this.notify({
            kind: 'reminder',
            title: '⏰ Reminder',
            body: r.text,
            say: `Reminder: ${r.text}!`,
            mood: 'happy',
            gesture: 'wave',
          });
        }
        if (r.everyMinutes) r.next = new Date(now.getTime() + r.everyMinutes * 60000).toISOString();
        else r.done = true;
        changed = true;
      }
    }
    const before = state.reminders.length;
    state.reminders = state.reminders.filter((r) => !r.done);
    if (state.reminders.length !== before) changed = true;

    if (!quiet) {
      // 3. morning summary (includes overdue)
      const today = T.dayKey(now);
      if (state.meta.lastMorning !== today && now >= T.atTime(s.morningSummary, now) && now.getHours() < 12) {
        state.meta.lastMorning = today;
        changed = true;
        this.morningSummary(state, now);
      }

      // 4. streak saver
      if (state.meta.lastStreakSaver !== today && now >= T.atTime(s.streakSaver, now)) {
        state.meta.lastStreakSaver = today;
        changed = true;
        const doneToday = state.game.doneByDay[today] || 0;
        if (state.game.streak > 0 && doneToday === 0 && state.game.lastDoneDay !== today) {
          const freezes = state.game.streakFreezes || 0;
          this.notify({
            kind: 'streak',
            title: `🔥 Keep your ${state.game.streak}-day streak!`,
            body: freezes ? `Finish one task today (${freezes} Streak Freeze ready as backup).` : 'Finish one task today to keep it going.',
            say: `Don't lose your ${state.game.streak} day streak! Just one task today keeps it alive.`,
            mood: 'worried',
            gesture: 'point',
          });
        }
      }

      // 4b. weekly recap, an hour before the weekly timesheet is due
      const wk = T.weekKey(now);
      const ts = s.timesheet;
      const recapAt = new Date(T.atTime(ts.weeklyTime, now).getTime() - 3600000);
      if (ts.weeklyEnabled && state.meta.lastRecap !== wk && (now.getDay() || 7) === (Number(ts.weeklyDay) || 7) && now >= recapAt) {
        state.meta.lastRecap = wk;
        changed = true;
        const r = I.weeklyRecap(state, now);
        this.notify({
          kind: 'recap',
          title: '📊 Your week in review',
          body: `${r.done} finished · ${T.minutesToText(r.minutes)} logged${r.onTimePct !== null ? ` · ${r.onTimePct}% on time` : ''}`,
          say: `Here's your week: ${r.done} task${r.done === 1 ? '' : 's'} finished${r.onTimePct !== null ? `, ${r.onTimePct}% on time` : ''}, and ${T.minutesToText(r.minutes)} logged.${r.busiest ? ` ${r.busiest.name} was your busiest day.` : ''} Your recap is ready for the timesheet!`,
          mood: 'happy',
          gesture: 'clipboard',
          buttons: [{ label: '📊 Open recap', action: { type: 'open-view', view: 'timesheet' } }, BTN.tsDone('weekly')],
        });
      }

      // 4c. one smart suggestion a day, after the morning summary
      const tipDay = T.dayKey(now);
      if (state.meta.lastTip !== tipDay && state.meta.lastMorning === tipDay && now >= new Date(T.atTime(s.morningSummary, now).getTime() + 15 * 60000)) {
        state.meta.lastTip = tipDay;
        changed = true;
        const tip = I.suggestions(state, now)[0];
        if (tip) this.notify({ kind: 'tip', title: `💡 ${tip.text}`, body: 'Smart suggestion', say: tip.say || tip.text, mood: 'happy', gesture: 'point', buttons: [{ label: '💡 See suggestions', action: { type: 'open-view', view: 'suggest' } }] });
      }

      // 5. timesheet reminders
      if (this.timesheetTick(state, now)) changed = true;
    }

    if (changed) this.store.save();
  }

  taskAlert(t, why) {
    const due = new Date(t.due);
    const mins = Math.round((due - Date.now()) / 60000);
    let body;
    let say;
    const tk = t.ticket && t.ticket.number ? `, ticket ${t.ticket.number}` : '';
    if (why === 'early') {
      const when = mins >= 60 ? `${Math.round(mins / 60)} hour${mins >= 120 ? 's' : ''}` : `${mins} minutes`;
      body = `Due in ${when} (${T.fmtTime(due)})`;
      say = `Psst... "${t.title}"${tk} is due in ${when}!`;
    } else if (why === 'snooze') {
      body = 'Snoozed reminder';
      say = `Back again! Don't forget "${t.title}"${tk}.`;
    } else {
      body = `Due now (${T.fmtTime(due)})`;
      say = `Hey! "${t.title}"${tk} is due now.`;
    }
    this.notify({
      kind: 'task',
      taskId: t.id,
      title: (t.priority === 'high' ? '🔴 ' : '🔔 ') + (t.ticket && t.ticket.number ? `[${t.ticket.number}] ` : '') + t.title,
      body,
      say,
      mood: why === 'due' ? 'surprised' : 'happy',
      gesture: 'point',
      buttons: [BTN.done(t.id), BTN.snooze(t.id, 10), BTN.open(t.id)],
    });
  }

  morningSummary(state, now) {
    const open = state.tasks.filter((t) => t.status !== 'done');
    const today = open.filter((t) => T.isDueToday(t, now));
    const overdue = open.filter((t) => T.isOverdue(t, now) && !T.isDueToday(t, now));
    const high = today.filter((t) => t.priority === 'high').length;
    let body = `${today.length} task${today.length === 1 ? '' : 's'} today`;
    if (high) body += `, ${high} high priority`;
    if (overdue.length) body += ` · ${overdue.length} overdue`;
    const hour = now.getHours();
    const greet = hour < 12 ? 'Good morning' : 'Hello';
    let say = `${greet}! You have ${today.length} task${today.length === 1 ? '' : 's'} today.`;
    if (overdue.length) say += ` And ${overdue.length} overdue. Let's sort those out!`;
    else say += " Let's make it a great day!";
    this.notify({ kind: 'summary', title: `☀️ ${greet}!`, body, say, mood: 'happy', gesture: 'wave', buttons: [BTN.open(null)] });
  }

  // returns true if state changed
  timesheetTick(state, now) {
    const ts = state.timesheet;
    const cfg = state.settings.timesheet;
    if (ts.snoozeUntil && new Date(ts.snoozeUntil) > now) return false;
    const repeatMs = (cfg.repeatMinutes || 30) * 60000;
    const end = T.atTime(cfg.workdayEnd || '21:00', now);
    if (now >= end) return false;
    let changed = false;

    // weekly first (it is the bigger one)
    if (cfg.weeklyEnabled) {
      const wk = T.weekKey(now);
      const day = now.getDay() || 7; // Mon=1..Sun=7
      const target = Number(cfg.weeklyDay) || 7;
      const passed = day > target || (day === target && now >= T.atTime(cfg.weeklyTime, now));
      const last = ts.lastWeeklyRemind ? new Date(ts.lastWeeklyRemind) : null;
      if (!ts.weekly[wk] && passed && (!last || now - last >= repeatMs)) {
        ts.lastWeeklyRemind = now.toISOString();
        ts.lastDailyRemind = now.toISOString(); // one timesheet reminder at a time
        changed = true;
        const dailyPending = cfg.dailyEnabled && (cfg.dailyDays || []).includes(now.getDay()) && !ts.daily[T.dayKey(now)] && now >= T.atTime(cfg.dailyTime, now);
        const start = T.startOfWeek(now);
        let total = 0;
        for (let i = 0; i < 7; i++) total += minutesOn(state, T.dayKey(T.addDays(start, i)));
        const again = last && T.dayKey(last) === T.dayKey(now);
        this.notify({
          kind: 'timesheet',
          title: '🗓️ Submit your weekly timesheet',
          body: `This week: ${T.minutesToText(total)} logged`,
          say: (again
            ? `Friendly nudge: your weekly timesheet still needs submitting. You've logged ${T.minutesToText(total)} this week.`
            : `It's time to submit your weekly timesheet! This week you logged ${T.minutesToText(total)}.`) + (dailyPending ? " Don't forget today's entries too!" : ''),
          mood: again ? 'worried' : 'happy',
          gesture: 'clipboard',
          buttons: [BTN.tsDone('weekly'), BTN.tsSnooze(), BTN.tsOpen()],
        });
        return changed; // one timesheet alert at a time
      }
    }

    if (cfg.dailyEnabled && (cfg.dailyDays || []).includes(now.getDay())) {
      const today = T.dayKey(now);
      const last = ts.lastDailyRemind ? new Date(ts.lastDailyRemind) : null;
      if (!ts.daily[today] && now >= T.atTime(cfg.dailyTime, now) && (!last || now - last >= repeatMs)) {
        ts.lastDailyRemind = now.toISOString();
        changed = true;
        const mins = minutesOn(state, today);
        const again = last && T.dayKey(last) === today;
        // missed previous scheduled day?
        let missed = null;
        for (let i = 1; i <= 7; i++) {
          const d = T.addDays(now, -i);
          if (!cfg.dailyDays.includes(d.getDay())) continue;
          if (!ts.daily[T.dayKey(d)] && T.dayKey(d) >= T.dayKey(new Date(state.meta.created))) missed = d;
          break;
        }
        let say = again
          ? `Just a reminder, today's timesheet isn't updated yet.`
          : `Time to update today's timesheet! You logged ${T.minutesToText(mins)} today.`;
        if (missed) say += ` Also, ${missed.toLocaleDateString([], { weekday: 'long' })}'s timesheet was missed.`;
        this.notify({
          kind: 'timesheet',
          title: '🕒 Update your timesheet',
          body: `Today: ${T.minutesToText(mins)} logged${missed ? ' · previous day missed' : ''}`,
          say,
          mood: again ? 'worried' : 'happy',
          gesture: 'clipboard',
          buttons: [BTN.tsDone('daily'), BTN.tsSnooze(), BTN.tsOpen()],
        });
      }
    }
    return changed;
  }
}

module.exports = { Scheduler };

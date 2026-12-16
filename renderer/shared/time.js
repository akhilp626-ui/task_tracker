/* Shared date/time helpers. Works in the browser (window.TTTime) and in Node (require). */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TTTime = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const pad = (n) => String(n).padStart(2, '0');

  function dayKey(d = new Date()) {
    d = new Date(d);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function fromDayKey(key) {
    const [y, m, d] = key.split('-').map(Number);
    return new Date(y, m - 1, d);
  }

  // ISO week key, e.g. 2026-W51
  function weekKey(d = new Date()) {
    const date = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    const dayNum = date.getUTCDay() || 7;
    date.setUTCDate(date.getUTCDate() + 4 - dayNum);
    const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
    const week = Math.ceil(((date - yearStart) / 86400000 + 1) / 7);
    return `${date.getUTCFullYear()}-W${pad(week)}`;
  }

  // Monday of the week containing d
  function startOfWeek(d = new Date()) {
    const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const day = x.getDay() || 7;
    x.setDate(x.getDate() - day + 1);
    return x;
  }

  function addDays(d, n) {
    const x = new Date(d);
    x.setDate(x.getDate() + n);
    return x;
  }

  function startOfDay(d = new Date()) {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
  }

  // "17:30" -> Date today at 17:30
  function atTime(hhmm, base = new Date()) {
    const [h, m] = String(hhmm || '00:00').split(':').map(Number);
    const d = new Date(base);
    d.setHours(h || 0, m || 0, 0, 0);
    return d;
  }

  function minutesToText(min) {
    min = Math.round(min || 0);
    const h = Math.floor(min / 60);
    const m = min % 60;
    if (!h) return `${m}m`;
    if (!m) return `${h}h`;
    return `${h}h ${m}m`;
  }

  function fmtTime(d) {
    return new Date(d).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }

  function fmtDue(iso, now = new Date()) {
    if (!iso) return '';
    const d = new Date(iso);
    const today = startOfDay(now);
    const diffDays = Math.round((startOfDay(d) - today) / 86400000);
    const hasTime = !(d.getHours() === 23 && d.getMinutes() === 59);
    const t = hasTime ? ' ' + fmtTime(d) : '';
    if (diffDays === 0) return 'Today' + t;
    if (diffDays === 1) return 'Tomorrow' + t;
    if (diffDays === -1) return 'Yesterday' + t;
    if (diffDays > 1 && diffDays < 7) return d.toLocaleDateString([], { weekday: 'long' }) + t;
    return d.toLocaleDateString([], { month: 'short', day: 'numeric' }) + t;
  }

  function isOverdue(task, now = new Date()) {
    return task.status !== 'done' && task.due && new Date(task.due) < now;
  }

  function isDueToday(task, now = new Date()) {
    return task.due && dayKey(task.due) === dayKey(now);
  }

  function inQuietHours(settings, now = new Date()) {
    if (!settings.quietEnabled) return false;
    const s = atTime(settings.quietStart, now);
    const e = atTime(settings.quietEnd, now);
    if (s <= e) return now >= s && now < e;
    return now >= s || now < e; // crosses midnight
  }

  const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  return {
    pad, dayKey, fromDayKey, weekKey, startOfWeek, addDays, startOfDay, atTime,
    minutesToText, fmtTime, fmtDue, isOverdue, isDueToday, inQuietHours, DAY_NAMES,
  };
});

// Reads a private calendar link (.ics) from Outlook, Google or any calendar app,
// and turns this week's meetings into events for the week planner and task suggestions.
const dns = require('dns').promises;
const net = require('net');

const MAX_BYTES = 3 * 1024 * 1024;
const cache = new Map(); // url -> {at, text}

function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith('::ffff:')) return isPrivateIp(v.slice(7));
  return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80');
}

// Only public https addresses: a calendar link must never reach into the server's own network.
async function checkUrl(raw) {
  let u;
  try {
    u = new URL(String(raw || '').trim().replace(/^webcal:\/\//i, 'https://'));
  } catch {
    throw new Error('That calendar link is not a valid address.');
  }
  if (u.protocol !== 'https:') throw new Error('The calendar link must start with https:// or webcal://');
  if (u.username || u.password) throw new Error('The calendar link must not contain a user name or password.');
  const addrs = await dns.lookup(u.hostname, { all: true }).catch(() => []);
  if (!addrs.length) throw new Error('Could not find that calendar server.');
  if (addrs.some((a) => isPrivateIp(a.address))) throw new Error('That calendar link points to a private network address.');
  return u.toString();
}

async function fetchIcs(raw, { maxAgeMs = 10 * 60000 } = {}) {
  const url = await checkUrl(raw);
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < maxAgeMs) return hit.text;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10000);
  try {
    const res = await fetch(url, { signal: ctrl.signal, redirect: 'manual', headers: { Accept: 'text/calendar' } });
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get('location');
      if (!next) throw new Error('The calendar server sent a broken redirect.');
      clearTimeout(timer);
      return fetchIcs(new URL(next, url).toString(), { maxAgeMs }); // checked again
    }
    if (!res.ok) throw new Error(`The calendar server answered ${res.status}. Check the link is still shared.`);
    const reader = res.body.getReader();
    const chunks = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_BYTES) throw new Error('That calendar is too large to read.');
      chunks.push(value);
    }
    const text = Buffer.concat(chunks).toString('utf8');
    if (!/BEGIN:VCALENDAR/.test(text)) throw new Error('That link is not a calendar (.ics) file.');
    cache.set(url, { at: Date.now(), text });
    if (cache.size > 200) cache.delete(cache.keys().next().value);
    return text;
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('The calendar server took too long to answer.');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

// ---------- parsing ----------
function unfold(text) {
  return text.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '').split('\n');
}
function unescape(v) {
  return v.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');
}
// returns {date: Date, allDay}
function parseDate(value, params) {
  const v = value.trim();
  if (/^\d{8}$/.test(v) || params.VALUE === 'DATE') {
    return { date: new Date(+v.slice(0, 4), +v.slice(4, 6) - 1, +v.slice(6, 8)), allDay: true };
  }
  const m = v.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/);
  if (!m) return null;
  const [, y, mo, d, h, mi, s = '0', z] = m;
  if (z) return { date: new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +s)), allDay: false };
  if (params.TZID) {
    // wall-clock time in another zone: find the UTC instant that shows this time there
    const guess = Date.UTC(+y, +mo - 1, +d, +h, +mi, +s);
    const tz = mapTz(params.TZID);
    try {
      const shown = new Date(new Date(guess).toLocaleString('en-US', { timeZone: tz }));
      const asUtc = new Date(new Date(guess).toLocaleString('en-US', { timeZone: 'UTC' }));
      return { date: new Date(guess - (shown - asUtc)), allDay: false };
    } catch {}
  }
  return { date: new Date(+y, +mo - 1, +d, +h, +mi, +s), allDay: false }; // floating: local time
}
// Outlook uses Windows zone names
const WIN_TZ = {
  'India Standard Time': 'Asia/Kolkata', 'UTC': 'UTC', 'GMT Standard Time': 'Europe/London', 'W. Europe Standard Time': 'Europe/Berlin',
  'Romance Standard Time': 'Europe/Paris', 'Central Europe Standard Time': 'Europe/Budapest', 'Eastern Standard Time': 'America/New_York',
  'Central Standard Time': 'America/Chicago', 'Mountain Standard Time': 'America/Denver', 'Pacific Standard Time': 'America/Los_Angeles',
  'Singapore Standard Time': 'Asia/Singapore', 'Arabian Standard Time': 'Asia/Dubai', 'Tokyo Standard Time': 'Asia/Tokyo',
  'AUS Eastern Standard Time': 'Australia/Sydney', 'China Standard Time': 'Asia/Shanghai', 'FLE Standard Time': 'Europe/Helsinki',
};
function mapTz(tz) {
  const t = tz.replace(/^"|"$/g, '');
  return WIN_TZ[t] || t;
}

const DAYS = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

// events between from and to (Dates), repeating meetings expanded (daily/weekly/monthly basics)
function parseIcs(text, from, to) {
  const out = [];
  let ev = null;
  for (const line of unfold(text)) {
    if (line === 'BEGIN:VEVENT') { ev = { exdates: [] }; continue; }
    if (line === 'END:VEVENT') { if (ev) expand(ev, from, to, out); ev = null; continue; }
    if (!ev) continue;
    const i = line.indexOf(':');
    if (i < 0) continue;
    const [name, ...paramParts] = line.slice(0, i).split(';');
    const params = Object.fromEntries(paramParts.map((p) => p.split('=')).map(([k, v]) => [k.toUpperCase(), v]));
    const value = line.slice(i + 1);
    switch (name.toUpperCase()) {
      case 'SUMMARY': ev.title = unescape(value).slice(0, 200); break;
      case 'LOCATION': ev.location = unescape(value).slice(0, 200); break;
      case 'DESCRIPTION': ev.description = unescape(value).slice(0, 1000); break;
      case 'DTSTART': ev.start = parseDate(value, params); break;
      case 'DTEND': ev.end = parseDate(value, params); break;
      case 'RRULE': ev.rrule = Object.fromEntries(value.split(';').map((p) => p.split('='))); break;
      case 'EXDATE': value.split(',').forEach((v) => { const d = parseDate(v, params); if (d) ev.exdates.push(d.date.getTime()); }); break;
      case 'STATUS': ev.status = value.toUpperCase(); break;
      case 'RECURRENCE-ID': ev.recurrenceId = true; break;
      case 'TRANSP': ev.free = value.toUpperCase() === 'TRANSPARENT'; break;
    }
  }
  return out.sort((a, b) => new Date(a.start) - new Date(b.start)).slice(0, 500);
}

function expand(ev, from, to, out) {
  if (!ev.start || ev.status === 'CANCELLED') return;
  const len = ev.end ? ev.end.date - ev.start.date : ev.start.allDay ? 86400000 : 3600000;
  const push = (start) => {
    if (ev.exdates.includes(start.getTime())) return;
    const end = new Date(start.getTime() + len);
    if (end <= from || start >= to) return;
    out.push({ title: ev.title || 'Busy', location: ev.location || '', description: ev.description || '', start: start.toISOString(), end: end.toISOString(), allDay: ev.start.allDay, free: !!ev.free });
  };
  const r = ev.rrule;
  if (!r || ev.recurrenceId) return push(ev.start.date);
  const freq = r.FREQ;
  const interval = Math.max(1, Number(r.INTERVAL) || 1);
  const until = r.UNTIL ? (parseDate(r.UNTIL, {}) || {}).date : null;
  const max = Number(r.COUNT) || Infinity;
  const byDay = r.BYDAY ? r.BYDAY.split(',').map((d) => DAYS[d.slice(-2)]).filter((d) => d !== undefined) : null;
  const s = ev.start.date;
  let count = 0;
  const limit = until && until < to ? until : to;
  if (freq === 'DAILY' || (freq === 'WEEKLY' && byDay)) {
    // walk day by day from the start (capped at two years of days)
    const weekStart = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
    const firstWeek = weekStart(s);
    for (let i = 0, d = new Date(s); d <= limit && i < 800 && count < max; i++, d = new Date(s.getFullYear(), s.getMonth(), s.getDate() + i, s.getHours(), s.getMinutes(), s.getSeconds())) {
      let hit;
      if (freq === 'DAILY') hit = i % interval === 0 && (!byDay || byDay.includes(d.getDay()));
      else hit = byDay.includes(d.getDay()) && Math.round((weekStart(d) - firstWeek) / (7 * 86400000)) % interval === 0;
      if (!hit) continue;
      count++;
      push(d);
    }
  } else if (freq === 'WEEKLY') {
    for (let i = 0; count < max && i < 200; i += interval) {
      const d = new Date(s.getFullYear(), s.getMonth(), s.getDate() + i * 7, s.getHours(), s.getMinutes(), s.getSeconds());
      if (d > limit) break;
      count++;
      push(d);
    }
  } else if (freq === 'MONTHLY' || freq === 'YEARLY') {
    const step = freq === 'MONTHLY' ? interval : interval * 12;
    for (let i = 0; count < max && i < 120; i++) {
      const d = new Date(s.getFullYear(), s.getMonth() + i * step, s.getDate(), s.getHours(), s.getMinutes(), s.getSeconds());
      if (d > limit) break;
      count++;
      push(d);
    }
  } else push(s);
}

// Meetings worth preparing for, and calendar items that are really to-dos.
const PREP = /\b(review|demo|presentation|present|steering|interview|workshop|training|client|customer|board|qbr|kick-?off|retro|planning|go-?live|release|audit|appraisal)\b/i;
const TODO = /\b(deadline|due|submit|submission|send|renew|pay|file|reminder|todo|to-do|follow[- ]?up|timesheet|report)\b/i;
function taskSuggestions(events, existingTitles = []) {
  const have = new Set(existingTitles.map((t) => t.toLowerCase()));
  const out = [];
  for (const e of events) {
    if (e.free) continue;
    const when = new Date(e.start);
    if (when < new Date()) continue;
    let s = null;
    if (TODO.test(e.title)) s = { title: e.title, due: e.allDay ? new Date(when.getFullYear(), when.getMonth(), when.getDate(), 17).toISOString() : e.start, why: 'Looks like a to-do in your calendar' };
    else if (PREP.test(e.title) && !e.allDay) s = { title: `Prepare for ${e.title}`, due: new Date(when.getTime() - 3600000).toISOString(), why: `Meeting ${when.toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` };
    if (s && !have.has(s.title.toLowerCase())) {
      have.add(s.title.toLowerCase());
      out.push({ ...s, source: 'calendar', key: 'cal:' + s.title.toLowerCase() + ':' + e.start });
    }
  }
  return out.slice(0, 15);
}

module.exports = { fetchIcs, parseIcs, taskSuggestions, checkUrl, isPrivateIp };

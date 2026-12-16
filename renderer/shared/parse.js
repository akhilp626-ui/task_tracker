/* Quick-add parser: "Pay bills tomorrow 6pm !high #home every week" */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TTParse = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const WD_SHORT = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

  function parseQuickAdd(input, now = new Date()) {
    let text = ' ' + String(input || '').trim() + ' ';
    const out = { title: '', due: null, priority: 'medium', tags: [], recur: null, remindBefore: null, estimateMinutes: null, hasTime: false, ticket: null };
    let date = null;
    let time = null;

    const take = (re, fn) => {
      const m = text.match(re);
      if (m) {
        fn(m);
        text = text.replace(m[0], ' ');
        return true;
      }
      return false;
    };

    // client ticket: "ticket 12345", "tkt:ABC-12", ServiceNow (INC0012345) or Jira (PAY-123) numbers, "@client" for the system
    const setTicket = (num) => (out.ticket = { ...(out.ticket || {}), number: num.toUpperCase() });
    take(/\s(?:ticket|tkt|tix)\s*[:#]?\s*([A-Za-z0-9][\w-]*\d[\w-]*)\b/i, (mm) => setTicket(mm[1]));
    if (!out.ticket) take(/\s((?:INC|REQ|RITM|CHG|PRB|SCTASK|TASK|SR|CS)\d{4,})\b/i, (mm) => setTicket(mm[1]));
    if (!out.ticket) take(/\s([A-Z][A-Z0-9]{1,9}-\d{1,7})\b/, (mm) => setTicket(mm[1]));
    take(/\s@([A-Za-z][\w.-]*)/, (mm) => (out.ticket = { ...(out.ticket || {}), system: mm[1] }));
    // assign to someone (web version): ">cara" or ">cara@example.com"
    take(/\s>\s?([\w.@+-]+)/, (mm) => (out.assignTo = mm[1]));
    // priority
    take(/\s!(high|h|urgent|1)\b/i, () => (out.priority = 'high'));
    take(/\s!(medium|med|m|2)\b/i, () => (out.priority = 'medium'));
    take(/\s!(low|l|3)\b/i, () => (out.priority = 'low'));
    // time estimate: "~30m", "~1.5h", "~2h", "est:45m"
    take(/\s(?:~|est:)\s?(\d+(?:\.\d+)?)\s?(h|hr|hrs|hours?|m|min|mins|minutes?)\b/i, (mm) => {
      const n = parseFloat(mm[1]);
      if (n > 0) out.estimateMinutes = Math.max(1, Math.round(/^h/i.test(mm[2]) ? n * 60 : n));
    });
    // tags
    let m;
    while ((m = text.match(/\s#([\p{L}\p{N}_-]+)/u))) {
      out.tags.push(m[1].toLowerCase());
      text = text.replace(m[0], ' ');
    }
    // recurrence: "every mon, wed and fri", "every weekday", "every 2 days", "daily", "weekly", "monthly"
    const DAY_RE = '(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday|sun|mon|tues|tue|wed|thurs|thur|thu|fri|sat)';
    take(new RegExp(`\\s(?:every|each)\\s+(${DAY_RE}(?:\\s*(?:,|and|&|\\/|\\s)\\s*${DAY_RE})*)s?\\b`, 'i'), (mm) => {
      const days = [];
      mm[1].toLowerCase().split(/[^a-z]+/).forEach((w) => {
        const i = WD_SHORT.indexOf(w.slice(0, 3));
        if (w && w !== 'and' && i >= 0 && !days.includes(i)) days.push(i);
      });
      out.recur = { freq: 'weekly', days: days.sort(), interval: 1 };
    });
    take(/\severy\s?(?:weekday|work\s?day)s?\b/i, () => (out.recur = { freq: 'weekly', days: [1, 2, 3, 4, 5], interval: 1 }));
    take(/\severy\s?(\d+)\s?days?\b/i, (mm) => (out.recur = { freq: 'daily', days: [], interval: Number(mm[1]) }));
    take(/\severy\s?(\d+)\s?weeks?\b/i, (mm) => (out.recur = { freq: 'weekly', days: [], interval: Number(mm[1]) }));
    take(/\s(every\s?day|daily)\b/i, () => (out.recur = { freq: 'daily', days: [], interval: 1 }));
    take(/\s(every\s?week|weekly)\b/i, () => (out.recur = { freq: 'weekly', days: [], interval: 1 }));
    take(/\s(every\s?month|monthly)\b/i, () => (out.recur = { freq: 'monthly', days: [], interval: 1 }));
    // early reminder
    take(/\s(?:remind|r)\s?(\d+)\s?(m|min|mins|minutes|h|hr|hrs|hours?)\s?(?:before|early)?\b/i, (mm) => {
      const n = Number(mm[1]);
      out.remindBefore = /^h/i.test(mm[2]) ? n * 60 : n;
    });
    // relative "in 2 hours"
    take(/\sin\s(\d+)\s?(m|min|mins|minutes|h|hr|hrs|hours?|d|days?)\b/i, (mm) => {
      const n = Number(mm[1]);
      const unit = mm[2].toLowerCase();
      const d = new Date(now);
      if (unit.startsWith('d')) d.setDate(d.getDate() + n);
      else if (unit.startsWith('h')) d.setHours(d.getHours() + n);
      else d.setMinutes(d.getMinutes() + n);
      date = d;
      if (!unit.startsWith('d')) time = { h: d.getHours(), m: d.getMinutes() };
    });
    // dates
    take(/\s(today)\b/i, () => (date = new Date(now)));
    take(/\s(tonight)\b/i, () => {
      date = new Date(now);
      time = time || { h: 20, m: 0 };
    });
    take(/\s(tomorrow|tmrw|tmr)\b/i, () => {
      date = new Date(now);
      date.setDate(date.getDate() + 1);
    });
    take(/\snext\sweek\b/i, () => {
      date = new Date(now);
      date.setDate(date.getDate() + 7);
    });
    take(/\s(?:on\s|next\s)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday|sun|mon|tue|tues|wed|thu|thur|thurs|fri|sat)\b/i, (mm) => {
      const w = mm[1].toLowerCase().slice(0, 3);
      const idx = WD_SHORT.indexOf(w);
      date = new Date(now);
      let diff = (idx - date.getDay() + 7) % 7;
      if (diff === 0) diff = 7;
      date.setDate(date.getDate() + diff);
    });
    take(/\s(?:on\s)?(\d{1,2})\s?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i, (mm) => {
      date = makeDate(now, MONTHS.indexOf(mm[2].toLowerCase()), Number(mm[1]));
    });
    take(/\s(?:on\s)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s(\d{1,2})(?:st|nd|rd|th)?\b/i, (mm) => {
      date = makeDate(now, MONTHS.indexOf(mm[1].toLowerCase()), Number(mm[2]));
    });
    take(/\s(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/, (mm) => {
      // day/month (common outside the US)
      date = makeDate(now, Number(mm[2]) - 1, Number(mm[1]), mm[3]);
    });
    // times
    take(/\s(?:at\s|@)?(\d{1,2})(?::(\d{2}))?\s?(am|pm)\b/i, (mm) => {
      let h = Number(mm[1]) % 12;
      if (mm[3].toLowerCase() === 'pm') h += 12;
      time = { h, m: Number(mm[2] || 0) };
    });
    take(/\s(?:at\s|@)(\d{1,2})(?::(\d{2}))?\b/i, (mm) => {
      let h = Number(mm[1]);
      if (h < 8 && !mm[2]) h += 12; // "at 6" means 6pm
      time = { h, m: Number(mm[2] || 0) };
    });
    take(/\s(\d{1,2}):(\d{2})\b/, (mm) => (time = { h: Number(mm[1]), m: Number(mm[2]) }));
    take(/\s(noon)\b/i, () => (time = { h: 12, m: 0 }));
    take(/\s(morning)\b/i, () => (time = time || { h: 9, m: 0 }));
    take(/\s(evening)\b/i, () => (time = time || { h: 18, m: 0 }));

    // recurring on specific weekdays with no explicit date: first matching day (today if still ahead)
    if (!date && out.recur && out.recur.days && out.recur.days.length) {
      const t = time || { h: 23, m: 59 };
      for (let i = 0; i < 8; i++) {
        const d = new Date(now);
        d.setDate(d.getDate() + i);
        d.setHours(t.h, t.m, 0, 0);
        if (out.recur.days.includes(d.getDay()) && d >= now) { date = d; break; }
      }
    }
    if (!date && out.recur) date = new Date(now);
    if (time && !date) {
      date = new Date(now);
      const probe = new Date(date);
      probe.setHours(time.h, time.m, 0, 0);
      if (probe < now) date.setDate(date.getDate() + 1);
    }
    if (date) {
      const d = new Date(date);
      if (time) {
        d.setHours(time.h, time.m, 0, 0);
        out.hasTime = true;
      } else d.setHours(23, 59, 0, 0);
      out.due = d.toISOString();
    }
    out.title = text.replace(/\s+/g, ' ').replace(/\s(on|at|by)\s*$/i, '').replace(/^[-:–\s]+|[-:–\s]+$/g, '').trim();
    if (!out.title && out.ticket && out.ticket.number) out.title = 'Ticket ' + out.ticket.number;
    return out;
  }

  function makeDate(now, month, day, year) {
    let y = year ? Number(year) : now.getFullYear();
    if (y < 100) y += 2000;
    const d = new Date(y, month, day);
    if (!year && d < new Date(now.getFullYear(), now.getMonth(), now.getDate())) d.setFullYear(y + 1);
    return d;
  }

  // "2h", "30m", "1.5h", "90" -> minutes
  function parseDuration(str) {
    if (str == null) return 0;
    const s = String(str).trim().toLowerCase();
    let total = 0;
    const h = s.match(/(\d+(?:\.\d+)?)\s*h/);
    const m = s.match(/(\d+)\s*m/);
    if (h) total += parseFloat(h[1]) * 60;
    if (m) total += parseInt(m[1], 10);
    if (!h && !m && /^\d+(\.\d+)?$/.test(s)) total = parseFloat(s);
    return Math.round(total);
  }

  // Next due date after `fromIso` for a recurrence rule
  function nextOccurrence(fromIso, recur) {
    if (!recur) return null;
    if (typeof recur === 'string') recur = { freq: recur, days: [], interval: 1 };
    const base = fromIso ? new Date(fromIso) : new Date();
    const d = new Date(base);
    const n = recur.interval || 1;
    if (recur.freq === 'daily') d.setDate(d.getDate() + n);
    else if (recur.freq === 'monthly') d.setMonth(d.getMonth() + n);
    else if (recur.freq === 'weekly') {
      if (recur.days && recur.days.length) {
        for (let i = 1; i <= 14; i++) {
          const c = new Date(base);
          c.setDate(c.getDate() + i);
          if (recur.days.includes(c.getDay())) return c.toISOString();
        }
      }
      d.setDate(d.getDate() + 7 * n);
    }
    return d.toISOString();
  }

  function describeRecur(recur) {
    if (!recur) return '';
    if (typeof recur === 'string') recur = { freq: recur, days: [], interval: 1 };
    const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const n = recur.interval || 1;
    if (recur.freq === 'daily') return n === 1 ? 'Every day' : `Every ${n} days`;
    if (recur.freq === 'monthly') return n === 1 ? 'Every month' : `Every ${n} months`;
    if (recur.days && recur.days.length) {
      const k = recur.days.join(',');
      if (k === '1,2,3,4,5') return 'Every weekday';
      if (k === '0,1,2,3,4,5,6') return 'Every day';
      return 'Every ' + recur.days.map((i) => names[i]).join(', ');
    }
    return n === 1 ? 'Every week' : `Every ${n} weeks`;
  }

  // Link to a ticket: its own URL, or the system's link template with {id} replaced
  function ticketUrl(ticket, systems) {
    if (!ticket || !ticket.number) return '';
    if (ticket.url) return ticket.url;
    const list = systems || [];
    const sys = list.find((x) => ticket.system && x.name.toLowerCase() === String(ticket.system).toLowerCase()) || (!ticket.system && list.length === 1 ? list[0] : null);
    if (!sys || !sys.url) return '';
    return sys.url.includes('{id}') ? sys.url.replace(/\{id\}/g, encodeURIComponent(ticket.number)) : sys.url + encodeURIComponent(ticket.number);
  }

  function ticketLabel(task) {
    return task && task.ticket && task.ticket.number ? `[${task.ticket.number}] ${task.title}` : task ? task.title : '';
  }

  return { parseQuickAdd, parseDuration, nextOccurrence, describeRecur, ticketUrl, ticketLabel };
});

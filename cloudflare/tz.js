// Cloudflare Workers always run on UTC. The tracker works in local time (the 17:30 timesheet reminder,
// "today", recurring tasks on Mondays...), the way Node does with the TZ setting. This makes Date's
// local-time methods follow the team's time zone (TZ in wrangler.jsonc), daylight saving included.
const OrigDate = Date;
const ODTF = Intl.DateTimeFormat;
const LOCAL_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/; // ISO date-time with no zone = local time

function installTimeZone(tz) {
  if (!tz || tz === 'UTC' || globalThis.__ttTimeZone) return;
  globalThis.__ttTimeZone = tz;
  const fmt = new ODTF('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
  const cache = new Map();
  // minutes to add to a UTC instant to get the wall-clock time in tz
  const offsetAt = (t) => {
    const key = Math.floor(t / 900000);
    let off = cache.get(key);
    if (off !== undefined) return off;
    const p = {};
    for (const x of fmt.formatToParts(new OrigDate(key * 900000))) p[x.type] = x.value;
    const wall = OrigDate.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
    off = Math.round((wall - key * 900000) / 60000);
    if (cache.size > 5000) cache.clear();
    cache.set(key, off);
    return off;
  };
  // the UTC instant for a wall-clock time in tz (given as if it were UTC)
  const fromWall = (wall) => {
    if (Number.isNaN(wall)) return NaN;
    const guess = wall - offsetAt(wall) * 60000;
    return wall - offsetAt(guess) * 60000;
  };
  const wallOf = (d) => new OrigDate(d.getTime() + offsetAt(d.getTime()) * 60000);

  const P = OrigDate.prototype;
  for (const f of ['FullYear', 'Month', 'Date', 'Day', 'Hours', 'Minutes', 'Seconds', 'Milliseconds']) {
    const utc = P['getUTC' + f];
    P['get' + f] = function () {
      return Number.isNaN(this.getTime()) ? NaN : utc.call(wallOf(this));
    };
  }
  for (const f of ['FullYear', 'Month', 'Date', 'Hours', 'Minutes', 'Seconds', 'Milliseconds']) {
    const utc = P['setUTC' + f];
    P['set' + f] = function (...args) {
      const w = Number.isNaN(this.getTime()) ? new OrigDate(0) : wallOf(this);
      utc.apply(w, args);
      return this.setTime(fromWall(w.getTime()));
    };
  }
  P.getTimezoneOffset = function () {
    return -offsetAt(this.getTime());
  };
  for (const m of ['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString']) {
    const orig = P[m];
    P[m] = function (locales, options) {
      return orig.call(this, locales, { timeZone: tz, ...(options || {}) });
    };
  }
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const pad = (n) => String(n).padStart(2, '0');
  P.toDateString = function () {
    if (Number.isNaN(this.getTime())) return 'Invalid Date';
    const w = wallOf(this);
    return `${DAYS[w.getUTCDay()]} ${MONTHS[w.getUTCMonth()]} ${pad(w.getUTCDate())} ${w.getUTCFullYear()}`;
  };

  // new Date(y, m, d, ...) and new Date('2026-12-16T17:30') mean local time
  function TzDate(...args) {
    if (!new.target) return new OrigDate().toString();
    let t;
    if (args.length >= 2) t = fromWall(OrigDate.UTC(...args));
    else if (args.length === 1 && typeof args[0] === 'string' && LOCAL_ISO.test(args[0])) t = fromWall(OrigDate.parse(args[0] + 'Z'));
    else return Reflect.construct(OrigDate, args, new.target);
    return Reflect.construct(OrigDate, [t], new.target);
  }
  TzDate.prototype = P;
  TzDate.now = OrigDate.now;
  TzDate.UTC = OrigDate.UTC;
  TzDate.parse = (s) => (typeof s === 'string' && LOCAL_ISO.test(s) ? fromWall(OrigDate.parse(s + 'Z')) : OrigDate.parse(s));
  globalThis.Date = TzDate;

  // Intl date formatting defaults to the team's time zone too
  function DTF(locales, options) {
    return new ODTF(locales, { timeZone: tz, ...(options || {}) });
  }
  DTF.prototype = ODTF.prototype;
  DTF.supportedLocalesOf = ODTF.supportedLocalesOf;
  Intl.DateTimeFormat = DTF;
}

module.exports = { installTimeZone };

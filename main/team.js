// Connection from the Windows app to the Task Tracker team server.
// Plain Node (no Electron imports) so it can be tested on its own.
const fs = require('fs');
const path = require('path');
const { actions } = require('./actions.js');

const COOKIE = 'tt_session';

// Passwords and session tokens must not travel over plain http, except to this PC or a private network.
function checkServerUrl(raw) {
  let u;
  try {
    u = new URL(String(raw || '').trim());
  } catch {
    throw new Error('Enter the full server address, e.g. https://tasks.example.com');
  }
  if (!/^https?:$/.test(u.protocol)) throw new Error('The address must start with https://');
  const h = u.hostname;
  const local = h === 'localhost' || h === '127.0.0.1' || h === '::1' || /^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || h.endsWith('.local');
  if (u.protocol === 'http:' && !local) throw new Error('Use an https:// address so your password is sent securely.');
  return u.origin;
}

class TeamClient {
  /**
   * @param {object} o
   * @param {string} o.dir           folder for team.json and the offline copy
   * @param {(s:string)=>string} o.encrypt   protects the session token at rest ('' if not possible)
   * @param {(s:string)=>string} o.decrypt
   * @param {(state:object)=>void} o.onState   new team data arrived
   * @param {(alert:object)=>void} o.onAlert   a reminder or assignment for this user
   * @param {(status:string, info?:string)=>void} o.onStatus  'online' | 'offline' | 'signed-out'
   */
  constructor(o) {
    this.o = o;
    this.file = path.join(o.dir, 'team.json');
    this.cacheFile = path.join(o.dir, 'team-cache.json');
    this.queueFile = path.join(o.dir, 'team-queue.json');
    this.url = '';
    this.username = '';
    this.token = '';
    this.state = null;
    this.queue = [];
    this.flushing = false;
    this.status = 'off';
    this.stream = null;
    this.retry = null;
    this.refreshTimer = null;
  }

  get connected() {
    return !!(this.url && this.token);
  }

  info() {
    return {
      connected: this.connected,
      url: this.url,
      username: this.username,
      status: this.status,
      queued: this.queue.length,
      me: this.state && this.state.me,
    };
  }

  load() {
    try {
      const c = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.url = c.url || '';
      this.username = c.username || '';
      this.token = c.tokenEnc ? this.o.decrypt(c.tokenEnc) : '';
    } catch {}
    if (this.connected) {
      try {
        this.state = JSON.parse(fs.readFileSync(this.cacheFile, 'utf8')); // offline copy until the server answers
      } catch {}
      try {
        const q = JSON.parse(fs.readFileSync(this.queueFile, 'utf8'));
        if (Array.isArray(q)) this.queue = q;
      } catch {}
    }
  }

  saveQueue() {
    try {
      fs.mkdirSync(this.o.dir, { recursive: true });
      const tmp = this.queueFile + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.queue));
      fs.renameSync(tmp, this.queueFile);
    } catch {}
  }

  persist() {
    fs.mkdirSync(this.o.dir, { recursive: true });
    const tokenEnc = this.token ? this.o.encrypt(this.token) : '';
    fs.writeFileSync(this.file, JSON.stringify({ url: this.url, username: this.username, tokenEnc }, null, 2));
  }

  saveCache() {
    if (!this.state) return;
    try {
      const tmp = this.cacheFile + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.state));
      fs.renameSync(tmp, this.cacheFile);
    } catch {}
  }

  async request(method, p, body, { auth = true } = {}) {
    if (!this.url) throw new Error('Not connected to a team server.');
    let res;
    try {
      res = await fetch(this.url + p, {
        method,
        headers: {
          'X-TT': '1',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(auth && this.token ? { Cookie: `${COOKIE}=${this.token}` } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(20000),
      });
    } catch {
      this.setStatus('offline');
      const err = new Error("Can't reach the team server. Check your connection and try again.");
      err.offline = true;
      throw err;
    }
    let data = null;
    try { data = await res.json(); } catch {}
    if (res.status === 401 && auth) {
      this.signedOut();
      throw new Error('Your team session has ended. Sign in again in Settings.');
    }
    if (!res.ok) {
      const err = new Error((data && data.error) || (res.status === 404 ? 'This needs a newer team server. Ask your administrator to restart it (npm run server).' : `Server error (${res.status})`));
      err.code = data && data.error;
      throw err;
    }
    if (auth) this.setStatus('online');
    return { data, res };
  }

  setStatus(s, info) {
    if (this.status === s) return;
    this.status = s;
    this.o.onStatus && this.o.onStatus(s, info);
  }

  // ---------- sign in / out ----------
  async login(url, username, password) {
    this.stop();
    this.url = checkServerUrl(url);
    this.token = '';
    const { data, res } = await this.request('POST', '/api/login', { username, password }, { auth: false });
    const cookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [res.headers.get('set-cookie') || ''];
    const c = cookies.map((x) => x.split(';')[0]).find((x) => x.startsWith(COOKIE + '='));
    if (!c) throw new Error('The server did not start a session.');
    this.token = c.slice(COOKIE.length + 1);
    this.username = data.user.username;
    this.persist();
    if (data.user.mustChange) return { mustChange: true, user: data.user };
    await this.start();
    return { mustChange: false, user: data.user };
  }

  async changePassword(current, next) {
    await this.request('POST', '/api/password', { current, next });
    if (!this.stream) await this.start();
    return true;
  }

  async logout() {
    this.stop();
    if (this.token) {
      try { await this.request('POST', '/api/logout', {}); } catch {}
    }
    this.signedOut(true);
  }

  signedOut(quiet) {
    this.stop();
    this.token = '';
    this.state = null;
    this.queue = [];
    try { fs.unlinkSync(this.cacheFile); } catch {}
    try { fs.unlinkSync(this.queueFile); } catch {}
    try { this.persist(); } catch {}
    this.setStatus('signed-out', quiet ? 'quiet' : '');
  }

  // ---------- data ----------
  async flushQueue() {
    if (this.flushing || !this.queue.length || !this.connected) return 0;
    this.flushing = true;
    let flushed = 0;
    try {
      while (this.queue.length) {
        const item = this.queue[0];
        try {
          const { data } = await this.request('POST', '/api/action', { name: item.name, payload: item.payload });
          this.state = data.state;
          this.queue.shift();
          this.saveQueue();
          flushed++;
        } catch (err) {
          if (err.offline) break;
          // Server rejected this stale/invalid item; drop it so it doesn't block the queue
          this.queue.shift();
          this.saveQueue();
        }
      }
      if (flushed) {
        this.saveCache();
        this.o.onState(this.state);
      }
    } finally {
      this.flushing = false;
    }
    return flushed;
  }

  async refresh() {
    await this.flushQueue();
    const { data } = await this.request('GET', '/api/state');
    this.state = data;
    this.saveCache();
    this.o.onState(data);
    return data;
  }

  refreshSoon() {
    clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => this.refresh().catch(() => {}), 250);
  }

  async action(name, payload) {
    try {
      if (this.queue.length) await this.flushQueue();
      const { data } = await this.request('POST', '/api/action', { name, payload });
      this.state = data.state;
      this.saveCache();
      return data; // {result, events, state}
    } catch (err) {
      if (!err.offline || !this.state || !actions[name] || name === 'importData') throw err;
      // Offline mutation queue: apply optimistically to cached state & queue for reconnect
      const events = [];
      const result = actions[name](this.state, payload || {}, events);
      this.queue.push({ name, payload, queuedAt: new Date().toISOString() });
      this.saveQueue();
      this.saveCache();
      return { result, events, state: this.state, queued: true };
    }
  }

  async undo() {
    const { data } = await this.request('POST', '/api/undo', {});
    this.state = data.state;
    this.saveCache();
    return data.ok;
  }

  async dashboard(days, team) {
    const { data } = await this.request('GET', `/api/dashboard?days=${encodeURIComponent(Number(days) || 30)}&team=${encodeURIComponent(String(team || ''))}`);
    return data;
  }

  async updateProfile(p) {
    const { data } = await this.request('PATCH', '/api/me', p);
    await this.refresh();
    return data;
  }

  // team features (kudos, focus room, challenges, stand-ups, mood, calendar)
  async api(method, p, body) {
    if (!/^\/api\/(kudos|focus(\/react)?|challenges(\/[\w-]+)?|standups|mood-trend|calendar|mail(\/(connect|disconnect|suggestions))?|ai\/(decompose|draft-update)|webhook\/test)(\?[\w=&%.:-]*)?$/.test(p) || !['GET', 'POST', 'DELETE'].includes(method)) throw new Error('Bad request.');
    const { data } = await this.request(method, p, body);
    return data;
  }

  async admin(method, p, body) {
    if (!/^\/api\/admin\/(users|roles)(\/[\w-]+(\/password)?)?$/.test(p) || !['GET', 'POST', 'PATCH', 'DELETE'].includes(method)) throw new Error('Bad request.');
    const { data } = await this.request(method, p, body);
    return data;
  }

  // ---------- live updates ----------
  async start() {
    await this.refresh();
    this.listen();
  }

  stop() {
    clearTimeout(this.retry);
    this.retry = null;
    if (this.stream) {
      try { this.stream.abort(); } catch {}
      this.stream = null;
    }
  }

  listen() {
    if (!this.connected) return;
    this.stop();
    const ctrl = new AbortController();
    this.stream = ctrl;
    const again = (ms) => {
      if (this.stream !== ctrl || !this.connected) return;
      this.stream = null;
      this.retry = setTimeout(() => this.connected && this.start().catch(() => again(30000)), ms);
    };
    (async () => {
      let res;
      try {
        res = await fetch(this.url + '/api/stream', { headers: { 'X-TT': '1', Cookie: `${COOKIE}=${this.token}` }, signal: ctrl.signal });
      } catch {
        this.setStatus('offline');
        return again(15000);
      }
      if (res.status === 401) return this.signedOut();
      if (!res.ok || !res.body) return again(15000);
      this.setStatus('online');
      this.refreshSoon(); // catch up on anything missed while disconnected
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let i;
          while ((i = buf.indexOf('\n\n')) >= 0) {
            const chunk = buf.slice(0, i);
            buf = buf.slice(i + 2);
            this.onEvent(chunk);
          }
        }
      } catch {}
      if (this.stream === ctrl) {
        this.setStatus('offline');
        again(5000);
      }
    })();
  }

  onEvent(chunk) {
    let type = 'message';
    let data = '';
    for (const line of chunk.split('\n')) {
      if (line.startsWith('event:')) type = line.slice(6).trim();
      else if (line.startsWith('data:')) data += line.slice(5).trim();
    }
    if (type === 'changed' || type === 'users') this.refreshSoon();
    else if (type === 'focus' || type === 'challenges') this.o.onEvent && this.o.onEvent({ type: 'team-' + type });
    else if (type === 'focus-react') {
      try { this.o.onEvent && this.o.onEvent({ type: 'focus-react', ...JSON.parse(data) }); } catch {}
    } else if (type === 'alert') {
      try { this.o.onAlert(JSON.parse(data)); } catch {}
      this.refreshSoon();
    }
  }
}

module.exports = { TeamClient, checkServerUrl };

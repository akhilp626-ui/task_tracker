// Read-only mailbox connection (Microsoft 365 / Outlook and Gmail) that turns requests in recent
// inbox mail into *suggested* tasks. Used by both the Windows app and the team server.
// - Only read access is asked for (Mail.Read / gmail.readonly). Nothing is sent, moved or deleted.
// - Email text is read in memory to find requests; it is never stored. Only the sign-in token is kept,
//   encrypted by the caller (Windows: safeStorage; server: AES-GCM with the server's key).
const crypto = require('crypto');
const http = require('http');
const I = require('../renderer/shared/insights.js');

const TIMEOUT = 15000;
const MS_SCOPE = 'offline_access openid profile email User.Read Mail.Read';
const G_SCOPE = 'openid email https://www.googleapis.com/auth/gmail.readonly';
const msBase = (tenant) => `https://login.microsoftonline.com/${encodeURIComponent(tenant || 'organizations')}/oauth2/v2.0`;
const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function postForm(url, form) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form), signal: AbortSignal.timeout(TIMEOUT) });
  let data = {};
  try { data = await r.json(); } catch {}
  return { ok: r.ok, status: r.status, data };
}
async function getJson(url, token, headers = {}) {
  const r = await fetch(url, { headers: { Authorization: 'Bearer ' + token, ...headers }, signal: AbortSignal.timeout(TIMEOUT) });
  let data = {};
  try { data = await r.json(); } catch {}
  if (!r.ok) {
    const e = new Error((data.error && (data.error.message || data.error)) || `Mailbox request failed (${r.status})`);
    e.status = r.status;
    throw e;
  }
  return data;
}
const oauthError = (d, fallback) => new Error(d.error_description ? String(d.error_description).split('\n')[0].replace(/^AADSTS\d+:\s*/, '') : d.error || fallback);

// ---------- turning mail into text ----------
function htmlToText(html) {
  return String(html || '')
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|li|tr|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n\n')
    .trim();
}
function gmailBody(payload) {
  let plain = '', html = '';
  const walk = (p) => {
    if (!p) return;
    const data = p.body && p.body.data ? Buffer.from(p.body.data, 'base64url').toString('utf8') : '';
    if (p.mimeType === 'text/plain' && data && !plain) plain = data;
    else if (p.mimeType === 'text/html' && data && !html) html = data;
    (p.parts || []).forEach(walk);
  };
  walk(payload);
  return plain || htmlToText(html);
}
const NOREPLY = /no-?reply|do-?not-?reply|notifications?@|mailer-daemon|newsletter|marketing@/i;

// ---------- suggestions from messages ----------
// messages: [{id, subject, from, fromName, received, body, link}]
function suggestFromMessages(messages, { existingTitles = [], dismissed = [], me = '', now = new Date() } = {}) {
  const have = new Set(existingTitles.map((t) => I.keyOf(t)));
  const skip = new Set(dismissed);
  const out = [];
  for (const m of messages) {
    if (me && m.from && m.from.toLowerCase() === me.toLowerCase()) continue; // my own sent mail
    const text = `Subject: ${m.subject || ''}\nFrom: ${m.fromName || m.from || ''}\n\n${String(m.body || '').slice(0, 20000)}`;
    for (const s of I.emailTasks(text, now)) {
      if (s.key === 'mail:subject') continue; // only real requests from a mailbox, not every subject line
      const key = `mail:${m.id}:${I.keyOf(s.title)}`;
      if (skip.has(key) || have.has(I.keyOf(s.title))) continue;
      out.push({ ...s, key, why: `${m.fromName || m.from || 'Email'}: “${s.why}”`, source: 'email', link: m.link || '', subject: m.subject || '', received: m.received });
    }
  }
  return out.slice(0, 30);
}

// ---------- one person's mailbox ----------
// store: { load(): account|null, save(account|null) }  account = {provider, email, refreshToken, accessToken, expiresAt, seen: []}
// config(): { microsoft: {clientId, tenant}, google: {clientId, clientSecret, redirectUri} }  (redirectUri only on the server)
function createMailbox({ config, store, openLoopback = false }) {
  let pending = null; // current sign-in in progress

  const cfg = () => config() || {};
  const ready = () => {
    const c = cfg();
    return { microsoft: !!(c.microsoft && c.microsoft.clientId), google: !!(c.google && c.google.clientId && c.google.clientSecret && (c.google.redirectUri || openLoopback)) };
  };

  function status() {
    const a = store.load();
    return { configured: ready(), connected: a ? { provider: a.provider, email: a.email } : null, pending: pending ? publicPending() : null };
  }
  function publicPending() {
    if (!pending) return null;
    const { provider, state, error, userCode, url, expiresAt } = pending;
    return { provider, state, error, userCode, url, expiresAt };
  }

  async function connect(provider) {
    if (pending && pending.cleanup) pending.cleanup();
    pending = null;
    const c = cfg();
    if (provider === 'microsoft') {
      if (!ready().microsoft) throw new Error('Microsoft 365 is not set up yet.');
      const { clientId, tenant } = c.microsoft;
      const r = await postForm(msBase(tenant) + '/devicecode', { client_id: clientId, scope: MS_SCOPE });
      if (!r.ok) throw oauthError(r.data, 'Microsoft sign-in could not start.');
      pending = { provider, state: 'pending', userCode: r.data.user_code, url: r.data.verification_uri, expiresAt: Date.now() + r.data.expires_in * 1000 };
      pollMicrosoft(pending, clientId, tenant, r.data.device_code, Math.max(5, r.data.interval || 5));
      return publicPending();
    }
    if (provider === 'google') {
      if (!ready().google) throw new Error('Gmail is not set up yet.');
      const verifier = b64url(crypto.randomBytes(48));
      const stateToken = b64url(crypto.randomBytes(24));
      let redirectUri = c.google.redirectUri;
      const p = { provider, state: 'pending', stateToken, verifier, expiresAt: Date.now() + 10 * 60000 };
      if (openLoopback) {
        // Windows app: Google sends the browser back to a one-time local address on this PC
        const srv = http.createServer((req, res) => {
          const u = new URL(req.url, 'http://127.0.0.1');
          if (u.pathname !== '/callback') return res.writeHead(404).end();
          finishGoogle(u.searchParams.get('code'), u.searchParams.get('state'), u.searchParams.get('error'))
            .then(() => page(res, '✅ Gmail connected', 'You can close this tab and go back to Task Tracker.'))
            .catch((e) => page(res, '⚠️ Gmail was not connected', e.message));
        });
        await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
        redirectUri = `http://127.0.0.1:${srv.address().port}/callback`;
        const timer = setTimeout(() => { if (pending === p && p.state === 'pending') { p.state = 'error'; p.error = 'Sign-in timed out. Try again.'; } srv.close(); }, 10 * 60000);
        p.cleanup = () => { clearTimeout(timer); srv.close(); };
      }
      p.redirectUri = redirectUri;
      p.url = 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
        client_id: c.google.clientId, redirect_uri: redirectUri, response_type: 'code', scope: G_SCOPE, access_type: 'offline', prompt: 'consent',
        state: stateToken, code_challenge: b64url(crypto.createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256',
      });
      pending = p;
      return { ...publicPending(), stateToken };
    }
    throw new Error('Choose Microsoft 365 or Gmail.');
  }

  function pollMicrosoft(p, clientId, tenant, deviceCode, interval) {
    const tick = async () => {
      if (pending !== p) return;
      if (Date.now() > p.expiresAt) { p.state = 'error'; p.error = 'The code expired. Try again.'; return; }
      try {
        const r = await postForm(msBase(tenant) + '/token', { grant_type: 'urn:ietf:params:oauth:grant-type:device_code', client_id: clientId, device_code: deviceCode });
        if (r.ok) {
          const t = r.data;
          const me = await getJson('https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName', t.access_token);
          store.save({ provider: 'microsoft', email: me.mail || me.userPrincipalName || '', refreshToken: t.refresh_token, accessToken: t.access_token, expiresAt: Date.now() + (t.expires_in - 120) * 1000, seen: [] });
          p.state = 'connected';
          return;
        }
        const err = r.data.error;
        if (err === 'authorization_pending') return setTimeout(tick, interval * 1000);
        if (err === 'slow_down') { interval += 5; return setTimeout(tick, interval * 1000); }
        p.state = 'error';
        p.error = err === 'authorization_declined' ? 'Sign-in was cancelled.' : err === 'expired_token' ? 'The code expired. Try again.' : oauthError(r.data, 'Sign-in failed.').message;
      } catch (e) {
        if (pending === p) setTimeout(tick, interval * 1000); // network blip: keep waiting
      }
    };
    setTimeout(tick, interval * 1000);
  }

  async function finishGoogle(code, stateToken, error) {
    const p = pending;
    if (!p || p.provider !== 'google' || !stateToken || stateToken !== p.stateToken || Date.now() > p.expiresAt) throw new Error('This sign-in link is old. Start again from Task Tracker.');
    try {
      if (error || !code) throw new Error(error === 'access_denied' ? 'Sign-in was cancelled.' : 'Google did not send a sign-in code.');
      const c = cfg().google;
      const r = await postForm('https://oauth2.googleapis.com/token', { grant_type: 'authorization_code', code, client_id: c.clientId, client_secret: c.clientSecret, redirect_uri: p.redirectUri, code_verifier: p.verifier });
      if (!r.ok) throw oauthError(r.data, 'Google sign-in failed.');
      if (!String(r.data.scope || '').includes('gmail.readonly')) throw new Error('Please allow Task Tracker to read your email (tick the Gmail box).');
      const prof = await getJson('https://gmail.googleapis.com/gmail/v1/users/me/profile', r.data.access_token);
      store.save({ provider: 'google', email: prof.emailAddress || '', refreshToken: r.data.refresh_token, accessToken: r.data.access_token, expiresAt: Date.now() + (r.data.expires_in - 120) * 1000, seen: [] });
      p.state = 'connected';
    } catch (e) {
      p.state = 'error';
      p.error = e.message;
      throw e;
    } finally {
      p.stateToken = null; // one use only
      if (p.cleanup) setTimeout(p.cleanup, 500);
    }
  }

  async function accessToken(a) {
    if (a.accessToken && a.expiresAt > Date.now()) return a.accessToken;
    const c = cfg();
    const r = a.provider === 'microsoft'
      ? await postForm(msBase(c.microsoft && c.microsoft.tenant) + '/token', { grant_type: 'refresh_token', client_id: c.microsoft && c.microsoft.clientId, refresh_token: a.refreshToken, scope: MS_SCOPE })
      : await postForm('https://oauth2.googleapis.com/token', { grant_type: 'refresh_token', client_id: c.google && c.google.clientId, client_secret: c.google && c.google.clientSecret, refresh_token: a.refreshToken });
    if (!r.ok) {
      if (r.data.error === 'invalid_grant') { store.save(null); throw new Error('Your mailbox sign-in has expired. Connect it again.'); }
      throw oauthError(r.data, 'Could not refresh the mailbox sign-in.');
    }
    a.accessToken = r.data.access_token;
    a.expiresAt = Date.now() + (r.data.expires_in - 120) * 1000;
    if (r.data.refresh_token) a.refreshToken = r.data.refresh_token;
    store.save(a);
    return a.accessToken;
  }

  async function readInbox(days = 3) {
    const a = store.load();
    if (!a) throw new Error('No mailbox connected.');
    const token = await accessToken(a);
    const since = new Date(Date.now() - days * 86400000);
    if (a.provider === 'microsoft') {
      const q = new URLSearchParams({ $filter: `receivedDateTime ge ${since.toISOString()}`, $orderby: 'receivedDateTime desc', $top: '40', $select: 'id,subject,from,receivedDateTime,body,webLink,inferenceClassification' });
      const d = await getJson('https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages?' + q, token, { Prefer: 'outlook.body-content-type="text"' });
      return { account: a, messages: (d.value || [])
        .filter((m) => m.inferenceClassification !== 'other' && !NOREPLY.test((m.from && m.from.emailAddress && m.from.emailAddress.address) || ''))
        .map((m) => ({ id: m.id.slice(-24), subject: m.subject, from: m.from && m.from.emailAddress && m.from.emailAddress.address, fromName: m.from && m.from.emailAddress && m.from.emailAddress.name, received: m.receivedDateTime, body: m.body && (m.body.contentType === 'html' ? htmlToText(m.body.content) : m.body.content), link: m.webLink })) };
    }
    const list = await getJson('https://gmail.googleapis.com/gmail/v1/users/me/messages?' + new URLSearchParams({ q: `in:inbox newer_than:${days}d -category:promotions -category:social -category:forums -category:updates`, maxResults: '30' }), token);
    const out = [];
    for (const { id } of list.messages || []) {
      const m = await getJson(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=full`, token);
      const h = (n) => ((m.payload && m.payload.headers) || []).find((x) => x.name.toLowerCase() === n);
      if (h('list-unsubscribe')) continue; // newsletters and bulk mail
      const fromRaw = (h('from') || {}).value || '';
      const addr = (fromRaw.match(/<([^>]+)>/) || [, fromRaw])[1].trim();
      if (NOREPLY.test(addr)) continue;
      out.push({ id, subject: (h('subject') || {}).value || '', from: addr, fromName: fromRaw.replace(/<[^>]+>/, '').replace(/"/g, '').trim() || addr, received: new Date(Number(m.internalDate)).toISOString(), body: gmailBody(m.payload), link: `https://mail.google.com/mail/u/0/#inbox/${id}` });
    }
    return { account: a, messages: out };
  }

  async function suggestions({ existingTitles, dismissed, days = 3 } = {}) {
    const { account, messages } = await readInbox(days);
    const list = suggestFromMessages(messages, { existingTitles, dismissed, me: account.email });
    return { connected: { provider: account.provider, email: account.email }, scanned: messages.length, days, suggestions: list };
  }

  // For background checks: the suggestions not seen before (and remembers them).
  async function newSuggestions(opts) {
    const r = await suggestions(opts);
    const a = store.load();
    if (!a) return [];
    const seen = new Set(a.seen || []);
    const fresh = r.suggestions.filter((s) => !seen.has(s.key));
    if (fresh.length) {
      a.seen = [...seen, ...fresh.map((s) => s.key)].slice(-500);
      store.save(a);
    }
    return fresh;
  }

  async function disconnect() {
    const a = store.load();
    if (pending && pending.cleanup) pending.cleanup();
    pending = null;
    store.save(null);
    if (a && a.provider === 'google' && a.refreshToken) {
      fetch('https://oauth2.googleapis.com/revoke?' + new URLSearchParams({ token: a.refreshToken }), { method: 'POST', signal: AbortSignal.timeout(TIMEOUT) }).catch(() => {});
    }
    return { ok: true };
  }

  return { status, connect, finishGoogle, suggestions, newSuggestions, disconnect, get pendingState() { return pending && pending.stateToken; } };
}

function page(res, title, text) {
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'" });
  res.end(`<!doctype html><meta charset="utf-8"><title>${esc(title)}</title><body style="font:16px system-ui;display:grid;place-items:center;height:90vh;margin:0;background:#f6f6fb;color:#222"><div style="text-align:center;max-width:420px"><h2>${esc(title)}</h2><p>${esc(text)}</p></div></body>`);
}

// AES-256-GCM for keeping sign-in tokens at rest on the server
function sealer(keyMaterial) {
  const key = crypto.createHash('sha256').update(String(keyMaterial)).digest();
  return {
    seal(obj) {
      const iv = crypto.randomBytes(12);
      const c = crypto.createCipheriv('aes-256-gcm', key, iv);
      const enc = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
      return [iv, c.getAuthTag(), enc].map((b) => b.toString('base64')).join('.');
    },
    open(text) {
      try {
        const [iv, tag, enc] = String(text).split('.').map((s) => Buffer.from(s, 'base64'));
        const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
        d.setAuthTag(tag);
        return JSON.parse(Buffer.concat([d.update(enc), d.final()]).toString('utf8'));
      } catch {
        return null;
      }
    },
  };
}

module.exports = { createMailbox, suggestFromMessages, htmlToText, gmailBody, sealer, page };

// Team server: each person can connect their own mailbox (read-only) to get suggested tasks.
// The administrator turns providers on with environment variables (see README):
//   MS_CLIENT_ID, MS_TENANT                      Microsoft 365 / Outlook (device sign-in, no redirect needed)
//   GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET       Gmail (redirect to PUBLIC_URL/mail/google/callback)
//   PUBLIC_URL                                   this server's address as people open it, e.g. https://tasks.example.com
//   MAIL_KEY                                     optional key for encrypting sign-in tokens (else a key file in the data folder)
// Sign-in tokens are encrypted at rest and never sent to the browser. Email text is never stored.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const T = require('../renderer/shared/time.js');
const { createMailbox, sealer, page } = require('../main/mail.js');

const CHECK_EVERY = 30 * 60000;

function install(app, api, { db, dataDir, notifyUser }) {
  db.db.exec('CREATE TABLE IF NOT EXISTS mail_accounts (user_id TEXT PRIMARY KEY, data TEXT NOT NULL)');
  let keyMaterial = process.env.MAIL_KEY;
  if (!keyMaterial) {
    const file = path.join(dataDir, 'mail.key');
    if (!fs.existsSync(file)) fs.writeFileSync(file, crypto.randomBytes(32).toString('base64'), { mode: 0o600 });
    keyMaterial = fs.readFileSync(file, 'utf8').trim();
  }
  const box = sealer(keyMaterial);
  const env = () => ({
    microsoft: process.env.MS_CLIENT_ID ? { clientId: process.env.MS_CLIENT_ID, tenant: process.env.MS_TENANT || 'organizations' } : null,
    google: process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET ? { clientId: process.env.GOOGLE_CLIENT_ID, clientSecret: process.env.GOOGLE_CLIENT_SECRET } : null,
  });

  const boxes = new Map(); // userId -> mailbox
  const byState = new Map(); // google state -> userId
  const publicUrl = new Map(); // userId -> address used when connecting
  function mailbox(userId) {
    if (!boxes.has(userId)) {
      boxes.set(userId, createMailbox({
        config: () => {
          const c = env();
          if (c.google) c.google.redirectUri = (process.env.PUBLIC_URL || publicUrl.get(userId) || '').replace(/\/+$/, '') + '/mail/google/callback';
          return c;
        },
        store: {
          load: () => { const r = db.db.prepare('SELECT data FROM mail_accounts WHERE user_id = ?').get(userId); return r ? box.open(r.data) : null; },
          save: (a) => a
            ? db.db.prepare('INSERT INTO mail_accounts (user_id, data) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET data = excluded.data').run(userId, box.seal(a))
            : db.db.prepare('DELETE FROM mail_accounts WHERE user_id = ?').run(userId),
        },
      }));
    }
    return boxes.get(userId);
  }
  const opts = (u) => {
    const p = db.personal(u.id);
    const titles = db.allTasks().filter((t) => (t.assigneeId || t.ownerId) === u.id).map((t) => t.title);
    return { existingTitles: titles, dismissed: p.meta.dismissedTips || [], days: Math.min(14, Math.max(1, Number((p.settings.mail || {}).days) || 3)) };
  };
  const fail = (res, e) => res.status(e.status === 401 ? 400 : 400).json({ error: e.message });

  // Google sends the browser back here. The one-time `state` proves which person started it,
  // so this works from any browser (also when the Windows app opened the sign-in page).
  app.get('/mail/google/callback', async (req, res) => {
    const st = String(req.query.state || '');
    const userId = byState.get(st);
    byState.delete(st);
    if (!userId) return page(res, '⚠️ Gmail was not connected', 'This sign-in link is old. Start again from Task Tracker.');
    try {
      await mailbox(userId).finishGoogle(String(req.query.code || ''), st, req.query.error ? String(req.query.error) : '');
      page(res, '✅ Gmail connected', 'You can close this tab and go back to Task Tracker.');
    } catch (e) {
      page(res, '⚠️ Gmail was not connected', e.message);
    }
  });

  api.get('/mail', (req, res) => res.json(mailbox(req.user.id).status()));
  api.post('/mail/connect', async (req, res) => {
    try {
      const provider = String((req.body || {}).provider || '');
      if (provider === 'google' && !process.env.PUBLIC_URL) publicUrl.set(req.user.id, `${req.protocol}://${req.get('host')}`);
      const r = await mailbox(req.user.id).connect(provider);
      if (r.stateToken) {
        for (const [k, v] of byState) if (v === req.user.id) byState.delete(k);
        byState.set(r.stateToken, req.user.id);
        delete r.stateToken;
      }
      res.json(r);
    } catch (e) {
      fail(res, e);
    }
  });
  api.post('/mail/disconnect', async (req, res) => res.json(await mailbox(req.user.id).disconnect()));
  api.get('/mail/suggestions', async (req, res) => {
    try {
      res.json(await mailbox(req.user.id).suggestions(opts(req.user)));
    } catch (e) {
      fail(res, e);
    }
  });

  // background check every 30 minutes for people who switched it on
  const lastCheck = new Map();
  async function checkAll() {
    const now = new Date();
    for (const { user_id: uid } of db.db.prepare('SELECT user_id FROM mail_accounts').all()) {
      if (Date.now() - (lastCheck.get(uid) || 0) < CHECK_EVERY) continue;
      lastCheck.set(uid, Date.now());
      const u = db.userById(uid);
      if (!u || !u.active) continue;
      const p = db.personal(uid);
      const s = p.settings;
      if ((s.mail || {}).autoCheck === false || s.dnd || T.inQuietHours(s, now)) continue;
      try {
        const fresh = await mailbox(uid).newSuggestions(opts(u));
        if (fresh.length) {
          notifyUser(uid, {
            kind: 'mail', title: `📨 ${fresh.length} possible task${fresh.length === 1 ? '' : 's'} in your email`, body: fresh.slice(0, 2).map((x) => x.title).join(' · '),
            say: fresh.length === 1 ? `Someone asked you to "${fresh[0].title}". Want me to add it as a task?` : `I found ${fresh.length} requests in your email. Take a look in Suggestions?`,
            mood: 'curious', gesture: 'point', buttons: [{ label: '💡 Review', action: { type: 'open-view', view: 'suggest' } }],
          });
        }
      } catch {}
    }
  }
  return { checkAll };
}

module.exports = { install };

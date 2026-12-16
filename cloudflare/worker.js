// Task Tracker on Cloudflare Workers (free plan).
// - The screens are static files (cloudflare/public), served by Cloudflare directly.
// - The team server (server/server.js, the same Express app as `npm run server`) runs inside one Durable
//   Object. Its built-in SQLite storage is the team database, in place of data/tracker.db.
// - Reminders: a Durable Object alarm runs the server's reminder check every minute.
import { DurableObject } from 'cloudflare:workers';
import { handleAsNodeRequest } from 'cloudflare:node';
import { installTimeZone } from './tz.js';
import { DurableSqlite } from './sqlite-do.js';

const PORT = 39180; // only a name for the in-memory server; nothing listens on a real port
const TICK_MS = 60000;

export class TrackerServer extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    installTimeZone(env.TZ);
    for (const k of ['TZ', 'PUBLIC_URL', 'MS_CLIENT_ID', 'MS_TENANT', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET']) if (env[k]) process.env[k] = env[k];
    process.env.COOKIE_SECURE = 'true';
    // the key that encrypts mailbox sign-ins: the MAIL_KEY secret if set, otherwise one made once and kept here
    let key = env.MAIL_KEY || ctx.storage.kv.get('mailKey');
    if (!key) {
      key = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
      ctx.storage.kv.put('mailKey', key);
    }
    process.env.MAIL_KEY = key;

    // Load the server once per isolate. If this Durable Object starts again in the same isolate,
    // point the existing server at the new storage instead of starting a second one.
    if (globalThis.__TT_DB_DRIVER) globalThis.__TT_DB_DRIVER.attach(ctx.storage);
    else globalThis.__TT_DB_DRIVER = new DurableSqlite(ctx.storage);
    this.server = require('../server/server.js');
    if (!globalThis.__ttListening) {
      this.server.app.listen(PORT);
      globalThis.__ttListening = true;
    }

    ctx.blockConcurrencyWhile(async () => {
      if ((await ctx.storage.getAlarm()) == null) await ctx.storage.setAlarm(Date.now() + TICK_MS);
    });
  }

  fetch(request) {
    return handleAsNodeRequest(PORT, request);
  }

  async alarm() {
    try {
      this.server.reminderTick();
    } catch (e) {
      console.error('Reminder check failed:', e);
    } finally {
      await this.ctx.storage.setAlarm(Date.now() + TICK_MS);
    }
  }
}

export default {
  // Requests that are not a static file: the one team server handles them all.
  fetch(request, env) {
    return env.TRACKER.getByName('team').fetch(request);
  },
};

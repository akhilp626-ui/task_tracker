// Storage for the multi-user server: users, sessions, shared tasks and each user's personal data.
// Uses Node's built-in SQLite (node:sqlite), so there is nothing native to compile. On Cloudflare it is
// given a Durable Object's SQLite storage instead (cloudflare/sqlite-do.js), which works the same way.
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { defaultState, deepMerge } = require('../main/store.js');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
// Permissions a role can have:
//   users: add, edit and delete users and roles      team: see, edit and get dashboards for the people they look after
//   all:   look after everyone, whatever their team
const PERMS = ['users', 'team', 'all'];
const BUILTIN_ROLES = [
  { id: 'admin', name: 'Administrator', perms: ['users', 'team', 'all'] },
  { id: 'manager', name: 'Manager', perms: ['team'] },
  { id: 'member', name: 'Member', perms: [] },
];
const ROLES = BUILTIN_ROLES.map((r) => r.id);
const ADMIN_USERNAME = 'admin';
const ADMIN_DEFAULT_PASSWORD = 'Admin';

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

function checkPassword(password, stored) {
  const [, salt, hash] = String(stored || '').split('$');
  if (!salt || !hash) return false;
  const test = crypto.scryptSync(String(password), salt, 64);
  const want = Buffer.from(hash, 'hex');
  return test.length === want.length && crypto.timingSafeEqual(test, want);
}

function validatePassword(pw) {
  if (typeof pw !== 'string' || pw.length < 8) throw new Error('Password must be at least 8 characters.');
  if (pw === ADMIN_DEFAULT_PASSWORD) throw new Error('Choose a password other than the default.');
}

const cleanPerms = (p) => PERMS.filter((x) => Array.isArray(p) && p.includes(x));
const cleanTeam = (t) => String(t || '').trim().replace(/\s+/g, ' ').slice(0, 40);

class DB {
  // file: path of the SQLite file (Node), or an already open database with the same API (Cloudflare)
  constructor(file) {
    if (typeof file === 'string') {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
      this.db = new DatabaseSync(file);
      this.db.exec('PRAGMA journal_mode = WAL;');
    } else {
      this.db = file;
    }
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL COLLATE NOCASE, name TEXT NOT NULL,
        password TEXT NOT NULL, role TEXT NOT NULL, must_change INTEGER NOT NULL DEFAULT 0,
        active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, assignee_id TEXT, data TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS tasks_owner ON tasks(owner_id);
      CREATE INDEX IF NOT EXISTS tasks_assignee ON tasks(assignee_id);
      CREATE TABLE IF NOT EXISTS userdata (user_id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS roles (id TEXT PRIMARY KEY, name TEXT UNIQUE NOT NULL COLLATE NOCASE, perms TEXT NOT NULL, builtin INTEGER NOT NULL DEFAULT 0);
    `);
    for (const r of BUILTIN_ROLES) {
      this.db.prepare('INSERT OR IGNORE INTO roles (id, name, perms, builtin) VALUES (?,?,?,1)').run(r.id, r.name, JSON.stringify(r.perms));
    }
    // added later: the team (department) a person belongs to, e.g. "Payments"
    this.addColumn('users', 'team', "TEXT NOT NULL DEFAULT ''");
    // added later: each person's own profile (avatar, job title, phone, status, about)
    this.addColumn('users', 'profile', "TEXT NOT NULL DEFAULT '{}'");
    this.ensureAdmin();
  }

  addColumn(table, column, type) {
    try {
      this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
    } catch (e) {
      if (!/duplicate column/i.test(e.message)) throw e;
    }
  }

  // The built-in administrator. It starts with the password "Admin" and must change it at first sign-in.
  ensureAdmin() {
    // only on a brand-new server: once people exist, a deleted "admin" account must not come back with the default password
    if (!this.db.prepare('SELECT COUNT(*) AS n FROM users').get().n) {
      this.db.prepare('INSERT INTO users (id, username, name, password, role, must_change, active, created_at) VALUES (?,?,?,?,?,1,1,?)')
        .run(crypto.randomUUID(), ADMIN_USERNAME, 'Administrator', hashPassword(ADMIN_DEFAULT_PASSWORD), 'admin', new Date().toISOString());
    }
  }

  // ---------- users ----------
  publicUser(u) {
    return u && { id: u.id, username: u.username, name: u.name, role: u.role, team: u.team || '', profile: parseProfile(u.profile), mustChange: !!u.must_change, active: !!u.active, createdAt: u.created_at };
  }

  // A person edits their own profile. Role, team and user name stay with the administrator.
  updateProfile(id, p = {}) {
    const u = this.userById(id);
    if (!u) throw new Error('User not found.');
    const cur = parseProfile(u.profile);
    const text = (v, max) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);
    const next = { ...cur };
    if (p.title !== undefined) next.title = text(p.title, 60);
    if (p.status !== undefined) next.status = text(p.status, 60);
    if (p.about !== undefined) next.about = text(p.about, 300);
    if (p.phone !== undefined) {
      const phone = text(p.phone, 30);
      if (phone && !/^[+0-9 ()\-]{5,30}$/.test(phone)) throw new Error('Use digits, spaces, + ( ) and - for the phone number.');
      next.phone = phone;
    }
    if (p.avatar !== undefined) {
      const a = text(p.avatar, 8);
      if (a && /[\u0000-\u007f]/.test(a.replace(/\u200d/g, ''))) throw new Error('Pick one emoji for your picture.'); // emoji only, no letters or markup
      next.avatar = a;
    }
    if (p.color !== undefined) next.color = /^#[0-9a-f]{6}$/i.test(String(p.color)) ? String(p.color) : '';
    let name = u.name;
    if (p.name !== undefined) {
      name = text(p.name, 80);
      if (!name) throw new Error('Your name cannot be empty.');
    }
    this.db.prepare('UPDATE users SET name = ?, profile = ? WHERE id = ?').run(name, JSON.stringify(next), id);
    return this.publicUser(this.userById(id));
  }
  userById(id) { return this.db.prepare('SELECT * FROM users WHERE id = ?').get(id); }
  userByName(username) { return this.db.prepare('SELECT * FROM users WHERE username = ?').get(String(username || '').trim()); }
  listUsers() { return this.db.prepare('SELECT * FROM users ORDER BY role = \'admin\' DESC, name').all().map((u) => this.publicUser(u)); }

  // ---------- roles ----------
  listRoles() {
    return this.db.prepare('SELECT * FROM roles ORDER BY builtin DESC, name').all().map((r) => ({ id: r.id, name: r.name, perms: JSON.parse(r.perms), builtin: !!r.builtin }));
  }
  role(id) { return this.listRoles().find((r) => r.id === id) || null; }
  perms(u) { const r = u && this.role(u.role); return r ? r.perms : []; }
  // active users who can manage users: there must always be at least one
  adminCount(exceptId) {
    return this.db.prepare('SELECT id, role FROM users WHERE active = 1').all().filter((u) => u.id !== exceptId && this.perms(u).includes('users')).length;
  }
  createRole({ name, perms }) {
    name = String(name || '').trim().slice(0, 40);
    if (!name) throw new Error('Give the role a name.');
    if (this.db.prepare('SELECT 1 FROM roles WHERE name = ?').get(name)) throw new Error('A role with this name already exists.');
    const id = 'r_' + crypto.randomUUID().slice(0, 8);
    this.db.prepare('INSERT INTO roles (id, name, perms, builtin) VALUES (?,?,?,0)').run(id, name, JSON.stringify(cleanPerms(perms)));
    return this.role(id);
  }
  updateRole(id, { name, perms }) {
    const r = this.role(id);
    if (!r) throw new Error('Role not found.');
    if (r.id === 'admin') throw new Error('The Administrator role always has every permission.');
    if (name !== undefined && r.builtin) throw new Error('Built-in roles keep their names.');
    if (perms !== undefined) {
      const next = cleanPerms(perms);
      if (!next.includes('users') && r.perms.includes('users')) {
        const left = this.db.prepare('SELECT id, role FROM users WHERE active = 1').all().filter((u) => u.role !== id && this.perms(u).includes('users')).length;
        if (!left) throw new Error('Someone must still be able to manage users.');
      }
      this.db.prepare('UPDATE roles SET perms = ? WHERE id = ?').run(JSON.stringify(next), id);
    }
    if (name !== undefined) {
      name = String(name).trim().slice(0, 40);
      if (!name) throw new Error('Give the role a name.');
      const clash = this.db.prepare('SELECT id FROM roles WHERE name = ?').get(name);
      if (clash && clash.id !== id) throw new Error('A role with this name already exists.');
      this.db.prepare('UPDATE roles SET name = ? WHERE id = ?').run(name, id);
    }
    return this.role(id);
  }
  deleteRole(id) {
    const r = this.role(id);
    if (!r) throw new Error('Role not found.');
    if (r.builtin) throw new Error('Built-in roles cannot be deleted.');
    const n = this.db.prepare('SELECT COUNT(*) AS n FROM users WHERE role = ?').get(id).n;
    if (n) throw new Error(`${n} ${n === 1 ? 'person has' : 'people have'} this role. Give them another role first.`);
    this.db.prepare('DELETE FROM roles WHERE id = ?').run(id);
  }

  createUser({ username, name, password, role, team }) {
    username = String(username || '').trim().toLowerCase();
    if (!EMAIL_RE.test(username)) throw new Error('The user name must be an email address.');
    if (this.userByName(username)) throw new Error('A user with this email already exists.');
    if (!this.role(role)) throw new Error('Choose a role.');
    if (typeof password !== 'string' || password.length < 8) throw new Error('Temporary password must be at least 8 characters.');
    const id = crypto.randomUUID();
    this.db.prepare('INSERT INTO users (id, username, name, password, role, must_change, active, created_at, team) VALUES (?,?,?,?,?,1,1,?,?)')
      .run(id, username, String(name || username.split('@')[0]).trim().slice(0, 80), hashPassword(password), role, new Date().toISOString(), cleanTeam(team));
    return this.publicUser(this.userById(id));
  }

  updateUser(id, { name, role, active, team }, byId) {
    const u = this.userById(id);
    if (!u) throw new Error('User not found.');
    if (role !== undefined && !this.role(role)) throw new Error('Choose a role.');
    const losesAdmin = this.perms(u).includes('users') && ((role !== undefined && !this.role(role).perms.includes('users')) || active === false);
    if (losesAdmin && id === byId) throw new Error('You cannot remove your own administrator rights. Ask another administrator.');
    if (losesAdmin && !this.adminCount(id)) throw new Error('There must always be at least one active administrator.');
    this.db.prepare('UPDATE users SET name = ?, role = ?, active = ? WHERE id = ?').run(
      name !== undefined ? String(name).trim().slice(0, 80) || u.name : u.name,
      role !== undefined ? role : u.role,
      active !== undefined ? (active ? 1 : 0) : u.active,
      id,
    );
    if (team !== undefined) this.db.prepare('UPDATE users SET team = ? WHERE id = ?').run(cleanTeam(team), id);
    if (active === false) this.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    return this.publicUser(this.userById(id));
  }

  // Removes a person. Their tasks stay: tasks they created move to the administrator who deletes them,
  // and work given to them goes back to whoever created it.
  deleteUser(id, byId) {
    const u = this.userById(id);
    if (!u) throw new Error('User not found.');
    if (id === byId) throw new Error('You cannot delete your own account.');
    if (this.perms(u).includes('users') && !this.adminCount(id)) throw new Error('There must always be at least one active administrator.');
    this.transaction(() => {
      for (const t of this.allTasks()) {
        let changed = false;
        if (t.ownerId === id) { t.ownerId = byId; changed = true; }
        if (t.assigneeId === id) { t.assigneeId = null; changed = true; }
        (t.subtasks || []).forEach((s) => { if (s.assigneeId === id) { s.assigneeId = null; changed = true; } });
        if (changed) this.saveTask(t);
      }
      this.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
      this.db.prepare('DELETE FROM userdata WHERE user_id = ?').run(id);
      try { this.db.prepare('DELETE FROM mail_accounts WHERE user_id = ?').run(id); } catch {} // their mailbox sign-in
      this.db.prepare('DELETE FROM users WHERE id = ?').run(id);
    });
    return u.name;
  }

  setPassword(id, password, mustChange) {
    this.db.prepare('UPDATE users SET password = ?, must_change = ? WHERE id = ?').run(hashPassword(password), mustChange ? 1 : 0, id);
  }

  // ---------- sessions ----------
  createSession(userId, days = 14) {
    const token = crypto.randomBytes(32).toString('base64url');
    const h = crypto.createHash('sha256').update(token).digest('hex');
    this.db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?,?,?)').run(h, userId, Date.now() + days * 86400000);
    return token;
  }
  sessionUser(token) {
    if (!token) return null;
    const h = crypto.createHash('sha256').update(token).digest('hex');
    const s = this.db.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(h);
    if (!s || s.expires_at < Date.now()) return null;
    const u = this.userById(s.user_id);
    return u && u.active ? u : null;
  }
  deleteSession(token) {
    const h = crypto.createHash('sha256').update(String(token || '')).digest('hex');
    this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(h);
  }
  deleteSessionsFor(userId, exceptToken) {
    const keep = exceptToken ? crypto.createHash('sha256').update(exceptToken).digest('hex') : '';
    this.db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(userId, keep);
  }
  pruneSessions() { this.db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now()); }

  // ---------- personal data (timesheet, game, settings, time log...) ----------
  personal(userId) {
    const row = this.db.prepare('SELECT data FROM userdata WHERE user_id = ?').get(userId);
    const base = defaultState();
    delete base.tasks;
    const p = row ? deepMerge(base, JSON.parse(row.data)) : base;
    delete p.tasks;
    return p;
  }
  savePersonal(userId, data) {
    const copy = { ...data };
    delete copy.tasks;
    this.db.prepare('INSERT INTO userdata (user_id, data) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET data = excluded.data')
      .run(userId, JSON.stringify(copy));
  }

  // ---------- tasks ----------
  allTasks() { return this.db.prepare('SELECT data FROM tasks').all().map((r) => JSON.parse(r.data)); }
  task(id) { const r = this.db.prepare('SELECT data FROM tasks WHERE id = ?').get(id); return r ? JSON.parse(r.data) : null; }
  saveTask(t) {
    this.db.prepare(`INSERT INTO tasks (id, owner_id, assignee_id, data, updated_at) VALUES (?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET owner_id = excluded.owner_id, assignee_id = excluded.assignee_id, data = excluded.data, updated_at = excluded.updated_at`)
      .run(t.id, t.ownerId, t.assigneeId || null, JSON.stringify(t), new Date().toISOString());
  }
  deleteTask(id) { this.db.prepare('DELETE FROM tasks WHERE id = ?').run(id); }

  transaction(fn) {
    if (this.db.transaction) return this.db.transaction(fn); // Cloudflare: storage.transactionSync
    this.db.exec('BEGIN');
    try {
      const r = fn();
      this.db.exec('COMMIT');
      return r;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
}

function parseProfile(s) {
  try {
    const p = JSON.parse(s || '{}');
    return p && typeof p === 'object' ? p : {};
  } catch {
    return {};
  }
}

module.exports = { DB, ROLES, PERMS, EMAIL_RE, ADMIN_USERNAME, ADMIN_DEFAULT_PASSWORD, hashPassword, checkPassword, validatePassword };

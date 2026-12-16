// Storage for the multi-user server: users, sessions, shared tasks and each user's personal data.
// Uses Node's built-in SQLite (node:sqlite), so there is nothing native to compile.
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const { defaultState, deepMerge } = require('../main/store.js');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const ROLES = ['admin', 'manager', 'member'];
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

class DB {
  constructor(file) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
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
    `);
    this.ensureAdmin();
  }

  // The built-in administrator. It starts with the password "Admin" and must change it at first sign-in.
  ensureAdmin() {
    if (!this.userByName(ADMIN_USERNAME)) {
      this.db.prepare('INSERT INTO users (id, username, name, password, role, must_change, active, created_at) VALUES (?,?,?,?,?,1,1,?)')
        .run(crypto.randomUUID(), ADMIN_USERNAME, 'Administrator', hashPassword(ADMIN_DEFAULT_PASSWORD), 'admin', new Date().toISOString());
    }
  }

  // ---------- users ----------
  publicUser(u) {
    return u && { id: u.id, username: u.username, name: u.name, role: u.role, mustChange: !!u.must_change, active: !!u.active, createdAt: u.created_at };
  }
  userById(id) { return this.db.prepare('SELECT * FROM users WHERE id = ?').get(id); }
  userByName(username) { return this.db.prepare('SELECT * FROM users WHERE username = ?').get(String(username || '').trim()); }
  listUsers() { return this.db.prepare('SELECT * FROM users ORDER BY role = \'admin\' DESC, name').all().map((u) => this.publicUser(u)); }

  createUser({ username, name, password, role }) {
    username = String(username || '').trim().toLowerCase();
    if (!EMAIL_RE.test(username)) throw new Error('The user name must be an email address.');
    if (this.userByName(username)) throw new Error('A user with this email already exists.');
    if (!['manager', 'member'].includes(role)) throw new Error('Role must be manager or member.');
    if (typeof password !== 'string' || password.length < 8) throw new Error('Temporary password must be at least 8 characters.');
    const id = crypto.randomUUID();
    this.db.prepare('INSERT INTO users (id, username, name, password, role, must_change, active, created_at) VALUES (?,?,?,?,?,1,1,?)')
      .run(id, username, String(name || username.split('@')[0]).trim().slice(0, 80), hashPassword(password), role, new Date().toISOString());
    return this.publicUser(this.userById(id));
  }

  updateUser(id, { name, role, active }) {
    const u = this.userById(id);
    if (!u) throw new Error('User not found.');
    if (u.role === 'admin' && (role !== undefined && role !== 'admin' || active === false)) throw new Error('The administrator account cannot be changed or disabled.');
    if (role !== undefined && u.role !== 'admin' && !['manager', 'member'].includes(role)) throw new Error('Role must be manager or member.');
    this.db.prepare('UPDATE users SET name = ?, role = ?, active = ? WHERE id = ?').run(
      name !== undefined ? String(name).trim().slice(0, 80) || u.name : u.name,
      role !== undefined ? role : u.role,
      active !== undefined ? (active ? 1 : 0) : u.active,
      id,
    );
    if (active === false) this.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    return this.publicUser(this.userById(id));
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

module.exports = { DB, ROLES, EMAIL_RE, ADMIN_USERNAME, ADMIN_DEFAULT_PASSWORD, hashPassword, checkPassword, validatePassword };

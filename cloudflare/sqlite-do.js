// The part of node:sqlite's DatabaseSync API that server/db.js uses, on top of a Durable Object's
// SQLite storage (ctx.storage.sql). Both are synchronous, so the server code stays the same.
const fix = (v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v);

class Statement {
  constructor(db, query) {
    this.db = db;
    this.query = query;
  }
  all(...args) {
    return this.db.sql.exec(this.query, ...args.map(fix)).toArray();
  }
  get(...args) {
    return this.all(...args)[0];
  }
  run(...args) {
    const cursor = this.db.sql.exec(this.query, ...args.map(fix));
    cursor.toArray(); // finish the statement
    return { changes: cursor.rowsWritten };
  }
}

class DurableSqlite {
  constructor(storage) {
    this.attach(storage);
  }
  // The server keeps one database object; when the Durable Object starts again it gets the new storage.
  attach(storage) {
    this.storage = storage;
    this.sql = storage.sql;
  }
  prepare(query) {
    return new Statement(this, query);
  }
  exec(query) {
    this.sql.exec(query);
  }
  // Durable Objects don't allow BEGIN/COMMIT statements; this is their way to run a transaction.
  transaction(fn) {
    return this.storage.transactionSync(fn);
  }
}

module.exports = { DurableSqlite };

// Storage. Two modes, same code:
//  - DATABASE_URL set (Supabase or any Postgres): data lives in that database. Use this when hosting.
//  - DATABASE_URL blank: a local SQLite file (DB_PATH), handy for running on your own computer.
// Every query is async: `await db.prepare(sql).get(...)`, `.all(...)`, `.run(...)`.
// SQL is written once in SQLite style (`?` placeholders, `INSERT OR IGNORE`) and translated for Postgres.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const config = require("./config");

const SCHEMA = `
CREATE TABLE IF NOT EXISTS orders (
  id                  TEXT PRIMARY KEY,
  public_token        TEXT NOT NULL UNIQUE,
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL,
  status              TEXT NOT NULL,          -- pending_payment | paid | in_progress | needs_info | filed | refunded | canceled
  plan                TEXT NOT NULL,          -- one_time | subscription
  report_year         INTEGER NOT NULL,
  entity_type         TEXT NOT NULL,
  entity_name         TEXT NOT NULL,
  entity_number       TEXT,
  contact_name        TEXT NOT NULL,
  contact_email       TEXT NOT NULL,
  contact_phone       TEXT,
  data                TEXT NOT NULL,          -- full intake as JSON
  amount_cents        INTEGER NOT NULL,
  service_fee_cents   INTEGER NOT NULL,
  state_fee_cents     INTEGER NOT NULL,
  stripe_session_id   TEXT,
  stripe_customer_id  TEXT,
  stripe_subscription_id TEXT,
  paid_at             TEXT,
  filed_at            TEXT,
  state_confirmation  TEXT,
  admin_notes         TEXT,
  consent_ip          TEXT,
  consent_user_agent  TEXT,
  consent_at          TEXT,
  parent_order_id     TEXT                    -- set for yearly subscription renewals
);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_email ON orders(contact_email);
CREATE INDEX IF NOT EXISTS idx_orders_sub ON orders(stripe_subscription_id);

CREATE TABLE IF NOT EXISTS subscriptions (
  stripe_subscription_id TEXT PRIMARY KEY,
  first_order_id      TEXT NOT NULL,
  status              TEXT NOT NULL,          -- active | canceled | past_due
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS contacts (
  email               TEXT PRIMARY KEY,
  name                TEXT,
  source              TEXT NOT NULL,          -- customer | lead
  unsubscribe_token   TEXT NOT NULL UNIQUE,
  created_at          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS suppressions (
  email               TEXT PRIMARY KEY,
  reason              TEXT NOT NULL,          -- unsubscribed | bounced | complaint | manual
  created_at          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS leads (
  filing_number       TEXT PRIMARY KEY,
  business_name       TEXT NOT NULL,
  entity_type         TEXT,
  state_type_label    TEXT,
  created_on          TEXT,
  address_line1       TEXT,
  address_line2       TEXT,
  city                TEXT,
  state               TEXT,
  zip                 TEXT,
  county              TEXT,
  governors           TEXT,                   -- JSON array of names from the public record
  email               TEXT,
  source              TEXT NOT NULL,
  status              TEXT NOT NULL DEFAULT 'new',   -- new | contacted | converted | do_not_contact
  last_contacted_at   TEXT,
  contact_count       INTEGER NOT NULL DEFAULT 0,
  imported_at         TEXT NOT NULL,
  access_code         TEXT,
  code_used_at        TEXT
);
CREATE INDEX IF NOT EXISTS idx_leads_created ON leads(created_on);
CREATE INDEX IF NOT EXISTS idx_leads_status ON leads(status);

CREATE TABLE IF NOT EXISTS email_log (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at          TEXT NOT NULL,
  to_email            TEXT NOT NULL,
  subject             TEXT NOT NULL,
  kind                TEXT NOT NULL,
  order_id            TEXT,
  status              TEXT NOT NULL,          -- sent | logged | failed | skipped
  provider_id         TEXT,
  error               TEXT,
  body_html           TEXT
);

CREATE TABLE IF NOT EXISTS scheduled_sends (
  key                 TEXT PRIMARY KEY,       -- e.g. reminder:<entity>:<year>:<kind>
  created_at          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS order_events (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id            TEXT NOT NULL,
  created_at          TEXT NOT NULL,
  event               TEXT NOT NULL,
  detail              TEXT
);

CREATE TABLE IF NOT EXISTS processed_webhooks (
  event_id            TEXT PRIMARY KEY,
  created_at          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS reviews (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at          TEXT NOT NULL,
  name                TEXT NOT NULL,
  title               TEXT,
  business            TEXT,
  city                TEXT,
  rating              INTEGER NOT NULL DEFAULT 5,
  body                TEXT NOT NULL,
  order_id            TEXT,
  published           INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS messages (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at          TEXT NOT NULL,
  topic               TEXT NOT NULL,
  name                TEXT NOT NULL,
  email               TEXT NOT NULL,
  phone               TEXT,
  business            TEXT,
  body                TEXT NOT NULL,
  handled             INTEGER NOT NULL DEFAULT 0,
  ip                  TEXT
);`;

// Changes made after the first release, safe to run again on an existing database.
const MIGRATIONS = [
  ["leads", "access_code", "TEXT"],
  ["leads", "code_used_at", "TEXT"],
];
const AFTER_MIGRATIONS = "CREATE UNIQUE INDEX IF NOT EXISTS idx_leads_code ON leads(access_code);";

// ---------- SQL translation for Postgres ----------
function toPostgres(sql, args) {
  let text = sql;
  let values = args;
  // Named parameters (@name) with a single object argument
  if (args.length === 1 && args[0] && typeof args[0] === "object" && /@\w+/.test(text)) {
    const obj = args[0];
    values = [];
    const seen = new Map();
    text = text.replace(/@(\w+)/g, (m, k) => {
      if (!seen.has(k)) { values.push(obj[k] ?? null); seen.set(k, values.length); }
      return "$" + seen.get(k);
    });
  } else {
    let i = 0;
    text = text.replace(/\?/g, () => "$" + ++i);
  }
  if (/INSERT OR IGNORE INTO/i.test(text)) {
    text = text.replace(/INSERT OR IGNORE INTO/i, "INSERT INTO") + " ON CONFLICT DO NOTHING";
  }
  text = text.replace(/\bLIKE\b/g, "ILIKE");
  return { text, values: values.map((v) => (v === undefined ? null : v)) };
}

function postgresStore(url) {
  const pg = require("pg");
  pg.types.setTypeParser(20, (v) => Number(v));      // COUNT(*), SUM of integers
  pg.types.setTypeParser(1700, (v) => Number(v));    // numeric
  const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url) || /sslmode=disable/.test(url);
  const pool = new pg.Pool({
    connectionString: url,
    ssl: local ? false : { rejectUnauthorized: false },
    max: Number(process.env.DATABASE_POOL_SIZE || 5),
    idleTimeoutMillis: 30_000,
  });
  pool.on("error", (err) => console.error("[db] idle client error:", err.message));

  const ready = (async () => {
    await pool.query(SCHEMA.replace(/INTEGER PRIMARY KEY AUTOINCREMENT/g, "SERIAL PRIMARY KEY"));
    for (const [table, col, type] of MIGRATIONS) await pool.query(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${col} ${type}`);
    await pool.query(AFTER_MIGRATIONS);
  })();
  ready.catch(() => {}); // reported where it's awaited (server start, queries)

  const make = (runner, waitReady) => ({
    prepare(sql) {
      const q = async (args) => {
        if (waitReady) await ready;
        const { text, values } = toPostgres(sql, args);
        return runner.query(text, values);
      };
      return {
        get: async (...a) => (await q(a)).rows[0],
        all: async (...a) => (await q(a)).rows,
        run: async (...a) => ({ changes: (await q(a)).rowCount }),
      };
    },
    async exec(sql) { if (waitReady) await ready; await runner.query(sql); },
  });

  const db = make(pool, true);
  db.kind = "postgres";
  db.ready = ready;
  db.transaction = async (fn) => {
    await ready;
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const result = await fn(make(client, false));
      await client.query("COMMIT");
      return result;
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  };
  db.close = () => pool.end();
  return db;
}

function sqliteStore(file) {
  const { DatabaseSync } = require("node:sqlite");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const raw = new DatabaseSync(file);
  raw.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  raw.exec(SCHEMA);
  for (const [table, col, type] of MIGRATIONS) {
    const cols = raw.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
    if (!cols.includes(col)) raw.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`);
  }
  raw.exec(AFTER_MIGRATIONS);

  const db = {
    kind: "sqlite",
    ready: Promise.resolve(),
    prepare(sql) {
      const st = raw.prepare(sql);
      return {
        get: async (...a) => st.get(...a),
        all: async (...a) => st.all(...a),
        run: async (...a) => ({ changes: Number(st.run(...a).changes) }),
      };
    },
    async exec(sql) { raw.exec(sql); },
    async transaction(fn) {
      raw.exec("BEGIN");
      try { const r = await fn(db); raw.exec("COMMIT"); return r; }
      catch (e) { raw.exec("ROLLBACK"); throw e; }
    },
    close: async () => raw.close(),
  };
  return db;
}

const db = config.databaseUrl ? postgresStore(config.databaseUrl) : sqliteStore(config.dbPath);

const now = () => new Date().toISOString();
const newId = () => crypto.randomUUID();
const newToken = () => crypto.randomBytes(18).toString("base64url");

async function logEvent(orderId, event, detail = "") {
  await db.prepare("INSERT INTO order_events (order_id, created_at, event, detail) VALUES (?, ?, ?, ?)")
    .run(orderId, now(), event, typeof detail === "string" ? detail : JSON.stringify(detail));
}

async function getOrder(id) {
  const row = await db.prepare("SELECT * FROM orders WHERE id = ?").get(id);
  return row ? { ...row, data: JSON.parse(row.data) } : null;
}

async function getOrderByToken(token) {
  const row = await db.prepare("SELECT * FROM orders WHERE public_token = ?").get(token);
  return row ? { ...row, data: JSON.parse(row.data) } : null;
}

const ORDER_COLUMNS = new Set(["status", "data", "stripe_session_id", "stripe_customer_id", "stripe_subscription_id", "paid_at",
  "filed_at", "state_confirmation", "admin_notes", "entity_name", "entity_number", "contact_name", "contact_email", "contact_phone"]);

async function updateOrder(id, fields) {
  const keys = Object.keys(fields).filter((k) => ORDER_COLUMNS.has(k));
  if (!keys.length) return;
  const sets = keys.map((k) => `${k} = ?`).join(", ");
  const values = keys.map((k) => (k === "data" ? JSON.stringify(fields[k]) : fields[k] ?? null));
  await db.prepare(`UPDATE orders SET ${sets}, updated_at = ? WHERE id = ?`).run(...values, now(), id);
}

async function upsertContact(email, name, source) {
  const existing = await db.prepare("SELECT * FROM contacts WHERE email = ?").get(email);
  if (existing) {
    if (source === "customer" && existing.source !== "customer") {
      await db.prepare("UPDATE contacts SET source = 'customer', name = COALESCE(?, name) WHERE email = ?").run(name || null, email);
    }
    return db.prepare("SELECT * FROM contacts WHERE email = ?").get(email);
  }
  await db.prepare("INSERT OR IGNORE INTO contacts (email, name, source, unsubscribe_token, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(email, name || null, source, newToken(), now());
  return db.prepare("SELECT * FROM contacts WHERE email = ?").get(email);
}

async function isSuppressed(email) {
  return !!(await db.prepare("SELECT 1 AS x FROM suppressions WHERE email = ?").get(String(email).toLowerCase()));
}

async function suppress(email, reason) {
  await db.prepare("INSERT OR IGNORE INTO suppressions (email, reason, created_at) VALUES (?, ?, ?)")
    .run(String(email).toLowerCase(), reason, now());
  await db.prepare("UPDATE leads SET status = 'do_not_contact' WHERE lower(email) = ?").run(String(email).toLowerCase());
}

// Returns true the first time a key is claimed; false if it was already sent.
async function claimScheduledSend(key) {
  const res = await db.prepare("INSERT OR IGNORE INTO scheduled_sends (key, created_at) VALUES (?, ?)").run(key, now());
  return res.changes === 1;
}

module.exports = {
  db, now, newId, newToken, logEvent, getOrder, getOrderByToken, updateOrder,
  upsertContact, isSuppressed, suppress, claimScheduledSend,
};

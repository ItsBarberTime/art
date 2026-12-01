// SQLite storage using Node's built-in driver (no native packages to compile on Windows).
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");
const config = require("./config");

fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });
const db = new DatabaseSync(config.dbPath);
db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");

db.exec(`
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
  imported_at         TEXT NOT NULL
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
`);

// Columns and tables added after the first release (safe to run on an existing database).
function addColumn(table, col, type) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`);
}
addColumn("leads", "access_code", "TEXT");
addColumn("leads", "code_used_at", "TEXT");
db.exec(`
CREATE UNIQUE INDEX IF NOT EXISTS idx_leads_code ON leads(access_code);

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
);
`);

const now = () => new Date().toISOString();
const newId = () => crypto.randomUUID();
const newToken = () => crypto.randomBytes(18).toString("base64url");

function logEvent(orderId, event, detail = "") {
  db.prepare("INSERT INTO order_events (order_id, created_at, event, detail) VALUES (?, ?, ?, ?)")
    .run(orderId, now(), event, typeof detail === "string" ? detail : JSON.stringify(detail));
}

function getOrder(id) {
  const row = db.prepare("SELECT * FROM orders WHERE id = ?").get(id);
  return row ? { ...row, data: JSON.parse(row.data) } : null;
}

function getOrderByToken(token) {
  const row = db.prepare("SELECT * FROM orders WHERE public_token = ?").get(token);
  return row ? { ...row, data: JSON.parse(row.data) } : null;
}

function updateOrder(id, fields) {
  const keys = Object.keys(fields);
  if (!keys.length) return;
  const sets = keys.map((k) => `${k} = ?`).join(", ");
  const values = keys.map((k) => (k === "data" ? JSON.stringify(fields[k]) : fields[k]));
  db.prepare(`UPDATE orders SET ${sets}, updated_at = ? WHERE id = ?`).run(...values, now(), id);
}

function upsertContact(email, name, source) {
  const existing = db.prepare("SELECT * FROM contacts WHERE email = ?").get(email);
  if (existing) {
    if (source === "customer" && existing.source !== "customer") {
      db.prepare("UPDATE contacts SET source = 'customer', name = COALESCE(?, name) WHERE email = ?").run(name, email);
    }
    return db.prepare("SELECT * FROM contacts WHERE email = ?").get(email);
  }
  db.prepare("INSERT INTO contacts (email, name, source, unsubscribe_token, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(email, name || null, source, newToken(), now());
  return db.prepare("SELECT * FROM contacts WHERE email = ?").get(email);
}

function isSuppressed(email) {
  return !!db.prepare("SELECT 1 FROM suppressions WHERE email = ?").get(String(email).toLowerCase());
}

function suppress(email, reason) {
  db.prepare("INSERT OR IGNORE INTO suppressions (email, reason, created_at) VALUES (?, ?, ?)")
    .run(String(email).toLowerCase(), reason, now());
  db.prepare("UPDATE leads SET status = 'do_not_contact' WHERE lower(email) = ?").run(String(email).toLowerCase());
}

// Returns true the first time a key is claimed; false if it was already sent.
function claimScheduledSend(key) {
  const res = db.prepare("INSERT OR IGNORE INTO scheduled_sends (key, created_at) VALUES (?, ?)").run(key, now());
  return res.changes === 1;
}

module.exports = {
  db, now, newId, newToken, logEvent, getOrder, getOrderByToken, updateOrder,
  upsertContact, isSuppressed, suppress, claimScheduledSend,
};

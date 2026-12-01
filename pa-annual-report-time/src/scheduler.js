// Daily jobs: deadline reminders for past customers, yearly filings for subscribers, optional lead import.
// Every send is recorded in scheduled_sends, so running this more than once a day never double-sends.
const config = require("./config");
const store = require("./db");
const { db } = store;
const { dueDate } = require("./deadlines");
const { sendEmail } = require("./email");
const messages = require("./messages");

const DAY = 86400000;
const ACTIVE = ["paid", "in_progress", "needs_info", "filed"];
const entityKey = (o) => (o.entity_number ? `n${o.entity_number}` : `x${o.entity_name.toLowerCase().replace(/[^a-z0-9]+/g, "")}`);

function reminderKind(type, year, today) {
  const due = dueDate(type, year);
  if (!due) return null;
  const windowOpen = Date.UTC(year, 0, 2);
  const days = Math.floor((due - today) / DAY);
  if (today < windowOpen || days < 0) return null;
  if (days <= 7) return "d7";
  if (days <= 30) return "d30";
  if (days <= 60) return "d60";
  // only send "window open" in the first three weeks of January
  if (today - windowOpen <= 21 * DAY) return "window_open";
  return null;
}

async function sendCustomerReminders(today) {
  const year = new Date(today).getUTCFullYear();
  const all = await db.prepare(`SELECT * FROM orders WHERE status IN (${ACTIVE.map(() => "?").join(",")}) ORDER BY report_year DESC, created_at DESC`).all(...ACTIVE);
  const latestByEntity = new Map();
  const coveredThisYear = new Set();
  for (const o of all) {
    const key = entityKey(o);
    if (o.report_year >= year) coveredThisYear.add(key);
    if (!latestByEntity.has(key)) latestByEntity.set(key, o);
  }
  let sent = 0;
  for (const [key, o] of latestByEntity) {
    if (coveredThisYear.has(key)) continue;
    if (o.plan === "subscription") continue; // handled by renewals
    if (await store.isSuppressed(o.contact_email)) continue;
    const kind = reminderKind(o.entity_type, year, today);
    if (!kind) continue;
    if (!await store.claimScheduledSend(`reminder:${key}:${year}:${kind}`)) continue;
    const contact = await store.upsertContact(o.contact_email, o.contact_name, "customer");
    const order = { ...o, data: JSON.parse(o.data) };
    await sendEmail({ to: o.contact_email, ...messages.reminder(order, kind, year, contact), kind: `reminder_${kind}`, orderId: o.id });
    sent++;
  }
  return sent;
}

async function startSubscriberRenewals(today) {
  const year = new Date(today).getUTCFullYear();
  if (today < Date.UTC(year, 0, 2)) return 0;
  const subs = await db.prepare("SELECT * FROM subscriptions WHERE status = 'active'").all();
  let created = 0;
  for (const s of subs) {
    const latest = await db.prepare("SELECT * FROM orders WHERE stripe_subscription_id = ? ORDER BY report_year DESC, created_at DESC LIMIT 1").get(s.stripe_subscription_id);
    if (!latest || latest.report_year >= year) continue;
    if (!await store.claimScheduledSend(`renewal:${s.stripe_subscription_id}:${year}`)) continue;
    const id = store.newId();
    const t = store.now();
    await db.prepare(`INSERT INTO orders (id, public_token, created_at, updated_at, status, plan, report_year, entity_type, entity_name,
                entity_number, contact_name, contact_email, contact_phone, data, amount_cents, service_fee_cents, state_fee_cents,
                stripe_customer_id, stripe_subscription_id, paid_at, parent_order_id)
                VALUES (?, ?, ?, ?, 'paid', 'subscription', ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?)`)
      .run(id, store.newToken(), t, t, year, latest.entity_type, latest.entity_name, latest.entity_number, latest.contact_name,
        latest.contact_email, latest.contact_phone, latest.data, latest.state_fee_cents, latest.stripe_customer_id,
        s.stripe_subscription_id, t, latest.id);
    await store.logEvent(id, "renewal_created", { from: latest.id, year });
    const order = await store.getOrder(id);
    const contact = await store.upsertContact(order.contact_email, order.contact_name, "customer");
    await sendEmail({ to: order.contact_email, ...messages.renewalStarted(order, contact), kind: "renewal_started", orderId: id });
    created++;
  }
  return created;
}

async function autoImportLeads(today) {
  if (!config.scheduler.autoImportNewLlcs) return null;
  const week = Math.floor(today / (7 * DAY));
  if (!await store.claimScheduledSend(`import:pa:${week}`)) return null;
  const since = new Date(today - 21 * DAY).toISOString().slice(0, 10);
  const { importFromPaOpenData } = require("./leads");
  return importFromPaOpenData({ since, types: ["llc"] });
}

async function runAll(today = Date.now()) {
  const result = {};
  for (const [name, job] of [["reminders", sendCustomerReminders], ["renewals", startSubscriberRenewals], ["leadImport", autoImportLeads]]) {
    try { result[name] = await job(today); }
    catch (e) { result[name] = `error: ${e.message}`; console.error(`[scheduler] ${name}:`, e); }
  }
  return result;
}

function start() {
  if (!config.scheduler.enabled) return;
  const tick = () => runAll().then((r) => console.log("[scheduler]", JSON.stringify(r)));
  setTimeout(tick, 30_000);
  setInterval(tick, 6 * 3600_000).unref();
}

module.exports = { start, runAll, reminderKind, sendCustomerReminders, startSubscriberRenewals };

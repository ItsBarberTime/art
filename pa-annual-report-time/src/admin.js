// Password-protected back office at /admin: filing queue, order worksheet, leads, email log.
const crypto = require("node:crypto");
const express = require("express");
const config = require("./config");
const store = require("./db");
const { db } = store;
const orders = require("./orders");
const { ENTITY_TYPES, dueDate, formatDate } = require("./deadlines");
const { esc } = require("./email");
const { money } = require("./messages");
const scheduler = require("./scheduler");
const { assignCodes } = require("./codes");

const router = express.Router();

// ---------- auth ----------
function safeEqual(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
router.use((req, res, next) => {
  if (!config.admin.password) {
    return res.status(503).send("Set ADMIN_PASSWORD in your environment to use the admin dashboard.");
  }
  const [type, value] = (req.headers.authorization || "").split(" ");
  if (type === "Basic" && value) {
    const [user, ...rest] = Buffer.from(value, "base64").toString().split(":");
    if (safeEqual(user, config.admin.user) && safeEqual(rest.join(":"), config.admin.password)) return next();
  }
  res.set("WWW-Authenticate", 'Basic realm="ART Admin"').status(401).send("Login required");
});
router.use(express.urlencoded({ extended: false }));

// ---------- layout ----------
const STATUS_LABEL = {
  pending_payment: "Awaiting payment", paid: "Ready to file", in_progress: "Filing in progress",
  needs_info: "Waiting on customer", filed: "Filed", refunded: "Refunded", canceled: "Canceled",
};
const badge = (s) => `<span class="badge b-${esc(s)}">${esc(STATUS_LABEL[s] || s)}</span>`;
const fmtTime = (iso) => (iso ? new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", dateStyle: "medium", timeStyle: "short" }) : "");

function page(title, body, active = "") {
  const nav = [["/admin", "Dashboard"], ["/admin/orders", "Orders"], ["/admin/messages", "Messages"], ["/admin/leads", "Leads"], ["/admin/reviews", "Reviews"], ["/admin/emails", "Emails"], ["/admin/setup", "Setup check"]]
    .map(([h, l]) => `<a href="${h}" class="${active === l ? "on" : ""}">${l}</a>`).join("");
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} | ART Admin</title>
<style>
:root{--navy:#13294B;--gold:#1E4E9C;--paper:#F7F4EC;--line:#E7E1D0;--ink:#1D2126;--soft:#5B6570}
*{box-sizing:border-box}body{margin:0;font:14px/1.5 -apple-system,Segoe UI,Arial,sans-serif;color:var(--ink);background:var(--paper)}
header{background:var(--navy);color:#fff;padding:0 20px;display:flex;align-items:center;gap:22px;flex-wrap:wrap;min-height:54px}
header b{font-family:Georgia,serif;font-size:16px}header b span{border:1px solid var(--gold);color:#E4C765;padding:2px 6px;margin-right:8px;font-size:12px}
header nav{display:flex;gap:4px;flex-wrap:wrap}header a{color:#C9D2DD;text-decoration:none;padding:6px 10px;border-radius:3px}header a.on,header a:hover{background:rgba(255,255,255,.1);color:#fff}
main{max-width:1180px;margin:0 auto;padding:24px 16px 60px}h1{font-family:Georgia,serif;color:var(--navy);font-size:24px;margin:0 0 18px}
h2{font-family:Georgia,serif;color:var(--navy);font-size:18px;margin:28px 0 10px}
.card{background:#fff;border:1px solid var(--line);border-radius:4px;padding:18px;margin-bottom:16px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px}
.stat .n{font-size:26px;font-weight:700;color:var(--navy);font-family:Georgia,serif}.stat .l{color:var(--soft);font-size:12px;text-transform:uppercase;letter-spacing:.5px}
table{width:100%;border-collapse:collapse;background:#fff;border:1px solid var(--line)}th,td{text-align:left;padding:9px 10px;border-bottom:1px solid var(--line);vertical-align:top}
th{background:var(--paper);font-size:11px;text-transform:uppercase;letter-spacing:.6px;color:var(--soft)}tr:hover td{background:#FBFAF6}
a{color:var(--navy)}.badge{font-size:11px;font-weight:700;padding:3px 8px;border-radius:2px;white-space:nowrap;background:#eee}
.b-paid{background:#FFF3CC;color:#7a5b00}.b-in_progress{background:#DCE8F7;color:#0E2A47}.b-needs_info{background:#F8DDD9;color:#8a2c22}.b-filed{background:#DCEFE0;color:#24512f}.b-pending_payment{background:#eee;color:#666}
.btn{display:inline-block;border:0;background:var(--navy);color:#fff;padding:9px 14px;border-radius:3px;font-weight:600;cursor:pointer;text-decoration:none;font-size:13px}
.btn.gold{background:var(--gold);color:#fff}.btn.ghost{background:#fff;color:var(--navy);border:1px solid var(--navy)}
input,select,textarea{font:inherit;padding:8px 10px;border:1px solid #cfc8b6;border-radius:3px;background:#fff;max-width:100%}
textarea{width:100%;min-height:80px}.row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
.ws td:first-child{width:34%;color:var(--soft)}.ws td:last-child{font-weight:600}.copy{margin-left:8px;font-size:11px;padding:2px 7px;border:1px solid var(--line);background:var(--paper);cursor:pointer;border-radius:2px}
.muted{color:var(--soft)}.warn{background:#FFF7E0;border:1px solid #F0D98A;padding:10px 14px;border-radius:3px}.ok{color:#24512f}.bad{color:#8a2c22}
@media(max-width:700px){table{font-size:12.5px}th:nth-child(n+5),td:nth-child(n+5){display:none}}
</style></head><body>
<header><b><span>ART</span>Admin</b><nav>${nav}</nav></header><main>${body}</main>
<script>document.addEventListener('click',e=>{if(e.target.classList.contains('copy')){navigator.clipboard.writeText(e.target.dataset.v||'');e.target.textContent='Copied';setTimeout(()=>e.target.textContent='Copy',1200)}})</script>
</body></html>`;
}

const copyCell = (v) => (v ? `${esc(v)}<button class="copy" data-v="${esc(v)}">Copy</button>` : `<span class="muted">—</span>`);
const addr = (a = {}) => [a.line1, a.line2, a.city, [a.state, a.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ");

// ---------- dashboard ----------
router.get("/", async (req, res) => {
  const count = async (s) => (await db.prepare("SELECT COUNT(*) c FROM orders WHERE status = ?").get(s)).c;
  const [readyCount, waitingCount] = [await count("paid"), await count("needs_info")];
  const newMessages = (await db.prepare("SELECT COUNT(*) c FROM messages WHERE handled = 0").get()).c;
  const monthStart = new Date(); monthStart.setUTCDate(1); monthStart.setUTCHours(0, 0, 0, 0);
  const rev = await db.prepare("SELECT COALESCE(SUM(amount_cents),0) a, COALESCE(SUM(service_fee_cents),0) s, COUNT(*) c FROM orders WHERE paid_at >= ?").get(monthStart.toISOString());
  const leads = await db.prepare("SELECT COUNT(*) c, SUM(CASE WHEN status = 'new' THEN 1 ELSE 0 END) n FROM leads").get();
  const subs = (await db.prepare("SELECT COUNT(*) c FROM subscriptions WHERE status='active'").get()).c;
  const queue = await db.prepare("SELECT * FROM orders WHERE status IN ('paid','in_progress','needs_info') ORDER BY paid_at ASC LIMIT 25").all();
  const year = new Date().getUTCFullYear();
  const upcoming = Object.entries(ENTITY_TYPES).filter(([k]) => ["llc", "corp", "lp"].includes(k))
    .map(([k, t]) => { const d = dueDate(k, year) < new Date() ? dueDate(k, year + 1) : dueDate(k, year); return `<li>${esc(t.label)}: <b>${formatDate(d)}</b></li>`; }).join("");

  const body = `<h1>Dashboard</h1>
  ${config.devMode ? `<p class="warn">Test mode: Stripe keys aren't set, so checkout is simulated and every order is marked paid instantly. Add STRIPE_SECRET_KEY before launch.</p>` : ""}
  <div class="grid">
    <div class="card stat"><div class="n">${readyCount}</div><div class="l">Ready to file</div></div>
    <div class="card stat"><div class="n">${waitingCount}</div><div class="l">Waiting on customer</div></div>
    <div class="card stat"><div class="n"><a href="/admin/messages" style="text-decoration:none">${newMessages}</a></div><div class="l">New messages</div></div>
    <div class="card stat"><div class="n">${money(rev.a)}</div><div class="l">Collected this month (${rev.c})</div></div>
    <div class="card stat"><div class="n">${money(rev.s)}</div><div class="l">Service revenue this month</div></div>
    <div class="card stat"><div class="n">${subs}</div><div class="l">Active subscriptions</div></div>
    <div class="card stat"><div class="n">${leads.c || 0}</div><div class="l">Leads (${leads.n || 0} new)</div></div>
  </div>
  <h2>Filing queue</h2>
  ${queueTable(queue)}
  <div class="card"><b>Next state deadlines</b><ul>${upcoming}</ul></div>`;
  res.send(page("Dashboard", body, "Dashboard"));
});

function queueTable(rows) {
  if (!rows.length) return `<div class="card muted">Nothing waiting. New paid orders show up here.</div>`;
  return `<table><tr><th>Entity</th><th>Status</th><th>Plan</th><th>Year</th><th>Paid</th><th>Contact</th></tr>
  ${rows.map((o) => `<tr><td><a href="/admin/orders/${o.id}"><b>${esc(o.entity_name)}</b></a><div class="muted">${esc(ENTITY_TYPES[o.entity_type]?.label || o.entity_type)}</div></td>
  <td>${badge(o.status)}</td><td>${o.plan === "subscription" ? "Subscription" : "One-time"}</td><td>${o.report_year}</td>
  <td>${fmtTime(o.paid_at)}</td><td>${esc(o.contact_name)}<div class="muted">${esc(o.contact_email)}</div></td></tr>`).join("")}</table>`;
}

// ---------- orders ----------
router.get("/orders", async (req, res) => {
  const status = String(req.query.status || "");
  const q = String(req.query.q || "").trim();
  const where = [], args = [];
  if (status) { where.push("status = ?"); args.push(status); }
  if (q) { where.push("(entity_name LIKE ? OR contact_email LIKE ? OR entity_number LIKE ?)"); args.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  const rows = await db.prepare(`SELECT * FROM orders ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY created_at DESC LIMIT 300`).all(...args);
  const opts = ["", ...Object.keys(STATUS_LABEL)].map((s) => `<option value="${s}" ${s === status ? "selected" : ""}>${s ? STATUS_LABEL[s] : "All statuses"}</option>`).join("");
  const body = `<h1>Orders</h1>
  <form class="row" style="margin-bottom:14px"><select name="status">${opts}</select><input name="q" placeholder="Search name, email, entity #" value="${esc(q)}"><button class="btn">Filter</button>
  <a class="btn ghost" href="/admin/orders.csv">Export CSV</a></form>
  ${rows.length ? queueTable(rows) : `<div class="card muted">No orders match.</div>`}`;
  res.send(page("Orders", body, "Orders"));
});

router.get("/orders.csv", async (req, res) => {
  const rows = await db.prepare("SELECT * FROM orders ORDER BY created_at DESC").all();
  const cols = ["id", "created_at", "status", "plan", "report_year", "entity_type", "entity_name", "entity_number", "contact_name", "contact_email", "contact_phone", "amount_cents", "service_fee_cents", "state_fee_cents", "paid_at", "filed_at", "state_confirmation"];
  const csv = [cols.join(","), ...rows.map((r) => cols.map((c) => `"${String(r[c] ?? "").replace(/"/g, '""')}"`).join(","))].join("\n");
  res.type("text/csv").attachment("orders.csv").send(csv);
});

router.get("/orders/:id", async (req, res) => {
  const o = await store.getOrder(req.params.id);
  if (!o) return res.status(404).send(page("Not found", "<h1>Order not found</h1>"));
  const d = o.data;
  const events = await db.prepare("SELECT * FROM order_events WHERE order_id = ? ORDER BY id DESC").all(o.id);
  const emails = await db.prepare("SELECT id, created_at, subject, status FROM email_log WHERE order_id = ? ORDER BY id DESC").all(o.id);
  const reg = d.registered?.mode === "crop"
    ? `<tr><td>Commercial registered office provider</td><td>${copyCell(d.registered.cropName)}</td></tr><tr><td>County of venue</td><td>${copyCell(d.registered.cropCounty)}</td></tr>`
    : `<tr><td>Registered office street</td><td>${copyCell([d.registered?.line1, d.registered?.line2].filter(Boolean).join(" "))}</td></tr>
       <tr><td>City / ZIP</td><td>${copyCell(d.registered?.city)} ${copyCell(d.registered?.zip)}</td></tr><tr><td>County</td><td>${copyCell(d.registered?.county)}</td></tr>`;
  const people = (list) => list.map((g, i) => `<tr><td>#${i + 1} ${esc(g.title || "")}</td><td>${copyCell(g.name)}${g.address ? `<div class="muted">${copyCell(g.address)}</div>` : ""}</td></tr>`).join("");

  const body = `<p><a href="/admin/orders">← All orders</a></p>
  <h1>${esc(o.entity_name)} ${badge(o.status)}</h1>
  <div class="grid">
    <div class="card"><div class="muted">Order</div><b>${o.id.slice(0, 8).toUpperCase()}</b><div class="muted">${fmtTime(o.created_at)}</div></div>
    <div class="card"><div class="muted">Plan / year</div><b>${o.plan === "subscription" ? "Subscription" : "One-time"} · ${o.report_year}</b><div class="muted">Due ${formatDate(dueDate(o.entity_type, o.report_year))}</div></div>
    <div class="card"><div class="muted">Paid</div><b>${money(o.amount_cents)}</b><div class="muted">State fee ${money(o.state_fee_cents)} · ${fmtTime(o.paid_at) || "not paid"}</div></div>
    <div class="card"><div class="muted">Customer</div><b>${esc(o.contact_name)}</b><div><a href="mailto:${esc(o.contact_email)}">${esc(o.contact_email)}</a></div><div class="muted">${esc(o.contact_phone || "")}</div></div>
  </div>

  <h2>Filing worksheet</h2>
  <p class="muted">Fields are in the order the state's annual report form asks for them. Log in to the state portal, open this entity's annual report, and copy each value across.
  <a href="https://file.dos.pa.gov/" target="_blank" rel="noopener">Open the state filing portal ↗</a></p>
  <table class="ws">
    <tr><td>Entity number</td><td>${copyCell(o.entity_number) || ""}${o.entity_number ? "" : ` <span class="bad">Look up by name in the portal's Business Search</span>`}</td></tr>
    <tr><td>Entity name</td><td>${copyCell(o.entity_name)}</td></tr>
    <tr><td>Entity type</td><td>${esc(ENTITY_TYPES[o.entity_type]?.label || o.entity_type)}</td></tr>
    <tr><td>Jurisdiction of formation</td><td>${copyCell(d.jurisdiction)}</td></tr>
    ${reg}
    <tr><td>Principal office</td><td>${copyCell(addr(d.principal))}</td></tr>
    ${people(d.governors || [])}
    ${(d.officers || []).length ? `<tr><td colspan="2"><b>Principal officers</b></td></tr>${people(d.officers)}` : ""}
    <tr><td>Authorized by (signature)</td><td>${copyCell(d.filer?.name)} ${d.filer?.title ? `<span class="muted">(${esc(d.filer.title)})</span>` : ""}</td></tr>
    <tr><td>Changes noted by customer</td><td>${esc(d.changes || "None")}</td></tr>
    <tr><td>Authorization captured</td><td>${d.authorized ? "Yes" : "No"} · ${fmtTime(o.consent_at)} · IP ${esc(o.consent_ip || "")}</td></tr>
  </table>

  <h2>Actions</h2>
  <div class="card">
    <form method="post" action="/admin/orders/${o.id}/status" class="row" style="margin-bottom:14px">
      <input type="hidden" name="status" value="in_progress"><button class="btn ghost">Mark filing in progress</button>
    </form>
    <form method="post" action="/admin/orders/${o.id}/filed" class="row" style="margin-bottom:14px">
      <input name="confirmation" placeholder="State confirmation / document #" size="28">
      <input type="date" name="filedOn" value="${new Date().toISOString().slice(0, 10)}">
      <button class="btn gold">Mark filed &amp; email customer</button>
    </form>
    <form method="post" action="/admin/orders/${o.id}/needs-info">
      <textarea name="message" placeholder="What do you need from the customer? (emailed to them)"></textarea>
      <div class="row" style="margin-top:8px"><button class="btn ghost">Email customer for info</button></div>
    </form>
    <form method="post" action="/admin/orders/${o.id}/notes" style="margin-top:14px">
      <textarea name="notes" placeholder="Private notes">${esc(o.admin_notes || "")}</textarea>
      <div class="row" style="margin-top:8px"><button class="btn ghost">Save notes</button>
      ${o.stripe_session_id && !o.stripe_session_id.startsWith("dev_") ? `<a class="btn ghost" target="_blank" rel="noopener" href="https://dashboard.stripe.com/search?query=${encodeURIComponent(o.contact_email)}">Find payment in Stripe (refunds) ↗</a>` : ""}</div>
    </form>
  </div>

  <h2>History</h2>
  <table><tr><th>When</th><th>Event</th><th>Detail</th></tr>${events.map((e) => `<tr><td>${fmtTime(e.created_at)}</td><td>${esc(e.event)}</td><td class="muted">${esc(e.detail || "")}</td></tr>`).join("")}</table>
  <h2>Emails sent</h2>
  <table><tr><th>When</th><th>Subject</th><th>Status</th></tr>${emails.map((e) => `<tr><td>${fmtTime(e.created_at)}</td><td><a href="/admin/emails/${e.id}">${esc(e.subject)}</a></td><td>${esc(e.status)}</td></tr>`).join("") || `<tr><td colspan="3" class="muted">None</td></tr>`}</table>`;
  res.send(page(o.entity_name, body, "Orders"));
});

router.post("/orders/:id/status", async (req, res) => {
  await orders.setStatus(req.params.id, String(req.body.status || "in_progress"));
  res.redirect(`/admin/orders/${req.params.id}`);
});
router.post("/orders/:id/filed", async (req, res) => {
  await orders.markFiled(req.params.id, { confirmation: String(req.body.confirmation || "").trim(), filedOn: req.body.filedOn || null });
  res.redirect(`/admin/orders/${req.params.id}`);
});
router.post("/orders/:id/needs-info", async (req, res) => {
  const msg = String(req.body.message || "").trim();
  if (msg) await orders.requestInfo(req.params.id, msg);
  res.redirect(`/admin/orders/${req.params.id}`);
});
router.post("/orders/:id/notes", async (req, res) => {
  await store.updateOrder(req.params.id, { admin_notes: String(req.body.notes || "") });
  res.redirect(`/admin/orders/${req.params.id}`);
});

// ---------- leads ----------
function leadQuery(q) {
  const where = [], args = [];
  if (q.since) { where.push("created_on >= ?"); args.push(q.since); }
  if (q.until) { where.push("created_on <= ?"); args.push(q.until); }
  if (q.type) { where.push("entity_type = ?"); args.push(q.type); }
  if (q.status) { where.push("status = ?"); args.push(q.status); }
  if (q.county) { where.push("upper(county) = ?"); args.push(String(q.county).toUpperCase()); }
  if (q.hasEmail === "1") where.push("email IS NOT NULL AND email != ''");
  if (q.hasEmail === "0") where.push("(email IS NULL OR email = '')");
  return { sql: where.length ? "WHERE " + where.join(" AND ") : "", args };
}

router.get("/leads", async (req, res) => {
  const q = req.query;
  const { sql, args } = leadQuery(q);
  const total = (await db.prepare(`SELECT COUNT(*) c FROM leads ${sql}`).get(...args)).c;
  const rows = await db.prepare(`SELECT * FROM leads ${sql} ORDER BY created_on DESC LIMIT 200`).all(...args);
  const qs = new URLSearchParams(Object.entries(q).filter(([, v]) => v)).toString();
  const body = `<h1>Leads</h1>
  <p class="muted">Import new registrations with <code>npm run import:pa -- --since 2026-10-01</code> or upload a CSV with <code>npm run import:csv -- file.csv</code>. Export a filtered list for a mail house below.</p>
  <form class="row" style="margin-bottom:14px">
    <label>Formed from <input type="date" name="since" value="${esc(q.since || "")}"></label>
    <label>to <input type="date" name="until" value="${esc(q.until || "")}"></label>
    <select name="type"><option value="">All types</option>${Object.entries(ENTITY_TYPES).map(([k, t]) => `<option value="${k}" ${q.type === k ? "selected" : ""}>${esc(t.label)}</option>`).join("")}</select>
    <select name="status"><option value="">Any status</option>${["new", "contacted", "converted", "do_not_contact"].map((s) => `<option ${q.status === s ? "selected" : ""}>${s}</option>`).join("")}</select>
    <input name="county" placeholder="County" value="${esc(q.county || "")}" size="12">
    <select name="hasEmail"><option value="">Email or not</option><option value="1" ${q.hasEmail === "1" ? "selected" : ""}>Has email</option><option value="0" ${q.hasEmail === "0" ? "selected" : ""}>No email (mail only)</option></select>
    <button class="btn">Filter</button><a class="btn gold" href="/admin/leads.csv?${qs}">Export ${total} for mailing</a>
  </form>
  <table><tr><th>Business</th><th>Formed</th><th>Type</th><th>Status</th><th>Address</th><th>People on record</th></tr>
  ${rows.map((l) => `<tr><td><b>${esc(l.business_name)}</b><div class="muted">#${esc(l.filing_number)}${l.access_code ? " · code " + esc(l.access_code) + (l.code_used_at ? " (used)" : "") : ""}${l.email ? " · " + esc(l.email) : ""}</div></td>
  <td>${esc(l.created_on || "")}</td><td>${esc(ENTITY_TYPES[l.entity_type]?.label || l.state_type_label || "")}</td><td>${esc(l.status)}</td>
  <td>${esc([l.address_line1, l.city, l.state, l.zip].filter(Boolean).join(", "))}</td>
  <td class="muted">${esc(JSON.parse(l.governors || "[]").map((p) => p.name).join(", "))}</td></tr>`).join("") || `<tr><td colspan="6" class="muted">No leads yet.</td></tr>`}
  </table><p class="muted">Showing ${rows.length} of ${total}.</p>`;
  res.send(page("Leads", body, "Leads"));
});

router.get("/leads.csv", async (req, res) => {
  const { sql, args } = leadQuery(req.query);
  const rows = await db.prepare(`SELECT * FROM leads ${sql} ORDER BY created_on DESC`).all(...args);
  await assignCodes(rows);
  const cols = ["access_code", "start_url", "filing_number", "business_name", "entity_type", "created_on", "first_contact_name", "address_line1", "address_line2", "city", "state", "zip", "county", "email", "status"];
  const csv = [cols.join(","), ...rows.map((r) => {
    const people = JSON.parse(r.governors || "[]").filter((p) => !/organizer|incorporator/i.test(p.role || ""));
    const rec = { ...r, first_contact_name: people[0]?.name || "", start_url: `${config.baseUrl}/start-filing?code=${r.access_code}` };
    return cols.map((c) => `"${String(rec[c] ?? "").replace(/"/g, '""')}"`).join(",");
  })].join("\n");
  res.type("text/csv").attachment("leads.csv").send(csv);
});


// ---------- messages (contact form) ----------
const TOPIC_LABEL = { general: "General question", order: "Order question", update: "Business update", agent: "Registered agent waitlist", cancel: "Cancel subscription" };
router.get("/messages", async (req, res) => {
  const rows = await db.prepare("SELECT * FROM messages ORDER BY handled ASC, id DESC LIMIT 300").all();
  const body = `<h1>Messages</h1><p class="muted">Sent from the Contact Us page. Each one is also emailed to you. Reply from your email, then mark it handled.</p>
  <table><tr><th>When</th><th>Topic</th><th>From</th><th>Message</th><th></th></tr>
  ${rows.map((m) => `<tr style="${m.handled ? "opacity:.55" : ""}"><td>${fmtTime(m.created_at)}</td><td>${esc(TOPIC_LABEL[m.topic] || m.topic)}</td>
  <td><b>${esc(m.name)}</b><div><a href="mailto:${esc(m.email)}">${esc(m.email)}</a></div><div class="muted">${esc(m.phone || "")} ${esc(m.business || "")}</div></td>
  <td style="max-width:420px;white-space:pre-wrap">${esc(m.body)}</td>
  <td>${m.handled ? "Handled" : `<form method="post" action="/admin/messages/${m.id}/handled"><button class="btn ghost">Mark handled</button></form>`}</td></tr>`).join("") || `<tr><td colspan="5" class="muted">No messages yet.</td></tr>`}</table>`;
  res.send(page("Messages", body, "Messages"));
});
router.post("/messages/:id/handled", async (req, res) => {
  await db.prepare("UPDATE messages SET handled = 1 WHERE id = ?").run(req.params.id);
  res.redirect("/admin/messages");
});

// ---------- reviews ----------
router.get("/reviews", async (req, res) => {
  const rows = await db.prepare("SELECT * FROM reviews ORDER BY id DESC").all();
  const body = `<h1>Reviews</h1>
  <p class="warn">Add only reviews real customers gave you, in their words, with their permission to post. The home page's review section stays hidden until at least one is published. Made-up reviews break the FTC's rule on fake reviews and can bring fines.</p>
  <div class="card"><form method="post" action="/admin/reviews">
    <div class="row" style="margin-bottom:8px"><input name="name" placeholder="Customer name (e.g. Dana R.)" required><input name="title" placeholder="Title (e.g. Owner)"><input name="business" placeholder="Business"><input name="city" placeholder="City"><select name="rating">${[5, 4, 3, 2, 1].map((n) => `<option value="${n}">${n} stars</option>`).join("")}</select></div>
    <textarea name="body" placeholder="Their review, word for word" required></textarea>
    <div class="row" style="margin-top:8px"><input name="order_id" placeholder="Their order number (optional)"><label><input type="checkbox" name="confirm" value="1" required> This customer wrote this review and agreed to have it posted</label><button class="btn gold">Publish review</button></div>
  </form></div>
  <table><tr><th>Customer</th><th>Review</th><th>Stars</th><th></th></tr>
  ${rows.map((r) => `<tr style="${r.published ? "" : "opacity:.55"}"><td><b>${esc(r.name)}</b><div class="muted">${esc([r.title, r.business, r.city].filter(Boolean).join(", "))}</div></td><td>${esc(r.body)}</td><td>${r.rating}</td>
  <td><form method="post" action="/admin/reviews/${r.id}/toggle"><button class="btn ghost">${r.published ? "Hide" : "Publish"}</button></form></td></tr>`).join("") || `<tr><td colspan="4" class="muted">No reviews yet. The "filed" email asks customers to reply with a sentence about their experience.</td></tr>`}</table>`;
  res.send(page("Reviews", body, "Reviews"));
});
router.post("/reviews", async (req, res) => {
  const b = req.body;
  if (b.confirm === "1" && String(b.name || "").trim() && String(b.body || "").trim()) {
    await db.prepare("INSERT INTO reviews (created_at, name, title, business, city, rating, body, order_id, published) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)")
      .run(store.now(), String(b.name).trim().slice(0, 80), String(b.title || "").trim().slice(0, 60) || null, String(b.business || "").trim().slice(0, 120) || null,
        String(b.city || "").trim().slice(0, 60) || null, Math.min(5, Math.max(1, Number(b.rating) || 5)), String(b.body).trim().slice(0, 600), String(b.order_id || "").trim() || null);
  }
  res.redirect("/admin/reviews");
});
router.post("/reviews/:id/toggle", async (req, res) => {
  await db.prepare("UPDATE reviews SET published = 1 - published WHERE id = ?").run(req.params.id);
  res.redirect("/admin/reviews");
});

// ---------- emails ----------
router.get("/emails", async (req, res) => {
  const rows = await db.prepare("SELECT id, created_at, to_email, subject, kind, status, error FROM email_log ORDER BY id DESC LIMIT 300").all();
  const supp = (await db.prepare("SELECT COUNT(*) c FROM suppressions").get()).c;
  const body = `<h1>Emails</h1><p class="muted">Everything the system sent (or logged in test mode). ${supp} address(es) unsubscribed or suppressed.</p>
  <table><tr><th>When</th><th>To</th><th>Subject</th><th>Type</th><th>Status</th></tr>
  ${rows.map((e) => `<tr><td>${fmtTime(e.created_at)}</td><td>${esc(e.to_email)}</td><td><a href="/admin/emails/${e.id}">${esc(e.subject)}</a></td><td>${esc(e.kind)}</td><td class="${e.status === "failed" ? "bad" : ""}">${esc(e.status)}${e.error ? `<div class="muted">${esc(e.error)}</div>` : ""}</td></tr>`).join("") || `<tr><td colspan="5" class="muted">No emails yet.</td></tr>`}</table>
  <h2>Suppress an address</h2>
  <form method="post" action="/admin/suppress" class="row"><input name="email" placeholder="email@example.com"><button class="btn ghost">Never email this address</button></form>`;
  res.send(page("Emails", body, "Emails"));
});
router.get("/emails/:id", async (req, res) => {
  const e = await db.prepare("SELECT * FROM email_log WHERE id = ?").get(req.params.id);
  if (!e) return res.status(404).send("Not found");
  res.send(page(e.subject, `<p><a href="/admin/emails">← Emails</a></p><h1>${esc(e.subject)}</h1><p class="muted">To ${esc(e.to_email)} · ${fmtTime(e.created_at)} · ${esc(e.status)}</p>
  <iframe style="width:100%;height:760px;border:1px solid #E7E1D0;background:#fff" sandbox srcdoc="${esc(e.body_html || "")}"></iframe>`, "Emails"));
});
router.post("/suppress", async (req, res) => {
  const email = String(req.body.email || "").trim();
  if (email.includes("@")) await store.suppress(email, "manual");
  res.redirect("/admin/emails");
});

// ---------- setup check ----------
router.get("/setup", async (req, res) => {
  const check = (ok, label, fix) => `<tr><td class="${ok ? "ok" : "bad"}">${ok ? "✓" : "✗"}</td><td>${label}</td><td class="muted">${ok ? "" : fix}</td></tr>`;
  const e = config.email;
  const body = `<h1>Setup check</h1><table><tr><th></th><th>Item</th><th>How to fix</th></tr>
  ${check(!config.devMode, "Stripe secret key", "Add STRIPE_SECRET_KEY (use sk_test_… first, then sk_live_…)")}
  ${check(!!config.stripe.webhookSecret, "Stripe webhook secret", "Create a webhook to " + esc(config.baseUrl) + "/webhooks/stripe and add STRIPE_WEBHOOK_SECRET")}
  ${check(e.provider !== "log", "Order email sending", "Set EMAIL_PROVIDER=resend and RESEND_API_KEY (or smtp settings)")}
  ${check(!!config.business.postalAddress, "Business postal address", "Set BUSINESS_POSTAL_ADDRESS (required in marketing emails)")}
  ${check(store.db.kind === "postgres", "Hosted database (Supabase)", "Set DATABASE_URL to your Supabase Session pooler connection string. Without it, data is saved to a local file that free hosting erases on restart")}
  ${check(config.baseUrl.startsWith("https://"), "Public HTTPS address", "Set BASE_URL=https://annualreporttime.com once deployed")}
  ${check(!!e.outreach.host, "Separate outreach mailbox (optional)", "Set OUTREACH_SMTP_* to send cold email from a separate domain")}
  </table>
  <h2>Run scheduled jobs now</h2><form method="post" action="/admin/run-scheduler"><button class="btn ghost">Run reminders &amp; renewals</button></form>`;
  res.send(page("Setup", body, "Setup check"));
});
router.post("/run-scheduler", async (req, res) => {
  const r = await scheduler.runAll();
  res.send(page("Scheduler", `<h1>Scheduler ran</h1><pre class="card">${esc(JSON.stringify(r, null, 2))}</pre><a href="/admin/setup">Back</a>`, "Setup check"));
});

module.exports = router;

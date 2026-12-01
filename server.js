// ART | Annual Report Time - web server
const path = require("node:path");
const express = require("express");
const config = require("./src/config");
const store = require("./src/db");
const orders = require("./src/orders");
const scheduler = require("./src/scheduler");
const { ENTITY_TYPES, dueDate, formatDate } = require("./src/deadlines");
const { esc, sendEmail } = require("./src/email");
const { money } = require("./src/messages");
const layout = require("./src/layout");
const { prefillForCode } = require("./src/codes");

const app = express();
app.set("trust proxy", 1);
app.disable("x-powered-by");

app.use((req, res, next) => {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Frame-Options": "DENY",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  });
  if (config.baseUrl.startsWith("https://")) res.set("Strict-Transport-Security", "max-age=31536000");
  next();
});

// ---------- Stripe webhook (needs the raw body, so it comes before express.json) ----------
app.post("/webhooks/stripe", express.raw({ type: "application/json" }), async (req, res) => {
  if (!orders.stripe || !config.stripe.webhookSecret) return res.status(503).send("Stripe not configured");
  let event;
  try {
    event = orders.stripe.webhooks.constructEvent(req.body, req.headers["stripe-signature"], config.stripe.webhookSecret);
  } catch (err) {
    console.error("[webhook] bad signature:", err.message);
    return res.status(400).send(`Webhook error: ${err.message}`);
  }
  try {
    const result = await orders.handleStripeEvent(event);
    console.log(`[webhook] ${event.type} -> ${result}`);
    res.json({ received: true, result });
  } catch (err) {
    console.error("[webhook] handler failed:", err);
    res.status(500).send("Handler error"); // Stripe will retry
  }
});

app.use(express.json({ limit: "100kb" }));

// ---------- simple per-endpoint rate limits ----------
const hits = new Map();
function rateLimit(name, max, windowMs) {
  return (req, res, next) => {
    const key = `${name}:${req.ip}`;
    const t = Date.now();
    const list = (hits.get(key) || []).filter((x) => t - x < windowMs);
    list.push(t);
    hits.set(key, list);
    if (list.length > max) return res.status(429).json({ errors: ["Too many attempts. Please wait a few minutes and try again."] });
    next();
  };
}

// ---------- public API ----------
app.get("/api/config", (req, res) => {
  res.json({
    prices: { serviceFee: config.pricing.serviceFee, subscriptionYearly: config.pricing.subscriptionYearly, stateFeeForProfit: config.pricing.stateFeeForProfit, stateFeeNonprofit: config.pricing.stateFeeNonprofit },
    entityTypes: Object.fromEntries(Object.entries(ENTITY_TYPES).map(([k, t]) => [k, { label: t.label, forProfit: t.forProfit, due: formatDate(dueDate(k, new Date().getUTCFullYear())) }])),
    testMode: config.devMode,
    business: { name: config.business.name, supportEmail: config.business.supportEmail },
  });
});

app.post("/api/orders", rateLimit("orders", 15, 3600_000), async (req, res) => {
  const { errors, data } = orders.validateIntake(req.body || {});
  if (errors.length) return res.status(400).json({ errors });
  try {
    const order = await orders.createOrder(data, { ip: req.ip, userAgent: req.get("user-agent") });
    const url = await orders.createCheckout(order);
    res.json({ url });
  } catch (err) {
    console.error("[orders] checkout failed:", err);
    res.status(500).json({ errors: ["We couldn't start checkout. Please try again, or email " + config.business.supportEmail + "."] });
  }
});

// Lets a customer who backed out of checkout pick up where they left off.
app.get("/api/resume/:token", async (req, res) => {
  const o = await store.getOrderByToken(req.params.token);
  if (!o || o.status !== "pending_payment") return res.status(404).json({});
  res.json(o.data);
});

// Secure code from a mailed letter -> pre-filled filing form.
app.get("/api/code/:code", rateLimit("code", 20, 3600_000), async (req, res) => {
  const prefill = await prefillForCode(req.params.code);
  if (!prefill) return res.status(404).json({ error: "We couldn't find that code. Check the 6 digits on your letter and try again." });
  res.json(prefill);
});

// Real reviews only (added in Admin -> Reviews).
app.get("/api/reviews", async (req, res) => {
  res.json(await store.db.prepare("SELECT name, title, business, city, rating, body FROM reviews WHERE published = 1 ORDER BY id DESC LIMIT 12").all());
});

// Real counts from your own orders. The home page shows them only once they pass 50.
app.get("/api/stats", async (req, res) => {
  const filed = (await store.db.prepare("SELECT COUNT(*) c FROM orders WHERE status = 'filed'").get()).c;
  const customers = (await store.db.prepare("SELECT COUNT(DISTINCT lower(entity_name)) c FROM orders WHERE status = 'filed'").get()).c;
  res.json({ filed, customers });
});

const TOPICS = { general: "General question", order: "Question about my order", update: "Business update or amendment", agent: "Registered agent waitlist", cancel: "Cancel my subscription" };
app.post("/api/contact", rateLimit("contact", 8, 3600_000), async (req, res) => {
  const b = req.body || {};
  if (b.website) return res.json({ ok: true }); // spam trap
  const clean = (v, n = 200) => String(v ?? "").trim().slice(0, n);
  const msg = { topic: TOPICS[b.topic] ? b.topic : "general", name: clean(b.name), email: clean(b.email, 160).toLowerCase(), phone: clean(b.phone, 30), business: clean(b.business), body: clean(b.message, 4000) };
  const errors = [];
  if (!msg.name) errors.push("Enter your name.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(msg.email)) errors.push("Enter a valid email address.");
  if (msg.body.length < 5) errors.push("Enter a message.");
  if (errors.length) return res.status(400).json({ errors });
  await store.db.prepare("INSERT INTO messages (created_at, topic, name, email, phone, business, body, ip) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(store.now(), msg.topic, msg.name, msg.email, msg.phone || null, msg.business || null, msg.body, req.ip);
  const to = config.business.ownerAlertEmail || config.business.supportEmail;
  await sendEmail({
    to, kind: "contact_form",
    subject: `${TOPICS[msg.topic]}: ${msg.name}${msg.business ? " (" + msg.business + ")" : ""}`,
    html: `<p><b>${esc(TOPICS[msg.topic])}</b></p><p>From ${esc(msg.name)} &lt;${esc(msg.email)}&gt;${msg.phone ? ", " + esc(msg.phone) : ""}${msg.business ? "<br>Business: " + esc(msg.business) : ""}</p><p>${esc(msg.body).replace(/\n/g, "<br>")}</p><p>Reply directly to ${esc(msg.email)}.</p>`,
  });
  res.json({ ok: true });
});

// ---------- pages ----------
const T = (t) => `${t} | ART | Annual Report Time`;
const shell = (title, body) => layout.page({ title: T(title), noindex: true, body: `<div class="app-main"><div class="wrap narrow">${body}</div></div>` });

// Home page numbers: the two from your settings (STAT_BUSINESSES_SERVED, STAT_SUCCESS_RATE) when set,
// topped up with the fixed service facts so the strip always has four.
function homeStats() {
  const { businessesServed, successRate } = config.stats;
  const stat = (n, l) => `      <div class="stat"><div class="n">${esc(n)}</div><div class="l">${esc(l)}</div></div>`;
  const hero = [];
  if (businessesServed) hero.push([businessesServed, "Businesses served"]);
  if (successRate) hero.push([successRate, "Success rate"]);
  hero.push(["24h", "Turnaround time"], ["5 min", "To get started"]);
  for (const extra of [["100%", "Online process"], ["3", "Simple steps"]]) if (hero.length < 4) hero.push(extra);
  const big = [];
  if (successRate) big.push([successRate, "Success rate"]);
  if (businessesServed) big.push([businessesServed, "Businesses served"]);
  const trust = big.length
    ? `    <div class="big-stats">\n${big.map(([n, l]) => `      <div><div class="n">${esc(n)}</div><div class="l">${esc(l)}</div></div>`).join("\n")}\n    </div>`
    : `    <div class="big-stats" id="realStats" hidden>
      <div><div class="n" id="statFiled"></div><div class="l">Filings completed</div></div>
      <div><div class="n" id="statCustomers"></div><div class="l">Businesses served</div></div>
    </div>`;
  return { heroStats: hero.map(([n, l]) => stat(n, l)).join("\n"), trustStats: trust };
}

app.get("/", (req, res) => res.send(layout.view("home", {
  title: "ART | Annual Report Time — Pennsylvania Annual Report Filing",
  description: "File your Pennsylvania annual report in about 5 minutes. We prepare it, submit it to the state, and email you the confirmation.",
  cta: true,
  vars: homeStats(),
})));
app.get("/start-filing", (req, res) => res.send(layout.view("start", { title: T("Start Filing"), description: "Enter the code from your letter, or start with your business name.", scripts: ["/start.js"] })));
app.get("/file", (req, res) => res.send(layout.view("file", { title: T("File Your Annual Report"), noindex: true, scripts: ["/file.js"] })));
app.get("/contact", (req, res) => res.send(layout.view("contact", { title: T("Contact Us"), scripts: ["/contact.js"] })));
for (const [route, name, title] of [["/terms", "terms", "Terms of Service"], ["/privacy", "privacy", "Privacy Policy"], ["/refund-policy", "refund", "Refund Policy"], ["/cancellation-policy", "cancellation", "Cancellation Policy"]]) {
  app.get(route, (req, res) => res.send(layout.view(name, { title: T(title) })));
}

app.get("/order/:token", async (req, res) => {
  const o = await store.getOrderByToken(req.params.token);
  if (!o) return res.status(404).send(shell("Order not found", `<div class="panel"><h1>Order not found</h1><p>Check the link in your email, or contact ${esc(config.business.supportEmail)}.</p></div>`));
  const steps = [
    ["Order received", o.status !== "pending_payment"],
    ["Filing in progress", ["in_progress", "needs_info", "filed"].includes(o.status)],
    ["Filed with the Department of State", o.status === "filed"],
  ];
  const next = dueDate(o.entity_type, o.report_year + 1);
  const statusText = {
    pending_payment: "We haven't received payment for this order yet.",
    paid: "Your order is in the filing queue. Most filings are completed within one business day.",
    in_progress: "We're submitting your annual report now.",
    needs_info: "We emailed you about one detail we need before filing. Reply to that email to continue.",
    filed: "Your annual report has been filed and accepted.",
    refunded: "This order was refunded.",
    canceled: "This order was canceled.",
  }[o.status];
  const body = `
  ${req.query.paid ? `<div class="notice ok">Payment received. A confirmation was sent to ${esc(o.contact_email)}.</div>` : ""}
  <div class="panel">
    <div class="panel-kicker">Filing Record · Order ${o.id.slice(0, 8).toUpperCase()}</div>
    <h1>${esc(o.entity_name)}</h1>
    <p class="lead-soft">${esc(statusText)}</p>
    <ol class="timeline">${steps.map(([l, done]) => `<li class="${done ? "done" : ""}"><span></span>${esc(l)}</li>`).join("")}</ol>
    <table class="gov-table compact">
      <tr><td>Entity type</td><td>${esc(ENTITY_TYPES[o.entity_type]?.label || o.entity_type)}</td></tr>
      <tr><td>Report year</td><td class="mono">${o.report_year}</td></tr>
      ${o.entity_number ? `<tr><td>Entity number</td><td class="mono">${esc(o.entity_number)}</td></tr>` : ""}
      ${o.filed_at ? `<tr><td>Filed on</td><td class="mono">${formatDate(new Date(o.filed_at))}</td></tr>` : ""}
      ${o.state_confirmation ? `<tr><td>State confirmation</td><td class="mono">${esc(o.state_confirmation)}</td></tr>` : ""}
      <tr><td>Amount paid</td><td class="mono">${money(o.amount_cents)}</td></tr>
      ${o.status === "filed" && next ? `<tr><td>Next report due</td><td class="mono">${formatDate(next)}</td></tr>` : ""}
    </table>
    <p class="small-note">Questions about this order? Email <a href="mailto:${esc(config.business.supportEmail)}">${esc(config.business.supportEmail)}</a> and include order number ${o.id.slice(0, 8).toUpperCase()}.</p>
  </div>`;
  res.send(shell("Order status", body));
});

app.get("/unsubscribe/:token", async (req, res) => {
  const c = await store.db.prepare("SELECT * FROM contacts WHERE unsubscribe_token = ?").get(req.params.token);
  if (!c) return res.status(404).send(shell("Link expired", `<div class="panel"><h1>This link isn't valid</h1><p>Email ${esc(config.business.supportEmail)} and we'll remove you right away.</p></div>`));
  const done = await store.isSuppressed(c.email);
  res.send(shell("Email preferences", `<div class="panel"><h1>${done ? "You're unsubscribed" : "Stop emails to " + esc(c.email) + "?"}</h1>
  ${done ? `<p>We won't send further reminder or marketing emails to this address. You'll still get emails about an order you place.</p>`
    : `<p>You'll stop receiving deadline reminders and other non-order emails.</p><form method="post"><button class="btn btn-primary">Unsubscribe</button></form>`}</div>`));
});
app.post("/unsubscribe/:token", express.urlencoded({ extended: false }), async (req, res) => {
  const c = await store.db.prepare("SELECT * FROM contacts WHERE unsubscribe_token = ?").get(req.params.token);
  if (c) await store.suppress(c.email, "unsubscribed");
  // RFC 8058 one-click requests expect a plain 200
  if (req.body && req.body["List-Unsubscribe"] === "One-Click") return res.send("ok");
  res.redirect(`/unsubscribe/${req.params.token}`);
});

app.use("/admin", require("./src/admin"));

const pub = path.join(__dirname, "public");
// Health check. Also runs a tiny query so the database (Supabase) sees regular activity.
// The keep-awake ping in .github/workflows/keep-awake.yml calls this every 10 minutes.
app.get("/healthz", async (req, res) => {
  try {
    await store.db.prepare("SELECT 1 AS ok").get();
    res.json({ ok: true });
  } catch (err) {
    console.error("[healthz] database check failed:", err.message);
    res.status(503).json({ ok: false });
  }
});
app.use(express.static(pub, { index: false, maxAge: "1h" }));

app.use((req, res) => res.status(404).send(shell("Page not found", `<div class="panel"><h1>Page not found</h1><p><a href="/">Return to the home page</a></p></div>`)));
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).send(shell("Something went wrong", `<div class="panel"><h1>Something went wrong</h1><p>Please try again or email ${esc(config.business.supportEmail)}.</p></div>`));
});

if (require.main === module) {
  store.db.ready.then(() => app.listen(config.port, () => {
    console.log(`ART running at ${config.baseUrl} (port ${config.port})${config.devMode ? " [TEST MODE: payments simulated]" : ""}`);
    if (!config.admin.password) console.log("Set ADMIN_PASSWORD to enable /admin");
    console.log(`Database: ${store.db.kind === "postgres" ? "Postgres (DATABASE_URL)" : "local SQLite file " + config.dbPath}`);
    scheduler.start();
  })).catch((err) => {
    console.error("Could not connect to the database:", err.message);
    process.exit(1);
  });
}

module.exports = app;

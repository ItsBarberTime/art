// End-to-end check of the whole system using a throwaway database. Run: npm test
const os = require("node:os");
const path = require("node:path");
const fs = require("node:fs");
const assert = require("node:assert/strict");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "art-test-"));
Object.assign(process.env, {
  DB_PATH: path.join(tmp, "test.db"), ADMIN_PASSWORD: "test-pass", EMAIL_PROVIDER: "log",
  SCHEDULER_ENABLED: "false", STRIPE_SECRET_KEY: "", STRIPE_WEBHOOK_SECRET: "", BASE_URL: "http://localhost",
  BUSINESS_POSTAL_ADDRESS: "PO Box 1, Harrisburg, PA 17101", OWNER_ALERT_EMAIL: "owner@example.com",
  // Set TEST_DATABASE_URL to run these checks against an empty Postgres database instead of SQLite.
  DATABASE_URL: process.env.TEST_DATABASE_URL || "",
});

const app = require("../server");
const store = require("../src/db");
const orders = require("../src/orders");
const scheduler = require("../src/scheduler");
const leads = require("../src/leads");
const config = require("../src/config");

const auth = { Authorization: "Basic " + Buffer.from("admin:test-pass").toString("base64") };
let base;
let passed = 0;
const ok = (name) => { passed++; console.log("  ✓ " + name); };

const sample = (over = {}) => ({
  plan: "one_time", entityType: "llc", entityName: "Keystone Test Ventures LLC", entityNumber: "0012345678",
  jurisdiction: "Pennsylvania",
  registered: { mode: "address", line1: "100 Market St", city: "Harrisburg", zip: "17101", county: "Dauphin" },
  principal: { line1: "100 Market St", city: "Harrisburg", state: "PA", zip: "17101" },
  governors: [{ name: "Jordan Smith", title: "Member", address: "100 Market St, Harrisburg, PA 17101" }],
  contact: { name: "Jordan Smith", email: "jordan@example.com", phone: "555-0100" },
  filer: { name: "Jordan Smith", title: "Member" }, authorized: true, acknowledged: true, ...over,
});

async function main() {
  await store.db.ready;
  console.log(`Testing against ${store.db.kind}`);
  const server = app.listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${server.address().port}`;
  const get = (p, h = {}) => fetch(base + p, { headers: h, redirect: "manual" });
  const post = (p, body, h = {}) => fetch(base + p, { method: "POST", headers: { "Content-Type": "application/json", ...h }, body: JSON.stringify(body), redirect: "manual" });
  const form = (p, body) => fetch(base + p, { method: "POST", headers: { ...auth, "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body), redirect: "manual" });

  console.log("Public site");
  for (const p of ["/", "/start-filing", "/file", "/terms", "/privacy", "/refund-policy", "/cancellation-policy", "/contact", "/styles.css", "/site.js", "/start.js", "/file.js", "/contact.js", "/icon.svg"]) {
    assert.equal((await get(p)).status, 200, p);
  }
  ok("home, start, filing, contact, four policy pages and assets load");
  const home = await (await get("/")).text();
  for (const section of ['id="process"', 'id="why-us"', 'id="services"', 'id="faq"', "cta-band", "Most Popular", "Coming Soon"]) assert.ok(home.includes(section), section);
  assert.match(home, /private filing service for Pennsylvania businesses, not a government agency/);
  assert.match(home, /\$79 plus the state's filing fee/);
  assert.doesNotMatch(home, /\{\{\w+\}\}/);
  assert.doesNotMatch(home, /10,000|99\.8%/);
  ok("home page has every section, the private-service banner, live price, no leftover placeholders or made-up stats");
  config.stats.businessesServed = "10,000+"; config.stats.successRate = "99.8%";
  const withStats = await (await get("/")).text();
  assert.match(withStats, /10,000\+<\/div><div class="l">Businesses served/);
  assert.match(withStats, /99\.8%<\/div><div class="l">Success rate/);
  assert.match(withStats, /<b>PA<\/b><\/span><span class="logo-word">Annual Report <b>Time<\/b>/);
  config.stats.businessesServed = ""; config.stats.successRate = "";
  ok("home page numbers appear in both places once set in settings; logo reads PA Annual Report Time");
  const cfg = await (await get("/api/config")).json();
  assert.equal(cfg.prices.serviceFee, 7900); assert.equal(cfg.testMode, true);
  ok("pricing config served");

  console.log("Intake + checkout");
  let r = await post("/api/orders", { entityType: "llc" });
  assert.equal(r.status, 400);
  assert.ok((await r.json()).errors.length >= 5);
  ok("incomplete intake rejected with field errors");
  r = await post("/api/orders", sample({ registered: { mode: "address", line1: "1 Main", city: "Newark", zip: "07101", state: "NJ" } }));
  assert.equal(r.status, 400);
  ok("out-of-state registered office rejected");

  r = await post("/api/orders", sample());
  assert.equal(r.status, 200);
  const { url } = await r.json();
  const token = url.split("/order/")[1].split("?")[0];
  const order = (await store.getOrderByToken(token));
  assert.equal(order.status, "paid");
  assert.equal(order.amount_cents, 8600);
  assert.equal(order.state_fee_cents, 700);
  const page = await (await get(`/order/${token}?paid=1`)).text();
  assert.match(page, /Payment received/); assert.match(page, /Keystone Test Ventures LLC/);
  ok("one-time LLC order: $79 + $7 = $86, paid (simulated), status page works");
  assert.ok((await store.db.prepare("SELECT 1 FROM email_log WHERE kind='order_received' AND to_email='jordan@example.com'").get()));
  assert.ok((await store.db.prepare("SELECT 1 FROM contacts WHERE email='jordan@example.com' AND source='customer'").get()));
  assert.ok((await store.db.prepare("SELECT 1 FROM email_log WHERE kind='owner_alert' AND to_email='owner@example.com'").get()));
  ok("confirmation email sent, owner alerted, customer auto-enrolled for reminders");

  r = await post("/api/orders", sample({ entityType: "nonprofit", entityName: "Helping Hands Inc", entityNumber: "", contact: { name: "Ann Lee", email: "ann@example.org" } }));
  const np = await store.getOrderByToken((await r.json()).url.split("/order/")[1].split("?")[0]);
  assert.equal(np.state_fee_cents, 0); assert.equal(np.amount_cents, 7900);
  ok("nonprofit has no state fee");

  console.log("Stripe webhook");
  const Stripe = require("stripe");
  orders.stripe = new Stripe("sk_test_placeholder");
  config.stripe.webhookSecret = "whsec_test_secret";
  const pending = await orders.createOrder(orders.validateIntake(sample({ plan: "subscription", entityName: "Subscriber Co LLC", entityNumber: "0099999999", contact: { name: "Sam Sub", email: "sam@example.com" } })).data);
  assert.equal(pending.amount_cents, 14900);
  const event = { id: "evt_test_1", type: "checkout.session.completed", data: { object: { id: "cs_test_1", mode: "subscription", payment_status: "paid", metadata: { order_id: pending.id }, customer: "cus_1", subscription: "sub_1" } } };
  const payload = JSON.stringify(event);
  const sig = orders.stripe.webhooks.generateTestHeaderString({ payload, secret: "whsec_test_secret" });
  r = await fetch(base + "/webhooks/stripe", { method: "POST", headers: { "Content-Type": "application/json", "stripe-signature": sig }, body: payload });
  assert.equal(r.status, 200);
  assert.equal((await store.getOrder(pending.id)).status, "paid");
  assert.equal((await store.db.prepare("SELECT status FROM subscriptions WHERE stripe_subscription_id='sub_1'").get()).status, "active");
  ok("signed checkout.session.completed marks order paid and starts subscription");
  r = await fetch(base + "/webhooks/stripe", { method: "POST", headers: { "Content-Type": "application/json", "stripe-signature": sig }, body: payload });
  assert.equal((await r.json()).result, "duplicate");
  r = await fetch(base + "/webhooks/stripe", { method: "POST", headers: { "Content-Type": "application/json", "stripe-signature": "t=1,v1=bad" }, body: payload });
  assert.equal(r.status, 400);
  ok("duplicate events ignored, forged signatures rejected");

  console.log("Admin");
  assert.equal((await get("/admin")).status, 401);
  const dash = await (await get("/admin", auth)).text();
  assert.match(dash, /Ready to file/); assert.match(dash, /Keystone Test Ventures LLC/);
  ok("admin requires login; dashboard shows filing queue");
  const detail = await (await get(`/admin/orders/${order.id}`, auth)).text();
  assert.match(detail, /Filing worksheet/); assert.match(detail, /0012345678/); assert.match(detail, /Jordan Smith/);
  ok("order worksheet shows every field for the state form");
  await form(`/admin/orders/${order.id}/needs-info`, { message: "Please confirm the principal office suite number." });
  assert.equal((await store.getOrder(order.id)).status, "needs_info");
  await form(`/admin/orders/${order.id}/filed`, { confirmation: "DOC-778899", filedOn: "2026-10-18" });
  const filed = (await store.getOrder(order.id));
  assert.equal(filed.status, "filed"); assert.equal(filed.state_confirmation, "DOC-778899");
  assert.ok((await store.db.prepare("SELECT 1 FROM email_log WHERE kind='order_filed' AND order_id=?").get(order.id)));
  ok("needs-info and filed actions update status and email the customer");
  assert.match(await (await get("/admin/orders.csv", auth)).text(), /Keystone Test Ventures LLC/);
  ok("orders export to CSV");

  console.log("Reminders + renewals");
  const at = (s) => Date.parse(s + "T15:00:00Z");
  assert.equal(await scheduler.sendCustomerReminders(at("2026-11-15")), 0);
  assert.equal(await scheduler.sendCustomerReminders(at("2027-01-05")), 2); // the LLC and the nonprofit customer
  assert.equal(await scheduler.sendCustomerReminders(at("2027-01-06")), 0);
  ok("2027 'filing period open' reminder sent once per past customer in January (no duplicates)");
  assert.equal(await scheduler.sendCustomerReminders(at("2027-08-05")), 1);
  assert.equal(await scheduler.sendCustomerReminders(at("2027-09-05")), 1);
  assert.equal(await scheduler.sendCustomerReminders(at("2027-09-26")), 1);
  ok("60-, 30- and 7-day reminders sent before the Sept 30 LLC deadline");
  const reminderMail = (await store.db.prepare("SELECT body_html FROM email_log WHERE kind='reminder_d7'").get()).body_html;
  assert.match(reminderMail, /unsubscribe\//); assert.match(reminderMail, /file\?type=llc/);
  ok("reminders link to a pre-filled filing form and include an unsubscribe link");
  assert.equal(await scheduler.startSubscriberRenewals(at("2027-01-03")), 1);
  assert.equal(await scheduler.startSubscriberRenewals(at("2027-01-04")), 0);
  const renewal = (await store.db.prepare("SELECT * FROM orders WHERE parent_order_id = ?").get(pending.id));
  assert.equal(renewal.report_year, 2027); assert.equal(renewal.status, "paid");
  ok("subscriber's 2027 filing queued automatically in January with a confirm-details email");

  console.log("Unsubscribe");
  const contact = (await store.db.prepare("SELECT * FROM contacts WHERE email='ann@example.org'").get());
  assert.match(await (await get(`/unsubscribe/${contact.unsubscribe_token}`)).text(), /Unsubscribe/);
  await fetch(base + `/unsubscribe/${contact.unsubscribe_token}`, { method: "POST", redirect: "manual" });
  assert.ok((await store.isSuppressed("ann@example.org")));
  assert.equal(await scheduler.sendCustomerReminders(at("2027-05-05")), 0); // nonprofit due June 30: would be d60, but suppressed
  ok("unsubscribe works and suppressed addresses get no reminders");

  console.log("Contact + reviews + stats");
  r = await post("/api/contact", { topic: "update", name: "Pat Lee", email: "pat@example.com", business: "Lee Bakery LLC", message: "We moved our principal office." });
  assert.equal(r.status, 200);
  assert.ok((await store.db.prepare("SELECT 1 FROM messages WHERE email='pat@example.com' AND topic='update'").get()));
  assert.ok((await store.db.prepare("SELECT 1 FROM email_log WHERE kind='contact_form' AND to_email='owner@example.com'").get()));
  assert.equal((await post("/api/contact", { name: "", email: "bad", message: "" })).status, 400);
  ok("contact form saves the message and emails the owner; bad input rejected");
  assert.deepEqual(await (await get("/api/reviews")).json(), []);
  await form("/admin/reviews", { name: "Dana R.", business: "Rivera Plumbing LLC", city: "Erie", rating: "5", body: "Quick and easy." });
  assert.deepEqual(await (await get("/api/reviews")).json(), []);
  await form("/admin/reviews", { name: "Dana R.", business: "Rivera Plumbing LLC", city: "Erie", rating: "5", body: "Quick and easy.", confirm: "1" });
  assert.equal((await (await get("/api/reviews")).json())[0].name, "Dana R.");
  assert.match(await (await get("/admin/messages", auth)).text(), /Pat Lee/);
  ok("reviews stay empty until a real one is confirmed in admin; messages listed in admin");
  const stats = await (await get("/api/stats")).json();
  assert.equal(stats.filed, 1);
  ok("filing count comes from real filed orders");

  console.log("Leads");
  const fakeRows = [
    { filing_number: "0011112222", business_name: "Blue Ridge Bakery LLC", typeofbusinessregistration: "Domestic Limited Liability Company", creationdate: "2026-10-02T00:00:00.000", address_line1: "5 Oak Ave", city: "Lancaster", state: "PA", zip: "17601-1234", shortcountyname: "LANCASTER", first_name: "Pat", last_name: "Rivera", party_type: "Organizer" },
    { filing_number: "0011112222", business_name: "Blue Ridge Bakery LLC", typeofbusinessregistration: "Domestic Limited Liability Company", creationdate: "2026-10-02T00:00:00.000", address_line1: "5 Oak Ave", city: "Lancaster", state: "PA", zip: "17601-1234", shortcountyname: "LANCASTER", first_name: "Chris", last_name: "Rivera", party_type: "Member" },
    { filing_number: "0033334444", business_name: "Three Rivers Auto LLC", typeofbusinessregistration: "Foreign Limited Liability Company", creationdate: "2026-09-28T00:00:00.000", address_line1: "9 River Rd", city: "Pittsburgh", state: "PA", zip: "15222", shortcountyname: "ALLEGHENY" },
  ];
  let requested = "";
  const fakeFetch = async (u) => { requested = String(u); return { ok: true, json: async () => fakeRows }; };
  const res = await leads.importFromPaOpenData({ since: "2026-09-01", types: ["llc"], fetchImpl: fakeFetch });
  assert.equal(res.leads, 2);
  assert.match(decodeURIComponent(requested), /creationdate >= '2026-09-01T00:00:00'/);
  assert.equal(JSON.parse((await store.db.prepare("SELECT governors FROM leads WHERE filing_number='0011112222'").get()).governors).length, 2);
  ok("state open-data import groups people by filing number and filters by date");
  const n = await leads.importCsv('Entity Number,Company Name,Entity Type,Formation Date,Address,City,State,Zip,Email\n0055556666,"Smith, Jones & Co LLC",LLC,2026-10-10,1 Elm St,Erie,PA,16501,owner@smithjones.example\n', "csv:test");
  assert.equal(n, 1);
  assert.equal((await store.db.prepare("SELECT email FROM leads WHERE filing_number='0055556666'").get()).email, "owner@smithjones.example");
  ok("vendor CSV import (quoted commas, email column)");
  const leadsPage = await (await get("/admin/leads?since=2026-09-01", auth)).text();
  assert.match(leadsPage, /Blue Ridge Bakery LLC/);
  const csv = await (await get("/admin/leads.csv?hasEmail=0", auth)).text();
  assert.match(csv, /Three Rivers Auto LLC/); assert.doesNotMatch(csv, /Smith, Jones/);
  ok("leads page filters and mailing-list export");
  console.log("Secure codes");
  const { assignCodes } = require("../src/codes");
  const bakery = (await store.db.prepare("SELECT * FROM leads WHERE filing_number='0011112222'").get());
  await assignCodes([bakery]);
  assert.match(bakery.access_code, /^\d{6}$/);
  const again = (await store.db.prepare("SELECT * FROM leads WHERE filing_number='0011112222'").get());
  await assignCodes([again]);
  assert.equal(again.access_code, bakery.access_code);
  ok("each lead gets one stable 6-digit code");
  const pre = await (await get(`/api/code/${bakery.access_code}`)).json();
  assert.equal(pre.entityName, "Blue Ridge Bakery LLC"); assert.equal(pre.entityNumber, "0011112222");
  assert.equal(pre.registered.line1, "5 Oak Ave"); assert.equal(pre.registered.zip, "17601");
  assert.deepEqual(pre.governors.map((g) => g.name), ["Chris Rivera"]);
  assert.equal(pre.governors[0].title, "Member");
  ok("code returns the business's record; organizers left out, members kept");
  assert.equal((await get("/api/code/000000")).status, 404);
  assert.equal((await get("/api/code/abc")).status, 404);
  ok("wrong or malformed codes rejected");
  const csvCodes = await (await get("/admin/leads.csv", auth)).text();
  assert.match(csvCodes, /access_code,start_url/); assert.match(csvCodes, new RegExp(bakery.access_code));
  ok("mailing export includes each code and its start link");
  r = await post("/api/orders", sample({ entityName: "Blue Ridge Bakery LLC", entityNumber: "0011112222", leadCode: bakery.access_code, contact: { name: "Chris Rivera", email: "chris@example.com" } }));
  assert.equal(r.status, 200);
  assert.equal((await store.db.prepare("SELECT status FROM leads WHERE filing_number='0011112222'").get()).status, "converted");
  ok("an order from a code marks that lead converted");

  const { outreachNewEntity } = require("../src/messages");
  const lead = (await store.db.prepare("SELECT * FROM leads WHERE filing_number='0055556666'").get());
  const mail = outreachNewEntity(lead, (await store.upsertContact(lead.email, null, "lead")));
  assert.match(mail.html, /advertisement/i); assert.match(mail.html, /not a notice from the Pennsylvania Department of State/);
  assert.match(mail.html, /PO Box 1/); assert.match(mail.html, /Unsubscribe/);
  ok("outreach email identifies itself, includes postal address and unsubscribe");

  server.close();
  console.log(`\nAll ${passed} checks passed.`);
}

main()
  .then(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} process.exit(0); })
  .catch((e) => { console.error("\nFAILED:", e); try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} process.exit(1); });

// Order lifecycle: intake -> Stripe Checkout -> paid -> (in_progress / needs_info) -> filed.
const Stripe = require("stripe");
const config = require("./config");
const store = require("./db");
const { ENTITY_TYPES, stateFeeCents, currentReportYear } = require("./deadlines");
const { sendEmail, esc } = require("./email");
const messages = require("./messages");

const stripe = config.stripe.secretKey ? new Stripe(config.stripe.secretKey) : null;

const clean = (v, max = 200) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function cleanAddress(a = {}) {
  return {
    line1: clean(a.line1), line2: clean(a.line2), city: clean(a.city, 80),
    state: clean(a.state, 2).toUpperCase(), zip: clean(a.zip, 10), county: clean(a.county, 60),
  };
}

// Validates and normalizes the intake form. Returns { errors, data }.
function validateIntake(body) {
  const errors = [];
  const plan = body.plan === "subscription" ? "subscription" : "one_time";
  const entityType = ENTITY_TYPES[body.entityType] ? body.entityType : null;
  if (!entityType) errors.push("Choose your entity type.");

  const data = {
    plan,
    entityType,
    entityName: clean(body.entityName),
    entityNumber: clean(body.entityNumber, 20).replace(/[^0-9]/g, ""),
    jurisdiction: clean(body.jurisdiction || "Pennsylvania", 60),
    registered: {
      mode: body.registered?.mode === "crop" ? "crop" : "address",
      ...cleanAddress(body.registered),
      cropName: clean(body.registered?.cropName),
      cropCounty: clean(body.registered?.cropCounty, 60),
    },
    principal: cleanAddress(body.principal),
    governors: (Array.isArray(body.governors) ? body.governors : [])
      .map((g) => ({ name: clean(g.name), title: clean(g.title, 60), address: clean(g.address, 250) }))
      .filter((g) => g.name)
      .slice(0, 10),
    officers: (Array.isArray(body.officers) ? body.officers : [])
      .map((o) => ({ name: clean(o.name), title: clean(o.title, 60), address: clean(o.address, 250) }))
      .filter((o) => o.name)
      .slice(0, 10),
    changes: clean(body.changes, 1000),
    contact: { name: clean(body.contact?.name), email: clean(body.contact?.email, 160).toLowerCase(), phone: clean(body.contact?.phone, 30) },
    filer: { name: clean(body.filer?.name), title: clean(body.filer?.title, 60) },
    authorized: body.authorized === true,
    acknowledged: body.acknowledged === true,
    source: clean(body.source, 60),
    leadCode: /^\d{6}$/.test(String(body.leadCode || "")) ? String(body.leadCode) : "",
  };

  if (!data.entityName) errors.push("Enter the entity's registered name.");
  if (data.registered.mode === "address") {
    if (!data.registered.line1 || !data.registered.city || !data.registered.zip) errors.push("Enter the registered office address in Pennsylvania.");
    else if (data.registered.state && data.registered.state !== "PA") errors.push("The registered office must be a Pennsylvania address.");
    data.registered.state = "PA";
  } else if (!data.registered.cropName) {
    errors.push("Enter your commercial registered office provider's name.");
  }
  if (!data.principal.line1 || !data.principal.city || !data.principal.zip) errors.push("Enter the principal office address.");
  if (!data.governors.length) errors.push("List at least one member, manager, director, or partner.");
  if (!data.contact.name) errors.push("Enter your name.");
  if (!EMAIL_RE.test(data.contact.email)) errors.push("Enter a valid email address.");
  if (!data.filer.name) errors.push("Enter the name of the person authorizing this filing.");
  if (!data.authorized) errors.push("Confirm that you're authorized to file for this entity.");
  if (!data.acknowledged) errors.push("Confirm you've read the service terms.");
  return { errors, data };
}

function pricesFor(data) {
  const state = stateFeeCents(data.entityType, config.pricing);
  if (data.plan === "subscription") {
    return { service: config.pricing.subscriptionYearly - state, state, total: config.pricing.subscriptionYearly };
  }
  return { service: config.pricing.serviceFee, state, total: config.pricing.serviceFee + state };
}

async function createOrder(data, meta = {}) {
  const id = store.newId();
  const token = store.newToken();
  const p = pricesFor(data);
  const t = store.now();
  await store.db.prepare(`INSERT INTO orders
    (id, public_token, created_at, updated_at, status, plan, report_year, entity_type, entity_name, entity_number,
     contact_name, contact_email, contact_phone, data, amount_cents, service_fee_cents, state_fee_cents,
     consent_ip, consent_user_agent, consent_at, parent_order_id)
    VALUES (?, ?, ?, ?, 'pending_payment', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, token, t, t, data.plan, meta.reportYear || currentReportYear(data.entityType), data.entityType, data.entityName,
      data.entityNumber || null, data.contact.name, data.contact.email, data.contact.phone || null, JSON.stringify(data),
      p.total, p.service, p.state, meta.ip || null, meta.userAgent || null, t, meta.parentOrderId || null);
  await store.logEvent(id, "created", { plan: data.plan, total: p.total });
  return await store.getOrder(id);
}

async function createCheckout(order) {
  const successUrl = `${config.baseUrl}/order/${order.public_token}?paid=1`;
  const cancelUrl = `${config.baseUrl}/file?resume=${order.public_token}`;

  if (!stripe) {
    // Development mode: no Stripe keys, so payment is simulated.
    await markPaid(order.id, { sessionId: "dev_" + order.id.slice(0, 8) });
    return successUrl;
  }

  const common = {
    customer_email: order.contact_email,
    client_reference_id: order.id,
    metadata: { order_id: order.id },
    success_url: successUrl,
    cancel_url: cancelUrl,
    billing_address_collection: "auto",
  };

  let session;
  if (order.plan === "subscription") {
    session = await stripe.checkout.sessions.create({
      ...common,
      mode: "subscription",
      line_items: [{
        quantity: 1,
        price_data: {
          currency: "usd",
          unit_amount: order.amount_cents,
          recurring: { interval: "year" },
          product_data: { name: "Annual Compliance Subscription", description: "Pennsylvania annual report prepared and filed every year. State filing fee included." },
        },
      }],
      subscription_data: { metadata: { order_id: order.id } },
    });
  } else {
    const items = [{
      quantity: 1,
      price_data: { currency: "usd", unit_amount: order.service_fee_cents, product_data: { name: `${order.report_year} Pennsylvania Annual Report Filing Service` } },
    }];
    if (order.state_fee_cents > 0) {
      items.push({
        quantity: 1,
        price_data: { currency: "usd", unit_amount: order.state_fee_cents, product_data: { name: "Pennsylvania Department of State filing fee" } },
      });
    }
    session = await stripe.checkout.sessions.create({ ...common, mode: "payment", line_items: items, payment_intent_data: { metadata: { order_id: order.id } } });
  }
  await store.updateOrder(order.id, { stripe_session_id: session.id });
  return session.url;
}

// Idempotent: safe to call more than once for the same order.
async function markPaid(orderId, { sessionId, customerId = null, subscriptionId = null } = {}) {
  const order = await store.getOrder(orderId);
  if (!order) throw new Error(`Order ${orderId} not found`);
  if (order.status !== "pending_payment") return order;

  await store.updateOrder(orderId, {
    status: "paid", paid_at: store.now(), stripe_session_id: sessionId || order.stripe_session_id,
    stripe_customer_id: customerId, stripe_subscription_id: subscriptionId,
  });
  if (subscriptionId) {
    await store.db.prepare(`INSERT OR IGNORE INTO subscriptions (stripe_subscription_id, first_order_id, status, created_at, updated_at)
                      VALUES (?, ?, 'active', ?, ?)`).run(subscriptionId, orderId, store.now(), store.now());
  }
  await store.logEvent(orderId, "paid", { sessionId });

  // A letter that led to a sale: mark that lead converted so it isn't mailed again.
  if (order.data.leadCode) {
    await store.db.prepare("UPDATE leads SET status = 'converted' WHERE access_code = ?").run(order.data.leadCode);
  } else if (order.entity_number) {
    await store.db.prepare("UPDATE leads SET status = 'converted' WHERE filing_number = ? AND status != 'do_not_contact'").run(order.entity_number);
  }

  // Customers are enrolled for deadline reminders automatically (they can opt out from any email).
  const contact = await store.upsertContact(order.contact_email, order.contact_name, "customer");
  const fresh = await store.getOrder(orderId);
  const msg = messages.orderReceived(fresh, contact);
  await sendEmail({ to: fresh.contact_email, ...msg, kind: "order_received", orderId });
  if (config.business.ownerAlertEmail) {
    const link = `${config.baseUrl}/admin/orders/${fresh.id}`;
    await sendEmail({
      to: config.business.ownerAlertEmail, kind: "owner_alert", orderId,
      subject: `New order: ${fresh.entity_name} (${fresh.plan === "subscription" ? "subscription" : "one-time"}, $${(fresh.amount_cents / 100).toFixed(2)})`,
      html: `<p>New paid order for <b>${esc(fresh.entity_name)}</b>, ${fresh.report_year} report.</p><p><a href="${link}">Open the filing worksheet</a></p>`,
    });
  }
  return fresh;
}

async function markFiled(orderId, { confirmation = "", filedOn = null } = {}) {
  const order = await store.getOrder(orderId);
  if (!order) throw new Error("Order not found");
  await store.updateOrder(orderId, { status: "filed", filed_at: filedOn ? new Date(filedOn).toISOString() : store.now(), state_confirmation: confirmation || null });
  await store.logEvent(orderId, "filed", { confirmation });
  const fresh = await store.getOrder(orderId);
  const contact = await store.upsertContact(fresh.contact_email, fresh.contact_name, "customer");
  await sendEmail({ to: fresh.contact_email, ...messages.orderFiled(fresh, contact), kind: "order_filed", orderId });
  return fresh;
}

async function requestInfo(orderId, message) {
  const order = await store.getOrder(orderId);
  if (!order) throw new Error("Order not found");
  await store.updateOrder(orderId, { status: "needs_info" });
  await store.logEvent(orderId, "needs_info", message);
  const contact = await store.upsertContact(order.contact_email, order.contact_name, "customer");
  await sendEmail({ to: order.contact_email, ...messages.needsInfo(order, message, contact), kind: "needs_info", orderId });
}

async function setStatus(orderId, status, note = "") {
  await store.updateOrder(orderId, { status });
  await store.logEvent(orderId, `status:${status}`, note);
}

// ---------- Stripe webhooks ----------
async function handleStripeEvent(event) {
  const seen = await store.db.prepare("INSERT OR IGNORE INTO processed_webhooks (event_id, created_at) VALUES (?, ?)").run(event.id, store.now());
  if (seen.changes === 0) return "duplicate";

  const obj = event.data.object;
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded": {
      const orderId = obj.metadata?.order_id || obj.client_reference_id;
      if (!orderId) return "no-order";
      if (obj.payment_status !== "paid" && obj.mode === "payment") return "not-paid-yet";
      await markPaid(orderId, { sessionId: obj.id, customerId: obj.customer || null, subscriptionId: obj.subscription || null });
      return "paid";
    }
    case "customer.subscription.deleted":
    case "customer.subscription.updated": {
      const status = obj.status === "active" || obj.status === "trialing" ? "active" : obj.status === "canceled" ? "canceled" : "past_due";
      await store.db.prepare("UPDATE subscriptions SET status = ?, updated_at = ? WHERE stripe_subscription_id = ?").run(status, store.now(), obj.id);
      return `subscription:${status}`;
    }
    case "charge.refunded": {
      let orderId = obj.metadata?.order_id;
      if (!orderId && obj.payment_intent && stripe) {
        const pi = await stripe.paymentIntents.retrieve(typeof obj.payment_intent === "string" ? obj.payment_intent : obj.payment_intent.id);
        orderId = pi.metadata?.order_id;
      }
      if (orderId) await setStatus(orderId, "refunded", "Refunded in Stripe");
      return "refunded";
    }
    default:
      return "ignored";
  }
}

module.exports = { stripe, validateIntake, pricesFor, createOrder, createCheckout, markPaid, markFiled, requestInfo, setStatus, handleStripeEvent };

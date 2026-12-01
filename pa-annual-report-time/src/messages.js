// Every email the business sends, in one place so wording is easy to edit.
const config = require("./config");
const { layout, esc } = require("./email");
const { ENTITY_TYPES, dueDate, formatDate } = require("./deadlines");

const money = (c) => `$${(c / 100).toFixed(2)}`;
const btn = (href, label) =>
  `<p style="margin:24px 0;"><a href="${esc(href)}" style="background:#1E4E9C;color:#ffffff;text-decoration:none;padding:13px 24px;font-weight:bold;display:inline-block;border-radius:10px;">${esc(label)}</a></p>`;
const row = (k, v) =>
  `<tr><td style="padding:7px 0;color:#4B5560;width:45%;border-bottom:1px solid #EFEAE0;">${esc(k)}</td><td style="padding:7px 0;font-weight:bold;border-bottom:1px solid #EFEAE0;">${esc(v)}</td></tr>`;
const unsubUrl = (contact) => (contact ? `${config.baseUrl}/unsubscribe/${contact.unsubscribe_token}` : "");

function orderReceived(order, contact) {
  const status = `${config.baseUrl}/order/${order.public_token}`;
  const typeLabel = ENTITY_TYPES[order.entity_type]?.label || order.entity_type;
  const planLine = order.plan === "subscription"
    ? "Your Annual Compliance Subscription is active. We'll prepare and file your report every year and email you before each filing."
    : "We'll also email you before next year's deadline so it never sneaks up on you.";
  const body = `
    <h2 style="font-family:Arial,Helvetica,sans-serif;color:#1B2232;font-size:22px;margin:0 0 14px;">We received your annual report order</h2>
    <p>Hi ${esc(order.contact_name)},</p>
    <p>Thank you. Your payment went through and your ${order.report_year} annual report for <strong>${esc(order.entity_name)}</strong> is now in our filing queue. Most filings are completed within one business day.</p>
    <table width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;margin:16px 0;">
      ${row("Order number", order.id.slice(0, 8).toUpperCase())}
      ${row("Entity", order.entity_name)}
      ${row("Entity type", typeLabel)}
      ${row("Report year", String(order.report_year))}
      ${row("Service fee", money(order.service_fee_cents))}
      ${row("State filing fee", money(order.state_fee_cents))}
      ${row("Total paid", money(order.amount_cents))}
    </table>
    <p>${planLine}</p>
    ${btn(status, "View order status")}
    <p style="font-size:13px;color:#4B5560;">If anything on your order needs correcting, just reply to this email before we file.</p>`;
  return {
    subject: `Order received: ${order.entity_name} ${order.report_year} annual report`,
    html: layout({ preheader: "Your annual report is in our filing queue.", body, unsubscribeUrl: unsubUrl(contact) }),
  };
}

function orderFiled(order, contact) {
  const next = dueDate(order.entity_type, order.report_year + 1);
  const body = `
    <h2 style="font-family:Arial,Helvetica,sans-serif;color:#1B2232;font-size:22px;margin:0 0 14px;">Your annual report has been filed</h2>
    <p>Hi ${esc(order.contact_name)},</p>
    <p>The ${order.report_year} annual report for <strong>${esc(order.entity_name)}</strong> was submitted to and accepted by the Pennsylvania Department of State.</p>
    <table width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;margin:16px 0;">
      ${row("Entity", order.entity_name)}
      ${order.entity_number ? row("Entity number", order.entity_number) : ""}
      ${row("Filed on", formatDate(new Date(order.filed_at)))}
      ${order.state_confirmation ? row("State confirmation", order.state_confirmation) : ""}
      ${next ? row("Next report due", formatDate(next)) : ""}
    </table>
    <p>Keep this email for your records. ${order.plan === "subscription" ? "Next year's report is covered by your subscription." : "We'll remind you before next year's deadline."}</p>
    ${btn(`${config.baseUrl}/order/${order.public_token}`, "View filing record")}
    <p style="font-size:14px;color:#5C6677;">Happy with how it went? Reply with a sentence about your experience and, with your permission, we may share it on our site.</p>`;
  return {
    subject: `Filed: ${order.entity_name} ${order.report_year} annual report`,
    html: layout({ preheader: "Your annual report was accepted by the state.", body, unsubscribeUrl: unsubUrl(contact) }),
  };
}

function needsInfo(order, message, contact) {
  const body = `
    <h2 style="font-family:Arial,Helvetica,sans-serif;color:#1B2232;font-size:22px;margin:0 0 14px;">We need one detail to finish your filing</h2>
    <p>Hi ${esc(order.contact_name)},</p>
    <p>Before we can submit the ${order.report_year} annual report for <strong>${esc(order.entity_name)}</strong>, we need the following:</p>
    <div style="background:#E9EFF8;border-radius:10px;padding:14px 16px;margin:16px 0;">${esc(message).replace(/\n/g, "<br>")}</div>
    <p>Just reply to this email with the information and we'll file right away.</p>`;
  return {
    subject: `Action needed: ${order.entity_name} annual report`,
    html: layout({ preheader: "Reply with one detail so we can file.", body, unsubscribeUrl: unsubUrl(contact) }),
  };
}

// Reminders to past one-time customers. kind = window_open | d60 | d30 | d7
function reminder(order, kind, year, contact) {
  const due = dueDate(order.entity_type, year);
  const lead = {
    window_open: `The ${year} annual report filing period is now open.`,
    d60: `Your ${year} annual report is due in about two months.`,
    d30: `Your ${year} annual report is due in about 30 days.`,
    d7: `Your ${year} annual report is due in one week.`,
  }[kind];
  const link = `${config.baseUrl}/file?type=${encodeURIComponent(order.entity_type)}&name=${encodeURIComponent(order.entity_name)}&number=${encodeURIComponent(order.entity_number || "")}`;
  const body = `
    <h2 style="font-family:Arial,Helvetica,sans-serif;color:#1B2232;font-size:22px;margin:0 0 14px;">${esc(lead)}</h2>
    <p>Hi ${esc(order.contact_name)},</p>
    <p>You filed with us last time for <strong>${esc(order.entity_name)}</strong>. The ${year} report is due <strong>${formatDate(due)}</strong>${year >= 2027 ? ", and starting with 2027 reports, entities that don't file can be administratively dissolved six months after the deadline" : ""}.</p>
    <p>Your details from last year are pre-filled, so it takes about two minutes.</p>
    ${btn(link, `File my ${year} report`)}`;
  return {
    subject: `${order.entity_name}: ${year} annual report due ${formatDate(due)}`,
    html: layout({ preheader: lead, body, unsubscribeUrl: unsubUrl(contact) }),
  };
}

function renewalStarted(order, contact) {
  const due = dueDate(order.entity_type, order.report_year);
  const d = order.data;
  const body = `
    <h2 style="font-family:Arial,Helvetica,sans-serif;color:#1B2232;font-size:22px;margin:0 0 14px;">We're preparing your ${order.report_year} annual report</h2>
    <p>Hi ${esc(order.contact_name)},</p>
    <p>As part of your subscription, we're getting ready to file the ${order.report_year} report for <strong>${esc(order.entity_name)}</strong> (due ${formatDate(due)}). Here's what we have on file:</p>
    <table width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;margin:16px 0;">
      ${row("Principal office", [d.principal?.line1, d.principal?.city, d.principal?.state, d.principal?.zip].filter(Boolean).join(", "))}
      ${row("Registered office", d.registered?.mode === "crop" ? d.registered?.cropName : [d.registered?.line1, d.registered?.city, d.registered?.zip].filter(Boolean).join(", "))}
      ${row("Governor(s)", (d.governors || []).map((g) => g.name).join(", "))}
    </table>
    <p><strong>If anything changed</strong> (address, members, managers), reply to this email within 7 days. If nothing changed, you don't need to do anything.</p>`;
  return {
    subject: `Preparing your ${order.report_year} annual report for ${order.entity_name}`,
    html: layout({ preheader: "Reply if anything changed. Otherwise we'll file it.", body, unsubscribeUrl: unsubUrl(contact) }),
  };
}

// Outreach to newly registered entities (cold). Honest about who we are, per CAN-SPAM.
function outreachNewEntity(lead, contact) {
  const type = lead.entity_type || "llc";
  const year = new Date().getUTCFullYear() + (new Date().getUTCMonth() >= 9 ? 1 : 0);
  const due = dueDate(type, year);
  const link = `${config.baseUrl}/file?type=${encodeURIComponent(type)}&name=${encodeURIComponent(lead.business_name)}&number=${encodeURIComponent(lead.filing_number)}&utm_source=outreach`;
  const body = `
    <p style="font-size:12px;color:#6b7480;margin:0 0 16px;">This is an advertisement from ${esc(config.business.name)}, a private filing service. It is not a notice from the Pennsylvania Department of State.</p>
    <p>Congratulations on registering <strong>${esc(lead.business_name)}</strong>.</p>
    <p>Pennsylvania requires registered entities to file an annual report each year. For your entity type, the next one is due <strong>${formatDate(due)}</strong>.</p>
    <p>${esc(config.business.name)} prepares and submits the report for you, emails you the confirmation, and reminds you every year after that.</p>
    ${btn(link, "See filing options")}
    <p style="font-size:13px;color:#4B5560;">You're receiving this one-time message because ${esc(lead.business_name)} recently appeared in Pennsylvania's public business registry.</p>`;
  return {
    subject: `${lead.business_name}: your Pennsylvania annual report requirement`,
    html: layout({ preheader: `Your next PA annual report is due ${formatDate(due)}.`, body, unsubscribeUrl: unsubUrl(contact), marketing: true }),
  };
}

module.exports = { orderReceived, orderFiled, needsInfo, reminder, renewalStarted, outreachNewEntity, money };

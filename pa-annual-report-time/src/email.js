// Email sending: Resend (HTTP API) or SMTP for order/reminder email; a separate SMTP box for outreach.
// With EMAIL_PROVIDER=log nothing is sent; every message is still recorded in the admin outbox.
const nodemailer = require("nodemailer");
const config = require("./config");
const { db, now } = require("./db");

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function htmlToText(html) {
  return html
    .replace(/<a [^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/gi, "$2 ($1)")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|h1|h2|h3|tr|li)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;/g, "'").replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function layout({ preheader = "", body, unsubscribeUrl = "", marketing = false }) {
  const b = config.business;
  const footerAddress = b.postalAddress ? esc(b.postalAddress) : "";
  const unsub = unsubscribeUrl
    ? `<a href="${esc(unsubscribeUrl)}" style="color:#6b7480;">${marketing ? "Unsubscribe" : "Stop annual reminder emails"}</a>`
    : "";
  return `<!doctype html><html><body style="margin:0;background:#F1F4F7;font-family:Arial,Helvetica,sans-serif;color:#1B2232;">
<span style="display:none;max-height:0;overflow:hidden;">${esc(preheader)}</span>
<table width="100%" cellpadding="0" cellspacing="0" style="background:#F1F4F7;padding:28px 0;"><tr><td align="center">
<table width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border:1px solid #E4E7EC;border-radius:14px;overflow:hidden;">
  <tr><td style="padding:22px 30px;border-bottom:1px solid #E4E7EC;">
    <span style="font-family:Arial,Helvetica,sans-serif;font-weight:bold;font-size:20px;color:#13294B;letter-spacing:-0.3px;"><span style="display:inline-block;background:#13294B;color:#fff;border-radius:6px;padding:2px 7px;margin-right:6px;font-size:15px;">PA</span>Annual Report <span style="color:#1E4E9C;">Time</span></span>
  </td></tr>
  <tr><td style="padding:30px;font-size:15px;line-height:1.6;">${body}</td></tr>
  <tr><td style="padding:20px 30px;background:#F9FAFB;border-top:1px solid #E4E7EC;font-size:12px;line-height:1.6;color:#5C6677;">
    ${esc(b.name)} is a private filing service, not a government agency.<br>
    Questions? Reply to this email or write to <a href="mailto:${esc(b.supportEmail)}" style="color:#163D7A;">${esc(b.supportEmail)}</a>.<br>
    ${footerAddress ? footerAddress + "<br>" : ""}${unsub}
  </td></tr>
</table></td></tr></table></body></html>`;
}

let smtpTransport = null;
let outreachTransport = null;

async function deliver({ to, subject, html, text, headers, stream }) {
  const e = config.email;
  if (stream === "outreach") {
    if (!e.outreach.host) throw new Error("Outreach SMTP is not configured (OUTREACH_SMTP_HOST)");
    outreachTransport ||= nodemailer.createTransport({
      host: e.outreach.host, port: e.outreach.port, secure: e.outreach.port === 465,
      auth: { user: e.outreach.user, pass: e.outreach.pass },
    });
    const info = await outreachTransport.sendMail({ from: e.outreach.from, to, subject, html, text, headers });
    return { status: "sent", providerId: info.messageId };
  }
  if (e.provider === "resend") {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${e.resendApiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: e.from, to: [to], subject, html, text, headers, reply_to: e.replyTo || undefined }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Resend ${res.status}: ${json.message || JSON.stringify(json)}`);
    return { status: "sent", providerId: json.id };
  }
  if (e.provider === "smtp") {
    smtpTransport ||= nodemailer.createTransport({
      host: e.smtp.host, port: e.smtp.port, secure: e.smtp.port === 465,
      auth: { user: e.smtp.user, pass: e.smtp.pass },
    });
    const info = await smtpTransport.sendMail({ from: e.from, replyTo: e.replyTo || undefined, to, subject, html, text, headers });
    return { status: "sent", providerId: info.messageId };
  }
  return { status: "logged", providerId: null };
}

async function sendEmail({ to, subject, html, kind, orderId = null, headers = {}, stream = "transactional" }) {
  const text = htmlToText(html);
  let result;
  try {
    result = await deliver({ to, subject, html, text, headers, stream });
  } catch (err) {
    result = { status: "failed", error: err.message };
    console.error(`[email] ${kind} to ${to} failed: ${err.message}`);
  }
  await db.prepare(`INSERT INTO email_log (created_at, to_email, subject, kind, order_id, status, provider_id, error, body_html)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(now(), to, subject, kind, orderId, result.status, result.providerId || null, result.error || null, html);
  if (result.status === "logged") console.log(`[email:log] ${kind} -> ${to}: ${subject}`);
  return result;
}

module.exports = { sendEmail, layout, esc };

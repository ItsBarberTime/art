// Sends ONE introductory email to leads that have an email address and haven't been contacted.
//   npm run outreach -- --dry-run          preview who would be emailed (sends nothing)
//   npm run outreach -- --limit 25         send to up to 25 leads, spaced out
// Built-in CAN-SPAM safeguards: identifies the sender as an advertiser, includes your postal address,
// a working unsubscribe link and one-click unsubscribe header, and skips anyone suppressed or already a customer.
const config = require("../src/config");
const store = require("../src/db");
const { sendEmail } = require("../src/email");
const { outreachNewEntity } = require("../src/messages");

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const limitArg = args.indexOf("--limit");
const limit = limitArg >= 0 ? Number(args[limitArg + 1]) : config.email.outreach.perRunLimit;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  if (!config.business.postalAddress) throw new Error("Set BUSINESS_POSTAL_ADDRESS first. Marketing email must include a valid postal address.");
  if (!dryRun && !config.email.outreach.host) throw new Error("Set OUTREACH_SMTP_HOST/USER/PASS/FROM (use a separate domain from your order emails).");

  const leads = await store.db.prepare(`
    SELECT * FROM leads
    WHERE email IS NOT NULL AND email != '' AND status = 'new' AND contact_count = 0
      AND lower(email) NOT IN (SELECT email FROM suppressions)
      AND lower(email) NOT IN (SELECT lower(contact_email) FROM orders)
    ORDER BY created_on DESC LIMIT ?`).all(limit);

  console.log(`${leads.length} lead(s) to contact${dryRun ? " (dry run)" : ""}.`);
  for (const [i, lead] of leads.entries()) {
    const contact = await store.upsertContact(lead.email.toLowerCase(), null, "lead");
    const msg = outreachNewEntity(lead, contact);
    if (dryRun) { console.log(`  would send to ${lead.email}: ${msg.subject}`); continue; }
    const unsubscribe = `${config.baseUrl}/unsubscribe/${contact.unsubscribe_token}`;
    const r = await sendEmail({
      to: lead.email, ...msg, kind: "outreach", stream: "outreach",
      headers: { "List-Unsubscribe": `<${unsubscribe}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
    });
    if (r.status === "sent") {
      await store.db.prepare("UPDATE leads SET status = 'contacted', contact_count = contact_count + 1, last_contacted_at = ? WHERE filing_number = ?")
        .run(store.now(), lead.filing_number);
    }
    console.log(`  [${i + 1}/${leads.length}] ${lead.email}: ${r.status}${r.error ? " " + r.error : ""}`);
    if (i < leads.length - 1) await sleep(config.email.outreach.secondsBetween * 1000);
  }
}

main().then(() => process.exit(0)).catch((e) => { console.error(e.message); process.exit(1); });

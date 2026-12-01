// Six-digit codes printed on mailed letters. A code opens the filing form pre-filled
// with that business's public record, the way the "Start Filing" page works.
const crypto = require("node:crypto");
const { db, now } = require("./db");

const TITLE_MAP = [
  [/managing member/i, "Managing Member"], [/manager/i, "Manager"], [/member/i, "Member"],
  [/director/i, "Director"], [/general partner/i, "General Partner"], [/partner/i, "Partner"],
  [/trustee/i, "Trustee"], [/president/i, "President"], [/secretary/i, "Secretary"], [/treasurer/i, "Treasurer"],
];
const NOT_GOVERNORS = /organizer|incorporator|registered|agent|filer/i;

function newCode() {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
}

// Gives every lead in `leads` a unique code (keeps codes that already exist). Returns the leads with codes.
async function assignCodes(leads) {
  const setCode = db.prepare("UPDATE leads SET access_code = ? WHERE filing_number = ? AND access_code IS NULL");
  const taken = db.prepare("SELECT 1 AS x FROM leads WHERE access_code = ?");
  for (const l of leads) {
    if (l.access_code) continue;
    let code;
    do { code = newCode(); } while (await taken.get(code));
    await setCode.run(code, l.filing_number);
    l.access_code = code;
  }
  return leads;
}

function titleFor(role, entityType) {
  for (const [re, t] of TITLE_MAP) if (re.test(role || "")) return t;
  return entityType === "corp" || entityType === "nonprofit" ? "Director" : entityType === "llc" ? "Member" : "Partner";
}

// Looks up a code and returns the pre-fill for the filing form, or null.
async function prefillForCode(code) {
  if (!/^\d{6}$/.test(String(code || ""))) return null;
  const lead = await db.prepare("SELECT * FROM leads WHERE access_code = ?").get(String(code));
  if (!lead || lead.status === "do_not_contact") return null;
  await db.prepare("UPDATE leads SET code_used_at = COALESCE(code_used_at, ?) WHERE filing_number = ?").run(now(), lead.filing_number);
  const people = JSON.parse(lead.governors || "[]").filter((p) => p.name && !NOT_GOVERNORS.test(p.role || ""));
  const inPa = !lead.state || String(lead.state).toUpperCase() === "PA";
  return {
    entityType: lead.entity_type || "llc",
    entityName: lead.business_name,
    entityNumber: lead.filing_number,
    jurisdiction: "Pennsylvania",
    registered: inPa ? {
      mode: "address", line1: lead.address_line1 || "", line2: lead.address_line2 || "",
      city: titleCase(lead.city || ""), zip: (lead.zip || "").slice(0, 5), county: titleCase(lead.county || ""),
    } : { mode: "address" },
    governors: people.slice(0, 6).map((p) => ({ name: titleCase(p.name), title: titleFor(p.role, lead.entity_type) })),
    leadCode: String(code),
    source: "mail",
  };
}

function titleCase(s) {
  return String(s).toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase()).replace(/\bLlc\b/g, "LLC");
}

module.exports = { assignCodes, prefillForCode, newCode };

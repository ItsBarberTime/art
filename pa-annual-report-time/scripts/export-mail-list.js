// Export leads to a CSV a printing/mailing service can merge into templates/mailer-letter.html.
// Every exported business gets its own 6-digit secure code (kept if it already has one).
//   npm run export:mail -- --since 2026-10-01 --out mailing.csv
//   npm run export:mail -- --since 2026-10-01 --type llc --limit 100
const fs = require("node:fs");
const config = require("../src/config");
const { db } = require("../src/db");
const { assignCodes } = require("../src/codes");
const { dueDate, formatDate } = require("../src/deadlines");

const args = process.argv.slice(2);
const get = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const since = get("since", "1900-01-01");
const out = get("out", "mailing.csv");
const type = get("type", "");
const limit = Number(get("limit", "1000000"));

async function main() {
  const rows = await db.prepare(`SELECT * FROM leads WHERE created_on >= ? AND status IN ('new','contacted') ${type ? "AND entity_type = ?" : ""} ORDER BY zip LIMIT ?`)
    .all(...[since, type].filter(Boolean), limit);
  await assignCodes(rows);

  const now = new Date();
  const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const site = config.baseUrl.replace(/^https?:\/\//, "");
  const cols = ["access_code", "filing_number", "business_name", "attention", "address_line1", "address_line2", "city", "state", "zip", "due_date", "start_url", "site"];
  const lines = [cols.join(",")];
  for (const r of rows) {
    const t = r.entity_type || "llc";
    const thisYear = dueDate(t, now.getUTCFullYear());
    const due = now <= thisYear ? thisYear : dueDate(t, now.getUTCFullYear() + 1);
    const people = JSON.parse(r.governors || "[]").filter((p) => !/organizer|incorporator/i.test(p.role || ""));
    lines.push([r.access_code, r.filing_number, r.business_name, people[0]?.name || "", r.address_line1, r.address_line2, r.city, r.state, r.zip,
      formatDate(due), `${config.baseUrl}/start-filing?code=${r.access_code}`, `${site}/start-filing`].map(q).join(","));
  }
  fs.writeFileSync(out, lines.join("\n"));
  console.log(`Wrote ${rows.length} addresses with secure codes to ${out}`);
}

main().then(() => process.exit(0)).catch((e) => { console.error(e.message); process.exit(1); });

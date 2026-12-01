// Lead sources:
//  1. Pennsylvania's free open dataset on data.pa.gov (every registered entity: name, filing number,
//     type, creation date, address, governor names). No emails. Use it for mailers, or match emails from a vendor.
//  2. Any CSV you buy or export elsewhere (may include emails).
const config = require("./config");
const { db, now } = require("./db");
const { typeFromStateLabel } = require("./deadlines");

const STATE_LABELS = {
  llc: ["Domestic Limited Liability Company", "Foreign Limited Liability Company"],
  corp: ["Domestic Business Corporation", "Foreign Business Corporation"],
  nonprofit: ["Domestic Nonprofit Corporation", "Foreign Nonprofit Corporation"],
  lp: ["Domestic Limited Partnership (LP/LLLP)", "Foreign Limited Partnership"],
};

const UPSERT_LEAD = `
  INSERT INTO leads (filing_number, business_name, entity_type, state_type_label, created_on, address_line1, address_line2,
                     city, state, zip, county, governors, email, source, imported_at)
  VALUES (@filing_number, @business_name, @entity_type, @state_type_label, @created_on, @address_line1, @address_line2,
          @city, @state, @zip, @county, @governors, @email, @source, @imported_at)
  ON CONFLICT(filing_number) DO UPDATE SET
    business_name = excluded.business_name,
    address_line1 = excluded.address_line1, address_line2 = excluded.address_line2,
    city = excluded.city, state = excluded.state, zip = excluded.zip, county = excluded.county,
    governors = excluded.governors,
    email = COALESCE(excluded.email, leads.email)
`;

// Groups the dataset's one-row-per-person format into one lead per filing number.
function groupRows(rows) {
  const byNumber = new Map();
  for (const r of rows) {
    const num = String(r.filing_number || "").trim();
    if (!num) continue;
    let lead = byNumber.get(num);
    if (!lead) {
      lead = {
        filing_number: num,
        business_name: (r.business_name || "").trim(),
        entity_type: typeFromStateLabel(r.typeofbusinessregistration),
        state_type_label: r.typeofbusinessregistration || null,
        created_on: r.creationdate ? String(r.creationdate).slice(0, 10) : null,
        address_line1: r.address_line1 || null,
        address_line2: r.address_line2 || null,
        city: r.city || null,
        state: r.state || null,
        zip: r.zip || null,
        county: r.shortcountyname || null,
        people: [],
      };
      byNumber.set(num, lead);
    }
    const person = [r.first_name, r.middle_name, r.last_name].filter(Boolean).join(" ").trim();
    if (person && !lead.people.some((p) => p.name === person)) lead.people.push({ name: person, role: r.party_type || "" });
  }
  return [...byNumber.values()];
}

async function saveLeads(leads, source) {
  let count = 0;
  const BATCH = 500; // commit in chunks so a big import doesn't hold one huge transaction
  for (let i = 0; i < leads.length; i += BATCH) {
    await db.transaction(async (tx) => {
      const upsertLead = tx.prepare(UPSERT_LEAD);
      for (const l of leads.slice(i, i + BATCH)) {
        if (!l.business_name) continue;
        await upsertLead.run({
          filing_number: l.filing_number, business_name: l.business_name, entity_type: l.entity_type,
          state_type_label: l.state_type_label, created_on: l.created_on, address_line1: l.address_line1,
          address_line2: l.address_line2, city: l.city, state: l.state, zip: l.zip, county: l.county,
          governors: JSON.stringify(l.people || []), email: l.email ? String(l.email).toLowerCase() : null,
          source, imported_at: now(),
        });
        count++;
      }
    });
  }
  return count;
}

// Pulls entities from data.pa.gov registered on/after `since` (YYYY-MM-DD).
async function importFromPaOpenData({ since, types = ["llc"], county = "", pageSize = 20000, maxRows = 500000, fetchImpl = fetch } = {}) {
  const labels = types.flatMap((t) => STATE_LABELS[t] || []);
  if (!labels.length) throw new Error(`Unknown types: ${types.join(",")}`);
  const where = [
    `typeofbusinessregistration in (${labels.map((l) => `'${l.replace(/'/g, "''")}'`).join(",")})`,
    since ? `creationdate >= '${since}T00:00:00'` : null,
    county ? `upper(shortcountyname) = '${county.toUpperCase().replace(/'/g, "''")}'` : null,
  ].filter(Boolean).join(" AND ");

  const fields = "filing_number,business_name,typeofbusinessregistration,creationdate,address_line1,address_line2,city,state,zip,shortcountyname,first_name,middle_name,last_name,party_type";
  let offset = 0;
  const rows = [];
  while (offset < maxRows) {
    const query = { $select: fields, $where: where, $order: "creationdate DESC, filing_number", $limit: pageSize, $offset: offset };
    const url = config.paOpenData.datasetUrl + "?" + Object.entries(query).map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join("&");
    const headers = config.paOpenData.appToken ? { "X-App-Token": config.paOpenData.appToken } : {};
    const res = await fetchImpl(url, { headers });
    if (!res.ok) throw new Error(`data.pa.gov returned ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const page = await res.json();
    rows.push(...page);
    if (page.length < pageSize) break;
    offset += pageSize;
  }
  const leads = groupRows(rows);
  const saved = await saveLeads(leads, "pa_open_data");
  return { rows: rows.length, leads: saved };
}

// Minimal CSV parser (handles quotes, commas and newlines inside quotes).
function parseCsv(text) {
  const out = [];
  let row = [], field = "", inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') inQuotes = false;
      else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); out.push(row); row = []; field = "";
    } else field += c;
  }
  if (field || row.length) { row.push(field); out.push(row); }
  const [header, ...body] = out.filter((r) => r.some((f) => f.trim()));
  if (!header) return [];
  const keys = header.map((h) => h.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, ""));
  return body.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? "").trim()])));
}

// Accepts common column names from vendors and from data.pa.gov CSV exports.
async function importCsv(text, source = "csv") {
  const pick = (r, ...names) => names.map((n) => r[n]).find((v) => v) || null;
  const rows = parseCsv(text).map((r) => ({
    filing_number: pick(r, "filing_number", "entity_number", "file_number", "id"),
    business_name: pick(r, "business_name", "entity_name", "company_name", "name", "company"),
    typeofbusinessregistration: pick(r, "typeofbusinessregistration", "type_of_business_registration", "entity_type", "type"),
    creationdate: pick(r, "creationdate", "creation_date", "formation_date", "filing_date", "date_formed"),
    address_line1: pick(r, "address_line1", "address_line_1", "address", "street"),
    address_line2: pick(r, "address_line2", "address_line_2"),
    city: pick(r, "city"), state: pick(r, "state"), zip: pick(r, "zip", "zip_code", "postal_code"),
    shortcountyname: pick(r, "shortcountyname", "county_name", "county"),
    first_name: pick(r, "first_name"), last_name: pick(r, "last_name"), party_type: pick(r, "party_type", "title", "role"),
    email: pick(r, "email", "email_address", "contact_email"),
  }));
  const grouped = groupRows(rows);
  // carry emails across grouping
  const emailByNumber = new Map(rows.filter((r) => r.email).map((r) => [String(r.filing_number), r.email]));
  for (const l of grouped) {
    l.email = emailByNumber.get(l.filing_number) || null;
    if (!l.entity_type) l.entity_type = typeFromStateLabel(l.state_type_label) || (String(l.state_type_label || "").toLowerCase() === "llc" ? "llc" : null);
  }
  return saveLeads(grouped, source);
}

module.exports = { importFromPaOpenData, importCsv, parseCsv, groupRows, STATE_LABELS };

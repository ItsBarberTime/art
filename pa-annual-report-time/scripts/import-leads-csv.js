// Import a lead list CSV (from a data vendor or a data.pa.gov export).
//   npm run import:csv -- path/to/file.csv
// Recognized columns: filing_number/entity_number, business_name/entity_name, entity_type, creation_date/formation_date,
// address_line1, address_line2, city, state, zip, county, first_name, last_name, email
const fs = require("node:fs");
const { importCsv } = require("../src/leads");

const file = process.argv[2];
if (!file || !fs.existsSync(file)) { console.error("Usage: npm run import:csv -- path/to/file.csv"); process.exit(1); }
importCsv(fs.readFileSync(file, "utf8"), `csv:${require("node:path").basename(file)}`)
  .then((n) => { console.log(`Imported ${n} leads from ${file}`); process.exit(0); })
  .catch((e) => { console.error("Import failed:", e.message); process.exit(1); });

// Pull newly registered entities from Pennsylvania's free open dataset (data.pa.gov).
//   npm run import:pa -- --since 2026-10-01               new LLCs since a date
//   npm run import:pa -- --since 2026-01-01 --types llc,corp,lp
//   npm run import:pa -- --county Philadelphia --since 2020-01-01   (existing LLCs that are due every year)
const { importFromPaOpenData } = require("../src/leads");

const args = process.argv.slice(2);
const get = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const since = get("since", new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10));
const types = get("types", "llc").split(",").map((s) => s.trim());
const county = get("county", "");
const maxRows = Number(get("max", "500000"));

console.log(`Importing ${types.join(", ")} registered since ${since}${county ? " in " + county + " County" : ""}...`);
importFromPaOpenData({ since, types, county, maxRows })
  .then((r) => { console.log(`Done: ${r.rows} records from the state dataset -> ${r.leads} leads saved.`); process.exit(0); })
  .catch((e) => { console.error("Import failed:", e.message); process.exit(1); });

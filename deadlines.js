// Pennsylvania annual report due dates by entity type (15 Pa.C.S., Act 122 of 2022).
// Filing window opens January 1 each year.

const ENTITY_TYPES = {
  llc:       { label: "LLC (domestic or foreign)",          dueMonth: 9,  dueDay: 30, forProfit: true },
  corp:      { label: "Corporation (for-profit)",          dueMonth: 6,  dueDay: 30, forProfit: true },
  nonprofit: { label: "Nonprofit corporation",              dueMonth: 6,  dueDay: 30, forProfit: false },
  lp:        { label: "Limited partnership (LP/LLLP)",     dueMonth: 12, dueDay: 31, forProfit: true },
  llp:       { label: "Limited liability partnership (LLP)", dueMonth: 12, dueDay: 31, forProfit: true },
  trust:     { label: "Business trust",                    dueMonth: 12, dueDay: 31, forProfit: true },
  pa:        { label: "Professional association",          dueMonth: 12, dueDay: 31, forProfit: true },
};

// Maps the state's "typeofbusinessregistration" values to our types.
function typeFromStateLabel(label = "") {
  const l = label.toLowerCase();
  if (l.includes("limited liability company")) return "llc";
  if (l.includes("nonprofit")) return "nonprofit";
  if (l.includes("business corporation")) return "corp";
  if (l.includes("limited liability general partnership") || l.includes("general partnership")) return "llp";
  if (l.includes("limited partnership")) return "lp";
  if (l.includes("business trust")) return "trust";
  if (l.includes("professional association")) return "pa";
  return null;
}

function dueDate(type, year) {
  const t = ENTITY_TYPES[type];
  if (!t) return null;
  return new Date(Date.UTC(year, t.dueMonth - 1, t.dueDay));
}

// The report year the customer most likely needs right now.
// If this year's deadline has passed, the report is late but still fileable for this year.
function currentReportYear(type, now = new Date()) {
  return now.getUTCFullYear();
}

function nextDueDate(type, now = new Date()) {
  const year = now.getUTCFullYear();
  const thisYear = dueDate(type, year);
  if (!thisYear) return null;
  return now <= thisYear ? thisYear : dueDate(type, year + 1);
}

function formatDate(d) {
  if (!d) return "";
  return d.toLocaleDateString("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" });
}

function stateFeeCents(type, pricing) {
  const t = ENTITY_TYPES[type];
  if (!t) return pricing.stateFeeForProfit;
  return t.forProfit ? pricing.stateFeeForProfit : pricing.stateFeeNonprofit;
}

module.exports = { ENTITY_TYPES, typeFromStateLabel, dueDate, nextDueDate, currentReportYear, formatDate, stateFeeCents };

// Shared page shell: top banner, header, footer. Page bodies live in /views and are wrapped here.
const fs = require("node:fs");
const path = require("node:path");
const config = require("./config");
const { esc } = require("./email");

const VIEWS = path.join(__dirname, "..", "views");
const money = (c) => "$" + (c / 100).toFixed(2).replace(/\.00$/, "");

const LOGO_ICON = `<span class="logo-mark" aria-hidden="true"><svg viewBox="0 0 98 57"><path d="M2 10L10 3H11V7H84L86 9L89 12L92 15L91 18L92 21L90 24L92 27L94 30L92 33L90 36L89 39L92 42L94 45L91 48L88 51L86 54H2Z" fill="#FFFFFF" stroke="#13294B" stroke-width="4" stroke-linejoin="round"/></svg><b>PA</b></span>`;
const LOGO = `<span class="logo" role="img" aria-label="PA Annual Report Time">${LOGO_ICON}<span class="logo-word">Annual Report <b>Time</b></span></span>`;
const ARROW = `<svg class="i-arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const INFO = `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 11v5M12 8h.01" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`;

function vars() {
  const b = config.business;
  const phone = b.supportPhone;
  const digits = phone.replace(/[^0-9+]/g, "");
  return {
    businessName: esc(b.name),
    supportEmail: esc(b.supportEmail),
    supportPhone: esc(phone),
    phoneItem: phone ? `<li><a href="tel:${esc(digits)}">${esc(phone)}</a></li>` : "",
    phoneLine: phone ? ` or call <a href="tel:${esc(digits)}">${esc(phone)}</a>` : "",
    postalAddress: esc(b.postalAddress || "[YOUR BUSINESS POSTAL ADDRESS]"),
    price: money(config.pricing.serviceFee),
    subPrice: money(config.pricing.subscriptionYearly),
    year: String(new Date().getFullYear()),
    arrow: ARROW,
    logo: LOGO,
    logoIcon: LOGO_ICON,
  };
}

function fill(html, v) {
  return html.replace(/\{\{(\w+)\}\}/g, (m, k) => (k in v ? v[k] : m));
}

function page({ title, description = "", body, bodyClass = "", cta = false, scripts = [], noindex = false }) {
  const v = vars();
  const ctaBand = cta ? `
<section class="cta-band">
  <div class="wrap">
    <h2>Ready to File? It Takes About 5 Minutes.</h2>
    <p>Keep your Pennsylvania business in good standing with the state.</p>
    <a href="/start-filing" class="btn btn-primary btn-lg">Start Filing Now ${ARROW}</a>
  </div>
</section>` : "";
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(title)}</title>
${description ? `<meta name="description" content="${esc(description)}">` : ""}
${noindex ? `<meta name="robots" content="noindex">` : ""}
<meta name="theme-color" content="#13294B">
<link rel="icon" type="image/svg+xml" href="/icon.svg">
<link rel="preload" href="/fonts/space-grotesk-latin-700-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/fonts/dm-sans-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/styles.css">
<script>document.documentElement.classList.add("js")</script>
</head>
<body class="${esc(bodyClass)}">

<div class="topbar"><div class="wrap">${INFO}<span>{{businessName}} is a private filing service for Pennsylvania businesses, not a government agency.</span></div></div>

<header class="site-header">
  <div class="wrap">
    <a href="/" class="brand" aria-label="{{businessName}} home">${LOGO}</a>
    <nav class="main-nav" aria-label="Main">
      <a href="/#process">Process</a>
      <a href="/#services">Services</a>
      <a href="/#why-us">Why Us</a>
      <a href="/#faq">FAQ</a>
    </nav>
    <a href="/start-filing" class="btn btn-primary btn-sm">Start Filing ${ARROW}</a>
  </div>
</header>

<main>
__PAGE_BODY__
</main>
${ctaBand}
<footer class="site-footer">
  <div class="wrap">
    <div class="footer-grid">
      <div class="f-about">
        <div class="f-brand">{{businessName}}</div>
        <p>Pennsylvania annual report filing for LLCs, corporations, nonprofits and partnerships. We prepare and submit your report so you can get back to business.</p>
      </div>
      <div>
        <h4>Services</h4>
        <ul>
          <li><a href="/#services">Pennsylvania Annual Report Filing</a></li>
          <li><a href="/#services">Compliance Monitoring</a></li>
          <li><a href="/#services">Business Updates</a></li>
          <li><a href="/#process">Our Process</a></li>
        </ul>
      </div>
      <div>
        <h4>Company</h4>
        <ul>
          <li><a href="/#faq">FAQ</a></li>
          <li><a href="/terms">Terms of Service</a></li>
          <li><a href="/privacy">Privacy Policy</a></li>
          <li><a href="/refund-policy">Refund Policy</a></li>
          <li><a href="/cancellation-policy">Cancellation Policy</a></li>
          <li><a href="/contact">Contact Us</a></li>
          {{phoneItem}}
        </ul>
      </div>
    </div>
    <div class="footer-bottom">
      <span>© {{year}} {{businessName}}. All rights reserved.</span>
      <span>{{businessName}} is a private company, not a government agency or a law firm, and does not provide legal advice. We provide document preparation and filing services.</span>
    </div>
  </div>
</footer>
<script src="/site.js" defer></script>
${scripts.map((s) => `<script src="${esc(s)}" defer></script>`).join("\n")}
</body>
</html>`;
  // Fill the shell's own placeholders first, then drop the body in untouched,
  // so text a customer typed (an entity name, say) is never treated as a placeholder.
  return fill(html, v).replace("__PAGE_BODY__", () => body);
}

// Renders views/<name>.html inside the shell.
function view(name, opts = {}) {
  const raw = fs.readFileSync(path.join(VIEWS, `${name}.html`), "utf8");
  return page({ ...opts, body: fill(raw, { ...vars(), ...(opts.vars || {}) }) });
}

module.exports = { page, view, vars, LOGO, LOGO_ICON, ARROW };

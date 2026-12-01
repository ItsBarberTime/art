// Loads settings from environment variables (and a local .env file if present).
const fs = require("node:fs");
const path = require("node:path");

const envFile = path.join(__dirname, "..", ".env");
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m || line.trim().startsWith("#")) continue;
    let value = m[2];
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    } else {
      value = value.replace(/(^|\s+)#.*$/, "").trim(); // allow "KEY=value   # comment" and "KEY=   # comment"
    }
    if (process.env[m[1]] === undefined) process.env[m[1]] = value;
  }
}

const env = (key, fallback = "") => (process.env[key] ?? fallback).toString().trim();
const cents = (key, fallback) => Math.round(Number(env(key, String(fallback))) * 100);

const config = {
  port: Number(env("PORT", "3000")),
  baseUrl: env("BASE_URL", "http://localhost:3000").replace(/\/$/, ""),
  // Supabase / Postgres connection string. Leave blank to use the local SQLite file below.
  databaseUrl: env("DATABASE_URL"),
  dbPath: env("DB_PATH", path.join(__dirname, "..", "data", "art.db")),

  business: {
    name: env("BUSINESS_NAME", "Annual Report Time"),
    shortName: env("BUSINESS_SHORT_NAME", "ART"),
    supportEmail: env("SUPPORT_EMAIL", "support@annualreporttime.com"),
    supportPhone: env("SUPPORT_PHONE", ""),
    // Where new-order alerts go (your own inbox).
    ownerAlertEmail: env("OWNER_ALERT_EMAIL", ""),
    // Required by CAN-SPAM in every marketing email: a real postal address (PO box or private mailbox is fine).
    postalAddress: env("BUSINESS_POSTAL_ADDRESS", ""),
  },

  pricing: {
    serviceFee: cents("PRICE_SERVICE_FEE", 79),
    subscriptionYearly: cents("PRICE_SUBSCRIPTION_YEARLY", 149),
    stateFeeForProfit: cents("STATE_FEE_FOR_PROFIT", 7),
    stateFeeNonprofit: cents("STATE_FEE_NONPROFIT", 0),
  },

  stripe: {
    secretKey: env("STRIPE_SECRET_KEY"),
    webhookSecret: env("STRIPE_WEBHOOK_SECRET"),
  },

  email: {
    // "resend", "smtp", or "log" (log = don't send, just record in the admin outbox; good for testing)
    provider: env("EMAIL_PROVIDER", "log"),
    from: env("EMAIL_FROM", "Annual Report Time <filings@annualreporttime.com>"),
    replyTo: env("EMAIL_REPLY_TO", ""),
    resendApiKey: env("RESEND_API_KEY"),
    smtp: {
      host: env("SMTP_HOST"),
      port: Number(env("SMTP_PORT", "587")),
      user: env("SMTP_USER"),
      pass: env("SMTP_PASS"),
    },
    // Cold outreach must go through a SEPARATE mailbox/domain so complaints can't hurt order emails.
    outreach: {
      from: env("OUTREACH_FROM"),
      host: env("OUTREACH_SMTP_HOST"),
      port: Number(env("OUTREACH_SMTP_PORT", "587")),
      user: env("OUTREACH_SMTP_USER"),
      pass: env("OUTREACH_SMTP_PASS"),
      perRunLimit: Number(env("OUTREACH_PER_RUN_LIMIT", "40")),
      secondsBetween: Number(env("OUTREACH_SECONDS_BETWEEN", "45")),
    },
  },

  admin: {
    user: env("ADMIN_USER", "admin"),
    password: env("ADMIN_PASSWORD"),
  },

  // Numbers shown on the home page (hero strip and "why" section). Leave blank to hide them.
  stats: {
    businessesServed: env("STAT_BUSINESSES_SERVED"), // e.g. 10,000+
    successRate: env("STAT_SUCCESS_RATE"),           // e.g. 99.8%
  },

  scheduler: {
    enabled: env("SCHEDULER_ENABLED", "true") === "true",
    autoImportNewLlcs: env("AUTO_IMPORT_NEW_LLCS", "false") === "true",
  },

  paOpenData: {
    // Pennsylvania Department of State open dataset on data.pa.gov ("Registered Businesses in PA Current by County")
    datasetUrl: env("PA_OPEN_DATA_URL", "https://data.pa.gov/resource/xvd7-5r2c.json"),
    appToken: env("PA_OPEN_DATA_APP_TOKEN"),
  },
};

config.devMode = !config.stripe.secretKey;

module.exports = config;

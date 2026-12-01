# ART | Annual Report Time

Pennsylvania annual report filing service: public website, 5-section intake form, Stripe checkout,
order and reminder emails, a back office for filing, and lead tools for newly registered entities.

## What's in here

| Path | What it does |
|---|---|
| `server.js` | Web server: pages, filing API, secure codes, contact form, order pages, Stripe webhook, unsubscribe |
| `views/` | Page bodies: home, start-filing (secure code), file (filing form), contact, terms, privacy, refund, cancellation |
| `src/layout.js` | Shared top banner, header and footer for every page |
| `src/codes.js` | 6-digit secure codes printed on letters; a code opens the filing form pre-filled |
| `src/orders.js` | Intake validation, pricing, Stripe Checkout, paid/filed/needs-info |
| `src/admin.js` | `/admin` back office: filing queue, filing worksheet, messages, leads, reviews, email log |
| `src/scheduler.js` | Daily jobs: deadline reminders, subscriber renewals, optional lead import |
| `src/messages.js` | Every email's wording, in one file |
| `src/leads.js` | Import from Pennsylvania's open data and from CSV files |
| `public/` | Styles, scripts, icon and self-hosted fonts |
| `scripts/` | Command-line tools (import, export, outreach, scheduler, tests) |
| `templates/mailer-letter.html` | Printable letter with each business's secure code |

## Run it on your Windows PC

1. Install **Node.js 22 LTS or newer** from nodejs.org.
2. Unzip this folder, open **Command Prompt** in it, then run:
   ```
   npm install
   copy .env.example .env
   ```
3. Open `.env` in Notepad and set `ADMIN_PASSWORD` (and `OWNER_ALERT_EMAIL` to get an email for every paid order).
4. Start it:
   ```
   npm start
   ```
5. Open http://localhost:3000 for the site and http://localhost:3000/admin for the back office.

With no Stripe key, the site runs in **test mode**: checkout is simulated and emails are only logged
(view them under Admin → Emails). Run `npm test` any time to check the whole system (22 checks).

## Commands

```
npm start                                     run the site
npm test                                      end-to-end check
npm run import:pa -- --since 2026-10-01       pull new PA LLC registrations from data.pa.gov
npm run import:pa -- --since 2026-01-01 --types llc,corp,lp
npm run import:pa -- --county Allegheny --since 2015-01-01    existing LLCs in one county
npm run import:csv -- leads.csv               import a purchased list (may include emails)
npm run export:mail -- --since 2026-10-01 --out mailing.csv   addresses + secure codes for a mail house
npm run outreach -- --dry-run                 preview the introductory email list
npm run outreach -- --limit 25                send introductory emails (separate mailbox)
npm run scheduler                             run reminders and renewals now
```

## Deploy for free: Render + Supabase

GitHub Pages can't run this app (it has a server, payments and a database), so it runs on Render
and keeps its data in a Supabase Postgres database. Both have free plans.

### 1. Supabase (the database)
1. Sign up at supabase.com, click **New project**, pick a region near Pennsylvania (US East) and set a
   database password. Save that password.
2. When the project is ready, click **Connect** at the top. Under **Session pooler**, copy the
   connection string. It looks like
   `postgresql://postgres.abcdefgh:[YOUR-PASSWORD]@aws-0-us-east-1.pooler.supabase.com:5432/postgres`.
   Replace `[YOUR-PASSWORD]` with your database password. Use the Session pooler one, not "Direct
   connection": Render's free servers can't reach the direct address.
3. That string is your `DATABASE_URL`. The app creates all of its tables on first start.

### 2. Render (the server)
1. At render.com, sign in with GitHub. **New → Web Service**, choose this repo.
2. Runtime **Node**, build command `npm install`, start command `npm start`, instance type **Free**.
3. Environment variables: copy everything from `.env.example`, and set at least
   `DATABASE_URL` (from Supabase), `BASE_URL` (your site address), `ADMIN_PASSWORD`, `NODE_VERSION=22`.
4. Deploy. Open `https://your-site.onrender.com/healthz`; it should say `{"ok":true}`.
5. To use annualreporttime.com: Render → Settings → Custom Domains, then add the DNS records it shows
   at your domain registrar, and change `BASE_URL` to `https://annualreporttime.com`.

### 3. Keep it awake
Render's free plan puts the site to sleep after 15 minutes with no visitors (the next visitor waits
about a minute). `.github/workflows/keep-awake.yml` pings the site every 10 minutes so it stays up,
which also keeps the Supabase project from pausing. Turn it on once:
GitHub repo → **Settings → Secrets and variables → Actions → Variables → New repository variable**,
name `SITE_URL`, value your site address. Check the **Actions** tab to see it running.

GitHub's scheduled runs can be a few minutes late, and GitHub switches them off in a repo with no
commits for 60 days (it emails you first; one click turns it back on). For a second safety net, add a
free monitor at uptimerobot.com pointing at `https://annualreporttime.com/healthz` every 5 minutes.

Free plans have limits: Render gives 750 free hours a month (enough for one site running all month),
and Supabase's free database holds 500 MB, which is plenty for many thousands of orders and leads.

### Running on your own computer
Leave `DATABASE_URL` blank and the app uses a local file (`DB_PATH`, default `./data/art.db`).
Put your Supabase string in `DATABASE_URL` to work against the live database instead.

### Stripe
1. Dashboard → Developers → API keys: copy the secret key into `STRIPE_SECRET_KEY`.
2. Developers → Webhooks → Add endpoint: `https://annualreporttime.com/webhooks/stripe`, events
   `checkout.session.completed`, `checkout.session.async_payment_succeeded`,
   `customer.subscription.updated`, `customer.subscription.deleted`, `charge.refunded`.
   Copy its signing secret into `STRIPE_WEBHOOK_SECRET`.
3. Test with `sk_test_` keys and card `4242 4242 4242 4242`, then switch to live keys.

### Email
Create a Resend account, verify `annualreporttime.com` (it gives you DNS records), set
`EMAIL_PROVIDER=resend` and `RESEND_API_KEY`. Use a **different** domain and mailbox for cold
outreach (`OUTREACH_SMTP_*`); transactional email providers don't allow purchased or scraped lists.

### Back up the database
Don't count on the free plan for backups. Export your data regularly: Admin →
Orders → Export CSV, and Admin → Leads → export. Supabase's Pro plan adds daily backups when the
business can justify it.

Check **Admin → Setup check** after deploying; it lists anything still missing.

## How a letter turns into a filing

1. `npm run import:pa -- --since 2026-10-01` pulls new registrations.
2. `npm run export:mail -- --since 2026-10-01 --out mailing.csv` gives each business a 6-digit code.
3. The mail house merges `mailing.csv` into `templates/mailer-letter.html` and mails it.
4. The owner goes to annualreporttime.com/start-filing and types the code. The filing form opens with
   their business name, entity number, registered office and members already filled in.
5. When they pay, that lead is marked converted so it isn't mailed again.

People without a letter click "Don't have a code?" on the same page, see their due date, and start with their business name.

## Reviews and the numbers on the home page

The reviews section and the "filings completed" numbers stay hidden until they're real: add customer
reviews in Admin → Reviews (only reviews customers actually gave you), and the filing count appears
by itself once 50 orders are marked filed.

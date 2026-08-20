# Annual Report Time

Pennsylvania LLC Annual Report filing service — marketing site.

## What's here
- `index.html` — the site (hero, pricing, requirements, process, comparison table, FAQ)
- `styles.css` — all styling
- `logo.svg` — the seal logo (navy/gold, PA keystone shape). Used as favicon and in header/footer.
- `CNAME` — set to `annualreporttime.com` for GitHub Pages custom domain

## Deploy on GitHub Pages
1. Create a new GitHub repo (e.g. `annual-report-time`) and push these files to the `main` branch.
2. In the repo: **Settings → Pages → Source** → select `main` branch, `/ (root)` folder → Save.
3. GitHub will publish at `https://<your-username>.github.io/<repo-name>/`.

## Point your domain (annualreporttime.com) at it
1. Keep the `CNAME` file (already set to `annualreporttime.com`) — GitHub Pages reads this automatically.
2. At your domain registrar/DNS provider, add:
   - Four **A records** for the apex domain (`annualreporttime.com`) pointing to GitHub's IPs:
     - 185.199.108.153
     - 185.199.109.153
     - 185.199.110.153
     - 185.199.111.153
   - A **CNAME record** for `www` pointing to `<your-username>.github.io`
3. Back in **Settings → Pages**, enter `annualreporttime.com` as the custom domain and wait for DNS to verify (can take up to a few hours). Check **Enforce HTTPS** once it's available.

## Notes / next steps
- Every "File My Annual Report" button currently links to `#pricing` — wire these to your actual checkout/questionnaire flow (Stripe Checkout is a common next step for the $29 + $7 charge).
- The disclosure that this isn't affiliated with the PA Department of State is intentional — filing services in this space (e.g. filingservices.com) all carry this language, and it protects you from misrepresentation claims. Keep it visible.
- `mailto:support@annualreporttime.com` in the footer is a placeholder — swap for your real support address.
- Fonts (Source Serif 4, Inter, IBM Plex Mono) load from Google Fonts via the `<link>` tags in `index.html` — no local font files needed, but the site does need outbound access to fonts.googleapis.com.

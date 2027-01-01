# Crew Closers: Wave 1 offer pages

One small website with a page for each Wave 1 service, sold to the same contractors as RoofReply:

| Page | File |
|---|---|
| All services (start here) | `index.html` |
| Revive: book jobs from old customer lists | `revive.html` |
| ReviewRise: Google reviews, done for you | `reviewrise.html` |
| CertChase: subcontractor insurance certificates | `certchase.html` |
| Privacy (includes the text-message wording carriers require) | `privacy.html` |
| Terms (guarantee conditions, "documents only" wording for CertChase) | `terms.html` |

The full sales playbook (scripts, emails, outreach plan, checklists, scoreboard) is in **`LAUNCH_KIT.md`**. It isn't served on the website.

## Before going live (15 min)
1. Open `config.js` and fill in: email, phone, mailing address, booking link and the Stripe Payment Links.
   Anything left empty falls back to the booking link, or to the email.
2. Create the Stripe Payment Links:
   - **ReviewRise:** $297/month + $297 one-time setup
   - **ReviewRise for RoofReply clients:** $197/month
   - **CertChase:** $349/month + $299 one-time setup
   - **Revive:** $1,500 one-time
   On each product, add metadata `project` = `reviewrise` / `certchase` / `revive`, so the money shows
   under the right project in T43 Money.
3. Have a lawyer read `privacy.html` and `terms.html` (questions are in LAUNCH_KIT.md, section 9).

## Deploy as its own site (5 min)
Netlify → **Add new site → Import an existing project → GitHub → bullruniq**
- **Branch:** `wave1-offers` (or `main` after merging)
- **Base directory:** `stack`
- Build command: leave empty. Publish directory: Netlify fills it in from `netlify.toml`.

Then add `crewclosers.com` under **Domain management** (Netlify shows the DNS records to add in Namecheap). Pages also work without `.html`: `/revive`, `/reviewrise`, `/certchase`.

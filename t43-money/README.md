# T43 Money: its own private site (about 30 min)

A private dashboard showing revenue, costs and profit for every T43 Global project,
pulled from Stripe. It's a separate Netlify site from BullrunIQ, with its own login.
Only emails you list can log in, and it can only *read* Stripe.

Everything for this site lives in this `t43-money/` folder.

## 1. Tag your Stripe products (10 min)
Stripe Dashboard → **Product catalog** → open each product → **Metadata** → add:

| Key | Value |
|---|---|
| `project` | one of the project ids below |

Project ids: `roofreply`, `revive`, `reviewrise`, `certchase`, `invoicechase`, `callgrade`,
`clipdesk`, `retain`, `books-rescue`, `grantdesk`, `trading-bot`. To add or rename a project, edit
`netlify/functions/_projects.js`.

Payments for untagged products still count in the totals; they show as **Unassigned & refunds**
so you can spot what still needs a tag.

## 2. Create a restricted read-only Stripe key (5 min)
Stripe Dashboard → **Developers → API keys → Create restricted key**. Set **Read** on:
Charges, Checkout Sessions, Invoices, Products, Prices, Subscriptions. Leave everything else at **None**.
Do it in **Test mode** first (key starts `rk_test_`), then make a live one (`rk_live_`).

The dashboard refuses full secret keys (`sk_...`) on purpose.

## 3. Create the site in Netlify (5 min)
1. Netlify → **Add new site → Import an existing project → GitHub** → pick `bullruniq`.
2. **Branch to deploy:** `main` (or `t43-money` to try it before merging).
3. **Base directory:** `t43-money`. Leave the build command empty. Publish directory: `t43-money`
   (Netlify fills this in from `netlify.toml`).
4. Deploy. You'll get an address like `t43-money.netlify.app`. Rename it under
   **Site configuration → Change site name**, or add a custom domain like `money.t43global.com`.

## 4. Add 5 env vars on the NEW site (5 min)
Site configuration → **Environment variables**:

```
T43_ADMIN_EMAILS  = you@example.com, partner@example.com
STRIPE_READ_KEY   = rk_test_…            (later: rk_live_…)
AUTH_SECRET       = a long random string (NEW one, don't reuse BullrunIQ's)
RESEND_API_KEY    = your Resend key (same one BullrunIQ uses is fine)
MAIL_FROM         = T43 Money <brief@bullruniq.com>   (optional; any address on a domain verified in Resend)
```

To make a random `AUTH_SECRET`: run `openssl rand -hex 32` in a terminal, or use any password
generator set to 40+ characters. Then **Deploys → Trigger deploy** so the vars take effect.

Because this site has its own `AUTH_SECRET`, a BullrunIQ login can't open it. Login codes are
only emailed to addresses on `T43_ADMIN_EMAILS`.

## 5. Use it
Open the site, log in with an admin email, then:
- **Monthly costs:** enter each project's costs once. They repeat monthly until you enter new
  ones from a later month.
- **Yearly target:** defaults to $500,000.
- **Refresh from Stripe:** numbers are cached for 10 minutes; this button fetches fresh ones.

## How the numbers work
- **Revenue:** paid invoices (subscriptions) plus completed one-time Checkout / Payment Link
  payments, matched to projects by product tag. A discounted invoice is split across its
  products in proportion.
- **Total revenue:** every successful charge, net of refunds. Anything not matched to a project
  is the "Unassigned & refunds" row, so totals never silently drop money.
- **MRR:** active and past-due subscriptions, converted to a monthly amount (yearly ÷ 12, etc.).
  Discounts on subscriptions aren't subtracted.
- **Status:** *Losing money* = costs above revenue over the last 3 months; *Growing* = last full
  month up 5%+ on the month before; *No activity* = no revenue or costs in 3 months.
- **Stop or fix:** projects with costs but no revenue in the last 3 months.
- Reads up to 2,000 records per list; the page warns you if there were more.

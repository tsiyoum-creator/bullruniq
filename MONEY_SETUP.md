# T43 Money — setup (≈20 min)

A private dashboard at **/money** showing revenue, costs and profit for every T43 Global project,
pulled from Stripe. Only emails you list can open it, and it can only *read* Stripe.

## 1. Tag your Stripe products (10 min)
Stripe Dashboard → **Product catalog** → open each product → **Metadata** → add:

| Key | Value |
|---|---|
| `project` | one of the project ids below |

Project ids: `roofreply`, `bullruniq`, `best-bet`, `iwill`, `riley-kane`, `velcro-records`,
`lead-tracker`, `land-platform`, `trading-bot`. To add or rename a project, edit
`netlify/functions/_projects.js`.

Payments for untagged products still count in the totals; they show as **Unassigned & refunds**
so you can spot what still needs a tag.

## 2. Create a restricted read-only Stripe key (5 min)
Stripe Dashboard → **Developers → API keys → Create restricted key**. Set **Read** on:
Charges, Checkout Sessions, Invoices, Products, Prices, Subscriptions. Leave everything else at **None**.
Do it in **Test mode** first (key starts `rk_test_`), then make a live one (`rk_live_`).

The dashboard refuses full secret keys (`sk_...`) on purpose.

## 3. Add 2 env vars in Netlify (2 min)
Site configuration → **Environment variables**:

```
STRIPE_READ_KEY   = rk_test_…            (later: rk_live_…)
T43_ADMIN_EMAILS  = you@example.com, partner@example.com
```

Login uses the site's existing email-code login, so `AUTH_SECRET` and `RESEND_API_KEY`
must already be set (they are if BullrunIQ login works). Redeploy after adding the vars.

## 4. Use it
Go to **/money**, log in with an admin email, then:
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

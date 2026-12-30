# RoofReply landing page

A static landing page for the RoofReply roofing lead-response offer: no build step, no functions.

| File | What it is |
|---|---|
| `index.html` | The landing page: hero, problem stats, ROI calculator, pricing, guarantee, FAQ |
| `privacy.html` | Privacy policy, including the texting (SMS) language carriers look for during A2P registration |
| `terms.html` | Terms of service: plans, guarantee conditions, texting terms |
| `legal.css` | Shared styles for the legal pages |
| `netlify.toml` | Settings used when this folder is deployed as its own site |

## 1. Fill in the CONFIG block (10 minutes)

Open `index.html`, scroll to `var CONFIG = {` near the bottom, and fill in:

- **bookingUrl**: your GoHighLevel calendar link (or Calendly). Every "Book a call" button uses it.
- **pilotPaymentUrl**: a Stripe Payment Link for the $500 pilot.
  Stripe Dashboard → **Payment Links → New** → one-time product "RoofReply 14-Day Pilot", $500 → copy the link.
- **email, phone, address**: your business contact details. A mailing address is required for cold email and texting registration.
- **stats**: your **real** secret-shop results (how many roofers you tested, % slower than 1 hour, % that never replied, average hours).
  While `tested` is `0`, the page shows general facts instead. Never put made-up numbers here.

Then replace every `[bracketed]` item in `privacy.html` and `terms.html`, and have a lawyer review both.

## 2. Deploy it as its own site (15 minutes)

It's best to give this its own site and domain, separate from BullrunIQ:

1. Netlify → **Add new site → Import an existing project** → pick this repository.
2. Set **Base directory** to `roofreply`. Leave the build command empty and the publish directory as `.`
3. Deploy, then **Domain management → Add a domain** (e.g. `roofreply.com`).

This folder is also reachable on the BullrunIQ site at `/roofreply/`, which is fine for previewing.

## 3. Before you send traffic

- [ ] Booking link and pilot payment link work (click them on your phone)
- [ ] Real secret-shop stats added
- [ ] Contact details and address filled in
- [ ] Privacy and terms brackets replaced and reviewed by a lawyer
- [ ] Domain name checked for availability and trademark conflicts (USPTO search)

// T43 Money — private revenue, cost and profit dashboard for all T43 Global projects.
//   GET  ?refresh=1 (Authorization: Bearer <login token>)  → dashboard data
//   POST {action:"costs", project, from:"YYYY-MM", software, contractors, ads, texting, other}
//   POST {action:"deleteCost", project, from}
//   POST {action:"target", annual}
// Login reuses /api/auth; only emails listed in T43_ADMIN_EMAILS get in.
// Stripe is read-only: STRIPE_READ_KEY must be a restricted key (rk_...), and this file
// only ever sends GET requests to Stripe. Costs and the target live in Netlify Blobs.

const { verifyToken, json } = require("./_lib");
const { aggregate, COST_FIELDS, lastMonths } = require("./_money");
const PROJECTS = require("./_projects");

const HEAD = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex" };
const reply = (code, obj) => json(code, obj, HEAD);
const STRIPE_VERSION = "2024-06-20"; // pinned so response shapes don't change under us
const MAX_PAGES = 20, CACHE_MS = 10 * 60000;

function admins() {
  return String(process.env.T43_ADMIN_EMAILS || "").toLowerCase().split(/[\s,;]+/).filter(Boolean);
}

async function stripeList(key, path, params) {
  const out = [];
  let after = null, truncated = false;
  for (let page = 0; ; page++) {
    if (page >= MAX_PAGES) { truncated = true; break; }
    const q = new URLSearchParams(Object.assign({ limit: "100" }, params));
    if (after) q.set("starting_after", after);
    const r = await fetch("https://api.stripe.com/v1/" + path + "?" + q.toString(), {
      method: "GET",
      headers: { Authorization: "Bearer " + key, "Stripe-Version": STRIPE_VERSION },
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error("Stripe " + path + ": " + ((d.error && d.error.message) || "HTTP " + r.status));
    out.push(...(d.data || []));
    if (!d.has_more || !d.data || !d.data.length) break;
    after = d.data[d.data.length - 1].id;
  }
  return { data: out, truncated };
}

// Keep only the fields the math uses, so the cache stays small and holds no customer details.
const slim = {
  invoices: (i) => ({ status: i.status, created: i.created, amount_paid: i.amount_paid,
    status_transitions: { paid_at: i.status_transitions && i.status_transitions.paid_at },
    lines: { data: ((i.lines && i.lines.data) || []).map((l) => ({ amount: l.amount,
      price: l.price && { product: l.price.product && (l.price.product.id || l.price.product) },
      plan: l.plan && { product: l.plan.product && (l.plan.product.id || l.plan.product) } })) } }),
  sessions: (s) => ({ mode: s.mode, payment_status: s.payment_status, invoice: s.invoice ? true : null, created: s.created,
    amount_total: s.amount_total, customer: s.customer ? String(s.customer.id || s.customer) : null,
    line_items: { data: ((s.line_items && s.line_items.data) || []).map((li) => ({ amount_total: li.amount_total,
      price: li.price && { product: li.price.product && (li.price.product.id || li.price.product) } })) } }),
  charges: (c) => ({ status: c.status, paid: c.paid, created: c.created, amount: c.amount, amount_captured: c.amount_captured, amount_refunded: c.amount_refunded }),
  subscriptions: (s) => ({ status: s.status, customer: String((s.customer && s.customer.id) || s.customer || ""),
    items: { data: ((s.items && s.items.data) || []).map((it) => ({ quantity: it.quantity,
      price: it.price && { unit_amount: it.price.unit_amount, recurring: it.price.recurring,
        product: it.price.product && (it.price.product.id || it.price.product) } })) } }),
  products: (p) => ({ id: p.id, metadata: { project: (p.metadata && p.metadata.project) || "" } }),
};

async function fetchStripe(key, now) {
  const since = String(Math.floor(Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth() - 11, 1) / 1000));
  const lists = await Promise.all([
    stripeList(key, "invoices", { status: "paid", "created[gte]": since }),
    stripeList(key, "checkout/sessions", { status: "complete", "created[gte]": since, "expand[]": "data.line_items" }),
    stripeList(key, "charges", { "created[gte]": since }),
    stripeList(key, "subscriptions", { status: "active" }),
    stripeList(key, "subscriptions", { status: "past_due" }),
    stripeList(key, "products", {}),
  ]);
  const [inv, ses, chg, act, due, prod] = lists;
  return {
    invoices: inv.data.map(slim.invoices),
    sessions: ses.data.map(slim.sessions),
    charges: chg.data.map(slim.charges),
    subscriptions: act.data.concat(due.data).map(slim.subscriptions),
    products: prod.data.map(slim.products),
    truncated: lists.some((l) => l.truncated),
  };
}

const money = (v) => typeof v === "number" && isFinite(v) && v >= 0 && v <= 1e7;

exports.handler = async function (event) {
  const h = event.headers || {};
  const list = admins();
  if (!list.length) return reply(503, { error: "T43 Money isn't switched on yet. Add T43_ADMIN_EMAILS in Netlify." });
  const email = verifyToken((h.authorization || h.Authorization || "").replace(/^Bearer\s+/i, "").trim());
  if (!email) return reply(401, { error: "Please log in." });
  if (!list.includes(email.toLowerCase())) return reply(403, { error: "This account isn't on the T43 Money admin list." });

  const blobs = require("@netlify/blobs");
  try { blobs.connectLambda(event); } catch (e) {}
  let store;
  try { store = blobs.getStore("t43-money"); } catch (e) { return reply(500, { error: "Storage unavailable. Try again shortly." }); }

  try {
    const costs = (await store.get("costs", { type: "json" })) || {};
    const settings = (await store.get("settings", { type: "json" })) || {};

    if (event.httpMethod === "POST") {
      if ((event.body || "").length > 4096) return reply(413, { error: "Too large" });
      let p;
      try { p = JSON.parse(event.body || "{}") || {}; } catch (e) { return reply(400, { error: "Bad JSON" }); }
      if (p.action === "target") {
        const annual = Number(p.annual);
        if (!(annual > 0 && annual <= 1e9)) return reply(400, { error: "Enter a yearly target above $0." });
        await store.setJSON("settings", Object.assign({}, settings, { targetAnnual: Math.round(annual) }));
        return reply(200, { ok: true });
      }
      if (p.action === "costs" || p.action === "deleteCost") {
        if (!PROJECTS.some((x) => x.id === p.project)) return reply(400, { error: "Unknown project." });
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(p.from || ""))) return reply(400, { error: "Pick a starting month." });
        const kept = (costs[p.project] || []).filter((e) => e.from !== p.from);
        if (p.action === "costs") {
          const entry = { from: p.from };
          for (const f of COST_FIELDS) {
            const v = p[f] === "" || p[f] == null ? 0 : Number(p[f]);
            if (!money(v)) return reply(400, { error: "Costs must be numbers between $0 and $10,000,000." });
            entry[f] = Math.round(v * 100) / 100;
          }
          kept.push(entry);
        }
        costs[p.project] = kept.sort((a, b) => (a.from < b.from ? -1 : 1)).slice(-60);
        await store.setJSON("costs", costs);
        return reply(200, { ok: true });
      }
      return reply(400, { error: "Unknown action" });
    }
    if (event.httpMethod !== "GET") return reply(405, { error: "Method not allowed" });

    const now = Date.now(), key = String(process.env.STRIPE_READ_KEY || "").trim(), warnings = [];
    let stripe = { invoices: [], sessions: [], charges: [], subscriptions: [], products: [] }, connected = false;
    if (!key) warnings.push("Stripe isn't connected yet. Add a restricted read-only key as STRIPE_READ_KEY in Netlify.");
    else if (!/^rk_(test|live)_/.test(key)) warnings.push("STRIPE_READ_KEY must be a restricted read-only key (starts with rk_). Full secret keys are refused.");
    else {
      const wantFresh = /^(1|true)$/.test(String((event.queryStringParameters || {}).refresh || ""));
      const cached = await store.get("cache", { type: "json" });
      if (!wantFresh && cached && now - cached.at < CACHE_MS && cached.key === key.slice(0, 12)) stripe = cached.data;
      else {
        stripe = await fetchStripe(key, now);
        await store.setJSON("cache", { at: now, key: key.slice(0, 12), data: stripe });
      }
      connected = true;
      if (stripe.truncated) warnings.push("Stripe returned more records than this dashboard reads at once, so totals may be low.");
    }
    const data = aggregate(stripe, { projects: PROJECTS, costs, targetAnnual: settings.targetAnnual || 500000, now });
    return reply(200, Object.assign(data, {
      asOf: new Date(now).toISOString(), email, connected, testMode: !key.startsWith("rk_live_"), warnings,
      costEntries: costs, costFields: COST_FIELDS, monthsForCosts: lastMonths(now + 31 * 864e5 * 3, 15),
    }));
  } catch (e) {
    console.log("[money] error:", e.message);
    return reply(502, { error: "Couldn't load the numbers: " + e.message });
  }
};

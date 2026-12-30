// Unit tests for T43 Money. Run with: node tests/money.test.js
const assert = require("assert");
const m = require("../t43-money/netlify/functions/_money.js");

// ── Pure math ────────────────────────────────────────────────
const NOW = Date.UTC(2027, 2, 15); // March 2027
const P = [{ id: "roofreply", name: "RoofReply" }, { id: "bullruniq", name: "BullrunIQ" }, { id: "trading-bot", name: "Trading Bot" }];
const ts = (y, mo, d) => Date.UTC(y, mo, d || 10) / 1000;
const stripe = {
  products: [
    { id: "prod_roof", metadata: { project: "roofreply" } },
    { id: "prod_bull", metadata: { project: " BullrunIQ " } },
    { id: "prod_unknown", metadata: { project: "nope" } },
    { id: "prod_none", metadata: {} },
  ],
  invoices: [
    { status: "paid", created: ts(2027, 2), status_transitions: { paid_at: ts(2027, 2) }, amount_paid: 250000, lines: { data: [{ amount: 250000, price: { product: "prod_roof" } }] } },
    { status: "paid", created: ts(2027, 1), status_transitions: {}, amount_paid: 9000, lines: { data: [{ amount: 5000, price: { product: "prod_roof" } }, { amount: 5000, plan: { product: { id: "prod_bull" } } }] } },
    { status: "paid", created: ts(2027, 2), status_transitions: { paid_at: ts(2027, 2) }, amount_paid: 1000, lines: { data: [{ amount: 1000, price: { product: "prod_unknown" } }] } },
    { status: "open", created: ts(2027, 2), amount_paid: 99999, lines: { data: [{ amount: 99999, price: { product: "prod_roof" } }] } },
    { status: "paid", created: ts(2025, 0), amount_paid: 77777, lines: { data: [{ amount: 77777, price: { product: "prod_roof" } }] } },
  ],
  sessions: [
    { mode: "payment", payment_status: "paid", invoice: null, created: ts(2027, 2), amount_total: 50000, customer: "cus_x", line_items: { data: [{ amount_total: 50000, price: { product: "prod_roof" } }] } },
    { mode: "payment", payment_status: "paid", invoice: true, created: ts(2027, 2), amount_total: 50000, line_items: { data: [{ amount_total: 50000, price: { product: "prod_roof" } }] } },
    { mode: "subscription", payment_status: "paid", created: ts(2027, 2), amount_total: 1, line_items: { data: [] } },
  ],
  charges: [
    { status: "succeeded", paid: true, created: ts(2027, 2), amount: 250000, amount_captured: 250000, amount_refunded: 0 },
    { status: "succeeded", paid: true, created: ts(2027, 2), amount: 50000, amount_captured: 50000, amount_refunded: 0 },
    { status: "succeeded", paid: true, created: ts(2027, 2), amount: 1000, amount_captured: 1000, amount_refunded: 0 },
    { status: "succeeded", paid: true, created: ts(2027, 2), amount: 2000, amount_captured: 2000, amount_refunded: 500 },
    { status: "failed", paid: false, created: ts(2027, 2), amount: 99999, amount_captured: 0 },
    { status: "succeeded", paid: true, created: ts(2027, 1), amount: 9000, amount_captured: 9000, amount_refunded: 0 },
  ],
  subscriptions: [
    { status: "active", customer: "cus_a", items: { data: [{ quantity: 1, price: { unit_amount: 250000, recurring: { interval: "month", interval_count: 1 }, product: "prod_roof" } }] } },
    { status: "active", customer: "cus_b", items: { data: [{ quantity: 1, price: { unit_amount: 34800, recurring: { interval: "year" }, product: "prod_bull" } }] } },
    { status: "past_due", customer: "cus_c", items: { data: [{ quantity: 1, price: { unit_amount: 1000, recurring: { interval: "week" }, product: "prod_bull" } }] } },
    { status: "canceled", customer: "cus_d", items: { data: [{ quantity: 1, price: { unit_amount: 5000, recurring: { interval: "month" }, product: "prod_roof" } }] } },
    { status: "active", customer: "cus_e", items: { data: [{ quantity: 1, price: { unit_amount: 700, recurring: { interval: "month" }, product: "prod_none" } }] } },
  ],
};
const costs = {
  roofreply: [{ from: "2027-01", software: 300 }, { from: "2027-03", software: 500, texting: 20.5 }],
  "trading-bot": [{ from: "2026-12", software: 50, other: 25 }],
};

assert.deepStrictEqual(m.lastMonths(Date.UTC(2027, 0, 10), 12).slice(0, 1).concat(m.lastMonths(Date.UTC(2027, 0, 10), 12).slice(-1)), ["2026-02", "2027-01"], "12 months across a year boundary");
assert.equal(m.toMonthly({ unit_amount: 12000, recurring: { interval: "year" } }, 1), 1000, "yearly → monthly");
assert.equal(m.toMonthly({ unit_amount: 3000, recurring: { interval: "month", interval_count: 3 } }, 1), 1000, "quarterly → monthly");
assert.equal(m.toMonthly({ unit_amount: 1000, recurring: { interval: "month" } }, 3), 3000, "quantity counts");
assert.equal(m.toMonthly({ unit_amount: 1000 }, 1), 0, "one-time price isn't MRR");
const split = m.allocate(100, [{ project: "a", weight: 1 }, { project: "b", weight: 2 }]);
assert.deepStrictEqual(split, [{ project: "a", amount: 33 }, { project: "b", amount: 67 }], "proportional split, leftover cent to the largest part");
assert.deepStrictEqual(m.allocate(100, []), [], "nothing to split");
assert.equal(m.costFor(costs.roofreply, "2026-12"), 0, "no cost before the first entry");
assert.equal(m.costFor(costs.roofreply, "2027-02"), 30000, "costs carry forward month to month");
assert.equal(m.costFor(costs.roofreply, "2027-03"), 52050, "a later entry replaces the earlier one");

const a = m.aggregate(stripe, { projects: P, costs, targetAnnual: 600000, now: NOW });
const row = (id) => a.projects.find((r) => r.id === id);
assert.equal(a.months[11], "2027-03");
assert.equal(row("roofreply").revenue, 300000, "invoice + one-time payment; open invoices and invoiced sessions not double-counted");
assert.equal(row("roofreply").revenueLastMonth, 4500, "discounted invoice split across its lines");
assert.equal(row("bullruniq").revenueLastMonth, 4500, "metadata tag is trimmed and case-insensitive; plan.product as object works");
assert.equal(row("roofreply").series[0].revenue, 0, "payments older than 12 months ignored");
assert.equal(a.unassigned.revenue, 2500, "unknown-project payment and net manual charge show as unassigned");
assert.equal(a.unassigned.revenueLastMonth, 0);
assert.equal(a.thisMonth.revenue, 302500, "total revenue = every successful charge, net of refunds");
assert.equal(a.thisMonth.costs, 52050 + 7500);
assert.equal(a.thisMonth.profit, 302500 - 59550);
assert.equal(row("roofreply").mrr, 250000);
assert.equal(row("bullruniq").mrr, 2900 + 4333, "yearly and weekly subs normalized; past_due counted, canceled not");
assert.equal(a.mrrUnassigned, 700);
assert.equal(a.mrr, 250000 + 2900 + 4333 + 700);
assert.equal(row("roofreply").customers, 2, "subscriber + this month's one-time buyer");
assert.equal(row("roofreply").status, "Growing");
assert.equal(row("trading-bot").status, "Losing money");
assert.deepStrictEqual(a.stopOrFix, [{ id: "trading-bot", name: "Trading Bot", costs3: 22500 }], "costs but no revenue in 3 months");
assert.equal(a.targetMonthly, 5000000);
assert.equal(a.chart.length, 12);
assert.equal(m.aggregate({}, { projects: P, now: NOW }).projects.every((r) => r.status === "No activity"), true, "empty Stripe data is fine");

// ── Handler: auth, read-only Stripe, caching, cost entry ─────
const mem = new Map();
const store = { get: async (k) => (mem.has(k) ? JSON.parse(mem.get(k)) : null), setJSON: async (k, v) => { mem.set(k, JSON.stringify(v)); }, delete: async (k) => { mem.delete(k); } };
const Module = require("module"), load = Module._load;
Module._load = function (n, ...r) { return n === "@netlify/blobs" ? { connectLambda() {}, getStore: () => store } : load.call(this, n, ...r); };
process.env.AUTH_SECRET = "test-secret-for-money";
const { signToken } = require("../t43-money/netlify/functions/_lib.js");
const { handler } = require("../t43-money/netlify/functions/money.js");

const calls = [], mails = [], nowS = Math.floor(Date.now() / 1000);
global.fetch = async (url, opts) => {
  calls.push({ url, opts });
  const u = new URL(url), path = u.pathname.replace("/v1/", "");
  const page = (data, more) => ({ ok: true, status: 200, json: async () => ({ data, has_more: !!more }) });
  if (u.hostname === "api.resend.com") { const b = JSON.parse(opts.body); mails.push(b); return { ok: true, status: 200, json: async () => ({}) }; }
  if (path === "products") return u.searchParams.get("starting_after") ? page([{ id: "prod_roof", metadata: { project: "roofreply" } }]) : page([{ id: "prod_other", metadata: {} }], true);
  if (path === "invoices") return page([{ status: "paid", created: nowS, status_transitions: { paid_at: nowS }, amount_paid: 1000, lines: { data: [{ amount: 1000, price: { product: "prod_roof" } }] } }]);
  if (path === "charges") return page([{ status: "succeeded", paid: true, created: nowS, amount: 1000, amount_captured: 1000, amount_refunded: 0, billing_details: { email: "secret@customer.com" } }]);
  return page([]);
};
const get = (tok, q) => handler({ httpMethod: "GET", headers: tok ? { authorization: "Bearer " + tok } : {}, queryStringParameters: q || {} });
const post = (tok, body) => handler({ httpMethod: "POST", headers: { authorization: "Bearer " + tok }, body: JSON.stringify(body) });
const body = (r) => JSON.parse(r.body);

(async () => {
  const boss = signToken("boss@t43.com", 1), stranger = signToken("customer@gmail.com", 1);
  delete process.env.T43_ADMIN_EMAILS;
  assert.equal((await get(boss)).statusCode, 503, "off until an admin list is set");
  process.env.T43_ADMIN_EMAILS = "boss@t43.com, Second@T43.com";
  assert.equal((await get()).statusCode, 401, "login required");
  assert.equal((await get("forged.token")).statusCode, 401);
  assert.equal((await get(stranger)).statusCode, 403, "BullrunIQ customers can't see T43 money");
  assert.equal((await post(stranger, { action: "target", annual: 1 })).statusCode, 403, "or change it");
  assert.equal((await get(signToken("second@t43.com", 1))).statusCode, 200, "admin list is case-insensitive");

  delete process.env.STRIPE_READ_KEY;
  let r = await get(boss);
  assert.equal(r.statusCode, 200);
  assert.equal(body(r).connected, false);
  assert.ok(/STRIPE_READ_KEY/.test(body(r).warnings[0]), "explains how to connect Stripe");
  assert.equal(calls.length, 0);

  process.env.STRIPE_READ_KEY = "sk_test_fullaccess";
  r = await get(boss);
  assert.ok(/restricted/.test(body(r).warnings[0]), "full secret keys refused");
  assert.equal(calls.length, 0, "and never used");

  process.env.STRIPE_READ_KEY = "rk_test_readonly";
  r = await get(boss);
  const d = body(r);
  assert.equal(d.connected, true);
  assert.equal(d.testMode, true);
  assert.equal(d.projects.find((x) => x.id === "roofreply").revenue, 1000, "revenue mapped through a second page of products");
  assert.ok(calls.length >= 6, "reads every list");
  assert.ok(calls.every((c) => c.opts.method === "GET"), "Stripe is only ever read");
  assert.ok(calls.every((c) => c.opts.headers.Authorization === "Bearer rk_test_readonly" && c.opts.headers["Stripe-Version"]));
  assert.ok(calls.some((c) => /starting_after=prod_other/.test(c.url)), "follows pagination");
  assert.ok(!mem.get("cache").includes("secret@customer.com"), "no customer details kept in the cache");

  const n = calls.length;
  await get(boss);
  assert.equal(calls.length, n, "served from the 10-minute cache");
  await get(boss, { refresh: "1" });
  assert.ok(calls.length > n, "refresh goes back to Stripe");

  assert.equal((await post(boss, { action: "costs", project: "nope", from: "2027-01" })).statusCode, 400, "unknown project");
  assert.equal((await post(boss, { action: "costs", project: "roofreply", from: "2027-13" })).statusCode, 400, "bad month");
  assert.equal((await post(boss, { action: "costs", project: "roofreply", from: "2027-01", ads: -5 })).statusCode, 400, "negative cost");
  assert.equal((await post(boss, { action: "costs", project: "roofreply", from: "2027-01", ads: "abc" })).statusCode, 400, "not a number");
  assert.equal((await post(boss, { action: "costs", project: "roofreply", from: "2027-01", software: 297, texting: 12.345 })).statusCode, 200);
  assert.equal((await post(boss, { action: "costs", project: "roofreply", from: "2027-01", software: 497 })).statusCode, 200, "same month replaces");
  let saved = JSON.parse(mem.get("costs")).roofreply;
  assert.equal(saved.length, 1);
  assert.equal(saved[0].software, 497);
  assert.equal(saved[0].texting, 0);
  assert.equal((await post(boss, { action: "deleteCost", project: "roofreply", from: "2027-01" })).statusCode, 200);
  assert.equal(JSON.parse(mem.get("costs")).roofreply.length, 0);
  assert.equal((await post(boss, { action: "target", annual: 0 })).statusCode, 400);
  assert.equal((await post(boss, { action: "target", annual: 300000 })).statusCode, 200);
  assert.equal(body(await get(boss)).targetAnnual, 300000);
  assert.equal((await post(boss, { action: "wipe" })).statusCode, 400);
  assert.equal((await handler({ httpMethod: "DELETE", headers: { authorization: "Bearer " + boss } })).statusCode, 405);


  // ── Login: codes only go to admins; tokens from another site don't work ──
  const auth = require("../t43-money/netlify/functions/auth.js").handler;
  const ask = (b) => auth({ httpMethod: "POST", headers: {}, body: JSON.stringify(b) });
  process.env.RESEND_API_KEY = "re_test";
  const before = calls.length;
  r = await ask({ action: "request", email: "stranger@gmail.com" });
  assert.equal(r.statusCode, 200, "non-admins get the same reply");
  assert.equal(mails.length, 0, "but no email is sent to them");
  assert.equal((await ask({ action: "request", email: "a@b.com,boss@t43.com" })).statusCode, 400, "one address only");
  r = await ask({ action: "request", email: "Boss@T43.com" });
  assert.equal(r.statusCode, 200);
  assert.equal(mails.length, 1);
  assert.equal(mails[0].to, "boss@t43.com");
  const code = mails[0].subject.slice(0, 6);
  assert.ok(/^\d{6}$/.test(code));
  assert.ok(!mem.get("boss@t43.com").includes(code), "code stored only as a hash");
  assert.equal((await ask({ action: "verify", email: "boss@t43.com", code: "000000" === code ? "111111" : "000000" })).statusCode, 400, "wrong code");
  assert.equal((await ask({ action: "verify", email: "stranger@gmail.com", code })).statusCode, 400, "non-admin can't verify");
  r = await ask({ action: "verify", email: "boss@t43.com", code });
  assert.equal(r.statusCode, 200);
  assert.equal((await get(body(r).token)).statusCode, 200, "the token opens the dashboard");
  assert.equal((await ask({ action: "verify", email: "boss@t43.com", code })).statusCode, 400, "codes work once");
  process.env.AUTH_SECRET = "a-different-site-secret";
  assert.equal((await get(boss)).statusCode, 401, "a token signed with another site's secret is refused");
  assert.ok(calls.slice(before).every((c) => c.url.startsWith("https://api.resend.com/")), "login never touches Stripe");

  console.log("money.test.js: all passed");
})().catch((e) => { console.error(e); process.exit(1); });

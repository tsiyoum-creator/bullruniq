// T43 Money — pure revenue, cost and profit math (no network, no storage).
// money.js fetches Stripe data and stored costs, then calls aggregate().
// All money values are integer cents. Months are "YYYY-MM" in UTC.
// Prefixed with _ so Netlify does not treat this file as a function handler.

const COST_FIELDS = ["software", "contractors", "ads", "texting", "other"];

function monthKey(ms) {
  const d = new Date(ms);
  return d.getUTCFullYear() + "-" + String(d.getUTCMonth() + 1).padStart(2, "0");
}

// The last n months, oldest first, ending with the month `now` falls in.
function lastMonths(now, n) {
  const d = new Date(now), out = [];
  for (let i = n - 1; i >= 0; i--) out.push(monthKey(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1)));
  return out;
}

const idOf = (x) => (x && typeof x === "object" ? x.id : x) || null;

// productTags: { productId: "project-id" } from Stripe product metadata.
// Returns the project id only when it is one of the configured projects.
function projectOf(product, productTags, known) {
  const tag = productTags[idOf(product)];
  return tag && known.has(tag) ? tag : null;
}

// A subscription item's amount as a monthly figure.
function toMonthly(price, quantity) {
  if (!price || !price.recurring || typeof price.unit_amount !== "number") return 0;
  const amt = price.unit_amount * (quantity || 1), n = price.recurring.interval_count || 1;
  const per = { day: 365 / 12, week: 52 / 12, month: 1, year: 1 / 12 }[price.recurring.interval];
  return per ? Math.round((amt * per) / n) : 0;
}

// Split `total` across parts in proportion to their weights; rounding leftovers go to the largest part.
function allocate(total, parts) {
  const sum = parts.reduce((s, p) => s + Math.max(0, p.weight || 0), 0);
  if (!total || !sum) return [];
  const out = parts.map((p) => ({ project: p.project, amount: Math.floor((total * Math.max(0, p.weight || 0)) / sum) }));
  const left = total - out.reduce((s, p) => s + p.amount, 0);
  let big = 0;
  out.forEach((p, i) => { if (p.amount > out[big].amount) big = i; });
  out[big].amount += left;
  return out;
}

// Monthly cost for a project: the latest entry that starts on or before `month`.
function costFor(entries, month) {
  let best = null;
  for (const e of entries || []) if (e.from <= month && (!best || e.from > best.from)) best = e;
  if (!best) return 0;
  return COST_FIELDS.reduce((s, f) => s + Math.round((Number(best[f]) || 0) * 100), 0);
}

function lineProduct(line) {
  return idOf(line && line.price && line.price.product) || idOf(line && line.plan && line.plan.product);
}

function aggregate(stripe, opts) {
  const { projects, costs = {}, targetAnnual = 500000, now = Date.now() } = opts;
  const months = lastMonths(now, 12), first = months[0], cur = months[11], prev = months[10];
  const inRange = (m) => m >= first && m <= cur;
  const known = new Set(projects.map((p) => p.id));
  const tags = {};
  for (const p of stripe.products || []) {
    const t = String((p.metadata && p.metadata.project) || "").trim().toLowerCase();
    if (t) tags[p.id] = t;
  }
  const blank = () => Object.fromEntries(months.map((m) => [m, 0]));
  const rev = Object.fromEntries(projects.map((p) => [p.id, blank()]));
  const total = blank(), assigned = blank();
  const add = (project, m, amount) => {
    if (!project || !inRange(m)) return;
    rev[project][m] += amount;
    assigned[m] += amount;
  };

  // Subscriptions and invoiced payments.
  for (const inv of stripe.invoices || []) {
    if (inv.status !== "paid") continue;
    const m = monthKey(((inv.status_transitions && inv.status_transitions.paid_at) || inv.created) * 1000);
    const lines = (inv.lines && inv.lines.data) || [];
    for (const a of allocate(inv.amount_paid, lines.map((l) => ({ project: projectOf(lineProduct(l), tags, known), weight: l.amount })))) add(a.project, m, a.amount);
  }
  // One-time payments (Payment Links, Checkout). Sessions that made an invoice are counted above.
  const buyers = Object.fromEntries(projects.map((p) => [p.id, new Set()]));
  for (const s of stripe.sessions || []) {
    if (s.mode !== "payment" || s.payment_status !== "paid" || s.invoice) continue;
    const m = monthKey(s.created * 1000);
    const items = (s.line_items && s.line_items.data) || [];
    const parts = items.map((li) => ({ project: projectOf(li.price && li.price.product, tags, known), weight: li.amount_total }));
    for (const a of allocate(s.amount_total, parts)) add(a.project, m, a.amount);
    if (m === cur) {
      const who = idOf(s.customer) || (s.customer_details && s.customer_details.email);
      for (const p of parts) if (p.project && who) buyers[p.project].add(who);
    }
  }
  // Every successful charge, net of refunds: whatever isn't matched to a project shows as unassigned.
  for (const c of stripe.charges || []) {
    if (c.status !== "succeeded" || !c.paid) continue;
    const m = monthKey(c.created * 1000);
    if (inRange(m)) total[m] += (c.amount_captured != null ? c.amount_captured : c.amount) - (c.amount_refunded || 0);
  }

  const mrr = Object.fromEntries(projects.map((p) => [p.id, 0]));
  const subs = Object.fromEntries(projects.map((p) => [p.id, new Set()]));
  let mrrUnassigned = 0;
  for (const sub of stripe.subscriptions || []) {
    if (sub.status !== "active" && sub.status !== "past_due") continue;
    for (const it of (sub.items && sub.items.data) || []) {
      const p = projectOf(it.price && it.price.product, tags, known), m = toMonthly(it.price, it.quantity);
      if (p) { mrr[p] += m; subs[p].add(idOf(sub.customer)); } else mrrUnassigned += m;
    }
  }

  const sumOver = (byMonth, ms) => ms.reduce((s, m) => s + byMonth[m], 0);
  const last3 = months.slice(-3);
  const rows = projects.map((p) => {
    const cost = Object.fromEntries(months.map((m) => [m, costFor(costs[p.id], m)]));
    const r3 = sumOver(rev[p.id], last3), c3 = sumOver(cost, last3);
    const before = rev[p.id][months[9]], last = rev[p.id][prev];
    let status = "Flat";
    if (!r3 && !c3) status = "No activity";
    else if (c3 > r3) status = "Losing money";
    else if (last > 0 && last > before * 1.05) status = "Growing";
    return {
      id: p.id, name: p.name, status,
      revenue: rev[p.id][cur], revenueLastMonth: last,
      costs: cost[cur], profit: rev[p.id][cur] - cost[cur],
      mrr: mrr[p.id], customers: new Set([...subs[p.id], ...buyers[p.id]]).size,
      revenue3: r3, costs3: c3,
      series: months.map((m) => ({ month: m, revenue: rev[p.id][m], costs: cost[m] })),
    };
  });

  const unassigned = Object.fromEntries(months.map((m) => [m, total[m] - assigned[m]]));
  const monthCosts = (m) => rows.reduce((s, r) => s + r.series[months.indexOf(m)].costs, 0);
  const totals = (m) => {
    const revenue = Object.keys(rev).reduce((s, id) => s + rev[id][m], 0) + unassigned[m];
    const c = monthCosts(m);
    return { revenue, costs: c, profit: revenue - c };
  };
  return {
    months,
    thisMonth: totals(cur),
    lastMonth: totals(prev),
    mrr: rows.reduce((s, r) => s + r.mrr, 0) + mrrUnassigned,
    mrrUnassigned,
    projects: rows,
    unassigned: { revenue: unassigned[cur], revenueLastMonth: unassigned[prev], series: months.map((m) => ({ month: m, revenue: unassigned[m] })) },
    chart: months.map((m) => ({ month: m, ...totals(m) })),
    targetAnnual,
    targetMonthly: Math.round((targetAnnual * 100) / 12),
    stopOrFix: rows.filter((r) => r.revenue3 === 0 && r.costs3 > 0).map((r) => ({ id: r.id, name: r.name, costs3: r.costs3 })),
  };
}

module.exports = { COST_FIELDS, monthKey, lastMonths, projectOf, toMonthly, allocate, costFor, aggregate };

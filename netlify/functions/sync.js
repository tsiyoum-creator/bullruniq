// BullrunIQ — cloud sync + server-side entitlements.
//   GET  (Authorization: Bearer <token>)          → { data, updatedAt, plan }
//   POST (Authorization: Bearer <token>) { data } → saves state, returns { ok, plan }
// State lives in Blobs store "userdata", keyed by email. `plan` is authoritative:
// it comes from the "customers" store maintained by the Stripe webhook, so a
// canceled subscription drops to "free" on the next sync — auto-revoke.

const { verifyToken, planFor, json, PLAN_DAILY_CAPS } = require("./_lib");

const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || "https://bullruniq.com";

const CORS = {
  "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "X-Content-Type-Options": "nosniff",
};
const MAX_BYTES = 256 * 1024;
// Sanity ceiling for any per-holding number; rejects absurd values that would break alert math.
const MAX_NUM = 1e12;
function okNum(v) { return typeof v === "number" && isFinite(v) && v >= 0 && v <= MAX_NUM; }

// Server-managed alert flags that users must not be able to set directly.
// If a client POSTs these, we strip them before saving so alerts cannot be silenced.
const SERVER_ALERT_FLAGS = new Set([
  "serverAlerted", "serverSellAlerted", "serverStopAlerted", "serverTpAlerted",
  "serverLadderHits", "serverAthAlerted", "serverConcentrationAlerted", "serverDrawdownAlerted",
  "serverDcaRung",
]);

// Root-level server-managed fields (portfolio-wide, not per-holding/watchlist).
const ROOT_SERVER_FLAGS = ["serverDrawdownAlerted", "portfolioPeak"];

function stripServerFlags(data) {
  if (!data || typeof data !== "object") return data;
  const out = Object.assign({}, data);
  for (const flag of ROOT_SERVER_FLAGS) delete out[flag];
  if (out.port && Array.isArray(out.port.crypto)) {
    out.port = Object.assign({}, out.port);
    out.port.crypto = out.port.crypto.map(function (h) {
      if (!h || typeof h !== "object") return h;
      const cleaned = Object.assign({}, h);
      for (const flag of SERVER_ALERT_FLAGS) delete cleaned[flag];
      return cleaned;
    });
  }
  if (Array.isArray(out.wl)) {
    out.wl = out.wl.map(function (w) {
      if (!w || typeof w !== "object") return w;
      const cleaned = Object.assign({}, w);
      for (const flag of SERVER_ALERT_FLAGS) delete cleaned[flag];
      return cleaned;
    });
  }
  return out;
}

// Ticker must be a well-formed string when present. The old `h.ticker && ...` checks let
// falsy non-strings (0, false) through; only an absent ticker (undefined) is allowed.
function okTicker(t) {
  return t === undefined || (typeof t === "string" && /^[A-Za-z0-9._-]{1,20}$/.test(t));
}

function validateUserData(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return false;
  if (data.port !== undefined && (!data.port || typeof data.port !== "object" || Array.isArray(data.port))) return false;
  // Validate cash fields
  if (data.cash !== undefined) {
    if (typeof data.cash !== "number" || !isFinite(data.cash) || data.cash < 0 || data.cash > 1e9) return false;
  }
  if (data.cashApy !== undefined) {
    if (typeof data.cashApy !== "number" || !isFinite(data.cashApy) || data.cashApy < 0 || data.cashApy > 100) return false;
  }
  // Validate portfolio crypto holdings if present
  if (data.port && data.port.crypto !== undefined) {
    if (!Array.isArray(data.port.crypto)) return false;
    if (data.port.crypto.length > 200) return false;
    for (const h of data.port.crypto) {
      if (!h || typeof h !== "object") return false;
      if (!okTicker(h.ticker)) return false;
      if (h.name !== undefined && (typeof h.name !== "string" || h.name.length > 100)) return false;
      if (h.qty !== undefined && !okNum(h.qty)) return false;
      if (h.avg !== undefined && !okNum(h.avg)) return false;
      if (h.stop !== undefined && !okNum(h.stop)) return false;
      if (h.tp !== undefined && !okNum(h.tp)) return false;
      if (h.notes !== undefined && (typeof h.notes !== "string" || h.notes.length > 1000)) return false;
    }
  }
  // Validate watchlist if present
  if (data.wl !== undefined) {
    if (!Array.isArray(data.wl)) return false;
    if (data.wl.length > 100) return false;
    for (const w of data.wl) {
      if (!w || typeof w !== "object") return false;
      if (!okTicker(w.ticker)) return false;
      if (w.name !== undefined && (typeof w.name !== "string" || w.name.length > 100)) return false;
      if (w.targetPrice !== undefined && !okNum(w.targetPrice)) return false;
      if (w.sellTarget !== undefined && !okNum(w.sellTarget)) return false;
      if (w.notes !== undefined && (typeof w.notes !== "string" || w.notes.length > 1000)) return false;
    }
  }
  return true;
}

function jsonCors(code, obj) { return json(code, obj, CORS); }

exports.validateUserData = validateUserData;
exports.stripServerFlags = stripServerFlags;

exports.handler = async function (event) {
  if (event.httpMethod === "OPTIONS") return { statusCode: 204, headers: CORS, body: "" };
  const h = event.headers || {};
  const authz = h.authorization || h.Authorization || "";
  const email = verifyToken(authz.replace(/^Bearer\s+/i, "").trim());
  if (!email) return jsonCors(401, { error: "Not logged in." });

  const blobs = require("@netlify/blobs");
  try { blobs.connectLambda(event); } catch (e) {}
  const getStore = blobs.getStore;
  let store;
  try { store = getStore("userdata"); } catch (e) { return jsonCors(500, { error: "Storage unavailable — try again shortly." }); }

  try {

  if (event.httpMethod === "GET") {
    const rec = await store.get(email, { type: "json" });
    const plan = await planFor(email, getStore);
    const dailyCap = PLAN_DAILY_CAPS[plan] || PLAN_DAILY_CAPS.free;
    let dailyRemaining = dailyCap;
    try {
      const usageStore = getStore("ai-usage");
      const today = new Date().toISOString().slice(0, 10);
      const usage = await usageStore.get("user:" + email + ":" + today, { type: "json" });
      if (usage && typeof usage.count === "number") dailyRemaining = Math.max(0, dailyCap - usage.count);
    } catch (e) {}
    return jsonCors(200, { data: rec ? rec.data : null, updatedAt: rec ? rec.updatedAt : null, plan, email, dailyRemaining, dailyCap });
  }

  if (event.httpMethod === "POST") {
    if ((event.body || "").length > MAX_BYTES) return jsonCors(413, { error: "State too large." });
    let p = {};
    try { p = JSON.parse(event.body || "{}"); } catch (e) { return jsonCors(400, { error: "Bad JSON" }); }
    if (!p.data || typeof p.data !== "object") return jsonCors(400, { error: "Missing data" });
    if (!validateUserData(p.data)) return jsonCors(400, { error: "Invalid data structure" });
    const safeData = stripServerFlags(p.data);
    await store.setJSON(email, { data: safeData, updatedAt: new Date().toISOString() });
    return jsonCors(200, { ok: true, plan: await planFor(email, getStore) });
  }

  return { statusCode: 405, headers: CORS, body: "Method Not Allowed" };

  } catch (e) {
    console.log("[sync] error:", e.message);
    return jsonCors(500, { error: "Sync hiccup — try again shortly." });
  }
};

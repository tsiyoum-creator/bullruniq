// BullrunIQ — private Agents tab.
//   POST {action:"unlock", password}                  → { token } valid 30 days
//   GET  (Authorization: Bearer <token>)              → the latest agent data
//   POST {action:"publish", body, sig}                → nightly update, signed with the owner's private key
// The password is the AGENTS_PASSWORD env var (12+ characters). Changing it signs every device out.
// The data lives in Blobs, never in this public repo. Uploads need no server secret: only the
// public half of the signing key is stored here.
const crypto = require("crypto");
const { json } = require("./_lib");

const PUBLIC_KEY = process.env.AGENTS_PUBLIC_KEY || "MCowBQYDK2VwAyEA/j1SkSNJwzmR8AiXRoVGYIs/iUdoeQYNEe6XzWuoBQU="; // base64 SPKI, Ed25519
const MAX_BYTES = 1024 * 1024;
const DAY = 864e5, WINDOW = 15 * 60000, MAX_TRIES = 8, MAX_SKEW = 10 * 60000;
const HEAD = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
const reply = (code, obj, extra) => json(code, obj, Object.assign({}, HEAD, extra));

function password() {
  const p = process.env.AGENTS_PASSWORD || "";
  return p.length >= 12 ? p : null;
}
const tokenKey = () => crypto.createHash("sha256").update("agents-token:" + password()).digest();
const same = (a, b) => {
  const h = (x) => crypto.createHash("sha256").update(String(x)).digest();
  return crypto.timingSafeEqual(h(a), h(b));
};
const mac = (s) => crypto.createHmac("sha256", tokenKey()).update(s).digest("base64url");
function signToken(now) { const e = String(now + 30 * DAY); return e + "." + mac(e); }
function validToken(tok, now) {
  const m = /^(\d{13})\.([\w-]+)$/.exec(tok || "");
  return !!m && same(mac(m[1]), m[2]) && Number(m[1]) > now;
}

exports.handler = async function (event) {
  const now = Date.now(), h = event.headers || {};
  const blobs = require("@netlify/blobs");
  try { blobs.connectLambda(event); } catch (e) {}
  let store;
  try { store = blobs.getStore("agents"); } catch (e) { return reply(500, { error: "Storage unavailable. Try again shortly." }); }

  try {
    if (event.httpMethod === "GET") {
      if (!password()) return reply(503, { error: "The password isn't set up yet." });
      if (!validToken((h.authorization || h.Authorization || "").replace(/^Bearer\s+/i, "").trim(), now)) return reply(401, { error: "Locked." });
      const rec = await store.get("latest", { type: "json" });
      return rec ? reply(200, rec.data) : reply(404, { error: "No update has arrived yet." });
    }
    if (event.httpMethod !== "POST") return reply(405, { error: "Method not allowed" });
    if ((event.body || "").length > MAX_BYTES) return reply(413, { error: "Too large" });
    let p;
    try { p = JSON.parse(event.body || "{}") || {}; } catch (e) { return reply(400, { error: "Bad JSON" }); }

    if (p.action === "unlock") {
      if (!password()) return reply(503, { error: "The password isn't set up yet." });
      const ip = h["x-nf-client-connection-ip"] || "unknown";
      const id = "tries:" + crypto.createHash("sha256").update(ip).digest("hex").slice(0, 32);
      let t = await store.get(id, { type: "json" });
      if (!t || now > t.until) t = { n: 0, until: now + WINDOW };
      if (t.n >= MAX_TRIES) return reply(429, { error: "Too many tries. Wait 15 minutes." }, { "Retry-After": "900" });
      if (!same(p.password || "", password())) {
        t.n++; await store.setJSON(id, t);
        return reply(401, { error: "That password didn't work." });
      }
      await store.delete(id);
      return reply(200, { token: signToken(now) });
    }

    if (p.action === "publish") {
      if (!PUBLIC_KEY) return reply(503, { error: "Uploads aren't set up yet." });
      let ok = false;
      try {
        const key = crypto.createPublicKey({ key: Buffer.from(PUBLIC_KEY, "base64"), format: "der", type: "spki" });
        ok = typeof p.body === "string" && crypto.verify(null, Buffer.from(p.body), key, Buffer.from(String(p.sig || ""), "base64"));
      } catch (e) {}
      if (!ok) return reply(401, { error: "Bad signature" });
      const b = JSON.parse(p.body);
      if (b.for !== "bullruniq-agents" || !(Math.abs(now - b.at) < MAX_SKEW) || !b.data || !Array.isArray(b.data.coins)) return reply(400, { error: "Bad update" });
      const old = await store.get("latest", { type: "json" });
      if (old && old.at >= b.at) return reply(409, { error: "Older than the saved update" });
      await store.setJSON("latest", { at: b.at, data: b.data });
      return reply(200, { ok: true, asof: b.data.asof });
    }
    return reply(400, { error: "Unknown action" });
  } catch (e) {
    console.log("[agents] error:", e.message);
    return reply(500, { error: "Something went wrong. Try again shortly." });
  }
};

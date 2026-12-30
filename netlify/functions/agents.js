// BullrunIQ — private Agents tab.
//   POST {action:"setup", body, sig, password}        → creates or replaces the password, returns { token }
//   POST {action:"unlock", password}                  → { token } valid 30 days
//   GET  (Authorization: Bearer <token>)              → the latest agent data
//   POST {action:"publish", body, sig}                → nightly update
// Setup links and updates are signed on the owner's computer; only the public half of that key is here.
// The password is kept as a salted scrypt hash in Blobs, next to the data, never in this public repo.
// Replacing the password signs every device out. Blobs reads can lag about a minute behind writes.
const crypto = require("crypto");
const { json } = require("./_lib");

const PUBLIC_KEY = process.env.AGENTS_PUBLIC_KEY || "MCowBQYDK2VwAyEA/j1SkSNJwzmR8AiXRoVGYIs/iUdoeQYNEe6XzWuoBQU="; // base64 SPKI, Ed25519
const MAX_BYTES = 1024 * 1024;
const HOUR = 36e5, DAY = 864e5, WINDOW = 15 * 60000, MAX_TRIES = 8, MAX_SKEW = 10 * 60000;
const HEAD = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
const reply = (code, obj, extra) => json(code, obj, Object.assign({}, HEAD, extra));

const scrypt = (pw, salt) => new Promise((ok, no) => crypto.scrypt(String(pw).normalize("NFKC"), salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (e, k) => (e ? no(e) : ok(k.toString("base64")))));
const tokenKey = (rec) => crypto.createHash("sha256").update("agents-token:" + rec.hash).digest();
function signedByOwner(p) {
  try {
    const key = crypto.createPublicKey({ key: Buffer.from(PUBLIC_KEY, "base64"), format: "der", type: "spki" });
    return typeof p.body === "string" && crypto.verify(null, Buffer.from(p.body), key, Buffer.from(String(p.sig || ""), "base64"));
  } catch (e) { return false; }
}
const same = (a, b) => {
  const h = (x) => crypto.createHash("sha256").update(String(x)).digest();
  return crypto.timingSafeEqual(h(a), h(b));
};
const mac = (s, rec) => crypto.createHmac("sha256", tokenKey(rec)).update(s).digest("base64url");
function signToken(now, rec) { const e = String(now + 30 * DAY); return e + "." + mac(e, rec); }
function validToken(tok, now, rec) {
  const m = /^(\d{13})\.([\w-]+)$/.exec(tok || "");
  return !!m && same(mac(m[1], rec), m[2]) && Number(m[1]) > now;
}

exports.handler = async function (event) {
  const now = Date.now(), h = event.headers || {};
  const blobs = require("@netlify/blobs");
  try { blobs.connectLambda(event); } catch (e) {}
  let store;
  try { store = blobs.getStore("agents"); } catch (e) { return reply(500, { error: "Storage unavailable. Try again shortly." }); }

  try {
    if (event.httpMethod === "GET") {
      const pass = await store.get("password", { type: "json" });
      if (!pass) return reply(503, { error: "No password has been created yet." });
      if (!validToken((h.authorization || h.Authorization || "").replace(/^Bearer\s+/i, "").trim(), now, pass)) return reply(401, { error: "Locked." });
      const rec = await store.get("latest", { type: "json" });
      return rec ? reply(200, rec.data) : reply(404, { error: "No update has arrived yet." });
    }
    if (event.httpMethod !== "POST") return reply(405, { error: "Method not allowed" });
    if ((event.body || "").length > MAX_BYTES) return reply(413, { error: "Too large" });
    let p;
    try { p = JSON.parse(event.body || "{}") || {}; } catch (e) { return reply(400, { error: "Bad JSON" }); }

    if (p.action === "setup") {
      if (!signedByOwner(p)) return reply(401, { error: "This setup link isn't valid. Ask for a new one." });
      const b = JSON.parse(p.body);
      if (b.for !== "bullruniq-agents-setup" || !(b.at <= now + MAX_SKEW) || !(now - b.at < HOUR)) return reply(400, { error: "This setup link has expired. Ask for a new one." });
      const old = await store.get("password", { type: "json" });
      if (old && old.link >= b.at) return reply(409, { error: "This setup link was already used. Ask for a new one." });
      if (typeof p.password !== "string" || p.password.length < 12 || p.password.length > 200) return reply(400, { error: "Use at least 12 characters." });
      const salt = crypto.randomBytes(16).toString("base64"), rec = { salt, hash: await scrypt(p.password, salt), link: b.at };
      await store.setJSON("password", rec);
      return reply(200, { token: signToken(now, rec) });
    }

    if (p.action === "unlock") {
      const pass = await store.get("password", { type: "json" });
      if (!pass) return reply(503, { error: "No password has been created yet." });
      const ip = h["x-nf-client-connection-ip"] || "unknown";
      const id = "tries:" + crypto.createHash("sha256").update(ip).digest("hex").slice(0, 32);
      let t = await store.get(id, { type: "json" });
      if (!t || now > t.until) t = { n: 0, until: now + WINDOW };
      if (t.n >= MAX_TRIES) return reply(429, { error: "Too many tries. Wait 15 minutes." }, { "Retry-After": "900" });
      if (String(p.password || "").length > 200 || !same(await scrypt(p.password || "", pass.salt), pass.hash)) {
        t.n++; await store.setJSON(id, t);
        return reply(401, { error: "That password didn't work." });
      }
      await store.delete(id);
      return reply(200, { token: signToken(now, pass) });
    }

    if (p.action === "publish") {
      if (!signedByOwner(p)) return reply(401, { error: "Bad signature" });
      const b = JSON.parse(p.body);
      if (b.for !== "bullruniq-agents" || !(Math.abs(now - b.at) < MAX_SKEW) || !b.data || !Array.isArray(b.data.coins)) return reply(400, { error: "Bad update" });
      const old = await store.get("latest", { type: "json" });
      if (old && old.at >= b.at) return reply(409, { error: "Older than the saved update" });
      // Agents 1 and Agents 2 share this record: an update without stocks keeps the last ones
      if (!b.data.stocks && old && old.data && old.data.stocks) b.data.stocks = old.data.stocks;
      await store.setJSON("latest", { at: b.at, data: b.data });
      return reply(200, { ok: true, asof: b.data.asof });
    }
    return reply(400, { error: "Unknown action" });
  } catch (e) {
    console.log("[agents] error:", e.message);
    return reply(500, { error: "Something went wrong. Try again shortly." });
  }
};

// T43 Money — passwordless login for admins only.
//   POST {action:"request", email}       → emails a 6-digit code (Resend), valid 15 min
//   POST {action:"verify",  email, code} → returns a signed 30-day token
// Codes are only sent to emails in T43_ADMIN_EMAILS. Anyone else gets the same
// "code sent" reply, so the page doesn't reveal who is on the list.

const crypto = require("crypto");
const { secretKey, signToken, json, isValidEmail, admins } = require("./_lib");

const HEAD = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
const reply = (code, obj, extra) => json(code, obj, { ...HEAD, ...(extra || {}) });
const sha = (s) => crypto.createHmac("sha256", secretKey()).update(s).digest("hex");

exports.handler = async function (event) {
  if (event.httpMethod !== "POST") return reply(405, { error: "Method not allowed" });
  if (!secretKey()) return reply(500, { error: "Login isn't set up yet (add AUTH_SECRET in Netlify)." });
  if (!admins().length) return reply(503, { error: "Login isn't set up yet (add T43_ADMIN_EMAILS in Netlify)." });
  if ((event.body || "").length > 2048) return reply(413, { error: "Too large" });
  let p = {};
  try { p = JSON.parse(event.body || "{}") || {}; } catch (e) {}
  const email = String(p.email || "").trim().toLowerCase();
  if (!isValidEmail(email)) return reply(400, { error: "Enter a valid email." });
  const allowed = admins().includes(email);

  const blobs = require("@netlify/blobs");
  try { blobs.connectLambda(event); } catch (e) {}
  let store;
  try { store = blobs.getStore("t43-auth"); } catch (e) { return reply(500, { error: "Storage unavailable. Try again shortly." }); }

  try {
    if (p.action === "request") {
      if (!allowed) return reply(200, { ok: true });
      const RESEND = process.env.RESEND_API_KEY;
      if (!RESEND) return reply(500, { error: "Email login isn't set up yet (add RESEND_API_KEY in Netlify)." });
      const prev = await store.get(email, { type: "json" });
      if (prev && prev.sent >= 3 && Date.now() < prev.exp) {
        return reply(429, { error: "Too many codes requested. Try again in a few minutes." }, { "Retry-After": String(Math.ceil((prev.exp - Date.now()) / 1000)) });
      }
      const code = String(crypto.randomInt(100000, 1000000));
      await store.setJSON(email, { hash: sha(email + ":" + code), exp: Date.now() + 15 * 60000, tries: 0,
        sent: (prev && Date.now() < prev.exp ? prev.sent || 0 : 0) + 1 });
      const r = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: "Bearer " + RESEND, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: process.env.MAIL_FROM || "T43 Money <brief@bullruniq.com>",
          to: email,
          subject: code + " is your T43 Money login code",
          html: "<div style='font-family:system-ui,sans-serif;padding:32px;text-align:center;color:#13242e'>"
            + "<div style='font-size:20px;font-weight:800;margin-bottom:20px'>T43 Money</div>"
            + "<div style='font-size:14px;color:#4f6370'>Your login code, valid for 15 minutes:</div>"
            + "<div style='font-size:40px;letter-spacing:8px;font-weight:800;margin:12px 0'>" + code + "</div>"
            + "<div style='font-size:12px;color:#4f6370'>Didn't ask for this? Ignore this email.</div></div>",
        }),
      });
      if (!r.ok) return reply(502, { error: "Couldn't send the email. Try again." });
      return reply(200, { ok: true });
    }

    if (p.action === "verify") {
      const rec = allowed ? await store.get(email, { type: "json" }) : null;
      if (!rec || Date.now() > rec.exp) return reply(400, { error: "Code expired or wrong. Request a new one." });
      if (rec.tries >= 5) return reply(429, { error: "Too many attempts. Request a new code." }, { "Retry-After": "900" });
      const got = sha(email + ":" + String(p.code || "").trim());
      if (!crypto.timingSafeEqual(Buffer.from(got), Buffer.from(rec.hash || "".padEnd(64, "0")))) {
        rec.tries = (rec.tries || 0) + 1;
        await store.setJSON(email, rec);
        return reply(400, { error: "Wrong code. Check the email and try again." });
      }
      await store.delete(email);
      return reply(200, { token: signToken(email, 30), email });
    }
    return reply(400, { error: "Unknown action" });
  } catch (e) {
    console.log("[t43 auth] error:", e.message);
    return reply(500, { error: "Login hiccup. Try again shortly." });
  }
};

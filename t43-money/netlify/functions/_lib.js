// T43 Money — login token helpers. Same format as BullrunIQ's, but this site has its
// own AUTH_SECRET, so a BullrunIQ login can never open T43 Money.
// Prefixed with _ so Netlify does not treat this file as a function handler.

const crypto = require("crypto");

const secretKey = () => process.env.AUTH_SECRET || null;

function signToken(email, days) {
  const key = secretKey();
  if (!key) throw new Error("AUTH_SECRET not configured");
  const p = Buffer.from(email + "|" + (Date.now() + (days || 30) * 864e5)).toString("base64url");
  return p + "." + crypto.createHmac("sha256", key).update(p).digest("base64url");
}

function verifyToken(tok) {
  try {
    const key = secretKey();
    if (!key || !tok) return null;
    const i = tok.lastIndexOf(".");
    if (i < 1) return null;
    const p = tok.slice(0, i), sig = tok.slice(i + 1);
    const expect = crypto.createHmac("sha256", key).update(p).digest("base64url");
    if (expect.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(expect), Buffer.from(sig))) return null;
    const raw = Buffer.from(p, "base64url").toString("utf8"), j = raw.lastIndexOf("|");
    const email = raw.slice(0, j), exp = parseInt(raw.slice(j + 1), 10);
    return email && exp && Date.now() <= exp ? email : null;
  } catch (e) { return null; }
}

const json = (code, obj, extra) => ({ statusCode: code, headers: { "Content-Type": "application/json", ...(extra || {}) }, body: JSON.stringify(obj) });

// Single address only, so a crafted value can't send a code to two inboxes.
function isValidEmail(s) {
  return typeof s === "string" && s.length >= 3 && s.length <= 200 && /^[^\s@,;<>()[\]\\"]+@[^\s@,;<>()[\]\\"]+\.[^\s@,;<>()[\]\\".]+$/.test(s);
}

const admins = () => String(process.env.T43_ADMIN_EMAILS || "").toLowerCase().split(/[\s,;]+/).filter(Boolean);

module.exports = { secretKey, signToken, verifyToken, json, isValidEmail, admins };

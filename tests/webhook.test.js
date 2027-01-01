// Tests the REAL stripe-webhook verifyStripe. Run: node tests/webhook.test.js
const crypto = require("crypto");
const { verifyStripe } = require("../netlify/functions/stripe-webhook");
let passed = 0, failed = 0;
function assert(c, l) { if (c) { console.log("  ✓ " + l); passed++; } else { console.error("  ✗ FAIL: " + l); failed++; } }
const sign = (t, body, secret) => crypto.createHmac("sha256", secret).update(t + "." + body, "utf8").digest("hex");
const now = () => String(Math.floor(Date.now() / 1000));
const body = '{"id":"evt_1"}';

console.log("--- stripe-webhook verifyStripe ---");
let t = now();
assert(verifyStripe(body, "t=" + t + ",v1=" + sign(t, body, "whsec"), "whsec") === true, "valid signature accepted");
assert(verifyStripe(body, "t=" + t + ",v1=" + sign(t, body, "other"), "whsec") === false, "wrong secret rejected");
assert(verifyStripe(body + "x", "t=" + t + ",v1=" + sign(t, body, "whsec"), "whsec") === false, "tampered body rejected");
assert(verifyStripe(body, "t=" + t + ",v1=" + sign(t, body, "old") + ",v1=" + sign(t, body, "whsec"), "whsec") === true, "rotation: valid sig after a stale one accepted");
assert(verifyStripe(body, "t=" + t + ",v1=" + sign(t, body, "whsec") + ",v1=" + sign(t, body, "old"), "whsec") === true, "rotation: valid sig before a stale one accepted");
assert(verifyStripe(body, "t=" + t + ",v1=abc", "whsec") === false, "short signature rejected without throwing");
const old = String(Math.floor(Date.now() / 1000) - 3600);
assert(verifyStripe(body, "t=" + old + ",v1=" + sign(old, body, "whsec"), "whsec") === false, "replay older than 5 min rejected");
assert(verifyStripe(body, "", "whsec") === false && verifyStripe(body, "t=" + t + ",v1=x", "") === false, "missing header/secret rejected");
console.log("\nResults: " + passed + " passed, " + failed + " failed");
process.exit(failed ? 1 : 0);

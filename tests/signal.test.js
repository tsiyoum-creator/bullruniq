// Tests against the REAL modules (not copies): profitSignal and sync validation.
let passed = 0, failed = 0;
function assert(c, l) { if (c) { console.log("  ✓ " + l); passed++; } else { console.error("  ✗ FAIL: " + l); failed++; } }

const alerts = require("../netlify/functions/alerts");
const sync = require("../netlify/functions/sync");

console.log("\n--- profitSignal ---");
const ps = alerts.profitSignal;
assert(ps(0, 10).action === "hold", "no avg cost -> hold");
assert(ps(100, 90).action === "hold", "below cost -> hold");
assert(ps(100, 120, 0, 0, "liquidity").action === "hold", "+20% no rung -> hold");
assert(ps(100, 126, 0, 0, "liquidity").action === "trim", "+26% hits first rung -> trim");
assert(ps(100, 116, 0, 0, "longend").action === "trim", "longend regime rungs tighter (+15%)");
assert(ps(100, 150, 140).action === "take-profit", "price >= tp -> take-profit");
assert(ps(100, 95, 140, 94).action === "exit-risk", "within 3% of stop -> exit-risk");
assert(ps(100, 115, 125).action === "approaching", "within 10% of tp -> approaching");
assert(Math.abs(ps(100, 110, 0, 0, "liquidity").nextRungPrice - 125) < 1e-9, "next rung price reported");
assert(ps(100, 90, 140, 94).action === "exit-risk", "price below stop -> exit-risk (was hold)");
assert(ps(100, 94, 140, 94).action === "exit-risk" && /breached/.test(ps(100, 94, 140, 94).reason), "price at stop -> breached message");
assert(ps(100, 130, 0, 0, "liquidity").suggestedTrimPct === 25, "one rung -> 25% cumulative trim");
assert(ps(100, 400, 0, 0, "liquidity").suggestedTrimPct === 100, "all rungs -> 100% cumulative trim");

console.log("\n--- sync validateUserData bounds ---");
const v = sync.validateUserData;
assert(v({ port: { crypto: [{ ticker: "BTC", qty: 1, avg: 50000 }] } }) === true, "normal holding ok");
assert(v({ port: { crypto: [{ ticker: "BTC", qty: 1e15 }] } }) === false, "absurd qty rejected");
assert(v({ port: { crypto: [{ ticker: "BTC", tp: Infinity }] } }) === false, "Infinity tp rejected");
assert(v({ wl: [{ ticker: "ETH", sellTarget: 1e13 }] }) === false, "absurd sellTarget rejected");
assert(v({ wl: [{ ticker: "ETH", targetPrice: -1 }] }) === false, "negative targetPrice rejected");

console.log("\nResults: " + passed + " passed, " + failed + " failed");
if (failed) process.exit(1);

// Tests the REAL alerts.js exports (not a copy). Run: node tests/ladder.test.js
const { computeLadder, shouldResetLadder, regimeLadderRungs } = require("../netlify/functions/alerts");
let passed = 0, failed = 0;
function assert(c, l) { if (c) { console.log("  ✓ " + l); passed++; } else { console.error("  ✗ FAIL: " + l); failed++; } }
const approx = (a, b) => Math.abs(a - b) < 1e-6;

console.log("--- alerts.js (real module): computeLadder nextRung ---");
const l = computeLadder(100, 8, 130, "longend"); // rungs 15/30/60/100 → hits 15,30
assert(l.hits.length === 2, "longend +30% hits two rungs");
assert(l.nextRung && l.nextRung.pct === 60, "next rung is +60%");
assert(approx(l.nextRungAwayPct, (160 / 130 - 1) * 100), "distance to next rung computed from current price");
const all = computeLadder(100, 8, 400, "liquidity");
assert(all.hits.length === 4 && all.nextRung === null && all.nextRungAwayPct === null, "all rungs hit → no next rung");
assert(computeLadder(100, 8, 105, "longend") === null, "gain <10% → null");
assert(computeLadder(100, 0, 150, "longend") === null, "zero qty → null");
assert(shouldResetLadder(100, 105, 2) === true, "reset when gain falls below 10%");
assert(shouldResetLadder(100, 120, 2) === false, "no reset at +20%");
assert(regimeLadderRungs("squeeze")[0] === 15 && regimeLadderRungs("unknown")[0] === 25, "regime rungs");
console.log("\nResults: " + passed + " passed, " + failed + " failed");
process.exit(failed ? 1 : 0);

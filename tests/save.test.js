// The page must explain every save the server refuses. Run: node tests/save.test.js
const fs = require("fs"), path = require("path"), root = path.join(__dirname, "..");
const { validateUserData } = require("../netlify/functions/sync");
let passed = 0, failed = 0;
function assert(c, l) { if (c) { console.log("  ✓ " + l); passed++; } else { console.error("  ✗ FAIL: " + l); failed++; } }
const html = fs.readFileSync(path.join(root, "platform.html"), "utf8");
const grab = (n) => html.match(new RegExp("function " + n + "\\([\\s\\S]*?\\n}\\n"))[0];
const { badTicker, saveProblem } = new Function(grab("badTicker") + grab("saveProblem") + "return{badTicker:badTicker,saveProblem:saveProblem};")();

console.log("--- save warning matches the server's ticker rule ---");
for (const t of ["BTC", "BRK.B", "my-coin", "", "BTC/USD", "MY COIN", "$BTC", "A".repeat(21)]) {
  const port = { crypto: [{ ticker: "ETH", qty: 1 }, { ticker: t, qty: 1 }], stocks: [], cash: 0 }, wl = [{ ticker: t }];
  assert(validateUserData({ port }) === !badTicker(port, []), "holding " + JSON.stringify(t) + " agrees");
  assert(validateUserData({ wl }) === !badTicker(null, wl), "watchlist " + JSON.stringify(t) + " agrees");
}
assert(saveProblem(400, { crypto: [{ ticker: "MY COIN" }] }, []).includes("MY COIN"), "warning names the ticker");
for (const s of [0, 400, 401, 413, 500]) assert(saveProblem(s, null, null).length > 20, "status " + s + " has a message");

console.log("--- MACRO_TAGS has no duplicate keys ---");
const keys = (fs.readFileSync(path.join(root, "macro.js"), "utf8").match(/var MACRO_TAGS\s*=\s*\{([\s\S]*?)\n\};/)[1].match(/^\s+[A-Z0-9]+(?=\s*:)/gm) || []).map((k) => k.trim());
assert(keys.length > 50 && new Set(keys).size === keys.length, keys.length + " coin tags, all different");
console.log("\nResults: " + passed + " passed, " + failed + " failed");
process.exit(failed ? 1 : 0);

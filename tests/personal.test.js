// Personal version: owner-only AI limit, and sales parts behind one switch. Run: node tests/personal.test.js
const fs = require("fs"), path = require("path");
const { planFor, isOwner, PLAN_DAILY_CAPS } = require("../netlify/functions/_lib");
const page = fs.readFileSync(path.join(__dirname, "../platform.html"), "utf8");
let pass = 0, fail = 0;
const assert = (ok, name) => { ok ? pass++ : fail++; console.log((ok ? "  ✓ " : "  ✗ ") + name); };
const store = (rec) => () => ({ get: async () => rec });
const saved = process.env.OWNER_EMAIL;

(async () => {
  console.log("--- personal version ---");
  delete process.env.OWNER_EMAIL;
  assert(!isOwner("") && !isOwner(undefined) && !isOwner("me@example.com"), "no OWNER_EMAIL: nobody is the owner");
  assert((await planFor("me@example.com", store(null))) === "free", "no OWNER_EMAIL: plan stays free");
  process.env.OWNER_EMAIL = "  ";
  assert(!isOwner("") && !isOwner("  "), "blank OWNER_EMAIL: nobody is the owner");
  process.env.OWNER_EMAIL = " Me@Example.com ";
  assert((await planFor("me@example.com", store(null))) === "owner", "owner's sign-in gets the owner plan");
  assert((await planFor("me@example.com.evil.com", store(null))) === "free", "lookalike email stays free");
  assert((await planFor("other@example.com", store({ status: "active", tier: "pro" }))) === "pro", "other plans unchanged");
  assert(PLAN_DAILY_CAPS.owner > PLAN_DAILY_CAPS.free, "owner has a higher daily cap, but still a cap");
  if (saved === undefined) delete process.env.OWNER_EMAIL; else process.env.OWNER_EMAIL = saved;

  assert(/var SALES_ON=false;/.test(page), "sales parts are off");
  assert(!/\$1M|Subscription Revenue|Affiliate Revenue/.test(page), "sales projections are gone");

  const src = page.match(/function dayChg\(h\)\{.*\}/)[0];
  const chg = new Function("chof", "pof", src + ";return dayChg({qty:2});");
  assert(Math.abs(chg(() => 10, () => 110) - 20) < 1e-9, "up 10% to $110, 2 held: +$20");
  assert(Math.abs(chg(() => -50, () => 50) + 100) < 1e-9, "down 50% to $50, 2 held: -$100");
  assert(chg(() => null, () => 50) === 0 && chg(() => -100, () => 0) === 0, "no change data, or -100%: 0");
  console.log("Results: " + pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
})();

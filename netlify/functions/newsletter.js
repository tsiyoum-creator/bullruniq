// BullrunIQ — Daily Brief newsletter (scheduled).

const MAX_SEND = 1000;
const { listAllKeys, signUnsub, esc } = require("./_lib");
function briefToHtml(text) {
  return esc(text)
    .replace(/\*\*(.*?)\*\*/g, "<strong style='color:#f0ece4'>$1</strong>")
    .split(/\n+/)
    .filter(function (l) { return l.trim(); })
    .map(function (l) { return "<p style='margin:0 0 12px;color:#c8c4bc;font-size:15px;line-height:1.7'>" + l.trim() + "</p>"; })
    .join("");
}
function emailHtml(briefHtml, btc, fg, email, dateStr) {
  const token = signUnsub(email);
  const unsub = "https://bullruniq.com/api/unsubscribe?email=" + encodeURIComponent(email) + (token ? "&t=" + encodeURIComponent(token) : "");
  return "<!doctype html><html><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'></head><body style='margin:0;background:#050505;padding:0'>"
    + "<div style='max-width:560px;margin:0 auto;padding:32px 24px;font-family:-apple-system,Segoe UI,Helvetica,sans-serif'>"
    + "<div style='font-family:Georgia,serif;font-size:20px;letter-spacing:2px;color:#f0ece4;margin-bottom:4px'>Bullrun<span style='color:#c9a84c'>IQ</span></div>"
    + "<div style='font-size:11px;letter-spacing:1.5px;text-transform:uppercase;color:#5c574e;margin-bottom:24px'>Daily Brief · " + esc(dateStr) + "</div>"
    + "<div style='display:flex;gap:10px;margin-bottom:24px'>"
    + "<div style='flex:1;background:#111;border:1px solid #1a1a1a;border-radius:8px;padding:12px 14px'><div style='font-size:10px;color:#5c574e;text-transform:uppercase;letter-spacing:1px'>Bitcoin</div><div style='font-size:15px;color:#c9a84c;margin-top:3px'>" + esc(btc) + "</div></div>"
    + "<div style='flex:1;background:#111;border:1px solid #1a1a1a;border-radius:8px;padding:12px 14px'><div style='font-size:10px;color:#5c574e;text-transform:uppercase;letter-spacing:1px'>Fear &amp; Greed</div><div style='font-size:15px;color:#c9a84c;margin-top:3px'>" + esc(fg) + "</div></div>"
    + "</div>"
    + briefHtml
    + "<a href='https://bullruniq.com/platform' style='display:inline-block;background:#c9a84c;color:#000;text-decoration:none;border-radius:4px;padding:14px 32px;font-size:13px;font-weight:600;letter-spacing:1px;text-transform:uppercase;margin:18px 0 8px'>Open your command center →</a>"
    + "<div style='border-top:1px solid #1a1a1a;margin-top:28px;padding-top:18px;font-size:11px;color:#5c574e;line-height:1.6'>"
    + "BullrunIQ provides AI-generated market analysis for educational purposes only. Not financial advice.<br>"
    + "<a href='" + unsub + "' style='color:#8a8278'>Unsubscribe</a> · <a href='https://bullruniq.com' style='color:#8a8278'>bullruniq.com</a>"
    + "</div></div></body></html>";
}

exports.handler = async function (event) {
  try { require("@netlify/blobs").connectLambda(event); } catch (e) {}
  const RESEND = process.env.RESEND_API_KEY;
  const ANTH = process.env.ANTHROPIC_API_KEY;
  const FROM = process.env.NEWSLETTER_FROM || "BullrunIQ <brief@bullruniq.com>";
  if (!RESEND || !ANTH) {
    console.log("[newsletter] skipped — set RESEND_API_KEY and ANTHROPIC_API_KEY to enable.");
    return { statusCode: 200, body: "not configured" };
  }

  // Deduplication guard: skip if already sent today
  const today = new Date().toISOString().slice(0, 10);
  const { getStore } = require("@netlify/blobs");
  try {
    const metaStore = getStore("newsletter-meta");
    const sentMeta = await metaStore.get("sent:" + today, { type: "json" });
    if (sentMeta && sentMeta.sent) {
      console.log("[newsletter] already sent today (" + today + "), skipping duplicate run");
      return { statusCode: 200, body: "already sent today" };
    }
  } catch (e) {}

  const NL_UA = { "User-Agent": "BullrunIQ/1.0 (+https://bullruniq.com)" };
  const NL_TIMEOUT_MS = 6000;
  function nlFetch(url) {
    const ctrl = new AbortController();
    const tid = setTimeout(function () { ctrl.abort(); }, NL_TIMEOUT_MS);
    return fetch(url, { headers: NL_UA, signal: ctrl.signal }).finally(function () { clearTimeout(tid); });
  }
  let btc = "n/a", fg = "n/a";
  try {
    const r = await nlFetch("https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=usd&include_24hr_change=true");
    if (r.ok) {
      const d = await r.json();
      if (d.bitcoin && typeof d.bitcoin.usd_24h_change === "number") {
        btc = "$" + Math.round(d.bitcoin.usd).toLocaleString() + " (" + (d.bitcoin.usd_24h_change >= 0 ? "+" : "") + d.bitcoin.usd_24h_change.toFixed(1) + "%)";
      } else if (d.bitcoin) {
        btc = "$" + Math.round(d.bitcoin.usd).toLocaleString();
      }
    }
  } catch (e) {}
  try {
    const r = await nlFetch("https://api.alternative.me/fng/?limit=1");
    if (r.ok) {
      const d = await r.json();
      if (d.data && d.data[0]) fg = d.data[0].value + " (" + d.data[0].value_classification + ")";
    }
  } catch (e) {}

  // Regime + falsifier watch. Required from macro.js so the email and the app
  // read the SAME data block rather than a drifting duplicate.
  let macroLine = "";
  try {
    const macro = require("../../macro.js");
    const fw = macro.checkFalsifiers();
    const cur = macro.regimeName(macro.MACRO_DATA.current.regime);
    const parts = ["Regime in force: " + cur + " (confidence " + macro.MACRO_DATA.current.confidence + "%), as of " + macro.MACRO_DATA.asOf + "."];
    if (fw.clean) {
      parts.push("No regime threshold has been crossed since the last check — say so plainly and do NOT manufacture an action.");
    } else {
      parts.push("Thresholds crossed: " + fw.trips.map(function (t) { return t.n + " at " + t.v + t.u; }).join("; ") + ".");
    }
    if (fw.soon.length) {
      parts.push("Dated catalysts inside 21 days: " + fw.soon.map(function (s) { return s.n + " in " + s.days + "d"; }).join("; ") + ".");
    }
    macroLine = " " + parts.join(" ");
  } catch (e) { console.log("[newsletter] macro layer unavailable:", e.message); }

  let brief = "";
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": ANTH, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({
        model: "claude-sonnet-5-5",
        max_tokens: 500,
        messages: [{ role: "user", content: "Write the BullrunIQ daily market brief as 4-5 short bullet points. Each bullet: an emoji + a **bold label** + one concrete sentence. Cover: the crypto market backdrop, the BTC trend, one altcoin/sector theme, the biggest risk to watch, and end with the macro regime read. Under 160 words. Educational, not financial advice — do NOT give buy or sell instructions. Use only the figures provided; if something is not given, omit it rather than estimating. Live data: BTC " + btc + ", Fear & Greed " + fg + "." + macroLine + " Date " + new Date().toUTCString() }],
      }),
    });
    const d = await r.json();
    const textBlock = d.content && Array.isArray(d.content) && d.content.find(function (c) { return c && c.type === "text"; });
    brief = (textBlock && textBlock.text) || "";
  } catch (e) { console.log("[newsletter] brief generation failed:", e.message); }
  if (!brief) {
    brief = "📊 **Market check** — AI brief generation failed today; check your portfolio in the command center.\n💡 **Tip** — Review your watchlist targets and ensure your stop-losses are current.\n⚠️ **Reminder** — This is an educational newsletter, not financial advice.";
    console.log("[newsletter] using fallback brief");
  }

  let subs = [];
  try {
    subs = await listAllKeys(getStore("subscribers"));
  } catch (e) { console.log("[newsletter] subscriber list failed:", e.message); }
  if (!subs.length) { console.log("[newsletter] no subscribers yet"); return { statusCode: 200, body: "no subscribers" }; }

  const dateStr = new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
  const subject = "BullrunIQ Daily Brief — " + new Date().toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const briefHtml = briefToHtml(brief);
  const BATCH = 10;
  let sent = 0, failed = 0;
  const batch = subs.slice(0, MAX_SEND);
  if (subs.length > MAX_SEND) console.warn("[newsletter] truncated to " + MAX_SEND + " — " + (subs.length - MAX_SEND) + " subscribers skipped; raise MAX_SEND or paginate");

  // Write the dedup guard BEFORE sending so a Lambda timeout mid-send doesn't
  // cause the full list to be re-emailed on the next scheduled run.
  try {
    const metaStore = getStore("newsletter-meta");
    await metaStore.setJSON("sent:" + today, { sent: true, at: new Date().toISOString() });
  } catch (e) {}

  for (let i = 0; i < batch.length; i += BATCH) {
    const chunk = batch.slice(i, i + BATCH);
    const results = await Promise.allSettled(chunk.map(function (email) {
      const unsubToken = signUnsub(email);
      return fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: "Bearer " + RESEND, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: FROM,
          to: email,
          subject: subject,
          html: emailHtml(briefHtml, btc, fg, email, dateStr),
          headers: {
            "List-Unsubscribe": "<https://bullruniq.com/api/unsubscribe?email=" + encodeURIComponent(email) + (unsubToken ? "&t=" + encodeURIComponent(unsubToken) : "") + ">",
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
          },
        }),
      }).then(function (r) { return r.ok ? "ok" : "err"; });
    }));
    results.forEach(function (r) {
      if (r.status === "fulfilled" && r.value === "ok") sent++; else failed++;
    });
  }

  console.log("[newsletter] sent " + sent + ", failed " + failed + ", of " + subs.length + " subscribers");
  return { statusCode: 200, body: "sent " + sent + "/" + subs.length };
};

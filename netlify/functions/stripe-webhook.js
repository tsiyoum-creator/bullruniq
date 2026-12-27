// BullrunIQ — Stripe webhook.

const crypto = require("crypto");

function verifyStripe(rawBody, sigHeader, secret) {
  if (!sigHeader || !secret) return false;
  // Stripe may send several v1 signatures (e.g. during webhook-secret rotation);
  // a valid match against ANY of them is enough, so collect them all.
  let t = null;
  const v1 = [];
  String(sigHeader).split(",").forEach(function (kv) {
    const i = kv.indexOf("=");
    if (i <= 0) return;
    const k = kv.slice(0, i).trim(), v = kv.slice(i + 1).trim();
    if (k === "t") t = v;
    else if (k === "v1") v1.push(v);
  });
  if (!t || !v1.length) return false;
  const expected = Buffer.from(crypto.createHmac("sha256", secret).update(t + "." + rawBody, "utf8").digest("hex"));
  let match = false;
  for (const sig of v1) {
    const b = Buffer.from(sig);
    if (b.length === expected.length && crypto.timingSafeEqual(expected, b)) match = true;
  }
  if (!match) return false;
  const age = Math.abs(Math.floor(Date.now() / 1000) - parseInt(t, 10));
  return age <= 300;
}

exports.verifyStripe = verifyStripe;

exports.handler = async function (event) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) {
    console.error("[stripe-webhook] STRIPE_WEBHOOK_SECRET not set — rejecting so Stripe retries");
    return { statusCode: 500, body: "webhook secret not configured" };
  }
  const raw = event.isBase64Encoded ? Buffer.from(event.body || "", "base64").toString("utf8") : (event.body || "");
  const h = event.headers || {};
  const sig = h["stripe-signature"] || h["Stripe-Signature"];
  if (!verifyStripe(raw, sig, secret)) {
    return { statusCode: 400, body: "invalid signature" };
  }

  let evt;
  try { evt = JSON.parse(raw); } catch (e) { return { statusCode: 400, body: "bad json" }; }

  try {
    const blobs = require("@netlify/blobs");
    try { blobs.connectLambda(event); } catch (e) {}
    const getStore = blobs.getStore;
    const customers = getStore("customers");
    const obj = (evt.data && evt.data.object) || {};

    async function emailForCustomer(cid) {
      if (!cid) return null;
      const ptr = await customers.get("cid:" + cid, { type: "json" });
      return ptr && ptr.email ? ptr.email : null;
    }
    async function setStatus(cid, status, tier) {
      const email = await emailForCustomer(cid);
      if (!email) return;
      const rec = (await customers.get(email, { type: "json" })) || { email: email };
      rec.status = status;
      rec.updatedAt = new Date().toISOString();
      if (tier) rec.tier = tier;
      await customers.setJSON(email, rec);
      console.log("[stripe-webhook] " + email + " -> " + status + (tier ? " (" + tier + ")" : ""));
    }

    if (evt.type === "checkout.session.completed") {
      const email = ((obj.customer_details && obj.customer_details.email) || obj.customer_email || "").toLowerCase();
      const cid = obj.customer || null;
      if (email) {
        // Merge with existing record so an upgrade doesn't lose prior subscription data.
        const existing = (await customers.get(email, { type: "json" })) || { email: email };
        const updated = Object.assign({}, existing, {
          email: email,
          tier: (["pro", "elite", "advisor"].includes(obj.metadata && obj.metadata.tier) ? obj.metadata.tier : null) || existing.tier || "pro",
          customer: cid || existing.customer,
          subscription: obj.subscription || existing.subscription,
          // Delayed-payment methods report "unpaid" here; don't grant access until invoice.paid.
          status: obj.payment_status === "unpaid" ? "incomplete" : "active",
          updatedAt: new Date().toISOString(),
        });
        await customers.setJSON(email, updated);
        if (cid) await customers.setJSON("cid:" + cid, { email: email });
        try {
          const subs = getStore("subscribers");
          if (!(await subs.get(email, { type: "json" }))) {
            await subs.setJSON(email, { email: email, source: "customer", joinedAt: new Date().toISOString() });
          }
        } catch (e) {}
        console.log("[stripe-webhook] new customer " + email);
      }
    } else if (evt.type === "customer.subscription.deleted") {
      await setStatus(obj.customer, "canceled");
    } else if (evt.type === "customer.subscription.updated") {
      const priceId = obj.items && obj.items.data && obj.items.data[0] && obj.items.data[0].price && obj.items.data[0].price.id;
      let tier;
      if (priceId) {
        if (priceId === process.env.STRIPE_PRICE_ADVISOR) tier = "advisor";
        else if (priceId === process.env.STRIPE_PRICE_ELITE) tier = "elite";
        else if (priceId === process.env.STRIPE_PRICE_PRO) tier = "pro";
        else console.warn("[stripe-webhook] price ID '" + priceId + "' did not match any STRIPE_PRICE_* env var — tier not updated. Set STRIPE_PRICE_PRO, STRIPE_PRICE_ELITE, STRIPE_PRICE_ADVISOR.");
      }
      await setStatus(obj.customer, obj.status || "active", tier);
    } else if (evt.type === "invoice.payment_failed") {
      await setStatus(obj.customer, "past_due");
    } else if (evt.type === "invoice.paid") {
      await setStatus(obj.customer, "active");
    }
  } catch (e) {
    console.error("[stripe-webhook] handler error:", e.message);
    // Return 500 so Stripe retries the event; don't swallow storage failures silently.
    return { statusCode: 500, body: "handler error" };
  }

  return { statusCode: 200, body: "ok" };
};

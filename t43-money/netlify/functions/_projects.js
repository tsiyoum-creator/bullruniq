// T43 Money — the projects revenue is tracked for. Add or remove one here.
// `id` is what goes in each Stripe product's metadata: project=<id>
// Prefixed with _ so Netlify does not treat this file as a function handler.

module.exports = [
  { id: "roofreply", name: "RoofReply" },
  { id: "bullruniq", name: "BullrunIQ" },
  { id: "best-bet", name: "Best Bet Model" },
  { id: "iwill", name: "IWILL Challenge" },
  { id: "riley-kane", name: "Riley Kane" },
  { id: "velcro-records", name: "Velcro Records" },
  { id: "lead-tracker", name: "Lead Tracker" },
  { id: "land-platform", name: "Land Platform" },
  { id: "trading-bot", name: "Trading Bot" },
];

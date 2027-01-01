// BullrunIQ — server-side price alerts (scheduled, see netlify.toml).
// Reads every synced user's watchlist + holdings (Blobs "userdata", written by
// sync.js), batch-fetches live prices from CoinGecko, and emails via Resend when:
//   • BUY alert: watchlist price comes within 2% of their buy target (from above).
//   • SELL alert: watchlist price rises to or above their sellTarget.
//   • STOP alert: a holding falls to/below its stop-loss (portfolio guard).
//   • TP alert: a holding rises to/above its take-profit (portfolio guard).
//   • LADDER alert: a holding crosses a new +25/+50/+100/+200% profit rung vs avg cost.
// server*Alerted flags with ~5% hysteresis prevent repeat emails.
// Crypto tickers only — stock quotes would need per-user broker keys server-side.
// No-ops gracefully until RESEND_API_KEY is set.

const MAX_EMAILS_PER_RUN = 20; // stay well inside Resend free tier
const MAX_EMAILS_PER_USER = 3; // per scheduled run to avoid flooding one inbox
const { listAllKeys, signUnsub, esc } = require("./_lib");

// Shared email chrome: header banner + footer with unsubscribe link.
// Keeps all alert emails visually consistent and centralises the branding markup.
function emailHeader() {
  return "<!doctype html><html><head><meta charset='utf-8'></head><body style='margin:0;background:#050505;padding:40px 24px;font-family:-apple-system,Segoe UI,sans-serif;text-align:center'>"
    + "<div style='font-family:Georgia,serif;font-size:20px;letter-spacing:2px;color:#f0ece4;margin-bottom:24px'>Bullrun<span style='color:#c9a84c'>IQ</span></div>";
}
function emailFooter(unsub) {
  return "<div style='border-top:1px solid #1a1a1a;margin-top:32px;padding-top:16px;font-size:11px;color:#5c574e;line-height:1.6;max-width:420px;margin-left:auto;margin-right:auto'>"
    + "Educational alert, not financial advice.<br><a href='" + unsub + "' style='color:#8a8278'>Unsubscribe from all emails</a></div>"
    + "</body></html>";
}

function unsubUrl(email) {
  const token = signUnsub(email);
  return "https://bullruniq.com/api/unsubscribe?email=" + encodeURIComponent(email) + (token ? "&t=" + encodeURIComponent(token) : "");
}

const CGMAP = {
  BTC:"bitcoin", ETH:"ethereum", SOL:"solana", BNB:"binancecoin", XRP:"ripple",
  ADA:"cardano", DOGE:"dogecoin", AVAX:"avalanche-2", DOT:"polkadot", MATIC:"matic-network",
  LINK:"chainlink", LTC:"litecoin", NEAR:"near", APT:"aptos", SHIB:"shiba-inu",
  UNI:"uniswap", ATOM:"cosmos", TRX:"tron", OP:"optimism", ARB:"arbitrum",
  SUI:"sui", INJ:"injective-protocol", PEPE:"pepe", WIF:"dogwifcoin", TON:"the-open-network",
  XLM:"stellar", HBAR:"hedera-hashgraph", QNT:"quant-network", AERO:"aerodrome-finance",
  ALGO:"algorand", VET:"vechain", FIL:"filecoin", ICP:"internet-computer", RENDER:"render-token",
  FTM:"fantom", CRO:"crypto-com-chain", LDO:"lido-dao", RUNE:"thorchain", SAND:"the-sandbox",
  MANA:"decentraland", AXS:"axie-infinity", GALA:"gala", IMX:"immutable-x", BLUR:"blur",
  SEI:"sei-network", ONDO:"ondo-finance", JUP:"jupiter-exchange-solana", PYTH:"pyth-network",
  JTO:"jito-governance-token", BONK:"bonk", STRK:"starknet", TAO:"bittensor", ETHFI:"ether-fi",
  ENA:"ethena", FLOKI:"floki",
  // 2025–2026 additions
  NOT:"notcoin", WLD:"worldcoin", MEME:"memecoin", TURBO:"turbo", BEAM:"beam",
  BRETT:"brett", MOG:"mog-coin", POPCAT:"popcat", DOGS:"dogs", MAJOR:"major",
  HMSTR:"hamster-kombat", CATS:"cats-in-hats", DEEP:"deepbook-protocol",
  WELL:"moonwell", AAVE:"aave", COMP:"compound-governance-token", MKR:"maker",
  CRV:"curve-dao-token", SNX:"havven", BAL:"balancer", SUSHI:"sushi",
  ZK:"zksync", BLAST:"blast", MODE:"mode", MANTA:"manta-network",
  ALT:"altlayer", ZETA:"zetachain", W:"wormhole", TNSR:"tensor",
  KMNO:"kamino", DRIFT:"drift",
  TIA:"celestia",
  PENDLE:"pendle", EIGEN:"eigenlayer", SAGA:"saga-2",
  PEOPLE:"constitutiondao", DEGEN:"degen-base", HIGHER:"higher",
  MOTHER:"mother-iggy", ANDY:"andy-on-base", TOSHI:"toshi",
  CBBTC:"coinbase-wrapped-btc", WEETH:"wrapped-eeth", WSTETH:"wrapped-staked-ether",
  // Additional tokens (2026)
  VIRTUAL:"virtual-protocol", AI16Z:"ai16z", ARC:"arc", GRIFFAIN:"griffain",
  GOAT:"goat", ZEREBRO:"zerebro", FARTCOIN:"fartcoin", TRUMP:"official-trump",
  MELANIA:"melania-meme", VINE:"vine-coin", AUSD:"agora-dollar",
  USDE:"ethena-usde", SUSDE:"ethena-staked-usde",
  MORPHO:"morpho", EULER:"euler", FLUID:"instadapp-fluid",
  ZORA:"zora-token", DEGEN2:"degen-base-2",
  S:"sonic-3", MON:"monad", MEW:"cat-in-a-dogs-world",
  BOME:"book-of-meme", PONKE:"ponke", RETARDIO:"retardio",
  WOJAK:"wojak", NEIRO:"neiro-ethereum", MOODENG:"moo-deng",
  COW:"cow-protocol", SAFE:"safe", ENS:"ethereum-name-service",
  LPT:"livepeer", OCEAN:"ocean-protocol", FET:"fetch-ai",
  AGIX:"singularitynet",
  // Mid-2026 additions
  HYPE:"hyperliquid", KAITO:"kaito", IP:"story-2", MOVE:"movement-2",
  LAYER:"solayer", ORCA:"orca", PYUSD:"paypal-usd", USUAL:"usual",
  RESOLV:"resolv", INIT:"initia",
  // Late-2026 additions
  BERA:"berachain-bgt", IO:"io-net", GRASS:"grass",
  BANANA:"banana-gun", POL:"matic-network",
  // Q4 2026 additions
  PENGU:"pudgy-penguins", SPX:"spx6900", WEN:"wen-4",
  CETUS:"cetus-protocol", SEND:"send", HAEDAL:"haedal-protocol",
  ZRO:"layerzero", PUFFER:"puffer-finance",
  // Late Q4 2026 additions
  STX:"blockstack", DYDX:"dydx", GMX:"gmx", REZ:"renzo-protocol",
  OSMO:"osmosis", KAVA:"kava", ANKR:"ankr", ROSE:"oasis-network",
  // Nov 2026 additions — trending and high-volume tokens
  CBETH:"coinbase-eth", WBTC:"wrapped-bitcoin", WETH:"weth",
  LRC:"loopring", ENJ:"enjincoin", CKB:"nervos-network",
  SFP:"safepal", MASK:"mask-network", COCOS:"cocos-bcx",
  IOTA:"iota", ZIL:"zilliqa", THETA:"theta-token", TFUEL:"theta-fuel",
  JASMY:"jasmycoin", ATA:"automata", CTSI:"cartesi",
  POLS:"polkastarter", POND:"marlin", RLC:"iexec-rlc",
  WING:"wing-finance", FRONT:"frontier-token",
  SXP:"sxp", BETA:"beta-finance", QUICK:"quick",
  CELR:"celer-network", BAKE:"bakerytoken", BURGER:"burger-swap",
  ELF:"aelf", MBOX:"mobox", NULS:"nuls", WAN:"wanchain",
  ACH:"alchemy-pay", VITE:"vite", RAMP:"ramp",
  MULTI:"multichain", ALPACA:"alpaca-finance",
  // Mid-Nov 2026 additions — gaming, DeFi infrastructure, and L2 tokens
  SCRT:"secret-2", CELO:"celo", METIS:"metis-token",
  HOOK:"hooked-protocol", BICO:"biconomy",
  ACE:"fusionist", PORTAL:"portal-gaming", PIXEL:"pixels",
  GODS:"gods-unchained", PRIME:"echelon-prime",
  AETHIR:"aethir",
  // Late-Nov 2026 additions — Solana DeFi and liquid staking
  RAY:"raydium", MSOL:"marinade-staked-sol", MNDE:"marinade",
  // Nov 26 2026 additions — cross-chain bridges and perp DEX infrastructure
  ACX:"across-protocol", VRTX:"vertex-protocol",
  // Nov 27 2026 additions — Polkadot ecosystem parachains and emerging DeFi
  GLMR:"moonbeam", ACA:"acala", KSM:"kusama", MOVR:"moonriver",
  // Nov 21 2026 additions — Mantle L2, Scroll, Rocket Pool, Convex, Frax ecosystem
  MNT:"mantle", SCRL:"scroll",
  RPL:"rocket-pool", CVX:"convex-finance", FXS:"frax-share",
  LQTY:"liquity", JOE:"joe", RDNT:"radiant-capital",
  SPELL:"spell-token", SILO:"silo-finance", CREAM:"cream-2",
  // Nov 25 2026 additions — AI agents, DePIN, PoW, gaming, and BSC DeFi
  AIXBT:"aixbt-by-virtuals", VANA:"vana", KAS:"kaspa",
  YGG:"yield-guild-games", CAKE:"pancakeswap-token",
  // Nov 28 2026 additions — DEX aggregators, oracle infra, and RWA/stablecoin protocols
  ZRX:"0x", "1INCH":"1inch", PERP:"perpetual-protocol",
  API3:"api3", RSR:"reserve-rights-token", NMR:"numeraire",
  DODO:"dodo-bird", RAI:"reflexer-ungovernance-token",
  // Nov 30 2026 additions — cross-chain bridges, derivatives infra, and PoW-era DeFi
  AURORA:"aurora-near", EVMOS:"evmos",
  TRB:"tellor-tributes", UMA:"uma",
  BADGER:"badger-dao", BOND:"barnbridge",
  SYN:"synapse-2", HOP:"hop-protocol",
  BTRFLY:"butterflydao", INDEX:"index-cooperative",
  CLV:"clover-finance",
  // Dec 1 2026 additions — PoW legacy, L1 ecosystem (duplicates of THETA/IOTA/ANKR/ROSE/KAVA/GMX/DYDX/STX removed)
  BCH:"bitcoin-cash", ETC:"ethereum-classic", XMR:"monero", ZEC:"zcash",
  DASH:"dash", XTZ:"tezos", EOS:"eos",
  ONE:"harmony", FLR:"flare-networks",
  MINA:"mina-protocol", FLOW:"flow",
  // Dec 2 2026 additions — Bitcoin ordinals, NFT infra, and DEX aggregator tokens
  ORDI:"ordi", SATS:"1000sats-ordinals",
  RARI:"rarible", MLN:"melon",
  HFT:"hashflow", SFUND:"seedify-fund",
  BABYDOGE:"baby-doge-coin",
  IOST:"iostoken", WAVES:"waves",
  NANO:"nano", SC:"siacoin",
  ONG:"ontology-gas", ONT:"ontology",
  // Dec 31 2026 additions — ids checked against CoinGecko's coin list
  TBTC:"tbtc", GLM:"golem", BOBA:"boba-network", NFP:"nfprompt-token",
  BTRST:"braintrust", SYRUP:"syrup", TAIKO:"taiko",
};

const CG_UA = process.env.COINGECKO_API_KEY
  ? { "User-Agent": "BullrunIQ/1.0 (+https://bullruniq.com)", "x-cg-pro-api-key": process.env.COINGECKO_API_KEY }
  : { "User-Agent": "BullrunIQ/1.0 (+https://bullruniq.com)" };
const CG_SIMPLE_BASE = process.env.COINGECKO_API_KEY
  ? "https://pro-api.coingecko.com/api/v3"
  : "https://api.coingecko.com/api/v3";

// Returns a CoinGecko-safe ID for a ticker, or null if the ticker cannot be safely resolved.
// Prevents URL injection when tickers are interpolated into CoinGecko API calls.
function cgId(ticker) {
  const upper = String(ticker).toUpperCase();
  if (CGMAP[upper]) return CGMAP[upper];
  const lower = String(ticker).toLowerCase();
  // Only accept CG-safe IDs: lowercase letters, digits, hyphens
  return /^[a-z0-9-]+$/.test(lower) ? lower : null;
}

async function sendEmail(RESEND, to, subject, html, FROM) {
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: "Bearer " + RESEND, "Content-Type": "application/json" },
    body: JSON.stringify({ from: FROM, to: to, subject: subject, html: html }),
  });
  return r.ok;
}

function fp(v) {
  if (typeof v !== "number" || !isFinite(v)) return "n/a";
  const abs = Math.abs(v);
  const formatted = abs >= 1000 ? abs.toLocaleString("en-US", { maximumFractionDigits: 2 }) : abs >= 1 ? abs.toFixed(2) : abs.toFixed(6);
  return (v < 0 ? "-$" : "$") + formatted;
}
function pct(v) {
  if (typeof v !== "number" || !isFinite(v)) return "n/a";
  return (v >= 0 ? "+" : "") + v.toFixed(1) + "%";
}

function buyAlertHtml(w, price, email) {
  const name = esc(w.name || w.ticker);
  const ticker = esc(w.ticker);
  return emailHeader()
    + "<div style='font-size:12px;letter-spacing:2px;text-transform:uppercase;color:#4ade80;margin-bottom:10px'>🎯 Buy zone alert</div>"
    + "<div style='font-family:Georgia,serif;font-size:30px;color:#f0ece4;margin-bottom:8px'>" + ticker + " is at your buy zone</div>"
    + "<div style='color:#8a8278;font-size:15px;line-height:1.7;max-width:400px;margin:0 auto 22px'>" + name + " is now <b style='color:#c9a84c'>" + fp(price) + "</b> — within 2% of your target of <b style='color:#c9a84c'>" + fp(w.targetPrice) + "</b>.</div>"
    + "<a href='https://bullruniq.com/platform' style='display:inline-block;background:#c9a84c;color:#000;text-decoration:none;border-radius:4px;padding:14px 32px;font-size:13px;font-weight:600;letter-spacing:1px;text-transform:uppercase'>Open your command center →</a>"
    + emailFooter(unsubUrl(email));
}

function sellAlertHtml(w, price, gainPct, email) {
  const name = esc(w.name || w.ticker);
  const ticker = esc(w.ticker);
  return emailHeader()
    + "<div style='font-size:12px;letter-spacing:2px;text-transform:uppercase;color:#e05555;margin-bottom:10px'>💰 Profit-taking signal</div>"
    + "<div style='font-family:Georgia,serif;font-size:30px;color:#f0ece4;margin-bottom:8px'>" + ticker + " hit your sell target</div>"
    + "<div style='color:#8a8278;font-size:15px;line-height:1.7;max-width:400px;margin:0 auto 12px'>" + name + " is now <b style='color:#c9a84c'>" + fp(price) + "</b> — reached your profit target of <b style='color:#c9a84c'>" + fp(w.sellTarget) + "</b>.</div>"
    + (gainPct !== null ? "<div style='font-size:13px;color:#4ade80;margin-bottom:22px'>Up <b>" + pct(gainPct) + "</b> from your buy target of " + fp(w.targetPrice) + "</div>" : "<div style='margin-bottom:22px'></div>")
    + "<a href='https://bullruniq.com/platform' style='display:inline-block;background:#e05555;color:#fff;text-decoration:none;border-radius:4px;padding:14px 32px;font-size:13px;font-weight:600;letter-spacing:1px;text-transform:uppercase'>Review your position →</a>"
    + emailFooter(unsubUrl(email));
}

function stopAlertHtml(h, price, email) {
  const name = esc(h.name || h.ticker);
  const ticker = esc(h.ticker);
  const lossPct = h.avg > 0 ? ((price - h.avg) / h.avg * 100) : null;
  return emailHeader()
    + "<div style='font-size:12px;letter-spacing:2px;text-transform:uppercase;color:#e05555;margin-bottom:10px'>⛔ Stop-loss triggered</div>"
    + "<div style='font-family:Georgia,serif;font-size:30px;color:#f0ece4;margin-bottom:8px'>" + ticker + " fell below your stop</div>"
    + "<div style='color:#8a8278;font-size:15px;line-height:1.7;max-width:400px;margin:0 auto 12px'>" + name + " is now <b style='color:#e05555'>" + fp(price) + "</b> — below the stop-loss you set at <b style='color:#c9a84c'>" + fp(h.stop) + "</b>.</div>"
    + (lossPct !== null ? "<div style='font-size:13px;color:#e05555;margin-bottom:22px'>Position is at <b>" + pct(lossPct) + "</b> vs your avg buy of " + fp(h.avg) + "</div>" : "<div style='margin-bottom:22px'></div>")
    + "<a href='https://bullruniq.com/platform' style='display:inline-block;background:#e05555;color:#fff;text-decoration:none;border-radius:4px;padding:14px 32px;font-size:13px;font-weight:600;letter-spacing:1px;text-transform:uppercase'>Review the position now →</a>"
    + emailFooter(unsubUrl(email));
}

function tpAlertHtml(h, price, email) {
  const name = esc(h.name || h.ticker);
  const ticker = esc(h.ticker);
  const gainPct = h.avg > 0 ? ((price - h.avg) / h.avg * 100) : null;
  const value = price * (h.qty || 0);
  return emailHeader()
    + "<div style='font-size:12px;letter-spacing:2px;text-transform:uppercase;color:#4ade80;margin-bottom:10px'>🎯 Take-profit reached</div>"
    + "<div style='font-family:Georgia,serif;font-size:30px;color:#f0ece4;margin-bottom:8px'>" + ticker + " hit your target</div>"
    + "<div style='color:#8a8278;font-size:15px;line-height:1.7;max-width:400px;margin:0 auto 12px'>" + name + " is now <b style='color:#c9a84c'>" + fp(price) + "</b> — at the take-profit you set at <b style='color:#c9a84c'>" + fp(h.tp) + "</b>." + (value > 0 ? " Your position is worth <b style='color:#f0ece4'>" + fp(value) + "</b>." : "") + "</div>"
    + (gainPct !== null ? "<div style='font-size:13px;color:#4ade80;margin-bottom:22px'>Up <b>" + pct(gainPct) + "</b> from your avg buy of " + fp(h.avg) + " — consider locking some in</div>" : "<div style='margin-bottom:22px'></div>")
    + "<a href='https://bullruniq.com/platform' style='display:inline-block;background:#c9a84c;color:#000;text-decoration:none;border-radius:4px;padding:14px 32px;font-size:13px;font-weight:600;letter-spacing:1px;text-transform:uppercase'>Take some profit →</a>"
    + emailFooter(unsubUrl(email));
}

function athProximityAlertHtml(h, price, athPrice, athChangePct, email, athDate) {
  const name = esc(h.name || h.ticker);
  const ticker = esc(h.ticker);
  const gainPct = h.avg > 0 ? ((price - h.avg) / h.avg * 100) : null;
  const value = price * (h.qty || 0);
  const athDateStr = athDate ? " (set " + new Date(athDate).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" }) + ")" : "";
  return emailHeader()
    + "<div style='font-size:12px;letter-spacing:2px;text-transform:uppercase;color:#c9a84c;margin-bottom:10px'>🏔️ Near all-time high</div>"
    + "<div style='font-family:Georgia,serif;font-size:30px;color:#f0ece4;margin-bottom:8px'>" + ticker + " within 10% of its ATH</div>"
    + "<div style='color:#8a8278;font-size:15px;line-height:1.7;max-width:420px;margin:0 auto 12px'>"
    + name + " is at <b style='color:#c9a84c'>" + fp(price) + "</b> — just <b style='color:#c9a84c'>" + Math.abs(athChangePct).toFixed(1) + "%</b> below its all-time high of <b style='color:#f0ece4'>" + fp(athPrice) + "</b><span style='color:#5c574e;font-size:12px'>" + athDateStr + "</span>.</div>"
    + (gainPct !== null ? "<div style='font-size:13px;color:#4ade80;margin-bottom:6px'>Your position is up <b>" + pct(gainPct) + "</b> from your avg cost of " + fp(h.avg) + ".</div>" : "")
    + (value > 0 ? "<div style='font-size:13px;color:#f0ece4;margin-bottom:22px'>Current value: <b>" + fp(value) + "</b></div>" : "<div style='margin-bottom:22px'></div>")
    + "<div style='color:#8a8278;font-size:13px;line-height:1.7;max-width:420px;margin:0 auto 22px'>ATH proximity is historically one of the strongest distribution signals. Consider taking partial profits here if you haven't started yet — the profit-ladder framework suggests selling 25% increments at +25%, +50%, +100%, and +200% from cost.</div>"
    + "<a href='https://bullruniq.com/platform' style='display:inline-block;background:#c9a84c;color:#000;text-decoration:none;border-radius:4px;padding:14px 32px;font-size:13px;font-weight:600;letter-spacing:1px;text-transform:uppercase'>Review your position →</a>"
    + emailFooter(unsubUrl(email));
}

function drawdownAlertHtml(totalValue, peakValue, drawdownPct, email) {
  return emailHeader()
    + "<div style='font-size:12px;letter-spacing:2px;text-transform:uppercase;color:#e05555;margin-bottom:10px'>📉 Portfolio drawdown alert</div>"
    + "<div style='font-family:Georgia,serif;font-size:30px;color:#f0ece4;margin-bottom:8px'>Portfolio down " + drawdownPct.toFixed(0) + "% from peak</div>"
    + "<div style='color:#8a8278;font-size:15px;line-height:1.7;max-width:420px;margin:0 auto 12px'>"
    + "Your tracked crypto portfolio is now <b style='color:#e05555'>" + fp(totalValue) + "</b> — down <b style='color:#e05555'>" + drawdownPct.toFixed(1) + "%</b> from its recent peak of <b style='color:#f0ece4'>" + fp(peakValue) + "</b>. "
    + "A 30%+ drawdown historically marks a significant deleveraging event. Review your stop-loss levels and position sizes.</div>"
    + "<a href='https://bullruniq.com/platform' style='display:inline-block;background:#e05555;color:#fff;text-decoration:none;border-radius:4px;padding:14px 32px;font-size:13px;font-weight:600;letter-spacing:1px;text-transform:uppercase'>Review your portfolio →</a>"
    + emailFooter(unsubUrl(email));
}

function dcaAlertHtml(h, price, downPct, email) {
  const name = esc(h.name || h.ticker);
  const ticker = esc(h.ticker);
  const costBasis = (h.avg || 0) * (h.qty || 0);
  const currentValue = price * (h.qty || 0);
  const unrealisedLoss = currentValue - costBasis;
  // Suggest a 25% DCA add at current price (quarter of existing position value)
  const dcaSize = costBasis > 0 ? costBasis * 0.25 : null;
  const dcaQty = dcaSize && price > 0 ? dcaSize / price : null;
  const blendedAvg = (dcaQty && h.avg && h.qty)
    ? ((h.avg * h.qty + price * dcaQty) / (h.qty + dcaQty))
    : null;
  return emailHeader()
    + "<div style='font-size:12px;letter-spacing:2px;text-transform:uppercase;color:#c9a84c;margin-bottom:10px'>📉 DCA opportunity</div>"
    + "<div style='font-family:Georgia,serif;font-size:30px;color:#f0ece4;margin-bottom:8px'>" + ticker + " down " + downPct.toFixed(0) + "% from your avg cost</div>"
    + "<div style='color:#8a8278;font-size:15px;line-height:1.7;max-width:420px;margin:0 auto 12px'>"
    + name + " is now <b style='color:#c9a84c'>" + fp(price) + "</b> vs your avg cost of <b style='color:#f0ece4'>" + fp(h.avg) + "</b>. "
    + "Unrealised P&L: <b style='color:#e05555'>" + fp(unrealisedLoss) + "</b>.</div>"
    + (dcaQty ? "<div style='color:#8a8278;font-size:13px;line-height:1.7;max-width:420px;margin:0 auto 12px'>A 25% add (~" + dcaQty.toFixed(4) + " " + esc(h.ticker) + " for " + fp(dcaSize) + ") would blend your cost to approx <b style='color:#c9a84c'>" + fp(blendedAvg) + "</b> — only if you still hold conviction and have managed your stop.</div>" : "")
    + "<div style='color:#5c574e;font-size:12px;line-height:1.6;max-width:420px;margin:0 auto 22px'>DCA into a falling knife without a clear thesis or a stop is one of the most common ways investors compound losses. Only add if your original reason to hold is intact.</div>"
    + "<a href='https://bullruniq.com/platform' style='display:inline-block;background:#c9a84c;color:#000;text-decoration:none;border-radius:4px;padding:14px 32px;font-size:13px;font-weight:600;letter-spacing:1px;text-transform:uppercase'>Review your position →</a>"
    + emailFooter(unsubUrl(email));
}

function concentrationAlertHtml(ticker, holdingValue, totalValue, pctOfPortfolio, email) {
  const t = esc(ticker);
  return emailHeader()
    + "<div style='font-size:12px;letter-spacing:2px;text-transform:uppercase;color:#e05555;margin-bottom:10px'>⚠️ Concentration risk</div>"
    + "<div style='font-family:Georgia,serif;font-size:30px;color:#f0ece4;margin-bottom:8px'>" + t + " is " + pctOfPortfolio.toFixed(0) + "% of your portfolio</div>"
    + "<div style='color:#8a8278;font-size:15px;line-height:1.7;max-width:420px;margin:0 auto 22px'>"
    + "Your <b style='color:#c9a84c'>" + t + "</b> position (" + fp(holdingValue) + ") now represents over <b style='color:#e05555'>" + pctOfPortfolio.toFixed(0) + "%</b> of your tracked portfolio (" + fp(totalValue) + " total). "
    + "High concentration in a single asset amplifies both gains and losses — consider whether this aligns with your risk plan.</div>"
    + "<a href='https://bullruniq.com/platform' style='display:inline-block;background:#c9a84c;color:#000;text-decoration:none;border-radius:4px;padding:14px 32px;font-size:13px;font-weight:600;letter-spacing:1px;text-transform:uppercase'>Review your portfolio →</a>"
    + emailFooter(unsubUrl(email));
}

function ladderAlertHtml(h, price, ladder, email) {
  const name = esc(h.name || h.ticker);
  const ticker = esc(h.ticker);
  const sig = profitSignal(h.avg, price, h.tp, h.stop, ladder.regime);
  const rungRows = ladder.rungs.map(function (r) {
    const icon = r.hit ? "✅" : "⬜";
    return "<tr><td style='padding:6px 12px;color:" + (r.hit ? "#4ade80" : "#5c574e") + "'>" + icon + " +" + r.pct + "%</td>"
      + "<td style='padding:6px 12px;color:" + (r.hit ? "#f0ece4" : "#5c574e") + "'>" + fp(r.price) + "</td>"
      + "<td style='padding:6px 12px;color:" + (r.hit ? "#c9a84c" : "#5c574e") + "'>Sell ~" + r.qty.toFixed(4) + " " + esc(h.ticker) + "</td></tr>";
  }).join("");
  return emailHeader()
    + "<div style='font-size:12px;letter-spacing:2px;text-transform:uppercase;color:#4ade80;margin-bottom:10px'>📈 Profit ladder unlocked</div>"
    + "<div style='font-family:Georgia,serif;font-size:30px;color:#f0ece4;margin-bottom:8px'>" + ticker + " is up " + pct(ladder.gainPct) + "</div>"
    + "<div style='color:#8a8278;font-size:15px;line-height:1.7;max-width:420px;margin:0 auto 16px'>" + name + " is now <b style='color:#c9a84c'>" + fp(price) + "</b> vs your avg cost of <b style='color:#f0ece4'>" + fp(h.avg) + "</b>. Consider scaling out in stages to lock in gains:</div>"
    + "<table style='margin:0 auto 14px;border-collapse:collapse;font-size:13px'>" + rungRows + "</table>"
    + "<div style='color:#c9a84c;font-size:13px;margin-bottom:10px'>Signal: " + esc(sig.reason) + "</div>"
    + (ladder.nextRung && ladder.nextRungAwayPct !== null
      ? "<div style='color:#8a8278;font-size:13px;margin:0 auto 22px'>Next rung: <b style='color:#c9a84c'>+" + ladder.nextRung.pct + "%</b> at " + fp(ladder.nextRung.price) + " (" + ladder.nextRungAwayPct.toFixed(1) + "% away)</div>"
      : "<div style='color:#8a8278;font-size:13px;margin:0 auto 22px'>All ladder rungs reached.</div>")
    + "<a href='https://bullruniq.com/platform' style='display:inline-block;background:#c9a84c;color:#000;text-decoration:none;border-radius:4px;padding:14px 32px;font-size:13px;font-weight:600;letter-spacing:1px;text-transform:uppercase'>Review your position →</a>"
    + emailFooter(unsubUrl(email));
}

// regimeLadderRungs returns profit-taking percentages adjusted for the macro regime.
// In "long-end disorder" (rising real yields, dollar strong) risk assets historically
// distribute earlier, so the ladder fires at tighter rungs to lock in gains sooner.
function regimeLadderRungs(regime) {
  if (regime === "longend" || regime === "squeeze") return [15, 30, 60, 100];
  if (regime === "liquidity" || regime === "fiscdom") return [25, 50, 100, 200];
  return [25, 50, 100, 200]; // default for unknown / deflation
}

function computeLadder(avg, qty, price, regime) {
  if (!avg || avg <= 0 || !qty || qty <= 0) return null;
  const gainPct = (price - avg) / avg * 100;
  if (gainPct < 10) return null;
  const rungs = regimeLadderRungs(regime).map(function (pc) {
    const ladderPrice = avg * (1 + pc / 100);
    return { pct: pc, price: ladderPrice, qty: qty * 0.25, hit: price >= ladderPrice };
  });
  const hits = rungs.filter(function (r) { return r.hit; });
  // Next unhit rung + how far price must still rise to reach it — a clearer "what's next" signal.
  const nextRung = rungs.find(function (r) { return !r.hit; }) || null;
  const nextRungAwayPct = nextRung && price > 0 ? (nextRung.price / price - 1) * 100 : null;
  return { gainPct: gainPct, regime: regime, rungs: rungs, hits: hits, nextRung: nextRung, nextRungAwayPct: nextRungAwayPct };
}

// Returns true only if price has dropped far enough below +20% to warrant resetting the ladder.
// Uses 10% hysteresis below the +20% threshold (i.e. must fall below +10% gain) to avoid
// resetting and re-alerting on minor pullbacks to just under +20%.
function shouldResetLadder(avg, price, prevHits) {
  if (!prevHits) return false;
  if (!avg || avg <= 0) return false;
  const gainPct = (price - avg) / avg * 100;
  return gainPct < 10;
}

// profitSignal turns a holding's numbers into one plain-language action so the
// investor knows what to do, not just that a threshold was crossed.
// Returns { action: "hold"|"approaching"|"trim"|"take-profit"|"exit-risk", reason, nextRungPrice }.
function profitSignal(avg, price, tp, stop, regime) {
  avg = Number(avg); price = Number(price); tp = Number(tp); stop = Number(stop);
  if (!(avg > 0) || !(price > 0) || !isFinite(avg) || !isFinite(price)) return { action: "hold", reason: "Not enough data (need avg cost and a live price).", nextRungPrice: null, gainPct: null, tpAwayPct: null };
  // Ignore non-finite / non-positive targets so NaN never leaks into a signal.
  tp = isFinite(tp) && tp > 0 ? tp : 0;
  stop = isFinite(stop) && stop > 0 ? stop : 0;
  const gainPct = (price - avg) / avg * 100;
  const tpAwayPct = tp > 0 ? (tp / price - 1) * 100 : null; // % the price must still rise to reach take-profit
  const rungs = regimeLadderRungs(regime).map(function (pc) { return avg * (1 + pc / 100); });
  const hits = rungs.filter(function (r) { return price >= r; }).length;
  const next = hits < rungs.length ? rungs[hits] : null;
  function out(action, reason) { return { action: action, reason: reason, nextRungPrice: next, gainPct: gainPct, tpAwayPct: tpAwayPct }; }
  // A breached stop is the most urgent signal — previously only the 3% zone *above* the stop
  // fired, so a price that gapped through the stop fell back to "hold".
  if (stop > 0 && price <= stop) return out("exit-risk", "Price is at or below your stop at " + fp(stop) + " — stop level breached.");
  if (stop > 0 && price <= stop * 1.03) return out("exit-risk", "Price is within 3% of your stop at " + fp(stop) + ".");
  if (tp > 0 && price >= tp) return out("take-profit", "Price reached your take-profit of " + fp(tp) + " (" + pct(gainPct) + " vs cost).");
  if (hits > 0) return out("trim", hits + " of " + rungs.length + " profit-ladder rungs hit — trim 25% per rung and let the rest run.");
  if (tp > 0 && price >= tp * 0.9) return out("approaching", "Within 10% of your take-profit at " + fp(tp) + " (" + pct(tpAwayPct) + " to go).");
  return out("hold", gainPct >= 0 ? "Up " + pct(gainPct) + " — no profit target reached yet." : "Below cost basis — no profit-taking signal.");
}

exports.profitSignal = profitSignal;
exports.regimeLadderRungs = regimeLadderRungs;
exports.computeLadder = computeLadder;
exports.shouldResetLadder = shouldResetLadder;
exports.cgId = cgId;

exports.handler = async function (event) {
  const RESEND = process.env.RESEND_API_KEY;
  if (!RESEND) { console.log("[alerts] skipped — RESEND_API_KEY not set"); return { statusCode: 200, body: "not configured" }; }
  const FROM = process.env.NEWSLETTER_FROM || "BullrunIQ <brief@bullruniq.com>";
  // MACRO_REGIME env var lets the ops team encode the current regime without a redeploy.
  // Valid values: longend | squeeze | liquidity | fiscdom | deflation
  const macroRegime = process.env.MACRO_REGIME || "longend";

  const blobs = require("@netlify/blobs");
  try { blobs.connectLambda(event); } catch (e) {}
  let store, users = [];
  try {
    store = blobs.getStore("userdata");
    users = await listAllKeys(store);
  } catch (e) { console.log("[alerts] storage error:", e.message); return { statusCode: 200, body: "storage error" }; }
  if (!users.length) return { statusCode: 200, body: "no users" };

  // Load all users' state in parallel batches; collect crypto tickers that have any target
  const LOAD_BATCH = 20;
  const recs = {};
  const ids = new Set();
  for (let i = 0; i < users.length; i += LOAD_BATCH) {
    const batch = users.slice(i, i + LOAD_BATCH);
    const results = await Promise.allSettled(
      batch.map(function (email) {
        return store.get(email, { type: "json" }).then(function (rec) { return { email: email, rec: rec }; });
      })
    );
    for (const result of results) {
      if (result.status !== "fulfilled") continue;
      const email = result.value.email;
      const rec = result.value.rec;
      const wlist = rec && rec.data && Array.isArray(rec.data.wl) ? rec.data.wl : [];
      const hold = rec && rec.data && rec.data.port && Array.isArray(rec.data.port.crypto) ? rec.data.port.crypto : [];
      const hasWl = wlist.some(function (w) { return w && (w.targetPrice || w.sellTarget); });
      const hasHold = hold.some(function (h) { return h && (h.stop || h.tp || (h.avg && h.qty)); });
      if (hasWl || hasHold) {
        recs[email] = rec;
        wlist.forEach(function (w) {
          if (w && (w.targetPrice || w.sellTarget)) {
            const id = cgId(w.ticker);
            if (id) ids.add(id);
          }
        });
        hold.forEach(function (h) {
          if (h && (h.stop || h.tp || (h.avg && h.qty))) {
            const id = cgId(h.ticker);
            if (id) ids.add(id);
          }
        });
      }
    }
  }
  if (!ids.size) return { statusCode: 200, body: "no targets" };

  // Batch CoinGecko calls at 50 IDs each to stay within URL length limits
  const CG_BATCH = 50;
  const idList = [...ids];
  let prices = {};
  try {
    for (let i = 0; i < idList.length; i += CG_BATCH) {
      const chunk = idList.slice(i, i + CG_BATCH);
      const r = await fetch(
        CG_SIMPLE_BASE + "/simple/price?ids=" + chunk.join(",") + "&vs_currencies=usd",
        { headers: CG_UA }
      );
      if (!r.ok) { console.log("[alerts] CoinGecko error:", r.status); continue; }
      Object.assign(prices, await r.json());
    }
  } catch (e) { console.log("[alerts] price fetch failed:", e.message); return { statusCode: 200, body: "price error" }; }

  // Fetch ATH data for all tracked IDs via /coins/markets (needed for ATH proximity alerts).
  // Separate from the simple/price fetch so a failure here doesn't block price alerts.
  const athData = {};
  try {
    for (let i = 0; i < idList.length; i += CG_BATCH) {
      const chunk = idList.slice(i, i + CG_BATCH);
      const r = await fetch(
        CG_SIMPLE_BASE + "/coins/markets?vs_currency=usd&ids=" + chunk.join(",") + "&sparkline=false",
        { headers: CG_UA }
      );
      if (!r.ok) { console.log("[alerts] CoinGecko ATH fetch error:", r.status); continue; }
      const coins = await r.json();
      if (Array.isArray(coins)) {
        coins.forEach(function (c) {
          if (c.id && typeof c.ath === "number" && typeof c.ath_change_percentage === "number") {
            athData[c.id] = { ath: c.ath, ath_change_pct: c.ath_change_percentage, ath_date: c.ath_date || null };
          }
        });
      }
    }
  } catch (e) { console.log("[alerts] ATH data fetch failed (non-fatal):", e.message); }

  let sent = 0;
  for (const email of Object.keys(recs)) {
    const rec = recs[email];
    let changed = false;
    let sentThisUser = 0;

    // ── Portfolio guard: stop-loss / take-profit / profit-ladder on actual holdings ──
    const hold = rec.data.port && Array.isArray(rec.data.port.crypto) ? rec.data.port.crypto : [];
    for (const h of hold) {
      if (!h) continue;
      const id = cgId(h.ticker);
      const p = id && prices[id] && prices[id].usd;
      if (!p) continue;

      if (h.stop && p <= h.stop && !h.serverStopAlerted && sent < MAX_EMAILS_PER_RUN && sentThisUser < MAX_EMAILS_PER_USER) {
        try {
          const ok = await sendEmail(RESEND, email, "⛔ " + h.ticker + " fell below your stop-loss — now " + fp(p), stopAlertHtml(h, p, email), FROM);
          if (ok) { sent++; sentThisUser++; h.serverStopAlerted = true; changed = true; console.log("[alerts] stop " + email + " " + h.ticker + " @ " + p); }
        } catch (e) { console.log("[alerts] stop email error:", e.message); }
      } else if (h.stop && p >= h.stop * 1.05 && h.serverStopAlerted) {
        h.serverStopAlerted = false; changed = true; // re-arm once price recovers 5% above the stop
      }

      if (h.tp && p >= h.tp && !h.serverTpAlerted && sent < MAX_EMAILS_PER_RUN && sentThisUser < MAX_EMAILS_PER_USER) {
        try {
          const ok = await sendEmail(RESEND, email, "🎯 " + h.ticker + " hit your take-profit — now " + fp(p), tpAlertHtml(h, p, email), FROM);
          if (ok) { sent++; sentThisUser++; h.serverTpAlerted = true; changed = true; console.log("[alerts] tp " + email + " " + h.ticker + " @ " + p); }
        } catch (e) { console.log("[alerts] tp email error:", e.message); }
      } else if (h.tp && p < h.tp * 0.95 && h.serverTpAlerted) {
        h.serverTpAlerted = false; changed = true; // re-arm once price retraces 5% below the target
      }

      // ── Profit-ladder alert: fires when a new rung is crossed (regime-aware thresholds) ──
      if (h.avg && h.qty && sent < MAX_EMAILS_PER_RUN && sentThisUser < MAX_EMAILS_PER_USER) {
        const ladder = computeLadder(h.avg, h.qty, p, macroRegime);
        const prevHits = h.serverLadderHits || 0;
        if (ladder && ladder.hits.length > prevHits) {
          try {
            const ok = await sendEmail(RESEND, email, "📈 " + h.ticker + " profit ladder — up " + pct(ladder.gainPct) + " from your avg cost", ladderAlertHtml(h, p, ladder, email), FROM);
            if (ok) {
              sent++; sentThisUser++;
              h.serverLadderHits = ladder.hits.length;
              changed = true;
              console.log("[alerts] ladder " + email + " " + h.ticker + " " + ladder.hits.length + " rung(s) @ " + p);
            }
          } catch (e) { console.log("[alerts] ladder email error:", e.message); }
        } else if (shouldResetLadder(h.avg, p, prevHits)) {
          // Price dropped well below +10% gain — reset counter with hysteresis
          h.serverLadderHits = 0; changed = true;
        }
      }

      // ── ATH proximity alert: fires when price enters top 10% of all-time high ──
      // ATH zone is one of the strongest historical distribution signals in crypto.
      if (h.avg && h.qty && sent < MAX_EMAILS_PER_RUN && sentThisUser < MAX_EMAILS_PER_USER) {
        const ath = id && athData[id];
        if (ath && ath.ath_change_pct >= -10 && ath.ath_change_pct <= 0) {
          if (!h.serverAthAlerted) {
            try {
              const ok = await sendEmail(RESEND, email, "🏔️ " + h.ticker + " within 10% of its all-time high — profit-taking zone", athProximityAlertHtml(h, p, ath.ath, ath.ath_change_pct, email, ath.ath_date), FROM);
              if (ok) { sent++; sentThisUser++; h.serverAthAlerted = true; changed = true; console.log("[alerts] ath-proximity " + email + " " + h.ticker + " @ " + p + " (" + ath.ath_change_pct.toFixed(1) + "% from ATH)"); }
            } catch (e) { console.log("[alerts] ath proximity email error:", e.message); }
          }
        } else if (ath && ath.ath_change_pct < -20 && h.serverAthAlerted) {
          // Re-arm once price falls more than 20% below ATH (moved out of distribution zone)
          h.serverAthAlerted = false; changed = true;
        }
      }

      // ── DCA opportunity alert: fires when a holding is down 20%+ from avg cost ──
      // Alerts the investor to a potential DCA level and blended-avg math.
      // Fires once per 20% down-step: at -20%, -40%, -60% from avg.
      // Re-arms when price recovers within 10% of the previous alert level.
      if (h.avg && h.qty && sent < MAX_EMAILS_PER_RUN && sentThisUser < MAX_EMAILS_PER_USER) {
        const lossFromAvg = h.avg > 0 ? (h.avg - p) / h.avg * 100 : 0;
        // Compute which -20% rung we're at (1 = -20%, 2 = -40%, 3 = -60%)
        const dcaRung = lossFromAvg >= 60 ? 3 : lossFromAvg >= 40 ? 2 : lossFromAvg >= 20 ? 1 : 0;
        const prevDcaRung = h.serverDcaRung || 0;
        if (dcaRung > 0 && dcaRung > prevDcaRung) {
          try {
            const ok = await sendEmail(RESEND, email, "📉 " + h.ticker + " is down " + lossFromAvg.toFixed(0) + "% from your avg cost — DCA level", dcaAlertHtml(h, p, lossFromAvg, email), FROM);
            if (ok) {
              sent++; sentThisUser++;
              h.serverDcaRung = dcaRung;
              changed = true;
              console.log("[alerts] dca " + email + " " + h.ticker + " down " + lossFromAvg.toFixed(1) + "% @ " + p);
            }
          } catch (e) { console.log("[alerts] dca email error:", e.message); }
        } else if (dcaRung === 0 && prevDcaRung > 0) {
          h.serverDcaRung = 0; changed = true; // re-arm once price recovers above -20% from avg
        }
      }
    }

    // ── Concentration risk alert: fires when one holding exceeds 60% of tracked portfolio ──
    if (sent < MAX_EMAILS_PER_RUN && sentThisUser < MAX_EMAILS_PER_USER) {
      const holdWithPrices = hold.filter(function (h) {
        if (!h || !h.qty) return false;
        const hid = cgId(h.ticker);
        return !!(hid && prices[hid] && prices[hid].usd);
      });
      if (holdWithPrices.length >= 2) {
        const totalValue = holdWithPrices.reduce(function (s, h) {
          const hid = cgId(h.ticker);
          return s + (prices[hid].usd * h.qty);
        }, 0);
        for (const h of holdWithPrices) {
          const hid = cgId(h.ticker);
          const holdVal = prices[hid].usd * h.qty;
          const pctOfPortfolio = totalValue > 0 ? (holdVal / totalValue * 100) : 0;
          if (pctOfPortfolio >= 60 && !h.serverConcentrationAlerted) {
            try {
              const ok = await sendEmail(RESEND, email, "⚠️ " + h.ticker + " is " + pctOfPortfolio.toFixed(0) + "% of your portfolio — concentration risk", concentrationAlertHtml(h.ticker, holdVal, totalValue, pctOfPortfolio, email), FROM);
              if (ok) { sent++; sentThisUser++; h.serverConcentrationAlerted = true; changed = true; console.log("[alerts] concentration " + email + " " + h.ticker + " @ " + pctOfPortfolio.toFixed(0) + "%"); }
            } catch (e) { console.log("[alerts] concentration email error:", e.message); }
          } else if (pctOfPortfolio < 50 && h.serverConcentrationAlerted) {
            h.serverConcentrationAlerted = false; changed = true;
          }
        }
      }
    }

    // ── Portfolio drawdown alert: fires when crypto portfolio drops 30%+ from tracked peak ──
    if (sent < MAX_EMAILS_PER_RUN && sentThisUser < MAX_EMAILS_PER_USER) {
      const pricedHoldings = hold.filter(function (h) {
        if (!h || !h.qty) return false;
        const hid = cgId(h.ticker);
        return !!(hid && prices[hid] && prices[hid].usd);
      });
      if (pricedHoldings.length >= 1) {
        const totalPortValue = pricedHoldings.reduce(function (s, h) {
          return s + (prices[cgId(h.ticker)].usd * h.qty);
        }, 0);
        const prevPeak = rec.data.portfolioPeak || 0;
        if (totalPortValue > prevPeak) {
          rec.data.portfolioPeak = totalPortValue;
          changed = true;
        }
        const peak = rec.data.portfolioPeak || 0;
        if (peak > 0) {
          const drawdownPct = (peak - totalPortValue) / peak * 100;
          if (drawdownPct >= 30 && !rec.data.serverDrawdownAlerted) {
            try {
              const ok = await sendEmail(RESEND, email, "📉 Your portfolio is down " + drawdownPct.toFixed(0) + "% from its peak", drawdownAlertHtml(totalPortValue, peak, drawdownPct, email), FROM);
              if (ok) { sent++; sentThisUser++; rec.data.serverDrawdownAlerted = true; changed = true; console.log("[alerts] drawdown " + email + " down " + drawdownPct.toFixed(1) + "% from peak " + fp(peak)); }
            } catch (e) { console.log("[alerts] drawdown email error:", e.message); }
          } else if (drawdownPct < 15 && rec.data.serverDrawdownAlerted) {
            rec.data.serverDrawdownAlerted = false; changed = true; // re-arm once portfolio recovers to within 15% of peak
          }
        }
      }
    }

    for (const w of rec.data.wl || []) {
      if (!w) continue;
      const id = cgId(w.ticker);
      const p = id && prices[id] && prices[id].usd;
      if (!p) continue; // unknown ticker / stock — skip

      // BUY alert: price within 2% of and at or below the buy target (approaching from above)
      if (w.targetPrice) {
        const dist = Math.abs((w.targetPrice - p) / p * 100);
        if (dist < 2 && p <= w.targetPrice && !w.serverAlerted && sent < MAX_EMAILS_PER_RUN && sentThisUser < MAX_EMAILS_PER_USER) {
          try {
            const ok = await sendEmail(RESEND, email, "🎯 " + w.ticker + " hit your buy zone — now " + fp(p), buyAlertHtml(w, p, email), FROM);
            if (ok) { sent++; sentThisUser++; w.serverAlerted = true; changed = true; console.log("[alerts] buy " + email + " " + w.ticker + " @ " + p); }
          } catch (e) { console.log("[alerts] buy email error:", e.message); }
        } else if (dist >= 2 && w.serverAlerted) {
          w.serverAlerted = false; changed = true; // re-arm once price moves away
        }
      }

      // SELL alert: price at or above the sell target (profit-taking signal)
      if (w.sellTarget && p >= w.sellTarget && !w.serverSellAlerted && sent < MAX_EMAILS_PER_RUN && sentThisUser < MAX_EMAILS_PER_USER) {
        const gainPct = w.targetPrice ? ((w.sellTarget - w.targetPrice) / w.targetPrice * 100) : null;
        try {
          const ok = await sendEmail(RESEND, email, "💰 " + w.ticker + " hit your sell target — now " + fp(p), sellAlertHtml(w, p, gainPct, email), FROM);
          if (ok) { sent++; sentThisUser++; w.serverSellAlerted = true; changed = true; console.log("[alerts] sell " + email + " " + w.ticker + " @ " + p); }
        } catch (e) { console.log("[alerts] sell email error:", e.message); }
      } else if (w.sellTarget && p < w.sellTarget * 0.95 && w.serverSellAlerted) {
        w.serverSellAlerted = false; changed = true; // re-arm once price retraces 5%
      }
    }
    if (changed) { try { await store.setJSON(email, rec); } catch (e) {} }
  }
  console.log("[alerts] done — " + sent + " email(s) sent across " + Object.keys(recs).length + " user(s)");
  return { statusCode: 200, body: "sent " + sent };
};

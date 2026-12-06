// BullrunIQ — market data proxy (/api/market).

const TTL_MS = 10 * 60000;
const CORS = { "Access-Control-Allow-Origin": "*", "Content-Type": "application/json", "Cache-Control": "public, max-age=120", "X-Content-Type-Options": "nosniff" };
// When COINGECKO_API_KEY is set the pro endpoint is used (higher rate limits, no throttling).
const CG_BASE = process.env.COINGECKO_API_KEY
  ? "https://pro-api.coingecko.com/api/v3"
  : "https://api.coingecko.com/api/v3";
const UA = process.env.COINGECKO_API_KEY
  ? { "User-Agent": "BullrunIQ/1.0 (+https://bullruniq.com)", "x-cg-pro-api-key": process.env.COINGECKO_API_KEY }
  : { "User-Agent": "BullrunIQ/1.0 (+https://bullruniq.com)" };

// Stablecoins and wrapped tokens whose volume/market-cap ratio is structurally
// high and carries no directional signal. Excluded from volume_leaders.
const STABLE_AND_WRAPPED_IDS = new Set([
  "tether", "usd-coin", "dai", "binance-usd", "trueusd", "pax-dollar",
  "ethena-usde", "agora-dollar", "paypal-usd", "usual", "resolv",
  "frax", "liquity-usd", "crvusd", "gemini-dollar",
  "wrapped-bitcoin", "coinbase-wrapped-btc", "wrapped-eeth", "wrapped-staked-ether",
  "staked-ether", "rocket-pool-eth", "mantle-staked-ether",
]);

// Shared sector taxonomy — used by both `sectors` and `sector_leaders` endpoints.
const SECTOR_IDS_LIST = [
  "bitcoin", "ethereum", "solana", "avalanche-2", "near", "aptos", "sui",
  "arbitrum", "optimism", "zksync", "starknet",
  "uniswap", "aave", "curve-dao-token", "maker", "pendle", "hyperliquid", "gmx", "dydx",
  "bittensor", "render-token", "fetch-ai",
  "dogecoin", "shiba-inu", "dogwifcoin", "pepe",
  "chainlink", "the-graph", "pyth-network", "celestia",
  "ondo-finance", "usual", "agora-dollar",
  "eigenlayer",
];

const SECTOR_MAP = {
  "bitcoin": "layer1", "ethereum": "layer1", "solana": "layer1", "avalanche-2": "layer1",
  "near": "layer1", "aptos": "layer1", "sui": "layer1",
  "arbitrum": "layer2", "optimism": "layer2", "zksync": "layer2", "starknet": "layer2",
  "uniswap": "defi", "aave": "defi", "curve-dao-token": "defi", "maker": "defi", "pendle": "defi", "hyperliquid": "defi", "gmx": "defi", "dydx": "defi",
  "bittensor": "ai", "render-token": "ai", "fetch-ai": "ai",
  "dogecoin": "meme", "shiba-inu": "meme", "dogwifcoin": "meme", "pepe": "meme",
  "chainlink": "infra", "the-graph": "infra", "pyth-network": "infra", "celestia": "infra",
  "ondo-finance": "rwa", "usual": "rwa", "agora-dollar": "rwa",
  "eigenlayer": "restaking",
};

const SECTOR_LABELS = {
  layer1: "Layer 1", layer2: "Layer 2 / Scaling", defi: "DeFi",
  ai: "AI & Compute", meme: "Meme", infra: "Infrastructure",
  rwa: "Real World Assets", restaking: "Restaking",
};

const UPSTREAM_TIMEOUT_MS = 7000;

async function fetchJson(url, headers) {
  const ctrl = new AbortController();
  const tid = setTimeout(function () { ctrl.abort(); }, UPSTREAM_TIMEOUT_MS);
  try {
    const r = await fetch(url, { headers: headers || UA, signal: ctrl.signal });
    if (!r.ok) throw new Error("upstream " + r.status);
    return r.json();
  } finally {
    clearTimeout(tid);
  }
}

exports.handler = async function (event) {
  const q = event.queryStringParameters || {};
  let upstream, key, ttl = TTL_MS, transform;

  if (q.kind === "top50") {
    upstream = CG_BASE + "/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=50&page=1&sparkline=false&price_change_percentage=30d,200d,1y";
    key = "mkt:top50";
  } else if (q.kind === "top100") {
    upstream = CG_BASE + "/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=100&page=1&sparkline=false&price_change_percentage=30d,200d,1y";
    key = "mkt:top100";
  } else if (q.kind === "gainers" || q.kind === "losers") {
    upstream = CG_BASE + "/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=1&sparkline=false&price_change_percentage=24h";
    key = "mkt:top250";
    const isGainers = q.kind === "gainers";
    transform = function (data) {
      if (!Array.isArray(data)) return data;
      return data
        .filter(function (c) { return c.price_change_percentage_24h != null; })
        .sort(function (a, b) {
          return isGainers
            ? b.price_change_percentage_24h - a.price_change_percentage_24h
            : a.price_change_percentage_24h - b.price_change_percentage_24h;
        })
        .slice(0, 20);
    };
  } else if (q.kind === "trending") {
    upstream = CG_BASE + "/search/trending";
    key = "mkt:trending";
    ttl = 30 * 60000;
    transform = function (data) {
      const coins = (data && data.coins) || [];
      return coins.slice(0, 15).map(function (c) {
        const i = c.item || {};
        return { id: i.id, symbol: (i.symbol || "").toUpperCase(), name: i.name, market_cap_rank: i.market_cap_rank, thumb: i.thumb, price_btc: i.price_btc, score: i.score };
      });
    };
  } else if (q.kind === "fear_greed") {
    // Fear & Greed index. Optional ?limit=N (1–30) controls history depth; default 7.
    const fgLimit = Math.min(30, Math.max(1, parseInt(q.limit, 10) || 7));
    upstream = "https://api.alternative.me/fng/?limit=" + fgLimit;
    key = "mkt:fear_greed:" + fgLimit;
    ttl = 60 * 60000; // hourly — index updates once per day
    transform = function (data) {
      if (!data || !Array.isArray(data.data)) return data;
      return {
        current: data.data[0],
        history: data.data,
      };
    };
  } else if (q.kind === "dominance") {
    upstream = CG_BASE + "/global";
    key = "mkt:dominance";
    ttl = 30 * 60000;
    transform = function (data) {
      const d = (data && data.data) || {};
      return {
        btc_dominance: d.market_cap_percentage && d.market_cap_percentage.btc,
        eth_dominance: d.market_cap_percentage && d.market_cap_percentage.eth,
        total_market_cap_usd: d.total_market_cap && d.total_market_cap.usd,
        total_volume_24h_usd: d.total_volume && d.total_volume.usd,
        active_cryptocurrencies: d.active_cryptocurrencies,
        updated_at: d.updated_at,
      };
    };
  } else if (q.kind === "sectors") {
    // Sector rotation snapshot: representative tokens for major crypto sectors
    upstream = CG_BASE + "/coins/markets?vs_currency=usd&ids=" + SECTOR_IDS_LIST.join(",") + "&sparkline=false&price_change_percentage=7d,30d";
    key = "mkt:sectors";
    ttl = 15 * 60000;
    transform = function (data) {
      if (!Array.isArray(data)) return data;
      const sectors = {};
      for (const k of Object.keys(SECTOR_LABELS)) sectors[k] = { label: SECTOR_LABELS[k], coins: [] };
      data.forEach(function (c) {
        const sectorKey = SECTOR_MAP[c.id] || "layer1";
        if (sectors[sectorKey]) {
          sectors[sectorKey].coins.push({
            id: c.id, symbol: (c.symbol || "").toUpperCase(), name: c.name,
            price: c.current_price,
            change7d: c.price_change_percentage_7d_in_currency,
            change30d: c.price_change_percentage_30d_in_currency,
            marketCap: c.market_cap,
          });
        }
      });
      return Object.fromEntries(
        Object.entries(sectors).map(function ([k, v]) {
          const avg7d = v.coins.length
            ? v.coins.reduce(function (s, c) { return s + (c.change7d || 0); }, 0) / v.coins.length
            : null;
          const avg30d = v.coins.length
            ? v.coins.reduce(function (s, c) { return s + (c.change30d || 0); }, 0) / v.coins.length
            : null;
          return [k, { ...v, avg7d: avg7d, avg30d: avg30d }];
        })
      );
    };
  } else if (q.kind === "ath_nearby") {
    // Coins trading within 20% of their all-time high — key distribution zone during a bull run.
    // A coin in this band has historically been a profit-taking signal; approaching ATH with volume
    // is the strongest short-term sell trigger tracked by this app.
    upstream = CG_BASE + "/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=1&sparkline=false&price_change_percentage=7d,30d";
    key = "mkt:top250_ath";
    ttl = 15 * 60000;
    transform = function (data) {
      if (!Array.isArray(data)) return data;
      return data
        .filter(function (c) {
          // ath_change_percentage is ≤ 0 (e.g. -15 means 15% below ATH)
          return typeof c.ath_change_percentage === "number" && c.ath_change_percentage >= -20;
        })
        .map(function (c) {
          const c7d = c.price_change_percentage_7d_in_currency || 0;
          const c30d = c.price_change_percentage_30d_in_currency || 0;
          return {
            id: c.id,
            symbol: (c.symbol || "").toUpperCase(),
            name: c.name,
            price: c.current_price,
            ath: c.ath,
            ath_change_pct: c.ath_change_percentage,
            market_cap: c.market_cap,
            change_7d: c.price_change_percentage_7d_in_currency,
            change_30d: c.price_change_percentage_30d_in_currency,
            // Momentum score for coins near ATH: a positive value here alongside
            // ath_change_pct near 0 is the strongest profit-taking signal in the app —
            // the coin is approaching its ATH while buyers are still accelerating.
            momentum_score: parseFloat(((c7d * 0.4) + (c30d * 0.6)).toFixed(2)),
          };
        })
        .sort(function (a, b) { return b.ath_change_pct - a.ath_change_pct; });
    };
  } else if (q.kind === "volume_leaders") {
    // Volume leaders: tokens with the highest 24h volume / market cap ratio.
    // A spike here (>50%) often precedes a large directional move.
    upstream = CG_BASE + "/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=1&sparkline=false&price_change_percentage=24h";
    key = "mkt:top250_vol";
    ttl = 15 * 60000;
    transform = function (data) {
      if (!Array.isArray(data)) return data;
      return data
        .filter(function (c) {
          return c.market_cap > 0 && c.total_volume > 0 && !STABLE_AND_WRAPPED_IDS.has(c.id);
        })
        .map(function (c) {
          return {
            id: c.id,
            symbol: (c.symbol || "").toUpperCase(),
            name: c.name,
            price: c.current_price,
            market_cap: c.market_cap,
            volume_24h: c.total_volume,
            volume_mcap_ratio: c.total_volume / c.market_cap,
            change_24h: c.price_change_percentage_24h,
          };
        })
        .sort(function (a, b) { return b.volume_mcap_ratio - a.volume_mcap_ratio; })
        .slice(0, 20);
    };
  } else if (q.kind === "sector_leaders") {
    // Sector leaders: the single strongest-performing token in each crypto sector over 7 days.
    // This gives investors a focused "what is rotating into" view without scanning every coin.
    // Only tokens with market cap > $200M are considered to filter micro-caps.
    upstream = CG_BASE + "/coins/markets?vs_currency=usd&ids=" + SECTOR_IDS_LIST.join(",") + "&sparkline=false&price_change_percentage=7d,30d";
    key = "mkt:sector_leaders";
    ttl = 15 * 60000;
    transform = function (data) {
      if (!Array.isArray(data)) return data;
      const bySector = {};
      data.forEach(function (c) {
        const sk = SECTOR_MAP[c.id] || "layer1";
        if (!bySector[sk]) bySector[sk] = [];
        if (c.market_cap >= 200e6) {
          bySector[sk].push({
            id: c.id,
            symbol: (c.symbol || "").toUpperCase(),
            name: c.name,
            price: c.current_price,
            change7d: c.price_change_percentage_7d_in_currency,
            change30d: c.price_change_percentage_30d_in_currency,
            market_cap: c.market_cap,
          });
        }
      });
      return Object.keys(bySector).map(function (sk) {
        const coins = bySector[sk];
        const sorted = coins.slice().sort(function (a, b) {
          return (b.change7d || -Infinity) - (a.change7d || -Infinity);
        });
        const leader = sorted[0] || null;
        const avg7d = coins.length
          ? coins.reduce(function (s, c) { return s + (c.change7d || 0); }, 0) / coins.length
          : null;
        return { sector: sk, label: SECTOR_LABELS[sk] || sk, leader: leader, avg7d: avg7d, coins: coins.length };
      }).sort(function (a, b) { return (b.avg7d || -Infinity) - (a.avg7d || -Infinity); });
    };
  } else if (q.kind === "momentum") {
    // Momentum filter: coins from the top 250 that are positive over both 7d and 30d.
    // This surfaces assets showing sustained buying pressure across two timeframes,
    // which historically precedes further gains more reliably than 24h-only signals.
    // Ranked by a composite score: (change7d * 0.4) + (change30d * 0.6).
    upstream = CG_BASE + "/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=1&sparkline=false&price_change_percentage=7d,30d";
    key = "mkt:top250_momentum";
    ttl = 15 * 60000;
    transform = function (data) {
      if (!Array.isArray(data)) return data;
      return data
        .filter(function (c) {
          return typeof c.price_change_percentage_7d_in_currency === "number" &&
            typeof c.price_change_percentage_30d_in_currency === "number" &&
            c.price_change_percentage_7d_in_currency > 0 &&
            c.price_change_percentage_30d_in_currency > 0 &&
            c.market_cap > 50e6; // filter micro-caps
        })
        .map(function (c) {
          const change7d = c.price_change_percentage_7d_in_currency;
          const change30d = c.price_change_percentage_30d_in_currency;
          return {
            id: c.id,
            symbol: (c.symbol || "").toUpperCase(),
            name: c.name,
            price: c.current_price,
            market_cap: c.market_cap,
            change_7d: change7d,
            change_30d: change30d,
            momentum_score: (change7d * 0.4) + (change30d * 0.6),
          };
        })
        .sort(function (a, b) { return b.momentum_score - a.momentum_score; })
        .slice(0, 25);
    };
  } else if (q.kind === "trend_reversal") {
    // Trend reversal scanner: coins showing a signal where short-term and medium-term
    // momentum diverge — a potential inflection point indicator for investors.
    // "recovering": 24h > +2% but 7d < -5% → recovering from a recent downtrend.
    // "fading": 24h < -2% but 7d > +5% → momentum fading from a recent uptrend.
    // Micro-caps (market_cap < $50M) excluded to filter noise.
    upstream = CG_BASE + "/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=1&sparkline=false&price_change_percentage=24h,7d,30d";
    key = "mkt:top250_reversal";
    ttl = 15 * 60000;
    transform = function (data) {
      if (!Array.isArray(data)) return data;
      const recovering = [];
      const fading = [];
      data.forEach(function (c) {
        if (!c.market_cap || c.market_cap < 50e6) return;
        const d1 = c.price_change_percentage_24h;
        const d7 = c.price_change_percentage_7d_in_currency;
        if (typeof d1 !== "number" || typeof d7 !== "number") return;
        const item = {
          id: c.id,
          symbol: (c.symbol || "").toUpperCase(),
          name: c.name,
          price: c.current_price,
          market_cap: c.market_cap,
          change_24h: d1,
          change_7d: d7,
          change_30d: c.price_change_percentage_30d_in_currency,
        };
        if (d1 > 2 && d7 < -5) recovering.push(item);
        else if (d1 < -2 && d7 > 5) fading.push(item);
      });
      return {
        recovering: recovering.sort(function (a, b) { return b.change_24h - a.change_24h; }).slice(0, 15),
        fading: fading.sort(function (a, b) { return a.change_24h - b.change_24h; }).slice(0, 15),
      };
    };
  } else if (q.kind === "btc_alt_divergence") {
    // BTC vs altcoin rotation signal: compares BTC 7d/30d performance against
    // broad altcoin basket. A positive alt_outperformance_7d means alts are rotating
    // ahead of BTC — historically the start of altcoin season.
    // Returns btc performance, alt basket performance, and a rotation_signal label.
    upstream = CG_BASE + "/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=50&page=1&sparkline=false&price_change_percentage=7d,30d";
    key = "mkt:btc_alt_divergence";
    ttl = 15 * 60000;
    transform = function (data) {
      if (!Array.isArray(data)) return data;
      const btc = data.find(function (c) { return c.id === "bitcoin"; });
      if (!btc) return { error: "bitcoin data unavailable" };
      const alts = data.filter(function (c) {
        return c.id !== "bitcoin" && c.market_cap > 500e6 &&
          typeof c.price_change_percentage_7d_in_currency === "number" &&
          typeof c.price_change_percentage_30d_in_currency === "number";
      });
      const avg7d = alts.length
        ? alts.reduce(function (s, c) { return s + c.price_change_percentage_7d_in_currency; }, 0) / alts.length
        : null;
      const avg30d = alts.length
        ? alts.reduce(function (s, c) { return s + c.price_change_percentage_30d_in_currency; }, 0) / alts.length
        : null;
      const btc7d = btc.price_change_percentage_7d_in_currency;
      const btc30d = btc.price_change_percentage_30d_in_currency;
      const alt_out_7d = avg7d !== null ? avg7d - btc7d : null;
      const alt_out_30d = avg30d !== null ? avg30d - btc30d : null;
      let rotation_signal = "neutral";
      if (alt_out_7d !== null && alt_out_30d !== null) {
        if (alt_out_7d > 5 && alt_out_30d > 5) rotation_signal = "altseason";
        else if (alt_out_7d > 2) rotation_signal = "alts_leading";
        else if (alt_out_7d < -5 && alt_out_30d < -5) rotation_signal = "btc_dominance";
        else if (alt_out_7d < -2) rotation_signal = "btc_leading";
      }
      return {
        btc: { price: btc.current_price, change_7d: btc7d, change_30d: btc30d, market_cap: btc.market_cap },
        alt_basket: { count: alts.length, avg_change_7d: avg7d !== null ? parseFloat(avg7d.toFixed(2)) : null, avg_change_30d: avg30d !== null ? parseFloat(avg30d.toFixed(2)) : null },
        alt_outperformance_7d: alt_out_7d !== null ? parseFloat(alt_out_7d.toFixed(2)) : null,
        alt_outperformance_30d: alt_out_30d !== null ? parseFloat(alt_out_30d.toFixed(2)) : null,
        rotation_signal: rotation_signal,
        signal_note: {
          altseason: "Alts outperforming BTC strongly on both 7d and 30d — classic altcoin season signal. Historical high-risk/high-reward window for altcoin exposure.",
          alts_leading: "Alts outperforming BTC over 7 days — early rotation signal. Watch for continuation before sizing up.",
          btc_dominance: "BTC strongly outperforming alts on both timeframes — capital flowing into BTC dominance. Risk-off for altcoin positions.",
          btc_leading: "BTC outperforming alts over 7 days — rotation into BTC. Cautious on alt exposure.",
          neutral: "No clear rotation signal between BTC and alts. Wait for divergence to expand before acting.",
        }[rotation_signal],
      };
    };
  } else if (q.kind === "supply_trend") {
    // Stablecoin supply trend: tracks the top stablecoins' combined market cap as a
    // leading indicator for crypto capital formation. Rising stablecoin supply means
    // dry powder is accumulating on the sidelines — historically a bullish precursor
    // 4–8 weeks before an altcoin rally. Falling supply suggests capital is exiting crypto.
    upstream = CG_BASE + "/coins/markets?vs_currency=usd&ids=tether,usd-coin,dai,ethena-usde,paypal-usd,first-digital-usd&sparkline=false&price_change_percentage=7d,30d";
    key = "mkt:supply_trend";
    ttl = 30 * 60000;
    transform = function (data) {
      if (!Array.isArray(data)) return data;
      const stables = data.filter(function (c) { return c.market_cap > 0; });
      const totalSupply = stables.reduce(function (s, c) { return s + (c.market_cap || 0); }, 0);
      const totalVolume = stables.reduce(function (s, c) { return s + (c.total_volume || 0); }, 0);
      const velRatio = totalSupply > 0 ? totalVolume / totalSupply : null;
      let signal = "neutral";
      let signal_note = "Stablecoin supply steady — no strong capital formation signal.";
      if (velRatio !== null) {
        if (velRatio > 0.08) { signal = "high_velocity"; signal_note = "Stablecoin velocity elevated — active movement suggests capital is rotating into risk assets."; }
        else if (velRatio < 0.02) { signal = "accumulating"; signal_note = "Low velocity with large supply — capital parked on sidelines. Historically precedes an altcoin rally within 4–8 weeks."; }
      }
      return {
        total_supply_usd: totalSupply,
        total_volume_24h: totalVolume,
        velocity_ratio: velRatio !== null ? parseFloat(velRatio.toFixed(4)) : null,
        signal: signal,
        signal_note: signal_note,
        stables: stables.map(function (c) {
          return {
            id: c.id,
            symbol: (c.symbol || "").toUpperCase(),
            name: c.name,
            market_cap: c.market_cap,
            volume_24h: c.total_volume,
          };
        }).sort(function (a, b) { return b.market_cap - a.market_cap; }),
      };
    };
  } else if (q.kind === "altcoin_season_index") {
    // Altcoin season index: measures what % of the top 100 coins outperform BTC over 30 days.
    // A reading of 75%+ signals altcoin season (broad alt rotation); 25% or below signals BTC season.
    // This is the standard industry metric used to identify rotation windows.
    upstream = CG_BASE + "/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=100&page=1&sparkline=false&price_change_percentage=30d";
    key = "mkt:altcoin_season_index";
    ttl = 60 * 60000; // hourly — slow-moving indicator
    transform = function (data) {
      if (!Array.isArray(data)) return data;
      const btc = data.find(function (c) { return c.id === "bitcoin"; });
      if (!btc || typeof btc.price_change_percentage_30d_in_currency !== "number") {
        return { error: "bitcoin 30d data unavailable" };
      }
      const btc30d = btc.price_change_percentage_30d_in_currency;
      const eligible = data.filter(function (c) {
        return c.id !== "bitcoin" && typeof c.price_change_percentage_30d_in_currency === "number";
      });
      const outperforming = eligible.filter(function (c) {
        return c.price_change_percentage_30d_in_currency > btc30d;
      });
      const index = eligible.length > 0
        ? Math.round((outperforming.length / eligible.length) * 100)
        : null;
      let signal = "neutral";
      let signal_note = "Mixed market — 25–74% of alts outperforming BTC over 30 days. No dominant rotation signal.";
      if (index !== null) {
        if (index >= 75) { signal = "altseason"; signal_note = "75%+ of top coins outperforming BTC over 30 days — classic altcoin season. Historically the best window for altcoin exposure."; }
        else if (index <= 25) { signal = "btc_season"; signal_note = "Fewer than 25% of top coins outperforming BTC — capital concentrated in Bitcoin. Reduce alt exposure, focus on BTC-correlated assets."; }
      }
      return {
        index: index,
        btc_30d_change: parseFloat(btc30d.toFixed(2)),
        eligible_coins: eligible.length,
        outperforming_btc: outperforming.length,
        signal: signal,
        signal_note: signal_note,
      };
    };
  } else if (q.kind === "dca_opportunity") {
    // DCA opportunity scanner: coins 30–70% below their ATH with a positive 7-day
    // return. The 30–70% band is the typical accumulation zone in a bull market —
    // deep enough to have cleared most leveraged longs, shallow enough that the
    // macro bull case is still intact. A positive 7d signal confirms early buying
    // pressure from the base, which is the minimum confirmation needed before DCA.
    // Coins at >70% drawdown (deeply distressed) and <30% (ATH distribution zone)
    // are excluded deliberately — different risk profiles, different playbooks.
    upstream = CG_BASE + "/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=1&sparkline=false&price_change_percentage=7d,30d";
    key = "mkt:top250_dca";
    ttl = 15 * 60000;
    transform = function (data) {
      if (!Array.isArray(data)) return data;
      return data
        .filter(function (c) {
          return typeof c.ath_change_percentage === "number" &&
            c.ath_change_percentage < -30 &&
            c.ath_change_percentage > -70 &&
            typeof c.price_change_percentage_7d_in_currency === "number" &&
            c.price_change_percentage_7d_in_currency > 0 &&
            c.market_cap > 200e6 &&
            !STABLE_AND_WRAPPED_IDS.has(c.id);
        })
        .map(function (c) {
          const drawdown = Math.abs(c.ath_change_percentage);
          const change7d = c.price_change_percentage_7d_in_currency;
          const change30d = c.price_change_percentage_30d_in_currency || 0;
          // Score rewards early recovery (high 7d) in a deep but not fatal drawdown.
          // Drawdown is normalised to [0,1] over the 30–70% band; 50% drawdown = 0.5 score.
          const drawdownScore = (drawdown - 30) / 40; // 0 = 30% drawdown, 1 = 70% drawdown
          const recoveryScore = Math.min(change7d / 20, 1); // cap at 20% 7d gain
          const dca_score = parseFloat(((drawdownScore * 0.4) + (recoveryScore * 0.6)).toFixed(3));
          return {
            id: c.id,
            symbol: (c.symbol || "").toUpperCase(),
            name: c.name,
            price: c.current_price,
            ath: c.ath,
            ath_change_pct: c.ath_change_percentage,
            drawdown_pct: parseFloat(drawdown.toFixed(1)),
            market_cap: c.market_cap,
            change_7d: change7d,
            change_30d: change30d,
            dca_score: dca_score,
          };
        })
        .sort(function (a, b) { return b.dca_score - a.dca_score; })
        .slice(0, 20);
    };
  } else if (q.kind === "breakout_watch") {
    // Breakout watch: coins within 2% of their all-time high but not yet above it.
    // This is the tightest distribution zone — the coin is testing its ATH.
    // Historically, a confirmed close above ATH on volume is the single strongest
    // continuation signal in crypto. These coins are at a decision point: either
    // they break out or distribution and rejection begin.
    // Investors should watch volume and have a profit-taking plan ready.
    // Note: coins at or above ATH (ath_change_pct >= 0) are shown in new_ath instead.
    upstream = CG_BASE + "/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=1&sparkline=false&price_change_percentage=7d,30d";
    key = "mkt:top250_breakout";
    ttl = 15 * 60000;
    transform = function (data) {
      if (!Array.isArray(data)) return data;
      return data
        .filter(function (c) {
          return typeof c.ath_change_percentage === "number" &&
            c.ath_change_percentage >= -2 &&
            c.ath_change_percentage < 0 &&
            c.market_cap > 100e6 &&
            !STABLE_AND_WRAPPED_IDS.has(c.id);
        })
        .map(function (c) {
          return {
            id: c.id,
            symbol: (c.symbol || "").toUpperCase(),
            name: c.name,
            price: c.current_price,
            ath: c.ath,
            ath_change_pct: c.ath_change_percentage,
            market_cap: c.market_cap,
            volume_24h: c.total_volume,
            change_7d: c.price_change_percentage_7d_in_currency,
            change_30d: c.price_change_percentage_30d_in_currency,
          };
        })
        .sort(function (a, b) { return b.ath_change_pct - a.ath_change_pct; });
    };
  } else if (q.kind === "new_ath") {
    // New ATH scanner: coins trading at or above their all-time high (ath_change_pct >= 0).
    // CoinGecko sets ath_change_percentage to 0 when a coin is exactly at its recorded ATH,
    // and positive values when price exceeds the previously stored ATH record. Including >= 0
    // ensures coins at exactly their ATH are captured — a confirmed close above ATH on volume
    // is the single strongest continuation signal in crypto but also the highest-risk
    // distribution zone. The volume_ratio field confirms whether the break has real buying
    // pressure behind it. A high ratio alongside ath_change_pct >= 0 is the strongest
    // combined signal in this app.
    upstream = CG_BASE + "/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=1&sparkline=false&price_change_percentage=7d,30d";
    key = "mkt:top250_new_ath";
    ttl = 15 * 60000;
    transform = function (data) {
      if (!Array.isArray(data)) return data;
      return data
        .filter(function (c) {
          return typeof c.ath_change_percentage === "number" &&
            c.ath_change_percentage >= 0 &&
            c.market_cap > 100e6 &&
            !STABLE_AND_WRAPPED_IDS.has(c.id);
        })
        .map(function (c) {
          const c7d = c.price_change_percentage_7d_in_currency || 0;
          const c30d = c.price_change_percentage_30d_in_currency || 0;
          return {
            id: c.id,
            symbol: (c.symbol || "").toUpperCase(),
            name: c.name,
            price: c.current_price,
            ath: c.ath,
            ath_change_pct: c.ath_change_percentage,
            market_cap: c.market_cap,
            volume_24h: c.total_volume,
            volume_ratio: c.market_cap > 0 ? parseFloat((c.total_volume / c.market_cap).toFixed(4)) : null,
            change_7d: c7d,
            change_30d: c30d,
          };
        })
        .sort(function (a, b) { return b.ath_change_pct - a.ath_change_pct; });
    };
  } else if (q.ids) {
    const ids = String(q.ids).toLowerCase().split(",")
      .map(function (s) { return s.trim(); })
      .filter(function (s) { return /^[a-z0-9-]{1,50}$/.test(s); })
      .slice(0, 25);
    if (!ids.length) return { statusCode: 400, headers: CORS, body: JSON.stringify({ error: "no valid ids" }) };
    upstream = CG_BASE + "/coins/markets?vs_currency=usd&ids=" + ids.join(",") + "&sparkline=false&price_change_percentage=30d,200d,1y";
    key = "mkt:ids:" + ids.sort().join(",");
  } else {
    return { statusCode: 400, headers: CORS, body: JSON.stringify({ error: "pass kind=top50|top100|gainers|losers|trending|fear_greed|dominance|sectors|volume_leaders|ath_nearby|sector_leaders|momentum|trend_reversal|btc_alt_divergence|supply_trend|altcoin_season_index|dca_opportunity|breakout_watch|new_ath or ids=... (fear_greed accepts optional ?limit=1-30)" }) };
  }

  const blobs = require("@netlify/blobs");
  try { blobs.connectLambda(event); } catch (e) {}
  let cache = null;
  try { cache = blobs.getStore("cache"); } catch (e) {}

  if (cache) {
    try {
      const c = await cache.get(key, { type: "json" });
      if (c && Date.now() - c.at < ttl) {
        const payload = transform ? transform(c.data) : c.data;
        return { statusCode: 200, headers: CORS, body: JSON.stringify(payload) };
      }
    } catch (e) {}
  }

  // fear_greed uses alternative.me which doesn't need auth headers
  const fetchHeaders = (q.kind === "fear_greed") ? {} : UA;

  try {
    const data = await fetchJson(upstream, fetchHeaders);
    if (cache) { try { await cache.setJSON(key, { at: Date.now(), data: data }); } catch (e) {} }
    const payload = transform ? transform(data) : data;
    return { statusCode: 200, headers: CORS, body: JSON.stringify(payload) };
  } catch (err) {
    if (cache) {
      try {
        const c = await cache.get(key, { type: "json" });
        if (c) {
          const payload = transform ? transform(c.data) : c.data;
          const ageMs = Date.now() - (c.at || 0);
          const staleHeaders = { ...CORS, "X-Cache-Status": "STALE", "X-Cache-Age": String(Math.floor(ageMs / 1000)) };
          // Only add _stale to object payloads — spreading an array into {} would
          // produce a broken numeric-keyed object instead of the expected array.
          const body = Array.isArray(payload)
            ? payload
            : (payload && typeof payload === "object" ? { ...payload, _stale: true } : payload);
          return { statusCode: 200, headers: staleHeaders, body: JSON.stringify(body) };
        }
      } catch (e) {}
    }
    return { statusCode: 502, headers: CORS, body: JSON.stringify({ error: "market data unavailable" }) };
  }
};

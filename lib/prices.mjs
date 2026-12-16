// Off-chain price fallbacks, cached 5 minutes: DEX pool prices (GeckoTerminal) for Robinhood Chain tokens
// without a Chainlink feed, and spot prices for gas tokens of non-ETH chains (HYPE, SOL).
const TTL = 300_000;
const cache = new Map();
const cached = async (key, fn) => {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.v;
  const v = await fn();
  cache.set(key, { at: Date.now(), v });
  if (cache.size > 5000) cache.delete(cache.keys().next().value);
  return v;
};
const getJson = async (url) => {
  const r = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`price ${r.status}`);
  return r.json();
};

/** → { [lowercase address]: usd } for tokens on GeckoTerminal network `net`. Missing prices are left out. */
export async function dexPrices(net, addresses) {
  const out = {}; const need = [];
  for (const a of addresses) { const hit = cache.get(`${net}:${a.toLowerCase()}`); if (hit && Date.now() - hit.at < TTL) { if (hit.v != null) out[a.toLowerCase()] = hit.v; } else need.push(a.toLowerCase()); }
  for (let i = 0; i < need.length; i += 30) {
    const chunk = need.slice(i, i + 30);
    try {
      const j = await getJson(`https://api.geckoterminal.com/api/v2/simple/networks/${net}/token_price/${chunk.join(',')}`);
      const p = j?.data?.attributes?.token_prices || {};
      for (const a of chunk) { const v = p[a] != null ? Number(p[a]) : null; cache.set(`${net}:${a}`, { at: Date.now(), v }); if (v != null) out[a] = v; }
    } catch { /* leave unpriced: the UI shows "—" */ }
  }
  return out;
}

/** → { [lowercase address]: { price, reserveUsd, volume24h } } on GeckoTerminal network `net`, cached 5 minutes.
 * Pool depth comes with the price so a thin pool can't turn dust into a fortune. Missing tokens are left out. */
export async function dexQuotes(net, addresses, { timeoutMs = 8000 } = {}) {
  const out = {}; const need = [];
  for (const a of addresses.map((x) => x.toLowerCase())) {
    const hit = cache.get(`q:${net}:${a}`);
    if (hit && Date.now() - hit.at < TTL) { if (hit.v) out[a] = hit.v; } else need.push(a);
  }
  const chunks = [];
  for (let i = 0; i < need.length; i += 30) chunks.push(need.slice(i, i + 30));
  await Promise.all(chunks.map(async (chunk) => {
    try {
      const r = await fetch(`https://api.geckoterminal.com/api/v2/simple/networks/${net}/token_price/${chunk.join(',')}?include_total_reserve_in_usd=true&include_24hr_vol=true`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
      if (!r.ok) throw new Error(`price ${r.status}`);
      const at = (await r.json())?.data?.attributes || {};
      for (const a of chunk) {
        const p = at.token_prices?.[a];
        const v = p != null ? { price: Number(p), reserveUsd: Number(at.total_reserve_in_usd?.[a] ?? 0), volume24h: Number(at.h24_volume_usd?.[a] ?? 0) } : null;
        cache.set(`q:${net}:${a}`, { at: Date.now(), v });
        if (v) out[a] = v;
      }
    } catch { /* leave unpriced: the UI shows "—" */ }
  }));
  return out;
}

/** → { HYPE, SOL } in USD, or nulls. */
export const spot = () => cached('spot', async () => {
  try { const j = await getJson('https://api.coingecko.com/api/v3/simple/price?ids=hyperliquid,solana&vs_currencies=usd'); return { HYPE: j.hyperliquid?.usd ?? null, SOL: j.solana?.usd ?? null }; }
  catch { return { HYPE: null, SOL: null }; }
});

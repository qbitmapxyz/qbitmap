import './http.mjs';
// One-address quantum risk map for Robinhood Chain. Pure reads: no keys, no signatures, no wallet connect.
// Every number comes from an on-chain call (RPC) or a named API; the report says which.
import { RPC, EXPLORER, RH, SEL, TOPIC, COMMON_SPENDERS } from './chain.mjs';
import { rpc, ethCall, hexToBig, hexToNum } from './rpc.mjs';
import { multicall, multicallMany } from './multicall.mjs';
import { dexQuotes } from './prices.mjs';

// Time budgets (ms). The first answer must land in < 3 s; a slow source is reported as "pending", never guessed.
// The work keeps running in the background and fills the cache, so the next scan has it.
export const BUDGET = {
  total: Number(process.env.BUDGET_TOTAL_MS || 2700),     // everything optional must finish by then
  recent: Number(process.env.BUDGET_RECENT_MS || 1300),   // newest-blocks approval scan
  history: Number(process.env.BUDGET_HISTORY_MS || 2000), // full-history indexer (with a key)
  prices: Number(process.env.BUDGET_PRICES_MS || 1800),
};
export const RECENT_WINDOWS = Number(process.env.RECENT_WINDOWS || 4); // × 30,000 blocks ≈ 53 min each
export const safeSymbol = (s) => (s && /^[\x20-\x7e]{1,24}$/.test(s) && !/(https?:|www|\.[a-z]{2,}|\/|@|:|t\.me|claim|visit|airdrop|reward)/i.test(s) ? s.trim() : null);
const within = (p, ms, fallback) => new Promise((res) => {
  const t = setTimeout(() => res({ value: fallback, late: true }), ms);
  p.then((v) => { clearTimeout(t); res({ value: v, late: false }); }, () => { clearTimeout(t); res({ value: fallback, late: false, failed: true }); });
});
const CHAIN_MS = Number(process.env.BUDGET_CHAIN_MS || 10000); // key state + balances: hard cap
export const MIN_POOL_USD = 1000;     // below this a pool price is not counted at all
const THIN_SHARE = 0.25;               // a holding worth > 25% of the pool's depth can't be sold at that price: "estimate"
import { indexerAvailable, approvalHistory } from './indexer.mjs';
import { recentApprovals, storedApprovals, storeOpen, storeStats } from './approvals.mjs';
import { deepStatus } from './deepscan.mjs';
// A full-history walk only counts while the walker runs (DEEP=1); a finished walk is kept either way. Otherwise a paused walk would show a percentage that never moves.
const safeDeep = (a) => { if (!storeOpen()) return null; try { const d = deepStatus(a); return d && (d.status === 'done' || process.env.DEEP === '1') ? d : null; } catch { return null; } };
import { labels } from './labels.mjs';
import { controlOf } from './control.mjs';
import { score } from './score.mjs';
import STOCKS from './stocks.json' with { type: 'json' };

export const isAddress = (s) => typeof s === 'string' && /^0x[0-9a-fA-F]{40}$/.test(s);
const pad = (a) => a.toLowerCase().replace('0x', '').padStart(64, '0');
const word = (hex, i) => hex.slice(2 + i * 64, 2 + (i + 1) * 64);
const MAX160 = (1n << 160n) - 1n;
const UNLIMITED = 1n << 128n; // anything this large is "unlimited" in practice

const TOKENS = [
  { symbol: 'WETH', name: 'Wrapped Ether', address: RH.WETH, decimals: 18 },
  { symbol: 'USDG', name: 'Global Dollar', address: RH.USDG, decimals: 6 },
  ...STOCKS.map((s) => ({ ...s, stock: true })),
];

async function chainlink(feed) {
  const r = await ethCall(RPC, feed, SEL.latestRoundData);
  return { price: Number(hexToBig('0x' + word(r, 1))) / 1e8, updatedAt: hexToNum('0x' + word(r, 3)) };
}

async function basics(address) {
  const [n, code, bal] = await Promise.all([
    rpc(RPC, 'eth_getTransactionCount', [address, 'latest']),
    rpc(RPC, 'eth_getCode', [address, 'latest']),
    rpc(RPC, 'eth_getBalance', [address, 'latest']),
  ]);
  const c = (code || '0x').toLowerCase();
  const delegated = c.startsWith('0xef0100');
  return { nonce: hexToNum(n), isContract: c !== '0x' && !delegated, delegate: delegated ? '0x' + c.slice(8, 48) : null, eth: Number(hexToBig(bal)) / 1e18 };
}

async function balances(address) {
  const res = await multicall(RPC, TOKENS.map((t) => ({ target: t.address, data: SEL.balanceOf + pad(address) })));
  const out = [];
  res.forEach((r, i) => { if (r.ok && r.data.length >= 66) { const raw = hexToBig(r.data.slice(0, 66)); if (raw > 0n) out.push({ ...TOKENS[i], raw }); } });
  return out;
}

// Live allowances for every (token, spender) pair: ERC-20 allowance() directly, and Permit2 sub-allowances for tokens
// that were approved to Permit2. Old Approval events alone prove nothing; only today's on-chain value counts.
function decodeString(hex) {
  try {
    const d = hex.slice(2);
    if (d.length === 64) return Buffer.from(d, 'hex').toString('utf8').replace(/\0+$/, ''); // bytes32 symbols (old tokens)
    const len = Number(BigInt('0x' + d.slice(64, 128)));
    return Buffer.from(d.slice(128, 128 + len * 2), 'hex').toString('utf8');
  } catch { return null; }
}
// Tokens that appear only in approval events (not in our list): read symbol, decimals and the owner's balance on-chain.
async function tokenMeta(owner, addrs) {
  if (!addrs.length) return [];
  const calls = addrs.flatMap((a) => [{ target: a, data: '0x95d89b41' }, { target: a, data: '0x313ce567' }, { target: a, data: SEL.balanceOf + pad(owner) }]);
  const r = await multicallMany(RPC, calls);
  return addrs.map((a, i) => {
    const [s, d, b] = [r[i * 3], r[i * 3 + 1], r[i * 3 + 2]];
    const sym = s?.ok ? decodeString(s.data) : null;
    const dec = d?.ok && d.data.length >= 66 ? Number(hexToBig(d.data.slice(0, 66))) : null;
    // an unlisted token picks its own symbol: keep plain short tickers only, never text that reads as a link or a handle
    const safe = safeSymbol(sym);
    return { address: a, symbol: safe || a.slice(0, 6) + '…', name: safe, decimals: dec != null && dec <= 36 ? dec : 18, decimalsKnown: dec != null && dec <= 36, raw: b?.ok && b.data.length >= 66 ? hexToBig(b.data.slice(0, 66)) : 0n, unlisted: true };
  });
}

// `tokens × spenders` is the broad net (held tokens against the most-approved spenders); `eventPairs` are the exact
// (token, spender, kind) pairs this owner approved according to events. Both are de-duplicated before the calls.
async function liveAllowances(owner, tokens, spenders, eventPairs = []) {
  const seen = new Set();
  const pairs = [];
  const add = (list, t, s, src) => { const k = t.address.toLowerCase() + s.toLowerCase(); if (!list.seen.has(k)) { list.seen.add(k); list.push({ t, s, src }); } };
  pairs.seen = seen;
  for (const e of eventPairs) if (e.kind === 0) add(pairs, e.t, e.s, e.src);
  for (const t of tokens) for (const s of spenders) add(pairs, t, s, 'common');
  const out = [];
  if (pairs.length) {
    const results = await multicallMany(RPC, pairs.map(({ t, s }) => ({ target: t.address, data: SEL.allowance + pad(owner) + pad(s) })));
    results.forEach((r, j) => { if (r?.ok && r.data.length >= 66) { const v = hexToBig(r.data.slice(0, 66)); if (v > 0n) out.push({ kind: 'approve', found: pairs[j].src, token: pairs[j].t, spender: pairs[j].s, raw: v, expires: null }); } });
  }
  const viaPermit2 = out.filter((a) => a.spender.toLowerCase() === RH.PERMIT2.toLowerCase()).map((a) => a.token);
  const p2pairs = []; p2pairs.seen = new Set();
  for (const e of eventPairs) if (e.kind === 1) add(p2pairs, e.t, e.s, e.src);
  for (const t of viaPermit2) for (const s of spenders) if (s.toLowerCase() !== RH.PERMIT2.toLowerCase()) add(p2pairs, t, s, 'common');
  if (p2pairs.length) {
    const now = Math.floor(Date.now() / 1000);
    const res = await multicallMany(RPC, p2pairs.map(({ t, s }) => ({ target: RH.PERMIT2, data: SEL.p2allowance + pad(owner) + pad(t.address) + pad(s) })));
    res.forEach((r, j) => {
      if (!r?.ok || r.data.length < 2 + 64 * 3) return;
      const amt = hexToBig('0x' + word(r.data, 0)); const exp = hexToNum('0x' + word(r.data, 1));
      if (amt > 0n && exp > now) out.push({ kind: 'permit2', found: p2pairs[j].src, token: p2pairs[j].t, spender: p2pairs[j].s, raw: amt, expires: exp < 32503680000 ? exp : null }); // Permit2 lets an expiry be "never" (max uint48); a date past year 3000 is shown as no expiry
    });
  }
  return out;
}

const fmtUnits = (raw, d) => Number(raw) / 10 ** d;

// Which layers of approval search ran for this scan, in words a holder can check. Every layer ends in the same live
// allowance() call; the layers only decide which (token, spender) pairs get asked.
function coverage({ history, historyLate, recent, recentLate, stored, deep }) {
  if (deep?.status === 'done') {
    return { mode: 'full', layers: [{ id: 'deep', ok: true, text: `your full approval history on Robinhood Chain (${deep.events} approval events, walked block by block over the official RPC)` }, ...(stored.since ? [{ id: 'follower', ok: true, text: 'every approval since then, as it happens' }] : [])],
      note: 'Your full approval history was checked, and every allowance re-read on-chain today.', deep };
  }
  const layers = [{ id: 'common', ok: true, text: `the ${COMMON_SPENDERS.length} spenders most approved on Robinhood Chain, for every token you hold` }];
  // a recent read that covered zero windows (from > to) covered nothing: say so, never "the last 0 hours"
  if (recent && (!recent.windows || recent.fromBlock > recent.toBlock)) layers.push({ id: 'recent', ok: false, text: 'the newest blocks are still being read' });
  else if (recent) layers.push({ id: 'recent', ok: true, text: stored.since ? `approvals in the newest ${(recent.toBlock - recent.fromBlock + 1).toLocaleString("en-US")} blocks (about ${Math.max(1, Math.round((recent.toBlock - recent.fromBlock + 1) / 566))} minutes), read live at scan time (blocks ${recent.fromBlock.toLocaleString('en-US')}–${recent.toBlock.toLocaleString('en-US')})` : `recent approvals: the newest ${(recent.windows * 30000).toLocaleString('en-US')} blocks, about ${Math.round(recent.windows * 53 / 6) / 10} hours (blocks ${recent.fromBlock.toLocaleString('en-US')}–${recent.toBlock.toLocaleString('en-US')})`, fromBlock: recent.fromBlock, toBlock: recent.toBlock });
  else layers.push({ id: 'recent', ok: false, text: history ? 'the last few minutes of blocks did not answer in time; everything before them is in the history below' : recentLate ? 'the newest blocks did not answer in time' : 'the newest blocks could not be read' });
  if (stored.since) layers.push({ id: 'follower', ok: true, text: `every approval on the chain since ${stored.sinceAt ? stored.sinceAt.slice(0, 10) : 'block ' + stored.since}, from our own index${history ? '' : '; approvals older than that are why a grade can be provisional'}`, fromBlock: stored.since });
  if (history) layers.push({ id: 'history', ok: true, text: `your full approval history (${history.events} events, Blockscout)` });
  else if (indexerAvailable()) layers.push({ id: 'history', ok: false, text: historyLate ? 'full history did not answer in time' : 'full history was unavailable' });
  const full = !!history;
  if (!full && deep && deep.status !== 'none') layers.push({ id: 'deep', ok: false, text: deep.status === 'queued' ? `full history check queued${deep.position ? ` (#${deep.position})` : ''}` : `full history check ${Math.round(deep.progress * 100)}% done` });
  return {
    mode: full ? 'full' : 'partial', layers, ...(deep ? { deep } : {}),
    note: full ? 'Your full approval history was checked, and every allowance re-read on-chain today.'
      : `Checked: ${layers.filter((l) => l.ok).map((l) => l.text).join('; ')}. An older approval to a rarely used spender could be missing; revoke.cash lists those too.`,
  };
}

// Keep only what the report needs: who can change the spender's code, and who owns it (kind, M-of-N, delay).
const slimKey = (k) => (k ? { address: k.address, kind: k.kind, ...(k.threshold != null ? { threshold: k.threshold, signers: k.owners.length } : {}), ...(k.minDelay != null ? { delayHours: Math.round(k.minDelay / 360) / 10 } : {}), ...(k.renounced ? { renounced: true } : {}) } : null);
const slimControl = (c) => (c ? { upgradeable: c.upgradeable, implementation: c.implementation || null, upgrader: slimKey(c.upgrader), owner: slimKey(c.owner) } : null);

export async function scan(address, { now = Date.now(), onStage } = {}) {
  if (!isAddress(address)) throw Object.assign(new Error('Not an EVM address (0x + 40 hex characters).'), { status: 400 });
  const t0 = performance.now();
  const timings = {};
  const mark = (k) => { timings[k] = Math.round(performance.now() - t0); };

  // Approval events for this owner start right away, beside stage 1: the newest blocks over RPC, the follower's store
  // (every approval since the service started), and the full-history indexer when a key is set.
  let stored = { pairs: [], since: null };
  try { stored = storedApprovals(address); } catch { /* store not open in this process */ }
  // When the follower is live (updated in the last 5 min) it already holds every approval of the past hours, so one
  // newest window is enough: every getLogs is costly against the RPC's rate limit.
  const fs = storeOpen() ? storeStats() : null;
  const followerFresh = !!(fs?.lastAt && now - Date.parse(fs.lastAt) < 5 * 60_000 && stored.since);
  const recentP = within(recentApprovals(address, { windows: followerFresh ? 1 : RECENT_WINDOWS, deadlineMs: BUDGET.recent }), BUDGET.recent + 400, null);
  const historyP = indexerAvailable() ? within(approvalHistory(address), BUDGET.history, null) : Promise.resolve(null);

  // Stage 1: key state + raw holdings + ETH price (all RPC, parallel).
  // Without these there is no honest answer, so they get a hard cap and a clear error instead of a long hang.
  const stage1 = await within(Promise.all([
    basics(address), balances(address),
    // a feed read can fail on its own while the rest answers: try twice, then report the price as pending (never $0)
    chainlink(RH.FEED_ETH_USD).catch(() => chainlink(RH.FEED_ETH_USD)).catch(() => null), chainlink(RH.FEED_USDG_USD).catch(() => chainlink(RH.FEED_USDG_USD)).catch(() => null),
  ]), CHAIN_MS, null);
  if (!stage1.value) throw Object.assign(new Error(stage1.failed ? 'Robinhood Chain RPC returned an error. Try again in a moment.' : `Robinhood Chain RPC did not answer within ${CHAIN_MS / 1000} s. Try again in a moment.`), { status: 503 });
  const [b, held, eth, usdg] = stage1.value;
  mark('chain');
  onStage?.('chain', { basics: b });

  // Stage 2. Everything optional shares one deadline so the whole answer lands inside ~3 s; what misses it is "pending".
  const left = () => Math.max(500, BUDGET.total - (performance.now() - t0));
  const delegateP = b.delegate ? labels([b.delegate], { budgetMs: left() }) : Promise.resolve({});
  const [recentR, historyR] = await Promise.all([recentP, historyP]);
  const recent = recentR.value; const history = historyR?.value ?? null;
  mark('events');

  // Union of every (token, spender, kind) the events mention.
  const byAddr = new Map(TOKENS.map((t) => [t.address.toLowerCase(), t]));
  const evRaw = [...(history?.pairs || []).map((p) => ({ ...p, src: 'history' })), ...stored.pairs.map((p) => ({ ...p, src: p.src || 'index' })), ...(recent?.pairs || []).map((p) => ({ ...p, src: 'recent' }))];
  const unlistedAddrs = [...new Set(evRaw.map((e) => e.token).filter((a) => !byAddr.has(a)))].slice(0, 60);
  const meta = await within(tokenMeta(address, unlistedAddrs), left(), []);
  for (const m of meta.value) byAddr.set(m.address, m);
  const heldAll = [...held, ...meta.value.filter((m) => m.raw > 0n)];
  const eventPairs = []; const evSeen = new Set();
  for (const e of evRaw) { const k = e.token + e.spender + e.kind; const t = byAddr.get(e.token); if (t && !evSeen.has(k)) { evSeen.add(k); eventPairs.push({ t, s: e.spender, kind: e.kind, src: e.src }); } }
  eventPairs.splice(200); // at most 200 token×spender pairs from events per scan

  const priceAddrs = heldAll.filter((t) => t.stock || t.unlisted).map((t) => t.address);
  const dexP = priceAddrs.length ? within(dexQuotes('robinhood', priceAddrs), Math.min(BUDGET.prices, left()), {}) : Promise.resolve({ value: {}, late: false });

  let controls = {}; let controlLate = false;
  const allowP = (async () => {
    const al = await liveAllowances(address, held, COMMON_SPENDERS, eventPairs);
    mark('allowances');
    // names and control are read for the 40 spenders that hold the most; the rest still show, unnamed
    const uniq = [...new Set([...al].sort((x, y) => Number(y.unlimited) - Number(x.unlimited) || (y.usd || 0) - (x.usd || 0)).map((a) => a.spender.toLowerCase()))].slice(0, 40);
    // Name + verification and "who controls this spender" run side by side under the same deadline.
    const budget = left();
    const [lab, ctl] = await Promise.all([
      labels(uniq, { budgetMs: budget }),
      Promise.all(uniq.map((s) => within(controlOf(s), budget, null))).then((rs) => { controlLate = rs.some((x) => x.late || x.failed); return Object.fromEntries(uniq.map((s, i) => [s, rs[i].value])); }),
    ]);
    controls = ctl;
    mark('labels');
    return { al, lab };
  })();
  const [dexR, { al: allowances, lab: spenderLab }, delegateLab] = await Promise.all([dexP, allowP, delegateP]);
  const dex = dexR.value;
  const lab = { ...spenderLab, ...delegateLab };
  mark('prices');

  const holdings = [];
  if (b.eth > 0) holdings.push({ symbol: 'ETH', name: 'Ether', address: null, amount: b.eth, usd: eth ? b.eth * eth.price : null, priceSource: 'Chainlink ETH/USD' });
  for (const t of heldAll) {
    const amount = fmtUnits(t.raw, t.decimals);
    let p = null, priceNote = null, estimate = false, poolUsd = null;
    const ta = t.address.toLowerCase();
    if (ta === RH.WETH.toLowerCase()) p = eth?.price ?? null;
    else if (ta === RH.USDG.toLowerCase()) p = usdg?.price ?? null;
    else {
      const q = dex[t.address.toLowerCase()];
      if (!q) priceNote = dexR.late ? 'Price still loading. Scan again in a moment.' : 'No pool price on GeckoTerminal.';
      else if (q.reserveUsd < MIN_POOL_USD) { priceNote = `Pool holds under $${MIN_POOL_USD.toLocaleString('en-US')}: its price isn't counted.`; poolUsd = q.reserveUsd; }
      else { p = q.price; poolUsd = q.reserveUsd; estimate = amount * p > q.reserveUsd * THIN_SHARE; if (estimate) priceNote = 'Worth more than a quarter of the pool: you could not sell it all at this price.'; }
    }
    holdings.push({ symbol: t.symbol, name: t.name, address: t.address, decimals: t.decimals, raw: t.raw, stock: !!t.stock, unlisted: !!t.unlisted, logo: t.logo || null, amount, usd: p != null ? amount * p : null, estimate, priceNote, poolUsd, priceSource: t.stock || t.unlisted ? 'GeckoTerminal pool' : 'Chainlink' });
  }
  holdings.sort((x, y) => (y.usd ?? -1) - (x.usd ?? -1));
  // the total is the sum of the cents each row shows, so the holdings list always adds up to it on screen
  const cents = (n) => Math.round((n || 0) * 100) / 100;
  const totalUsd = cents(holdings.reduce((s, h) => s + cents(h.usd), 0));

  // Authority map: who can move what, valued at today's balance (an allowance can't take more than you hold).
  const authorities = allowances.map((a) => {
    const h = holdings.find((x) => x.address && x.address.toLowerCase() === a.token.address.toLowerCase());
    const cap = h ? (a.raw > h.raw ? h.raw : a.raw) : 0n;
    const unit = h && h.amount > 0 ? (h.usd ?? 0) / h.amount : 0;
    const atRiskUsd = h ? fmtUnits(cap, a.token.decimals) * unit : 0;
    const L = lab[a.spender.toLowerCase()] || {};
    return {
      kind: a.kind, token: { symbol: a.token.symbol, address: a.token.address, ...(a.token.unlisted ? { unlisted: true } : {}) }, spender: a.spender, spenderName: L.name || null,
      spenderType: L.type || 'unknown', verified: L.verified ?? null,
      unlimited: a.kind === 'permit2' ? a.raw >= MAX160 / 2n : a.raw >= UNLIMITED,
      amount: a.raw >= UNLIMITED ? null : fmtUnits(a.raw, a.token.decimals), expires: a.expires,
      atRiskUsd, evidence: `${EXPLORER}/address/${a.spender}`, found: a.found || null,
      control: slimControl(controls[a.spender.toLowerCase()]),
    };
  }).sort((x, y) => y.atRiskUsd - x.atRiskUsd);

  const report = {
    address, chainId: 4663, checkedAt: new Date(now).toISOString(),
    kind: b.isContract ? 'contract' : b.delegate ? 'eoa-7702' : 'eoa',
    key: { nonce: b.nonce, exposed: !b.isContract && b.nonce > 0, delegate: b.delegate ? { address: b.delegate, ...(lab[b.delegate] || {}) } : null },
    holdings: holdings.map(({ raw, decimals, ...h }) => h), totalUsd,
    unpriced: holdings.filter((h) => h.usd == null).length,
    estimated: holdings.some((h) => h.estimate),
    pending: [...(dexR.late || (b.eth > 0 && !eth) || holdings.some((x) => x.usd == null && x.address && [RH.WETH, RH.USDG].some((a) => a.toLowerCase() === x.address.toLowerCase())) ? ['prices'] : []), ...(Object.values(lab).some((l) => l.pending) ? ['labels'] : []), ...(controlLate ? ['control'] : []), ...(recent && !recent.windows ? ['newest blocks'] : [])],
    authorities,
    coverage: coverage({ history, historyLate: historyR?.late, recent, recentLate: recentR.late, stored, deep: safeDeep(address) }),
    sources: { rpc: (() => { try { return new URL(RPC).origin; } catch { return 'Robinhood Chain RPC'; } })(), prices: ['Chainlink ETH/USD + USDG/USD on Robinhood Chain', 'GeckoTerminal pools (stock tokens)'], labels: 'Sourcify', ethUsd: eth?.price ?? null },
  };
  Object.assign(report, score(report));
  mark('total');
  report.timings = timings;
  return report;
}

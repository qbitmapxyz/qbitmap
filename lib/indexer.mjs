// Full approval history for one owner, through Blockscout PRO API (Etherscan-compatible getLogs, whole chain).
// Needs BLOCKSCOUT_API_KEY (free at dev.blockscout.com). Without it the scanner runs in lite mode and says so.
import { RH, TOPIC } from './chain.mjs';

const BASE = process.env.BLOCKSCOUT_PRO_URL || 'https://api.blockscout.com/v2/api';
export const indexerAvailable = () => !!process.env.BLOCKSCOUT_API_KEY;
// free plan: 5 requests a second for the whole key, so every call goes through one queue (one every 250 ms) and a 429 waits and retries
let nextAt = 0;
async function slot() { const now = Date.now(), at = Math.max(now, nextAt); nextAt = at + 250; if (at > now) await new Promise((r) => setTimeout(r, at - now)); }
async function call(url) {
  for (let tryN = 0; ; tryN++) {
    await slot();
    const r = await fetch(url, { signal: AbortSignal.timeout(6000) });
    if (r.status === 429 && tryN < 3) { await new Promise((z) => setTimeout(z, 600 * (tryN + 1))); continue; }
    if (!r.ok) throw new Error(`indexer HTTP ${r.status}`);
    return r.json();
  }
}
const pad = (a) => '0x' + a.toLowerCase().replace('0x', '').padStart(64, '0');

async function getLogs(params) {
  const out = [];
  let from = 0;
  for (let page = 0; page < 10; page++) { // 1,000 records per call; 10 pages is plenty for one owner
    const q = new URLSearchParams({ chain_id: '4663', module: 'logs', action: 'getLogs', fromBlock: String(from), toBlock: 'latest', ...params, apikey: process.env.BLOCKSCOUT_API_KEY });
    const j = await call(`${BASE}?${q}`);
    const rows = Array.isArray(j.result) ? j.result : [];
    if (j.status === '0' && !/no (records|logs) found/i.test(j.message || '') && !rows.length) throw new Error(`indexer: ${j.message || 'error'}`);
    out.push(...rows);
    if (rows.length < 1000) break;
    from = parseInt(rows[rows.length - 1].blockNumber, 16) + 1;
  }
  return out;
}

/** → { events, pairs: [{ token, spender }] } (lowercase), every pair the owner ever approved, ERC-20 + Permit2. */
export async function approvalHistory(owner) {
  const [erc20, p2a, p2p] = await Promise.all([
    getLogs({ topic0: TOPIC.APPROVAL, topic1: pad(owner), topic0_1_opr: 'and' }),
    getLogs({ address: RH.PERMIT2, topic0: TOPIC.P2_APPROVAL, topic1: pad(owner), topic0_1_opr: 'and' }),
    getLogs({ address: RH.PERMIT2, topic0: TOPIC.P2_PERMIT, topic1: pad(owner), topic0_1_opr: 'and' }),
  ]);
  const seen = new Map();
  const add = (token, spender, kind) => { const k = token + spender + kind; if (!seen.has(k)) seen.set(k, { token, spender, kind }); };
  const tp = (l) => (l.topics || []).filter(Boolean);
  for (const l of erc20) if (tp(l).length === 3) add(l.address.toLowerCase(), '0x' + l.topics[2].slice(26).toLowerCase(), 0);
  for (const l of [...p2a, ...p2p]) if (tp(l).length === 4) add('0x' + l.topics[2].slice(26).toLowerCase(), '0x' + l.topics[3].slice(26).toLowerCase(), 1);
  return { events: erc20.length + p2a.length + p2p.length, pairs: [...seen.values()] };
}

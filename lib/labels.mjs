// Who is this address? Account type from eth_getCode, contract name from Sourcify's verified metadata.
// Cached for the life of the process: code and verification don't change often enough to matter for one session.
import { RPC, CHAIN_ID } from './chain.mjs';
import { rpc } from './rpc.mjs';
import { readFileSync } from 'node:fs';

const cache = new Map();
const remember = (k, v) => { cache.set(k, v); if (cache.size > 20_000) cache.delete(cache.keys().next().value); };
const LOOKUP_MS = Number(process.env.LOOKUP_TIMEOUT_MS || 2500);
const SOURCIFY = process.env.SOURCIFY_URL || 'https://sourcify.dev/server';

async function sourcifyName(address) {
  try {
    const r = await fetch(`${SOURCIFY}/v2/contract/${CHAIN_ID}/${address}?fields=compilation.name`, { signal: AbortSignal.timeout(LOOKUP_MS) });
    if (r.status === 404) return { verified: false };
    if (!r.ok) return { verified: null };
    const j = await r.json();
    return j.match ? { verified: true, name: j.compilation?.name || null } : { verified: false };
  } catch { return { verified: null }; } // unknown, not "unverified": never punish a timeout
}

// Many contracts here (EIP-7702 delegates, Permit2, routers) are CREATE2 deployments verified on Ethereum but not on
// chain 4663. If the runtime code here is byte-identical to Ethereum's, and Sourcify verified it there, we say so.
const ETH_RPC = process.env.ETH_RPC_URL || 'https://ethereum-rpc.publicnode.com';
async function mirrorName(address, code) {
  try {
    const [other, meta] = await Promise.all([
      rpc(ETH_RPC, 'eth_getCode', [address, 'latest'], { retries: 0, timeout: LOOKUP_MS }),
      fetch(`${SOURCIFY}/v2/contract/1/${address}?fields=compilation.name`, { signal: AbortSignal.timeout(LOOKUP_MS) }).then((r) => (r.ok ? r.json() : null)),
    ]);
    if (other && other.toLowerCase() === code && meta?.match) return { verified: true, name: meta.compilation?.name || null, verifiedOn: 'Ethereum (identical code)' };
  } catch { /* fall through */ }
  return null;
}

async function one(address) {
  const a = address.toLowerCase();
  if (cache.has(a)) return cache.get(a);
  const code = (await rpc(RPC, 'eth_getCode', [a, 'latest']).catch(() => null))?.toLowerCase();
  let out;
  if (code == null) out = { type: 'unknown' };
  else if (code === '0x') out = { type: 'eoa', verified: false };
  else if (code.startsWith('0xef0100')) out = { type: '7702', delegate: '0x' + code.slice(8, 48), verified: false };
  else {
    out = { type: 'contract', ...(await sourcifyName(a)) };
    if (out.verified === false) out = { type: 'contract', ...((await mirrorName(a, code)) || out) };
  }
  if (out.type !== 'unknown' && out.verified !== null) remember(a, out);
  return out;
}

// Seed: contracts checked ahead of time by scripts/build-known.mjs (most-approved spenders, common 7702 delegates).
// Only contracts are seeded: an EOA can become a 7702 account later, contract code can't change.
try {
  const known = JSON.parse(readFileSync(new URL('./known.json', import.meta.url), 'utf8'));
  for (const [a, v] of Object.entries(known.labels || {})) if (v.type === 'contract' && v.verified !== null) cache.set(a.toLowerCase(), v);
} catch { /* no seed file yet: everything is looked up live */ }

/** → { [lowercase address]: { type, verified, name?, pending? } }
 * With budgetMs, a lookup still running at the deadline is returned as { type: 'unknown', verified: null, pending: true }
 * and keeps running in the background so the cache has it next time. */
export async function labels(addresses, { budgetMs } = {}) {
  const res = await Promise.all(addresses.map((a) => {
    const p = one(a);
    if (!budgetMs) return p;
    return Promise.race([p, new Promise((r) => setTimeout(() => r({ type: 'unknown', verified: null, pending: true }), budgetMs))]);
  }));
  return Object.fromEntries(addresses.map((a, i) => [a.toLowerCase(), res[i]]));
}

export const _cacheForTests = cache;

// Who controls a contract? Reads the EIP-1967 proxy slots, then follows owner() up to 3 hops until it reaches a key:
// a personal wallet (EOA), a 7702 account, a Safe (M-of-N) or a timelock. Pure reads over the official RPC.
// Used by the wallet scan (an upgradeable spender's admin can change what it does with your approval) and the protocol board.
import { RPC } from './chain.mjs';
import { rpc, hexToBig } from './rpc.mjs';

const SLOT = {
  impl: '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc',
  admin: '0xb53127684a568b3173ae13b9f8a6016e243e63b6e8ee1178d6a717850b5d6103',
  beacon: '0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50',
};
const SEL = { owner: '0x8da5cb5b', getOwners: '0xa0e67e2b', getThreshold: '0xe75235b8', getMinDelay: '0xf27a0c92', implementation: '0x5c60da1b' };
const ZERO = '0x' + '0'.repeat(40);
const addrFromWord = (w) => (w && w.length >= 66 ? '0x' + w.slice(-40).toLowerCase() : ZERO);
// A revert means "this contract has no such function" (null). A network or rate-limit error is NOT an answer: it throws,
// so a busy RPC can never turn into "no owner" or "not upgradeable" on screen.
const call = (to, data) => rpc(RPC, 'eth_call', [{ to, data }, 'latest'], { retries: 2, timeout: 6000 }).catch((e) => { if (e.fatal) return null; throw e; });
const slot = (a, s) => rpc(RPC, 'eth_getStorageAt', [a, s, 'latest'], { retries: 2, timeout: 6000 }).then(addrFromWord);
const word32 = (n) => BigInt(n).toString(16).padStart(64, '0');
const codeOf = (a) => rpc(RPC, 'eth_getCode', [a, 'latest'], { retries: 1, timeout: 4000 }).then((c) => (c || '0x').toLowerCase()).catch(() => null);

function decodeAddressArray(hex) {
  if (!hex || hex.length < 130) return null;
  const body = hex.slice(2);
  const len = Number(BigInt('0x' + body.slice(64, 128)));
  if (!Number.isFinite(len) || len > 100) return null;
  const out = [];
  for (let i = 0; i < len; i++) out.push('0x' + body.slice(128 + i * 64 + 24, 128 + (i + 1) * 64));
  return out;
}

/** What kind of key sits at `a`? → { address, kind: 'eoa'|'7702'|'safe'|'timelock'|'contract'|'none'|'unknown', threshold?, owners?, minDelay? } */
export async function keyKind(a) {
  if (!a || a === ZERO) return { address: ZERO, kind: 'none' };
  const code = await codeOf(a);
  if (code == null) return { address: a, kind: 'unknown' };
  if (code === '0x') return { address: a, kind: 'eoa' };
  if (code.startsWith('0xef0100')) return { address: a, kind: '7702', delegate: '0x' + code.slice(8, 48) };
  const [thr, owners, delay] = await Promise.all([call(a, SEL.getThreshold), call(a, SEL.getOwners), call(a, SEL.getMinDelay)]);
  const owns = decodeAddressArray(owners);
  if (thr && thr.length === 66 && owns?.length) return { address: a, kind: 'safe', threshold: Number(hexToBig(thr)), owners: owns };
  if (delay && delay.length === 66) return { address: a, kind: 'timelock', minDelay: Number(hexToBig(delay)) };
  return { address: a, kind: 'contract' };
}

async function ownerOf(a) {
  const r = await call(a, SEL.owner);
  return r && r.length === 66 ? addrFromWord(r) : null;
}

/** → { upgradeable, implementation?, upgrader?: { address, kind, threshold?, owners?, minDelay?, via: [] }, owner?: same } */
const cache = new Map(); const TTL = 10 * 60_000; // admins change rarely; 10 minutes keeps repeat scans instant
export async function controlOf(address) {
  const a = address.toLowerCase();
  const hit = cache.get(a);
  if (hit && Date.now() - hit.at < TTL) return hit.v;
  const v = await resolve(a);
  cache.set(a, { at: Date.now(), v });
  if (cache.size > 2000) cache.delete(cache.keys().next().value);
  return v;
}

async function resolve(a) {
  const [impl, admin, beacon, owner] = await Promise.all([slot(a, SLOT.impl), slot(a, SLOT.admin), slot(a, SLOT.beacon), ownerOf(a)]);
  const out = { upgradeable: false };
  let upgradeRoot = null;
  if (impl !== ZERO) { out.upgradeable = true; out.implementation = impl; upgradeRoot = admin !== ZERO ? admin : a; }
  else if (beacon !== ZERO) {
    out.upgradeable = true; out.beacon = beacon;
    const bi = await call(beacon, SEL.implementation); out.implementation = bi ? addrFromWord(bi) : null;
    upgradeRoot = beacon;
  }
  // Follow owner() from the upgrade root (ProxyAdmin → its owner; UUPS proxy → its owner) to the key that signs.
  const follow = async (start, startIsOwner) => {
    const via = [];
    let cur = startIsOwner ? start : (await ownerOf(start)) ?? start;
    if (!startIsOwner && cur !== start) via.push(start);
    for (let hop = 0; hop < 3; hop++) {
      const k = await keyKind(cur);
      if (k.kind !== 'contract') return { ...k, via };
      const next = await ownerOf(cur);
      if (!next || next === ZERO || next === cur) return { ...k, via };
      via.push(cur); cur = next;
    }
    return { address: cur, kind: 'unknown', via };
  };
  if (upgradeRoot) {
    out.upgrader = await follow(upgradeRoot, false);
    // UUPS proxies often guard upgrades with OpenZeppelin AccessControl instead of owner(): list DEFAULT_ADMIN_ROLE holders
    // when the contract makes them enumerable.
    if (out.upgrader.kind === 'contract' && out.upgrader.address === a) {
      const n = await call(a, '0xca15c873' + word32(0)); // getRoleMemberCount(0x00)
      const count = n && n.length === 66 ? Number(hexToBig(n)) : 0;
      if (count > 0 && count <= 10) {
        const members = [];
        for (let i = 0; i < count; i++) { const m = await call(a, '0x9010d07c' + word32(0) + word32(i)); if (m) members.push(await keyKind(addrFromWord(m))); }
        const worst = members.find((m) => m.kind === 'eoa' || m.kind === '7702') || members.find((m) => m.kind === 'safe') || members[0];
        if (worst) out.upgrader = { ...worst, via: [a], role: 'DEFAULT_ADMIN_ROLE', members: members.length };
      }
    }
  }
  if (owner && owner !== ZERO) out.owner = await follow(owner, true);
  else if (owner === ZERO) out.owner = { address: ZERO, kind: 'none', via: [], renounced: true };
  return out;
}

/** One plain sentence for a control record. */
export function describeKey(k) {
  if (!k) return null;
  if (k.kind === 'eoa') return 'a single personal key (EOA)';
  if (k.kind === '7702') return 'a single key with EIP-7702 code';
  if (k.kind === 'safe') return `a ${k.threshold}-of-${k.owners.length} Safe multisig`;
  if (k.kind === 'timelock') return `a timelock (${Math.round(k.minDelay / 3600)} h delay)`;
  if (k.kind === 'none') return 'no one (renounced)';
  return 'a contract we could not resolve';
}

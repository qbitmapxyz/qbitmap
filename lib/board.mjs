// Protocol board + quantum-claims check, read live from Robinhood Chain. Inputs (names, TVL, addresses + sources) come
// from board-sources.json; everything else is measured here: is it deployed, is the source verified, can its code be
// replaced and by what kind of key, and which signature-based entry points (EIP-2612 permit, EIP-1271) its code exposes.
import { readFileSync } from 'node:fs';
import { RPC, EXPLORER } from './chain.mjs';
import { rpc } from './rpc.mjs';
import { labels } from './labels.mjs';
import { controlOf } from './control.mjs';

const SRC = JSON.parse(readFileSync(new URL('./board-sources.json', import.meta.url), 'utf8'));
// PUSH4 <selector> in the dispatcher = the function exists. A heuristic, labelled as such in the UI.
const SIGS = [
  { id: 'permit', sel: 'd505accf', text: 'accepts EIP-2612 permits (an ECDSA signature moves tokens)' },
  { id: '1271', sel: '1626ba7e', text: 'validates signatures for contracts (EIP-1271)' },
  { id: 'domain', sel: '3644e515', text: 'publishes an EIP-712 domain (typed signatures)' },
];
const codeOf = (a) => rpc(RPC, 'eth_getCode', [a, 'latest'], { retries: 2, timeout: 10000 }).then((c) => (c || '0x').toLowerCase());
const sigSurface = (code) => SIGS.filter((s) => code.includes('63' + s.sel)).map(({ id, text }) => ({ id, text }));

// Worst first. Replacing the code is the strongest power (it can do anything with deposits and approvals); an owner of
// code that can't change only holds the powers that code gives it (often fees or parameters), so it ranks lower.
export const RANK = { 'upgrade-single': 0, unread: 1, 'upgrade-unknown': 2, 'upgrade-multisig': 3, 'owner-single': 4, 'upgrade-timelock': 5, 'owner-other': 6, immutable: 7 };
export const CLASS_TEXT = {
  'upgrade-single': 'One key can replace the code',
  'upgrade-unknown': 'Code can be replaced; we could not trace who holds that right',
  'upgrade-multisig': 'Code can be replaced by a multisig',
  'upgrade-timelock': 'Code can be replaced, after a public delay',
  'owner-single': 'Code is fixed; one key holds the owner role',
  'owner-other': 'Code is fixed; the owner role sits with a multisig or timelock',
  immutable: 'Code is fixed and has no owner',
  unread: 'Could not be read this time',
};
const keyText = (k) => k.kind === 'eoa' ? 'one personal key' : k.kind === '7702' ? 'one key running EIP-7702 code' : k.kind === 'safe' ? `a ${k.threshold}-of-${k.owners.length} Safe multisig` : k.kind === 'timelock' ? `a timelock with a ${Math.round(k.minDelay / 3600)} h delay` : 'a contract we could not trace';
export function controlClass(c) {
  if (c.upgradeable) {
    const k = c.upgrader || { kind: 'unknown' };
    const cls = k.kind === 'eoa' || k.kind === '7702' ? 'upgrade-single' : k.kind === 'safe' ? 'upgrade-multisig' : k.kind === 'timelock' ? 'upgrade-timelock' : 'upgrade-unknown';
    return { cls, text: CLASS_TEXT[cls], detail: `Upgrades: ${keyText(k)}${k.role ? ` (${k.role})` : ''}.${c.owner && c.owner.kind !== 'none' ? ` Owner: ${keyText(c.owner)}.` : ''}` };
  }
  if (!c.owner || c.owner.kind === 'none') return { cls: 'immutable', text: CLASS_TEXT.immutable, detail: 'No proxy slot and no owner() answered.' };
  const cls = c.owner.kind === 'eoa' || c.owner.kind === '7702' ? 'owner-single' : 'owner-other';
  return { cls, text: CLASS_TEXT[cls], detail: `Owner: ${keyText(c.owner)}. What an owner can do depends on the contract.` };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function readContract(c) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try { return await readOnce(c); } catch (e) { await sleep(2000 * (attempt + 1)); }
  }
  return { role: c.role, address: c.address, source: c.source, control: { cls: 'unread', text: CLASS_TEXT.unread, detail: 'The RPC did not answer; the next rebuild will try again.' }, signatures: [], evidence: `${EXPLORER}/address/${c.address}` };
}
async function readOnce(c) {
  const a = c.address.toLowerCase();
  const [code, lab, ctl] = await Promise.all([codeOf(a), labels([a]).then((x) => x[a]), controlOf(a)]);
  let surface = sigSurface(code);
  if (ctl.upgradeable && ctl.implementation) surface = sigSurface(await codeOf(ctl.implementation).catch(() => '0x'));
  const cc = code === '0x' ? { cls: 'unread', text: 'No code at this address', detail: '' } : controlClass(ctl);
  return {
    role: c.role, address: c.address, source: c.source, deployed: code !== '0x', codeBytes: (code.length - 2) / 2,
    verified: lab?.verified ?? null, name: lab?.name || null, verifiedOn: lab?.verifiedOn || null,
    upgradeable: ctl.upgradeable, implementation: ctl.implementation || null,
    upgrader: ctl.upgrader ? { address: ctl.upgrader.address, kind: ctl.upgrader.kind, threshold: ctl.upgrader.threshold, signers: ctl.upgrader.owners?.length, delayHours: ctl.upgrader.minDelay ? Math.round(ctl.upgrader.minDelay / 3600) : undefined } : null,
    owner: ctl.owner ? { address: ctl.owner.address, kind: ctl.owner.kind, threshold: ctl.owner.threshold, signers: ctl.owner.owners?.length, delayHours: ctl.owner.minDelay ? Math.round(ctl.owner.minDelay / 3600) : undefined } : null,
    control: cc, signatures: surface, evidence: `${EXPLORER}/address/${c.address}`,
  };
}

export async function buildBoard() {
  const t0 = Date.now();
  const protocols = [];
  for (const p of SRC.protocols) { // one protocol at a time: polite to the public RPC
    const contracts = [];
    for (const c of p.contracts) contracts.push(await readContract(c));
    const worst = contracts.reduce((w, c) => (RANK[c.control.cls] < RANK[w.control.cls] ? c : w), contracts[0]);
    protocols.push({ name: p.name, category: p.category, tvlUsd: p.tvlUsd, overlaps: p.overlaps || null, incident: p.incident || null, control: worst.control, allEcdsa: true, contracts });
  }
  // TVL share by control class, without double counting curators that sit inside Morpho.
  const counted = protocols.filter((p) => !p.overlaps);
  const total = counted.reduce((s, p) => s + p.tvlUsd, 0);
  const byClass = {};
  for (const p of counted) byClass[p.control.cls] = (byClass[p.control.cls] || 0) + p.tvlUsd;
  const assets = [];
  for (const a of SRC.assets) assets.push(await readContract(a));

  const pq = [];
  for (const p of SRC.pq) {
    const contracts = [];
    for (const c of p.contracts) contracts.push(await readContract(c));
    const verifier = contracts.find((c) => c.deployed && c.verified === true && /verif/i.test(c.name || c.role));
    const cls = p.notPqClaim ? 'not a PQ claim' : verifier ? 'shipped' : (contracts.some((c) => c.deployed) || p.repo) ? 'partial' : 'claim only';
    const why = verifier ? `A verifier (${verifier.name}) is deployed on Robinhood Chain with verified source.`
      : p.testnetOnly ? 'Code is public, but its post-quantum parts run on testnet only.'
      : contracts.some((c) => c.deployed) ? 'Contracts are deployed, but none of them verifies a post-quantum signature.'
      : p.repo ? 'Code is public, but nothing post-quantum is deployed on mainnet.'
      : 'No post-quantum code or contract found.';
    pq.push({ name: p.name, claim: p.claim, algorithms: p.algorithms, class: cls, why, notes: p.notes, repo: p.repo || null, site: p.site || null, contracts });
  }
  return {
    builtAt: new Date().toISOString(), ms: Date.now() - t0, tvl: SRC.tvl,
    headline: { coveredTvlUsd: total, chainTvlUsd: SRC.tvl.chainTvlUsd, byClass, singleKeyShare: total ? (byClass['upgrade-single'] || 0) / total : 0, fixedShare: total ? (byClass.immutable || 0) / total : 0 },
    protocols: protocols.sort((a, b) => b.tvlUsd - a.tvlUsd), assets, pq,
    method: 'Upgrade control from EIP-1967 slots and owner() followed up to 3 hops; signature entry points from function selectors in the deployed bytecode (heuristic); verification from Sourcify. Every key we could trace on this board is an ECDSA key: none has a post-quantum path today. Where a row says we could not trace who holds a right, that key is unknown.',
  };
}

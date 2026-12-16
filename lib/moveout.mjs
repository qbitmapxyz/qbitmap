// Move-out plan: what it takes to put a wallet's value behind a key that has never been shown.
// Read-only. Gas comes from eth_estimateGas simulated from the wallet itself (on Robinhood Chain this already
// includes the L1 data part), priced with eth_gasPrice and the Chainlink ETH/USD read the scan made.
// We never move funds and never ask for a signature here: the plan is a checklist the owner runs in their wallet.
import { RPC } from './chain.mjs';
import { rpc, hexToBig, toHex } from './rpc.mjs';

// A destination nobody uses: a fresh recipient slot, so the estimate is the realistic (more expensive) first transfer.
export const PROBE_TO = '0x7a11e70000000000000000000000000000c0ffee';
export const ETH_FALLBACK_GAS = 21000n;
export const MAX_TOKENS = 15;
const pad = (hex) => hex.replace(/^0x/, '').toLowerCase().padStart(64, '0');
const transferData = (to, amount) => '0xa9059cbb' + pad(to) + pad(toHex(amount));

function within(p, ms) {
  let t; return Promise.race([p, new Promise((_, rej) => { t = setTimeout(() => rej(new Error('timeout')), ms); })]).finally(() => clearTimeout(t));
}

/** Simulate one transfer per holding from the wallet. Never throws: a refusal or a timeout is recorded per item. */
export async function estimateMoves(report, { timeoutMs = 5000 } = {}) {
  const from = report.address;
  const all = report.holdings || [];
  const holdings = [...all.filter((h) => !h.address), ...all.filter((h) => h.address).sort((a, b) => (b.usd ?? -1) - (a.usd ?? -1)).slice(0, MAX_TOKENS - 1)];
  const gasPriceP = within(rpc(RPC, 'eth_gasPrice', [], { retries: 1, timeout: timeoutMs }), timeoutMs).then(hexToBig).catch(() => null);
  const gasFor = (h) => {
    const tx = h.address ? { from, to: h.address, data: transferData(PROBE_TO, 1n) } : { from, to: PROBE_TO, value: '0x1' };
    return within(rpc(RPC, 'eth_estimateGas', [tx], { retries: 1, timeout: timeoutMs }), timeoutMs)
      .then((g) => ({ gas: hexToBig(g) }))
      .catch((e) => ({ gas: null, refused: /revert|execution|insufficient|denied|not allowed/i.test(e?.message || ''), error: e?.message === 'timeout' ? 'timeout' : 'refused' }));
  };
  const [gasPrice, ...each] = await Promise.all([gasPriceP, ...holdings.map(gasFor)]);
  return { gasPrice, items: holdings.map((h, i) => ({ symbol: h.symbol, address: h.address, ...each[i] })) };
}

const usdOf = (gas, gasPrice, ethUsd) => (gas != null && gasPrice != null && ethUsd ? (Number(gas * gasPrice) / 1e18) * ethUsd : null);
const ethOf = (gas, gasPrice) => (gas != null && gasPrice != null ? Number(gas * gasPrice) / 1e18 : null);

/** Pure: turn a scan report plus gas estimates into an ordered plan. */
export function buildPlan(report, est, { now = Date.now() } = {}) {
  const ethUsd = report.sources?.ethUsd ?? null;
  const gasPrice = est?.gasPrice ?? null;
  const byAddr = new Map((est?.items || []).map((x) => [String(x.address).toLowerCase(), x]));
  const holdings = report.holdings || [];
  const tokens = holdings.filter((h) => h.address).map((h) => {
    const e = byAddr.get(h.address.toLowerCase()) || {};
    const feeUsd = usdOf(e.gas ?? null, gasPrice, ethUsd);
    const notes = [];
    if (e.gas == null && e.error === 'refused') notes.push('A test transfer from this wallet was refused. The token may limit who can receive it: send a small amount first, or check the issuer’s rules.');
    if (e.gas == null && e.error === 'timeout') notes.push('The gas estimate did not come back in time; counted at a typical 65,000 gas.');
    if (e.gas == null && !e.error) notes.push('Not simulated (we simulate the 14 largest); counted at a typical 65,000 gas.');
    if (h.stock) notes.push('Stock token: check its transfer rules first; some can only move between eligible accounts. Not available to US persons.');
    if (h.usd != null && feeUsd != null && feeUsd > h.usd) notes.push('Moving it costs more than it is worth today.');
    if (h.usd == null) notes.push('No priced pool, so its value is unknown.');
    return { symbol: h.symbol, address: h.address, amount: h.amount, usd: h.usd ?? null, stock: !!h.stock, gas: e.gas != null ? Number(e.gas) : null, feeUsd, ok: e.gas != null, notes };
  }).sort((a, b) => (b.usd ?? -1) - (a.usd ?? -1));

  const ethHold = holdings.find((h) => !h.address);
  const ethEst = byAddr.get('null') || byAddr.get('undefined') || (est?.items || []).find((x) => !x.address) || {};
  const ethGas = ethEst.gas ?? (ethHold ? ETH_FALLBACK_GAS : null);
  const moving = tokens.filter((t) => !(t.usd != null && t.feeUsd != null && t.feeUsd > t.usd));
  const tokenGas = moving.reduce((s, t) => s + BigInt(t.gas ?? 65000), 0n);
  const totalGas = tokenGas + (ethHold ? BigInt(ethGas) : 0n);
  const feeEth = ethOf(totalGas, gasPrice);
  const feeUsd = usdOf(totalGas, gasPrice, ethUsd);
  // Gas price can jump between now and the moment you send: keep twice the estimate for the ETH that pays it.
  const reserveEth = feeEth != null ? feeEth * 2 : null;
  const ethBal = ethHold?.amount ?? 0;
  const eth = ethHold ? {
    amount: ethBal, usd: ethHold.usd ?? null, gas: Number(ethGas), keepEth: reserveEth,
    sendEth: reserveEth != null ? Math.max(0, ethBal - reserveEth) : null,
  } : null;

  const warnings = [];
  if (reserveEth != null && ethBal < reserveEth / 2) warnings.push(`This wallet holds ${ethBal.toFixed(6)} ETH, less than the about ${(reserveEth / 2).toFixed(6)} ETH the moves cost. Add a little ETH first, or move fewer tokens.`);
  if (report.key?.delegate) warnings.push(`This wallet runs EIP-7702 code (${report.key.delegate.name || 'a delegate'}). The new address starts as a plain account; set smart-account features up again only if you need them.`);
  if ((report.authorities || []).length) warnings.push(`Approvals stay on this wallet. Once its tokens are gone they can take nothing, but revoke them anyway if you keep receiving funds here.`);

  const now0 = (report.fixes || []).find((f) => f.urgency === 'now');
  const revokeStep = now0 ? [{ id: 'revoke', title: 'Before anything, revoke', text: `${now0.text} That is the risk that exists today, and one transaction removes it; the move below protects against a later one.` }] : [];
  return {
    address: report.address, checkedAt: new Date(now).toISOString(), fromScanAt: report.checkedAt,
    needed: !!report.key?.exposed && (report.totalUsd || 0) > 0,
    exposedUsd: report.headline?.exposedUsd ?? null, totalUsd: report.totalUsd ?? 0,
    gas: { priceGwei: gasPrice != null ? Number(gasPrice) / 1e9 : null, totalGas: Number(totalGas), feeEth, feeUsd, transfers: moving.length + (ethHold ? 1 : 0) },
    tokens, eth, warnings,
    steps: [
      ...revokeStep,
      { id: 'fresh', title: 'Make a fresh address', text: 'In your wallet, add a new account and send nothing from it. An address that has only received has never shown its public key. A new account from the same recovery phrase is enough: the link between your accounts is not on-chain, so breaking this key does not reveal the new one. A new recovery phrase only helps if you think the phrase itself has leaked.' },
      { id: 'test', title: 'Send a small test first', text: 'Send a small amount, then compare the whole destination address, not just the first and last characters: address-poisoning scams copy those.' },
      { id: 'tokens', title: 'Move tokens, largest first', text: 'One transfer per token. Each costs gas in ETH, so keep ETH for last.' },
      { id: 'eth', title: 'Move ETH last', text: 'Keep a little ETH in this wallet for the gas of the transfers above, then send the rest.' },
      { id: 'check', title: 'Check the new address', text: 'Scan it here: it should read “never signed”.' },
      { id: 'vault', title: 'Keep it as a vault', text: 'Only receive into it. Its first outgoing transaction reveals its key, and the protection is gone. Spend from a separate wallet, and top that one up in a single transfer when you need to; after that, the vault counts as exposed, so repeat these steps for what stays.' },
    ],
    sources: { gas: 'eth_estimateGas simulated from this wallet (includes the L1 data cost) × eth_gasPrice, Robinhood Chain RPC', price: 'Chainlink ETH/USD on Robinhood Chain' },
    when: {
      title: 'When to do it',
      text: 'There is no deadline today. Do it the next time you move funds anyway, while it costs cents, or as soon as one of these happens:',
      triggers: [
        'Robinhood Chain or Ethereum announces quantum-safe accounts or a migration path for exposed keys.',
        'A credible demonstration of a quantum computer breaking elliptic-curve keys, even small ones.',
        'This wallet holds more than you would be comfortable losing in one event.',
      ],
    },
    note: 'Nothing here is urgent: no computer can break ECDSA today. Qbitmap never moves funds; you send every transfer from your own wallet.',
  };
}

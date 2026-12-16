// Feasibility probe (stage 1): can the official RPC answer an address's approval/transfer history fast enough?
// usage: node scripts/probe.mjs <address>
const RPC = process.env.RPC || 'https://rpc.mainnet.chain.robinhood.com';
const addr = (process.argv[2] || '').toLowerCase();
const pad = (a) => '0x' + a.slice(2).padStart(64, '0');
let id = 0;
async function rpc(method, params) {
  const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
  const j = await r.json();
  if (j.error) throw new Error(method + ': ' + JSON.stringify(j.error));
  return j.result;
}
const T = {
  approval: '0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925',
  transfer: '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',
  approvalForAll: '0x17307eab39ab6107e8899845ad3d59bd9653f200f220920489ca2b5937696c31',
};
async function timed(label, fn) {
  const t = performance.now();
  try { const v = await fn(); console.log(label, Math.round(performance.now() - t) + 'ms', Array.isArray(v) ? v.length + ' items' : String(v).slice(0, 80)); return v; }
  catch (e) { console.log(label, 'ERR', Math.round(performance.now() - t) + 'ms', e.message.slice(0, 160)); }
}
const range = { fromBlock: '0x0', toBlock: 'latest' };
await Promise.all([
  timed('nonce', () => rpc('eth_getTransactionCount', [addr, 'latest'])),
  timed('code', () => rpc('eth_getCode', [addr, 'latest'])),
  timed('balance', () => rpc('eth_getBalance', [addr, 'latest'])),
  timed('approvals(owner)', () => rpc('eth_getLogs', [{ ...range, topics: [T.approval, pad(addr)] }])),
  timed('approvalForAll(owner)', () => rpc('eth_getLogs', [{ ...range, topics: [T.approvalForAll, pad(addr)] }])),
  timed('transfers in', () => rpc('eth_getLogs', [{ ...range, topics: [T.transfer, null, pad(addr)] }])),
  timed('transfers out', () => rpc('eth_getLogs', [{ ...range, topics: [T.transfer, pad(addr)] }])),
]);

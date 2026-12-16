// How many approval-type logs per 30k blocks on Robinhood Chain, and how long does one chunk take?
const RPC = process.env.RPC || 'https://rpc.mainnet.chain.robinhood.com';
let id = 0;
async function rpc(method, params) {
  const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
  const j = await r.json();
  if (j.error) throw new Error(method + ': ' + JSON.stringify(j.error).slice(0, 200));
  return j.result;
}
const APPROVALS = [
  '0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925', // Approval (ERC-20/721)
  '0x17307eab39ab6107e8899845ad3d59bd9653f200f220920489ca2b5937696c31', // ApprovalForAll
];
const hex = (n) => '0x' + n.toString(16);
let t = performance.now();
const latest = parseInt(await rpc('eth_blockNumber', []), 16);
console.log('blockNumber', latest, Math.round(performance.now() - t) + 'ms');
t = performance.now();
await rpc('eth_chainId', []);
console.log('2nd call', Math.round(performance.now() - t) + 'ms');
for (const back of [100, 5_000_000, 40_000_000, 100_000_000]) {
  const to = latest - back, from = to - 29_999;
  t = performance.now();
  try {
    const logs = await rpc('eth_getLogs', [{ fromBlock: hex(from), toBlock: hex(to), topics: [APPROVALS] }]);
    const b = await rpc('eth_getBlockByNumber', [hex(to), false]);
    console.log(`blocks ${from}-${to} (${new Date(parseInt(b.timestamp, 16) * 1000).toISOString().slice(0, 10)}): ${logs.length} approval logs, ${Math.round(performance.now() - t)}ms`);
  } catch (e) { console.log('ERR', e.message); }
}

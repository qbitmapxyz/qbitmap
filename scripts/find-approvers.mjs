// Recent approval owners that are EOAs (for golden cases with live allowances).
import { rpc, hexToNum, toHex } from '../lib/rpc.mjs';
const RPC = 'https://rpc.mainnet.chain.robinhood.com';
const latest = hexToNum(await rpc(RPC, 'eth_blockNumber'));
const logs = await rpc(RPC, 'eth_getLogs', [{ fromBlock: toHex(latest - 4000), toBlock: toHex(latest), topics: ['0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925'] }]);
const seen = new Map();
for (const l of logs) if (l.topics.length === 3 && BigInt(l.data || '0x0') > 0n) seen.set('0x' + l.topics[1].slice(26), '0x' + l.topics[2].slice(26));
let n = 0;
for (const [o, s] of seen) {
  const code = await rpc(RPC, 'eth_getCode', [o, 'latest']);
  if (code === '0x' || code.startsWith('0xef0100')) { console.log(o, '→', s, code === '0x' ? 'eoa' : '7702'); if (++n >= 25) break; }
}

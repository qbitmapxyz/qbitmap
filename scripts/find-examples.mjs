// Find real example addresses: recent tx senders (EOA vs EIP-7702) and recent approval owners.
import { rpc, hexToNum, toHex } from '../lib/rpc.mjs';
const RPC = 'https://rpc.mainnet.chain.robinhood.com';
const latest = hexToNum(await rpc(RPC, 'eth_blockNumber'));
const senders = new Set();
for (let i = 0; i < 12; i++) {
  const b = await rpc(RPC, 'eth_getBlockByNumber', [toHex(latest - i * 3000), true]);
  for (const t of b.transactions) if (t.type !== '0x6a') senders.add(t.from.toLowerCase());
}
const owners = new Map();
const logs = await rpc(RPC, 'eth_getLogs', [{ fromBlock: toHex(latest - 3000), toBlock: toHex(latest), topics: ['0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925'] }]);
for (const l of logs) if (l.topics.length === 3) { const o = '0x' + l.topics[1].slice(26); owners.set(o, (owners.get(o) || 0) + 1); }
const cand = [...senders, ...[...owners.keys()].slice(0, 30)];
const out = [];
for (const a of cand) {
  const code = await rpc(RPC, 'eth_getCode', [a, 'latest']);
  out.push([a, code === '0x' ? 'eoa' : code.startsWith('0xef0100') ? '7702→0x' + code.slice(8, 48) : 'contract']);
}
for (const [a, k] of out) console.log(a, k);

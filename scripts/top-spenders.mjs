// Sample recent Approval logs and tally the most-approved spenders (input for the lite-mode spender list).
import { rpc, hexToNum, toHex } from '../lib/rpc.mjs';
const RPC = 'https://rpc.mainnet.chain.robinhood.com';
const APPROVAL = '0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925';
const latest = hexToNum(await rpc(RPC, 'eth_blockNumber'));
const tally = new Map();
const step = 1500;
for (let w = 0; w < 24; w++) {
  const to = latest - w * 400_000, from = to - step;
  try {
    const logs = await rpc(RPC, 'eth_getLogs', [{ fromBlock: toHex(from), toBlock: toHex(to), topics: [APPROVAL] }]);
    for (const l of logs) if (l.topics.length === 3) { const s = '0x' + l.topics[2].slice(26); tally.set(s, (tally.get(s) || 0) + 1); }
  } catch (e) { console.error('window', w, e.message.slice(0, 80)); }
  await new Promise((r) => setTimeout(r, 250));
}
const top = [...tally].sort((a, b) => b[1] - a[1]).slice(0, 40);
for (const [s, n] of top) {
  const code = await rpc(RPC, 'eth_getCode', [s, 'latest']).catch(() => '0x');
  console.log(s, n, code === '0x' ? 'EOA' : code.startsWith('0xef0100') ? '7702' : 'contract');
}

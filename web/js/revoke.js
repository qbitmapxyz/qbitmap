// Revoke from the visitor's own wallet: one transaction that sets an allowance to zero. The wallet shows it and signs it;
// this page never sees a key. Loaded only when someone presses Revoke.
const CHAIN = '0x1237'; // 4663, Robinhood Chain
const PERMIT2 = '0x000000000022d473030f116ddee9f6b43ac78ba3';
const EXPLORER = 'https://robinhoodchain.blockscout.com';
const word = (hex) => hex.toLowerCase().replace(/^0x/, '').padStart(64, '0');
const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;

/** The call that revokes one approval. approve(spender, 0) on the token; Permit2: lockdown([(token, spender)]). */
export function revokeCall({ token, spender, kind }) {
  if (kind === 'permit2') return { to: PERMIT2, data: '0xcc53287f' + word('0x20') + word('0x1') + word(token) + word(spender) };
  return { to: token.toLowerCase(), data: '0x095ea7b3' + word(spender) + '0'.repeat(64) };
}

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const fail = (message, code, html) => Object.assign(new Error(message), { code, html });

/** Runs the whole flow. say(state, text, html?) reports each step. Resolves with the tx hash once the block confirms it. */
const isAddr = (x) => /^0x[0-9a-fA-F]{40}$/.test(String(x));
export async function revoke({ owner, token, spender, kind }, say) {
  if (![owner, token, spender].every(isAddr)) throw fail('This approval has an address we cannot read. Nothing was sent.', 'input');
  const eth = window.ethereum;
  if (!eth?.request) throw fail('No browser wallet on this page. Open it in your wallet’s browser, or use the Blockscout link.', 'nowallet');
  say('connect', 'Connect your wallet…');
  let acct;
  try { [acct] = await eth.request({ method: 'eth_requestAccounts' }); } catch (e) { throw fail(e?.code === 4001 ? 'Cancelled in your wallet. Nothing changed.' : 'Your wallet did not connect.', 'connect'); }
  if (!acct || acct.toLowerCase() !== owner.toLowerCase()) throw fail(`Your wallet is on ${short(acct || '0x0000000000')}. Switch it to ${short(owner)}, the wallet this result is for.`, 'account');
  if ((await eth.request({ method: 'eth_chainId' })) !== CHAIN) {
    say('connect', 'Switch to Robinhood Chain in your wallet…');
    try { await eth.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: CHAIN }] }); }
    catch (e) {
      if (e?.code !== 4902) throw fail(e?.code === 4001 ? 'Cancelled in your wallet. Nothing changed.' : 'Your wallet did not switch to Robinhood Chain.', 'chain');
      await eth.request({ method: 'wallet_addEthereumChain', params: [{ chainId: CHAIN, chainName: 'Robinhood Chain', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: ['https://rpc.mainnet.chain.robinhood.com'], blockExplorerUrls: [EXPLORER] }] });
    }
    if ((await eth.request({ method: 'eth_chainId' })) !== CHAIN) throw fail('Your wallet is still on another chain. Nothing was sent.', 'chain');
  }
  say('sign', 'Confirm in your wallet. It costs a small ETH gas fee.');
  let hash;
  try { hash = await eth.request({ method: 'eth_sendTransaction', params: [{ from: acct, ...revokeCall({ token, spender, kind }) }] }); }
  catch (e) { throw fail(e?.code === 4001 ? 'Cancelled in your wallet. Nothing changed.' : (e?.message || 'Your wallet did not send it.').slice(0, 140), 'send'); }
  if (!/^0x[0-9a-fA-F]{64}$/.test(String(hash))) throw fail('Your wallet did not return a transaction. Check its activity before trying again.', 'send');
  const link = `<a href="${EXPLORER}/tx/${hash}" target="_blank" rel="noopener">transaction</a>`;
  say('wait', 'Waiting for the block…', `Waiting for the block… (${link})`);
  for (let i = 0; i < 80; i++) {
    await sleep(1500);
    const rc = await eth.request({ method: 'eth_getTransactionReceipt', params: [hash] }).catch(() => null);
    if (rc?.status === '0x1') { say('done', 'Confirmed.', `Confirmed${rc.blockNumber && Number.isFinite(Number(rc.blockNumber)) ? ` in block ${Number(rc.blockNumber).toLocaleString('en-US')}` : ''} (${link}). Re-reading the wallet to check the allowance is zero…`); return hash; }
    if (rc?.status === '0x0') throw fail('The transaction failed on chain. Nothing changed.', 'reverted', `The ${link} failed on chain. Nothing changed.`);
  }
  throw fail(`Sent, but no block confirmed it within 2 minutes. Check the ${link}, then scan again.`, 'timeout');
}

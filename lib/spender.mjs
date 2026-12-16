// "Check before you approve": paste a contract (or any address someone asks you to approve) and get one verdict with
// its reasons. Pure reads: code + Sourcify verification (labels), who can change it (control), how many wallets already
// approved it (our own follower index). No guesses: a lookup that fails is reported as unknown, never as safe.
import { labels } from './labels.mjs';
import { controlOf, describeKey } from './control.mjs';
import { spenderUsage } from './approvals.mjs';
import { EXPLORER } from './chain.mjs';

const single = (k) => k && (k.kind === 'eoa' || k.kind === '7702');

/** Pure: facts → { level: 'hold' | 'careful' | 'stop' | 'unknown', title, reasons: [{ tone, text }], advice } */
export function judgeSpender({ address, label, control, usage }) {
  const reasons = [];
  const add = (tone, text) => reasons.push({ tone, text });
  const name = label?.name || null;

  if (label?.type === 'eoa') {
    add('bad', 'This is a personal wallet, not a contract. Anyone asking you to approve a personal wallet can take the tokens whenever they like.');
    return { level: 'stop', title: 'Do not approve a personal wallet.', reasons, advice: 'Don’t. Real apps ask you to approve their contract, never a person. This is how most approval scams work.' };
  }
  if (label?.type === '7702') {
    add('bad', 'This is a personal wallet running EIP-7702 code. One private key controls it.');
    return { level: 'stop', title: 'Do not approve a personal wallet.', reasons, advice: 'Don’t. Real apps ask you to approve their contract, never a person.' };
  }
  if (!label || label.type === 'unknown') return { level: 'unknown', title: 'We could not read this address right now.', reasons: [{ tone: 'mid', text: 'The chain or Sourcify did not answer in time. Nothing here means it is safe.' }], advice: 'Wait. Try again in a moment before you approve anything.' };

  if (label.verified === true) add('good', `Source code is public and verified${label.verifiedOn ? ' on ' + label.verifiedOn : ''}${name ? ` (${name})` : ''}.`);
  else if (label.verified === false) add('bad', 'Source code is not verified. Nobody outside its authors can read what it does with your tokens; if you already gave it an unlimited approval, it can take all of that token today.');
  else add('mid', 'Verification could not be checked right now.');

  let upgradeBad = false, ownerBad = false;
  if (control) {
    if (control.upgradeable) {
      const who = control.upgrader;
      if (single(who)) { upgradeBad = true; add('bad', `Its code can be replaced at any time by ${describeKey(who)}, with no delay. An approval you sign today would apply to whatever code it runs tomorrow.`); }
      else if (who?.kind === 'safe') add('mid', `Its code can be replaced by ${describeKey(who)}.`);
      else if (who?.kind === 'timelock') add('good', `Its code can be replaced, but only through ${describeKey(who)}, so changes are visible before they land.`);
      else { upgradeBad = true; add('mid', 'Its code can be replaced, and we could not tell by whom.'); }
    } else add('good', label.verified === false ? 'No upgrade slot or proxy found: its code cannot be swapped through an upgrade.' : 'Its code cannot be replaced.');
    const o = control.owner;
    if (o?.renounced) add('good', 'It has no owner (renounced).');
    else if (single(o)) { ownerBad = true; add(label.verified === false ? 'bad' : 'mid', `It has an owner: ${describeKey(o)}. What an owner can do depends on the contract.`); }
    else if (o) add('mid', `It has an owner: ${describeKey(o)}.`);
  } else add('mid', 'Who controls it could not be read right now.');

  if (usage) {
    if (usage.wallets >= 50 && label.verified === false) add('mid', `${usage.wallets.toLocaleString('en-US')} wallets approved it since ${usage.since?.slice(0, 10).replace(/-/g, '‑')}. Popular is not proof: they cannot read its code either.`);
    else if (usage.wallets >= 50) add('good', `${usage.wallets.toLocaleString('en-US')} wallets approved it since ${usage.since?.slice(0, 10).replace(/-/g, '‑')} (rank ${usage.rank} of ${usage.spenders.toLocaleString('en-US')} spenders we track).`);
    else if (usage.wallets > 0) add('mid', `Only ${usage.wallets} wallet${usage.wallets === 1 ? '' : 's'} approved it since ${usage.since?.slice(0, 10).replace(/-/g, '‑')}. Little track record.`);
    else add('mid', `No wallet approved it since ${usage.since?.slice(0, 10).replace(/-/g, '‑')}, when our index starts. Brand new or rarely used.`);
  }

  // usage null = our index is not available here: say nothing about track record rather than call it "barely used"
  const used = usage ? usage.wallets >= 50 : null;
  if (label.verified === false) return used === false
    ? { level: 'stop', title: 'Unverified and barely used. Don’t approve it.', reasons, advice: 'Don’t. If an app insists, it is not worth the risk: nobody can read what this code does with your tokens.' }
    // same rule as the wallet result: an unlimited approval to unreadable code is the first thing to revoke
    : { level: 'stop', title: 'Unverified. Don’t approve it.', reasons, advice: 'Nobody can read what it does with your tokens, so there is no safe amount. Look for the same action on a verified contract. Already gave it an approval? Revoke that first.' };
  if (upgradeBad) return { level: 'careful', title: 'Readable, but one key can change it.', reasons, advice: 'Only the exact amount you are about to use, not unlimited.' };
  if (label.verified === null || !control) return { level: 'unknown', title: 'Not enough could be read to judge it.', reasons, advice: 'Only the exact amount, or try again in a moment.' };
  if (ownerBad || used === false) return { level: 'careful', title: used === false ? 'Readable, but little track record.' : 'Readable, with an owner key.', reasons, advice: 'Only the exact amount you are about to use, not unlimited.' };
  return { level: 'hold', title: used ? 'Readable, fixed and widely used.' : 'Readable and fixed.', reasons, advice: 'Prefer the amount you need over unlimited: fewer open approvals, less to watch.' };
}

export async function checkSpender(address, { budgetMs = 2600 } = {}) {
  const a = address.toLowerCase();
  const t0 = performance.now();
  const within = (p) => Promise.race([p.catch(() => null), new Promise((r) => setTimeout(() => r(null), budgetMs))]);
  const [lab, control] = await Promise.all([labels([a], { budgetMs }).then((l) => l[a]), within(controlOf(a))]);
  let usage = null; try { usage = spenderUsage(a); } catch { /* store not open */ }
  const isContract = lab?.type === 'contract';
  const verdict = judgeSpender({ address: a, label: lab, control: isContract ? control : null, usage: isContract ? usage : null });
  return {
    address: a, mode: 'spender', checkedAt: new Date().toISOString(),
    type: lab?.type || 'unknown', name: lab?.name || null, verified: lab?.verified ?? null, verifiedOn: lab?.verifiedOn || null,
    control: isContract && control ? { upgradeable: control.upgradeable, implementation: control.implementation || null, upgrader: control.upgrader ? { address: control.upgrader.address, kind: control.upgrader.kind, text: describeKey(control.upgrader) } : null, owner: control.owner ? { address: control.owner.address, kind: control.owner.kind, text: describeKey(control.owner) } : null } : null,
    usage: isContract ? usage : null,
    ...verdict,
    evidence: `${EXPLORER}/address/${a}`,
    sources: { code: 'Robinhood Chain RPC (eth_getCode, EIP-1967 slots, owner())', verification: 'Sourcify', usage: 'our own index of every Approval and Permit2 event since it started' },
    ms: Math.round(performance.now() - t0),
  };
}

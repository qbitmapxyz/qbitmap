// Score model v0 (see web/methodology): 0–100, higher = more exposed. Grade A 0–19 · B 20–39 · C 40–59 · D 60–79 · F 80–100.
// Factors: key state 30 · dollars behind that key 25 · standing authorities 25 · control paths 20 (sum 100).
// Ideas from public methodologies (balance weighting, A–F bands, finding → fix, "No score" over a false A); our own weights.
const clamp = (x, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x));
const usd = (n) => '$' + (n >= 1000 ? Math.round(n).toLocaleString('en-US') : n.toFixed(2));
const short = (a) => a.slice(0, 6) + '…' + a.slice(-4);

const keyWords = (k) => !k ? null : k.kind === 'eoa' ? 'one personal key' : k.kind === '7702' ? 'one key running EIP-7702 code' : k.kind === 'safe' ? `a ${k.threshold}-of-${k.signers} multisig` : k.kind === 'timelock' ? `a timelock with a ${k.delayHours} h delay` : k.kind === 'none' ? 'no one (renounced)' : 'a contract we could not trace';
export function controlSentence(c) {
  if (!c) return '';
  if (c.upgradeable && c.upgrader) return ` Its code can be replaced by ${keyWords(c.upgrader)}${c.upgrader.kind === 'eoa' || c.upgrader.kind === '7702' ? ', which could then use this approval however it likes' : ''}.`;
  if (c.owner && c.owner.kind !== 'none') return ` Its owner is ${keyWords(c.owner)}. What an owner can do depends on the contract.`;
  return '';
}

export function grade(s) { return s == null ? null : s < 20 ? 'A' : s < 40 ? 'B' : s < 60 ? 'C' : s < 80 ? 'D' : 'F'; }

// the same name the result list and the sphere use, so one spender is never two names
const PROXY = /^(ERC1967Proxy|TransparentUpgradeableProxy|BeaconProxy|UUPSProxy)$/i;
const nameOf = (a) => (PROXY.test(a.spenderName || '') ? 'the upgradeable contract ' + short(a.spender) : a.spenderName) || (a.spenderType === 'eoa' ? 'the personal wallet ' : a.verified === false ? 'the unverified contract ' : '') + short(a.spender);
export function score(r) {
  const findings = [];
  if (r.kind === 'contract') {
    return { score: null, grade: null, factors: [], findings: [{ id: 'CONTRACT', severity: 'info', title: 'This address is a contract', detail: 'Contracts have no private key of their own. Their risk sits with whoever controls them (owner, admin, Safe signers). Contract control maps arrive with the protocol board.' }], fixes: [], headline: { exposedPct: null, movablePct: null } };
  }
  const total = r.totalUsd || 0;
  const exposed = r.key.exposed || !!r.key.delegate;

  // 1. Key state (30): a public key is revealed by the first signature this address ever sent.
  // An exposed key guarding (almost) nothing is half the problem: the risk lands on whatever is sent there next.
  const keyPts = exposed ? (total >= 10 ? 30 : 15) : 0;
  if (exposed) findings.push({ id: 'KEY_PUBLIC', severity: total >= 1000 ? 'high' : 'medium', title: 'Your public key is on-chain', detail: `This address has signed ${r.key.nonce} transaction${r.key.nonce === 1 ? '' : 's'}. Each one reveals the public key, which is what a large enough quantum computer would need to derive the private key. No such machine exists today.` });

  // 2. Dollars behind the exposed key (25), log scale: $10 → 0, $100k → full.
  const valuePts = exposed && total > 10 ? 25 * clamp(Math.log10(total / 10) / 4) : 0;

  // 3. Standing authorities (25): share of the balance someone else can move today, plus unlimited grants to unverified or keyed spenders.
  // Per token, several spenders can't take more than the balance once: count the largest grant, not the sum.
  const perToken = new Map();
  for (const a of r.authorities) { const k = a.token.address.toLowerCase(); perToken.set(k, Math.max(perToken.get(k) || 0, a.atRiskUsd)); }
  const movable = [...perToken.values()].reduce((s, v) => s + v, 0);
  const movableShare = total > 0 ? clamp(movable / total) : 0;
  // A spender whose code one key can swap is, for your approval, that key.
  const oneKeyUpgrade = (a) => a.control?.upgradeable && (a.control.upgrader?.kind === 'eoa' || a.control.upgrader?.kind === '7702');
  // code one key can swap is that key, whatever the amount; unreadable code counts once the grant is unlimited
  const risky = r.authorities.filter((a) => a.spenderType === 'eoa' || a.spenderType === '7702' || oneKeyUpgrade(a) || (a.unlimited && a.verified === false));
  const authPts = Math.min(25, 20 * movableShare + (risky.length ? 5 : 0) + (r.authorities.length && !movable ? 2 : 0));
  for (const a of r.authorities) {
    const who = a.spenderName || (a.spenderType === 'eoa' ? 'a personal wallet (EOA)' : a.verified === false ? 'an unverified contract' : short(a.spender));
    const sev = (a.spenderType === 'eoa' || a.spenderType === '7702') ? 'high' : (a.verified === false || oneKeyUpgrade(a)) && a.unlimited ? 'high' : a.atRiskUsd > 100 ? 'medium' : 'low';
    findings.push({ id: 'ALLOWANCE', severity: sev, title: `${who} can move ${a.unlimited ? 'all of your' : a.amount?.toLocaleString('en-US', { maximumFractionDigits: 4 })} ${a.token.symbol}`, detail: `${a.kind === 'permit2' ? 'Permit2 sub-allowance' : 'ERC-20 approval'}${a.unlimited ? ', unlimited' : ''}${a.expires ? `, expires ${new Date(a.expires * 1000).toISOString().slice(0, 10)}` : ''}. Worth ${usd(a.atRiskUsd)} at today's balance.${controlSentence(a.control)}`, evidence: a.evidence, spender: a.spender, token: a.token });
  }

  // 4. Control paths (20): an EIP-7702 delegate runs code with this account's full authority.
  let ctlPts = 0;
  if (r.key.delegate) {
    const d = r.key.delegate;
    // verified: true = source matched on Sourcify; false = checked, no match; null = Sourcify didn't answer in time
    ctlPts = d.verified === true ? 10 : d.verified === false ? 20 : 14;
    const note = d.verified === true ? '' : d.verified === false ? ', and its source is not verified anywhere we can check' : '. We couldn’t confirm its source this time; scan again for a definite answer';
    findings.push({ id: 'DELEGATE_7702', severity: d.verified === true ? 'medium' : 'high', title: `Your account runs code from ${d.name || short(d.address)}`, detail: `EIP-7702 delegation: that contract can act with your account's full authority${note}. Your old key still controls everything as well.`, evidence: `https://robinhoodchain.blockscout.com/address/${d.address}` });
  }

  const noData = !exposed && total === 0 && !r.authorities.length;
  // the total is the sum of the rounded parts, so the bars always add up to the number shown
  const s = noData ? null : keyPts + Math.round(valuePts) + Math.round(authPts) + ctlPts;
  const factors = [
    { key: 'key', label: 'Key state', points: keyPts, max: 30 },
    { key: 'value', label: 'Value behind that key', points: Math.round(valuePts), max: 25 },
    { key: 'authorities', label: 'Who else can move funds', points: Math.round(authPts), max: 25 },
    { key: 'control', label: 'Code acting for you', points: ctlPts, max: 20 },
  ];

  // Fixes, most urgent first. Real threats today (approvals to keyed/unverified spenders, unknown delegates) beat the quantum one.
  const fixes = [];
  for (const a of [...risky].sort((x, y) => y.atRiskUsd - x.atRiskUsd)) fixes.push(a.atRiskUsd > 0
    ? { id: 'REVOKE', urgency: 'now', text: `Revoke the ${a.unlimited ? 'unlimited ' : ''}${a.token.symbol} approval to ${nameOf(a)}${!a.unlimited && oneKeyUpgrade(a) ? ': small, but one key can swap its code' : ''}.`, why: 'Whoever holds that spender can take the tokens today, no quantum computer needed.', target: a }
    : { id: 'REVOKE', urgency: 'soon', text: `Revoke the ${a.unlimited ? 'unlimited ' : ''}${a.token.symbol} approval to ${nameOf(a)} when convenient.`, why: `Nothing of value sits behind it today, but it stays live: any ${a.token.symbol} this wallet receives later could be taken.`, target: a });
  if (r.key.delegate && r.key.delegate.verified === false) fixes.push({ id: 'CLEAR_7702', urgency: 'now', text: 'Clear the EIP-7702 delegation (sign a delegation to the zero address from a wallet you trust).', why: 'Unverified code is acting with your account’s authority.' });
  for (const a of r.authorities.filter((x) => !risky.includes(x) && x.unlimited && x.atRiskUsd > 0)) fixes.push({ id: 'TRIM', urgency: 'soon', text: `Trim the unlimited ${a.token.symbol} approval to ${nameOf(a)} if you no longer use it.`, why: 'Unlimited approvals outlive the app you used them for.', target: a });
  if (exposed && total >= 100) fixes.push({ id: 'FRESH_ADDRESS', urgency: 'plan', text: 'Keep long-term holdings on an address that has never signed a transaction.', why: 'A key that has never signed has never revealed its public key. Moving funds there is the only quantum step available on Robinhood Chain today.' });

  return {
    score: s, grade: grade(s), factors, findings, fixes,
    headline: { exposedPct: exposed && total > 0 ? 100 : 0, exposedUsd: exposed ? total : 0, movablePct: Math.round(movableShare * 1000) / 10, movableUsd: movable },
  };
}

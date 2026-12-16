import { createField } from './field.js?v=48';

document.documentElement.classList.add('js');
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const NOOP = new Proxy({}, { get: () => () => Promise.resolve() });
let field; try { field = createField($('#field'), { reduced }); } catch { field = NOOP; }
const form = $('#scan'), input = $('#addr'), status = $('#status'), out = $('#result'), go = $('#go'), back = $('#back');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// under ten cents a third decimal keeps small allowances honest ($0.025, not a rounded-down $0.02)
const ago = (at) => { const m = Math.max(0, Math.round((Date.now() - new Date(at)) / 6e4)); return m < 2 ? 'just now' : m < 120 ? `${m} minutes ago` : `${Math.round(m / 60)} hours ago`; };
const usd = (n) => (n == null ? '—' : n > 0 && n < 0.01 ? 'under $0.01' : '$' + Number(n).toLocaleString('en-US', { maximumFractionDigits: n >= 100 ? 0 : n < 0.1 ? 3 : 2, minimumFractionDigits: n >= 100 || n === 0 ? 0 : 2 }));
const short = (a) => (a ? a.slice(0, 6) + '…' + a.slice(-4) : '');
const EXPLORER = 'https://robinhoodchain.blockscout.com';
const isAddr = (a) => /^0x[0-9a-fA-F]{40}$/.test(a);

// ── metrics: one anonymous counter per event (no id, no address, no cookie) ──
const track = (n) => { try { navigator.sendBeacon?.('/api/v1/e', new Blob([JSON.stringify({ n })], { type: 'application/json' })) || fetch('/api/v1/e', { method: 'POST', body: JSON.stringify({ n }), keepalive: true }); } catch {} };

// ── this browser's memory: past results and watched wallets, never sent anywhere ──
const STORE = 'qbitmap.v1';
const load = () => { try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch { return {}; } };
const save = (s) => { try { localStorage.setItem(STORE, JSON.stringify(s)); } catch {} };
const mem = load();
for (const k of ['history', 'watch', 'checks']) if (!Array.isArray(mem[k])) mem[k] = [];
if (!mem.trail || typeof mem.trail !== 'object' || Array.isArray(mem.trail)) mem.trail = {};
mem.history = mem.history.filter((h) => h && typeof h.a === 'string');
const prevVisit = mem.lastVisit || 0;
{ const hh = document.getElementById('h'); if (hh && !matchMedia('(prefers-reduced-motion: reduce)').matches && !document.documentElement.classList.contains('skip-intro')) { hh.innerHTML = hh.textContent.split(' ').map((w, i) => `<span class="w" style="--i:${i}"><span>${w}</span></span>`).join(' '); hh.classList.add('words'); const last = hh.querySelector('.w:last-child > span'); const land = () => hh.classList.add('landed'); last?.addEventListener('animationend', land, { once: true }); setTimeout(land, 1600); } }
mem.lastVisit = Date.now(); save(mem);
track('visit');
if (prevVisit && Date.now() - prevVisit > 30 * 60e3) track('return_visit');
const snapshot = (r) => ({ a: r.address.toLowerCase(), grade: r.grade, score: r.score, movableUsd: Math.round((r.headline?.movableUsd || 0) * 100) / 100, totalUsd: Math.round((r.totalUsd || 0) * 100) / 100, auth: r.authorities.map((x) => x.spender.toLowerCase() + ':' + x.token.address.toLowerCase()), delegate: r.key.delegate?.address?.toLowerCase() || null, at: Date.now() });
function remember(r) {
  const s = snapshot(r);
  mem.history = [s, ...mem.history.filter((h) => h.a !== s.a)].slice(0, 12);
  // a short trail per wallet: one point per check, at most one an hour unless the grade moved
  mem.trail ||= {}; const tr = (mem.trail[s.a] ||= []), last = tr[tr.length - 1];
  if (!last || last.g !== s.grade || s.at - last.at > 3600e3) tr.push({ g: s.grade, m: s.movableUsd, at: s.at }); else Object.assign(last, { m: s.movableUsd, at: s.at });
  mem.trail[s.a] = tr.slice(-8);
  save(mem);
}
const lastOf = (a) => mem.history.find((h) => h.a === a.toLowerCase());

// ── intro: any key, click or wheel in the first 1.5 s skips it ──
const skip = () => { document.documentElement.classList.add('skip-intro'); field.skipIntro(); };
['keydown', 'pointerdown', 'wheel'].forEach((ev) => addEventListener(ev, skip, { once: true, passive: true }));
setTimeout(() => ['keydown', 'pointerdown', 'wheel'].forEach((ev) => removeEventListener(ev, skip)), 1500);
if (prevVisit && Date.now() - prevVisit < 24 * 3600e3) skip(); // second visit the same day: no intro

// ── one-bit bars: the same ordered dither as the sphere, density = value ──
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);
function drawBar(cv, fill, { color = '#f4f4f1', progress = 1, cell = 2, rows = 5, density = null, hatch = false } = {}) {
  const w = Math.max(1, Math.round(cv.getBoundingClientRect().width)), h = rows * cell;
  const dpr = Math.min(2, devicePixelRatio || 1);
  cv.width = w * dpr; cv.height = h * dpr; cv.style.height = h + 'px';
  const ctx = cv.getContext('2d'); ctx.scale(dpr, dpr); ctx.fillStyle = '#262624'; ctx.fillRect(0, h - 1, w, 1); ctx.fillStyle = color;
  const cols = Math.floor(w / cell), on = Math.floor(cols * Math.max(0, Math.min(1, fill)) * progress);
  if (hatch) { for (let i = 0; i < on; i++) for (let j = 0; j < rows; j += 2) if ((i + j) % 12 === 0) ctx.fillRect(i * cell, j * cell, cell, cell); return; }
  for (let i = 0; i < on; i++) for (let j = 0; j < rows; j++) { const d = density ?? 0.5 + 0.52 * (i / Math.max(1, on - 1)); if (d > BAYER[(j & 3) * 4 + (i & 3)] * 0.98) ctx.fillRect(i * cell, j * cell, cell, cell); }
}
function growBar(cv, fill, opts = {}) {
  if (reduced) return drawBar(cv, fill, opts);
  const t0 = performance.now(), dur = 900;
  const step = (now) => { const k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 3); drawBar(cv, fill, { ...opts, progress: e }); if (k < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}

// ── verdict sentence: the single most useful thing the result says ──
function verdict(r) {
  if (r.grade == null) return r.kind === 'contract' ? 'This is a contract. It has no key of its own.' : 'Nothing to grade yet: this address has never signed and holds nothing we can price.';
  const h = r.headline;
  if (h.movableUsd > 0) return 'Someone else can already move part of this wallet.';
  if (r.key.delegate && r.key.delegate.verified === false) return 'Unverified code acts with this account’s full authority.';
  if (r.key.exposed && r.totalUsd >= 10) return `${usd(r.totalUsd)} sits behind a public key, the kind a quantum computer would target.`;
  if (r.key.exposed) return 'The key is public, but there is almost nothing behind it.';
  return `This key has never signed, so its public key was never revealed. Only its owner can move these funds${r.authorities?.length ? `; ${r.authorities.length} old approval${r.authorities.length > 1 ? 's are' : ' is'} still open on tokens worth $0` : ''}.`;
}
const isRisky = (a) => a.spenderType === 'eoa' || a.spenderType === '7702' || (a.control?.upgradeable && ['eoa', '7702'].includes(a.control?.upgrader?.kind)) || (a.unlimited && a.verified === false);
const FOUND = { common: 'Found by checking the 40 most used spenders', recent: 'Found in an approval in the newest blocks', index: 'Found in our approval index', history: 'Found in your full approval history' };
const spenderKind = (a) => a.spenderType === 'eoa' ? 'personal wallet' : a.spenderType === '7702' ? 'wallet running 7702 code' : a.verified === true ? 'verified contract' : a.verified === false ? 'unverified contract' : 'contract, source not confirmed yet';
const controlLine = (c) => {
  if (!c) return '';
  const k = c.upgradeable ? c.upgrader : c.owner;
  if (!k || k.kind === 'none') return c.upgradeable ? 'Code can be replaced; we could not trace by whom.' : 'Code is fixed and has no owner.';
  const who = k.kind === 'eoa' ? 'one personal key' : k.kind === '7702' ? 'one key running 7702 code' : k.kind === 'safe' ? `a ${k.threshold}-of-${k.signers ?? k.owners?.length ?? '?'} multisig` : k.kind === 'timelock' ? `a timelock (${k.delayHours ?? Math.round((k.minDelay || 0) / 3600)} h delay)` : 'a contract we could not trace';
  return c.upgradeable ? `Its code can be replaced by ${who}.` : `Its owner is ${who}.`;
};

function diffLine(prev, r) {
  if (!prev) return '';
  const now = snapshot(r), bits = [];
  if (prev.grade !== now.grade) bits.push(`grade ${prev.grade ?? '–'} → ${now.grade ?? '–'}`);
  const added = now.auth.filter((x) => !prev.auth.includes(x)).length, gone = prev.auth.filter((x) => !now.auth.includes(x)).length;
  if (added) bits.push(`${added} new approval${added > 1 ? 's' : ''}`);
  if (gone) bits.push(`${gone} approval${gone > 1 ? 's' : ''} gone`);
  if (prev.delegate !== now.delegate) bits.push(now.delegate ? 'a new EIP-7702 delegate' : 'delegation cleared');
  if (Math.abs(prev.movableUsd - now.movableUsd) >= 1) bits.push(`movable by others ${usd(prev.movableUsd)} → ${usd(now.movableUsd)}`);
  const when = new Date(prev.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ', ' + new Date(prev.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return bits.length ? `Since you checked on ${when}: ${bits.join(', ')}.` : `Nothing changed since you checked on ${when}.`;
}

// one-bit glyphs per authority type, drawn on the same 2-px grid as the sphere
// 8×8 bitmaps, one shape per kind of power over the money: key, code acting for you, a plain approval,
// an approval to code that one key can replace, and an approval to code nobody can read
const px = (rows) => `<svg class="g" viewBox="0 0 8 8" width="24" height="24" shape-rendering="crispEdges" aria-hidden="true">${rows.flatMap((row, y) => [...row].map((c, x) => (c === '#' ? `<rect x="${x}" y="${y}" width="1" height="1"/>` : ''))).join('')}</svg>`;
// one mark for every row, in the sphere's own language: density = how easily someone else could move the money.
// solid rose = can take it today · checker = rests on one key or on code staying correct · open = fixed, or only you
const ACT_G = {
  share: px(['...##...', '..####..', '.######.', '...##...', '...##...', '#..##..#', '#......#', '########']).replace('class="g"', 'class="g ag"'),
  save: px(['...##...', '...##...', '...##...', '.######.', '..####..', '#..##..#', '#......#', '########']).replace('class="g"', 'class="g ag"'),
  copy: px(['#####...', '#...#...', '#..#####', '#..#...#', '####...#', '...#...#', '...#####', '........']).replace('class="g"', 'class="g ag"'),
  watch: px(['...##...', '..####..', '.######.', '.######.', '.######.', '########', '........', '...##...']).replace('class="g"', 'class="g ag"'),
};
const SW = {
  hot: '<svg class="g sw" data-sw="hot" viewBox="0 0 8 8" width="16" height="16" shape-rendering="crispEdges" aria-hidden="true"><rect x="0" y="0" width="8" height="8"/></svg>',
  mid: `<svg class="g sw" data-sw="mid" viewBox="0 0 8 8" width="16" height="16" shape-rendering="crispEdges" aria-hidden="true">${[0, 2, 4, 6].flatMap((y) => [0, 2, 4, 6].filter((x) => (x + y) % 4 === 0).map((x) => `<rect x="${x}" y="${y}" width="2" height="2"/>`)).join('')}</svg>`,
  calm: '<svg class="g sw" data-sw="calm" viewBox="0 0 8 8" width="16" height="16" shape-rendering="crispEdges" aria-hidden="true"><path d="M0 0h8v1H0zM0 7h8v1H0zM0 1h1v6H0zM7 1h1v6H7z"/></svg>',
};
const swFor = (a) => (isRisky(a) ? SW.hot : (a.atRiskUsd || 0) >= 0.01 ? SW.mid : SW.calm);
const SW_KEY = `<p class="sw-key"><span>${SW.hot}<span class="v-today">revoke first: can take it today, or one key can swap its code</span><span class="v-break">can take it today, or once ECDSA breaks</span></span><span>${SW.mid}can move it too, readable code</span><span>${SW.calm}nothing to take today, or only you</span></p>`;
const h0 = (r) => r.headline?.movableUsd || 0;
// the hero question gets its answer in the same place, in the same type
const h1 = $('#h'), QUESTION = h1.textContent;
const ANSWER = { A: 'Mostly, yes.', B: 'Almost.', C: 'Not yet.', D: 'Not yet.', F: 'Not at all.' };
const lede = $('.lede'), LEDE = lede.textContent;
function answer(r) {
  // same three lines as the question, so the hero keeps its shape; the line under it becomes the first fix
  const t = r.grade ? `${ANSWER[r.grade]} This wallet grades ${r.grade}.` : QUESTION;
  const fix = r.fixes?.[0];
  const legend = $('#legend'); if (legend && innerWidth < 760 && !legend.closest('.hero-copy')) $('.hero-copy')?.prepend(legend); // below the hero, so the hero copy never grows upward
  if (legend) {
    legend.hidden = !r.grade;
    // phones draw no labels on the sphere, so the legend names the threads instead
    const ths = [...(r.authorities || [])].sort((x, y) => isRisky(y) - isRisky(x) || y.atRiskUsd - x.atRiskUsd).slice(0, 6), hot = ths.filter(isRisky), calm = ths.filter((a) => !isRisky(a));
    const nm = (a) => esc(!a.spenderName && a.verified === false ? `an unverified contract (${short(a.spender)})` : /^(ERC1967Proxy|TransparentUpgradeableProxy|BeaconProxy|UUPSProxy)$/i.test(a.spenderName || '') ? 'an upgradeable contract' : a.spenderName || short(a.spender));
    legend.innerHTML = innerWidth < 760 && ths.length
      ? [...ths.map((x, k) => `<b${isRisky(x) ? ' class="lg-hot"' : ''}>${k + 1}</b> ${nm(x)}: ${isRisky(x) ? `can take ${usd(x.atRiskUsd)} today` : (x.atRiskUsd || 0) >= 0.01 ? `can move the same ${usd(x.atRiskUsd)}, readable code` : 'nothing you hold now'}`), r.key?.exposed && `<b class="lg-hot">${ths.length + 1}</b> In the quantum view: whoever breaks ECDSA could take ${usd(r.totalUsd)}`, r.key?.delegate && '<b>···</b> Dotted orbit: EIP-7702 code', '<b class="lg-hot">—</b> Rose seam: your public key'].filter(Boolean).map((x) => `<span>${x}</span>`).join('').replace(/^/, `<details class="lg-fold"><summary>What the numbered threads are</summary>`) + '</details>'
      : 'The dots are this wallet’s balance. The rose seam is its public key. Each thread is someone who can move it.';
  }
  const keyF = r.factors?.find((f) => f.key === 'key');
  // say which part of the grade is the quantum part, so the headline and the fix don't seem to disagree
  const valF = r.factors?.find((f) => f.key === 'value'), qPts = (keyF?.points || 0) + (valF?.points || 0), rest = r.factors?.filter((f) => !['key', 'value'].includes(f.key) && f.points) || [];
  const prov = r.coverage?.deep && !['done', 'none'].includes(r.coverage.deep.status);
  const why = keyF?.points ? `<span class="lede-why">${prov ? 'Provisional. ' : ''}${r.score} points: ${qPts} are the quantum part (a public key and the value behind it)${r.score - qPts > 0 ? `; ${r.score - qPts} for ${h0(r) > 0 ? (r.key?.delegate ? 'what others can move and code acting for you' : 'what others can move') : 'code acting for you'}` : ''}.</span> ` : '';
  const ledeHTML = r.grade && fix ? `${why}<span class="fix-h" ${fix.urgency === 'now' ? 'data-now' : ''}>Fix first:</span> ${esc(fix.text)}` : r.grade ? `${why}Nothing others can move today. The rest is your own key${r.key?.delegate ? ' and the code acting for it' : ''}, which revoking cannot change.` : esc(LEDE);
  // headline and the line under it change in the same beat, so no frame pairs the old question with the new answer
  const swap = () => { h1.textContent = t; lede.innerHTML = ledeHTML; };
  if (h1.textContent === t) { lede.innerHTML = ledeHTML; return; }
  h1.setAttribute('aria-live', 'polite');
  if (innerWidth >= 760) h1.style.minHeight = Math.max(h1.offsetHeight, parseFloat(h1.style.minHeight) || 0) + 'px'; // wide screens: the answer never moves the form under it (phones let it close up)
  if (reduced || !h1.animate || innerWidth < 760) { swap(); return; } // phones: no min-height holds the form, so the text changes at once (no late shift)
  lede.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 180, fill: 'forwards' });
  h1.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-6px)' }], { duration: 180, easing: 'cubic-bezier(.77,0,.175,1)' }).finished
    .then(() => { swap(); lede.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 420, fill: 'forwards' }); return h1.animate([{ opacity: 0, transform: 'translateY(12px)' }, { opacity: 1, transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.23,1,.32,1)' }).finished; })
    .catch(() => { swap(); });
}
// the next click after "Fix first": the token contract on Blockscout, where approve(spender, 0) is one call from your wallet
function fixAction(f) {
  const t = f?.target;
  if (!t?.token?.address || !t.spender || !['REVOKE', 'TRIM'].includes(f.id)) return '';
  const all = (current?.fixes || []).filter((x) => ['REVOKE', 'TRIM'].includes(x.id) && x.target?.token?.address);
  const allBtn = all.length > 1 ? `<button type="button" class="link rv-all" data-revoke-all>Revoke the ${all.length} flagged, one transaction each</button>` : '';
  return `<div class="fix-do"><button type="button" class="go" data-revoke data-token="${esc(t.token.address)}" data-spender="${esc(t.spender)}" data-kind="${esc(t.kind)}">Revoke from your wallet</button>${allBtn}<p class="rv-trust">Your wallet shows the exact call before you sign: <code>approve(${esc(short(t.spender))}, 0)</code>${t.kind === 'permit2' ? ' through Permit2' : ''} on the ${esc(t.token.symbol || 'token')} contract. It only lowers a permission; it cannot move your funds. We never see your keys.</p><p class="rv-msg" role="status" hidden></p><details class="fix-how"><summary>No browser wallet? Revoke on Blockscout</summary><p><a href="${EXPLORER}/address/${esc(t.token.address)}?tab=contract" target="_blank" rel="noopener">Open the token on Blockscout ↗</a></p><p>On the token’s page, open <b>Write contract</b>, connect this wallet, and call <code>approve</code> with spender <bdi>${esc(short(t.spender))}</bdi> and amount <code>0</code>. Only your wallet can sign it; we never ask for keys.</p></details></div>`;
}
function render(r, prev, { revoked = false } = {}) {
  out.dataset.view = "today";
  const h = r.headline, exposed = r.key.exposed || !!r.key.delegate;
  const watching = mem.watch.includes(r.address.toLowerCase());
  const fixes = r.fixes || [];
  const first = fixes[0];
  const rows = [];
  const can = (t, hot) => `<span class="can${hot ? ' hot' : ''}">${t}</span>`;
  // generic contract names say what the contract is, with the real name kept underneath
  const friendly = (name, addr) => {
    const n = name || '';
    const nice = /^(ERC1967Proxy|TransparentUpgradeableProxy|BeaconProxy|UUPSProxy)$/i.test(n) ? 'Upgradeable contract'
      : /7702|SmartAccount|ModularAccount/i.test(n) ? 'Smart-account code' : null;
    return nice ? `${nice}<span class="raw">${esc(n)} · ${short(addr)}</span>` : esc(n || short(addr));
  };
  const spenderLabel = (a) => !a.spenderName && a.spenderType === 'contract' && a.verified === false ? `Unverified contract<span class="raw">${short(a.spender)}</span>` : !a.spenderName && a.spenderType === 'eoa' ? `Personal wallet<span class="raw">${short(a.spender)}</span>` : friendly(a.spenderName, a.spender);
  // the account's own key is the first "who"
  rows.push(`<li data-own><div class="who"><span class="v-today">${SW.calm}</span><span class="v-break">${SW.hot}</span>Your own key <span class="kind">ECDSA</span></div><div class="what">${exposed ? `Public since its first signature (${r.key.nonce.toLocaleString('en-US')} sent). Safe from today’s computers; the quantum threat is to this key.` : 'Never signed, so its public key has never been revealed.'}</div><div class="amt dup v-today">$0 today${can(exposed ? 'only you can sign; the quantum points sit here' : 'only you can sign')}</div><div class="amt v-break">${usd(r.totalUsd)}${can(exposed ? 'everything, once ECDSA breaks' : 'everything, only with your key')}</div></li>`);
  if (r.key.delegate) {
    const d = r.key.delegate;
    const ctlPts = r.factors?.find((f) => f.key === 'control')?.points;
    rows.push(`<li ${d.verified === false ? 'data-risky' : ''}><div class="who">${d.verified === false ? SW.hot : SW.mid}${((h) => h.includes('<span class="raw">') ? h.replace('<span class="raw">', ' <span class="kind">EIP-7702 delegate</span><span class="raw">') : h + ' <span class="kind">EIP-7702 delegate</span>')(friendly(d.name, d.address))}</div><div class="what">Runs code with this account’s full authority. ${d.verified === true ? 'Source verified.' : d.verified === false ? 'Source not verified anywhere we can check.' : 'Source not confirmed in time; scan again.'}${ctlPts ? ` Adds ${ctlPts} exposure points: code you did not write can act for you.` : ''} <a class="ev" href="${EXPLORER}/address/${esc(d.address)}" target="_blank" rel="noopener">Explorer&nbsp;↗</a></div><div class="amt v-today ${d.verified === false ? '' : 'dup'}">${d.verified === false ? usd(r.totalUsd) : '$0 today'}${can(d.verified === false ? 'everything, if its code allows' : 'acts only when you sign', d.verified === false)}</div><div class="amt v-break dup">$0 more${can('it obeys whoever holds the key above')}</div></li>`);
  }
  const detail = (a) => `${a.unlimited ? 'Unlimited' : esc(Number(a.amount).toLocaleString('en-US', { maximumFractionDigits: 4 }))} ${esc(a.token.symbol)} · ${spenderKind(a)}${a.expires ? ` · expires ${new Date(a.expires * 1000).toISOString().slice(0, 10)}` : ''}. ${esc(controlLine(a.control))}${a.found && FOUND[a.found] ? ` <span class="found">${FOUND[a.found]}.</span>` : ''}${' ' + `<button type="button" class="link rv-row" data-revoke data-token="${esc(a.token.address)}" data-spender="${esc(a.spender)}" data-kind="${esc(a.kind)}">Revoke<span class="sr"> ${esc(a.token.symbol)} approval to ${esc(short(a.spender))}</span></button>`}${a.spenderType === 'contract' ? ` <button type="button" class="link ck-row" data-check-spender="${esc(a.spender)}" >Check it<span class="sr"> contract ${esc(short(a.spender))}</span></button> <a class="ev" href="${esc(a.evidence)}" target="_blank" rel="noopener">Explorer <span aria-hidden="true">↗</span><span class="sr"> for ${esc(short(a.spender))}</span></a>` : ` <a class="ev" href="${esc(a.evidence)}" target="_blank" rel="noopener">Explorer&nbsp;↗</a>`}`;
  // approvals on the same token reach the same coins: one row, one dollar figure, every spender listed inside it
  const groups = new Map();
  for (const a of [...r.authorities].sort((x, y) => (Number(isRisky(y)) - Number(isRisky(x))) || ((y.atRiskUsd || 0) - (x.atRiskUsd || 0)))) {
    const k = a.atRiskUsd > 0 ? 't:' + (a.token.address || a.token.symbol).toLowerCase() : 's:' + a.spender + a.token.address;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(a);
  }
  for (const g of groups.values()) {
    const a = g[0], hot = a.atRiskUsd > 0;
    if (g.length === 1) {
      rows.push(`<li ${isRisky(a) ? 'data-risky' : ''}><div class="who">${swFor(a)}${spenderLabel(a)} <span class="kind">${a.kind === 'permit2' ? 'Permit2' : 'approval'} · ${esc(a.token.symbol)}</span></div><div class="what">${detail(a)}</div><div class="amt ${hot ? '' : 'dup'}">${usd(a.atRiskUsd)}${can(hot ? 'can take it today' : 'nothing you hold now')}</div></li>`);
      continue;
    }
    rows.push(`<li class="grp" ${g.some(isRisky) ? 'data-risky' : ''}><div class="who">${g.length} spenders <span class="kind">${esc(a.token.symbol)}</span></div><div class="what"><ul class="sub">${g.map((x) => `<li><div class="sub-top"><span class="sub-who">${swFor(x)}${spenderLabel(x)}</span><span class="sub-amt${x.atRiskUsd >= 0.01 && isRisky(x) ? ' hot' : ''}"><b${x.atRiskUsd < 1 ? ' class="lo"' : ''}>${usd(x.atRiskUsd)}</b> today</span></div><div class="sub-what">${x.atRiskUsd >= 0.01 && x !== g.reduce((m, y) => ((y.atRiskUsd || 0) > (m.atRiskUsd || 0) ? y : m), g[0]) ? `<span class="same">Same ${esc(a.token.symbol)} as the row above, not extra. </span>` : ''}${detail(x)}</div></li>`).join('')}</ul><details class="grp-why"><summary>Why one figure for three spenders</summary>They draw on the same ${esc(a.token.symbol)}, so only the largest counts toward the total. Solid marks are the ones to revoke first: unreadable code, a personal wallet, or unlimited code one key can swap.</details></div></li>`);
  }
  const holdings = (r.holdings || []).filter((x) => x.amount > 0).sort((x, y) => (y.usd ?? -1) - (x.usd ?? -1));
  const cov = r.coverage || { layers: [] };
  const deep = cov.deep;
  out.innerHTML = `
    <div class="r-cols"><div class="r-main">
    <div class="r-top">
      <canvas class="r-mini" id="r-mini" aria-hidden="true"></canvas>
      <p class="grade" aria-label="Grade ${esc(r.grade ?? 'none')}" data-grade="${esc(r.grade ?? '')}">${esc(r.grade ?? '–')}</p>
      <div class="r-head">
        <h2 class="verdict" id="verdict">${esc(verdict(r))}</h2>
        <p class="addr"><bdi>${esc(short(r.address))}</bdi> <button type="button" class="icon-btn" data-copy="${esc(r.address)}" aria-label="Copy address">${ACT_G.copy}</button> · <a class="ev" href="${EXPLORER}/address/${esc(r.address)}" target="_blank" rel="noopener">Explorer</a></p>
        ${prev && revoked ? `<p class="since" data-good>${esc(diffLine(prev, r).replace(/^Since you checked on .*?[AP]M:/, 'Revoked. After your revoke:').replace(/^Nothing changed since you checked on .*$/, `Re-read at ${new Date(r.checkedAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}: the allowance still reads on chain. Check the transaction was sent from ${short(r.address)}, then scan again.`))}</p>` : prev && Date.now() - prev.at > 600000 ? `<p class="since">${esc(diffLine(prev, r))}</p>` : ''}
        ${trailRow(r.address, 2)}
        ${r.grade != null && deep && deep.status !== 'done' && deep.status !== 'none' ? `<p class="prov">Provisional grade: older history is still being read. It can only add approvals, so this grade can stay or drop, never improve.</p>` : r.grade != null && cov.mode === 'partial' ? `<details class="prov"><summary>Provisional grade</summary><p>Approvals counted: the 40 most-used spenders, plus every approval our index has seen since ${esc((cov.layers.find((l) => l.id === 'follower')?.text.match(/since (\S+)/) || [, 'today'])[1])}. An older approval to a rarely used spender could be missing, so this grade can only stay or get worse, never improve.</p></details>` : ''}
        ${r.stale ? `<p class="stale">Showing the result from ${r.staleMinutes} min ago: Robinhood Chain’s RPC is not answering right now.</p>` : ''}
      </div>
    </div>
    ${r.grade != null ? `<p class="figures" data-lead="${h.movableUsd > 0 ? 't' : 'q'}"><span class="fig fig-t"><b class="num ${h.movableUsd > 0 ? 'hot' : ''}">${usd(h.movableUsd)}</b> can be moved by someone else today${r.totalUsd > 0 ? `, ${h.movablePct}% of ${usd(r.totalUsd)}` : ''}.</span><span class="fig fig-q"><b class="num hot">${usd(h.exposedUsd ?? r.totalUsd * (h.exposedPct ?? 0) / 100)}</b> ${h.exposedPct >= 99.5 ? 'all of it' : `${h.exposedPct ?? 0}% of it`} sits behind a public key a quantum computer would target.</span>${r.estimated ? ' <span class="note">Some prices are estimates from thin pools.</span>' : ''}</p>` : ''}
    ${exposed && r.totalUsd > 0 ? `<div class="lens" role="group" aria-label="Which threat the drawing shows"><button type="button" aria-pressed="true" data-lens="today">Today</button><button type="button" aria-pressed="false" data-lens="break">If quantum breaks ECDSA</button></div>` : ''}
    ${r.key?.exposed && r.totalUsd > 0 ? `<div class="fix v-break"><p class="fix-t"><span class="fix-h">What you can do about this part:</span> nothing urgent today. No computer can break a key yet.</p><p class="why">The fix is to move the value to a fresh address that has never signed: its public key stays hidden until it does. See every step, priced for this wallet.</p><p><button type="button" class="go" data-moveout="${esc(r.address)}" aria-controls="moveout" aria-expanded="false">Plan the move</button></p><div class="moveout" id="moveout" hidden aria-live="polite"></div></div>` : ''}${first ? `<div class="fix v-today" ${first.urgency === 'now' ? 'data-now' : ''}><p class="fix-t"><span class="fix-h">Fix first:</span> ${esc(first.text)}</p><p class="why">${esc(first.why)}</p>${fixAction(first)}</div>` : r.grade != null ? `<div class="fix v-today"><p class="fix-t">${r.grade === 'A' ? 'Nothing to fix right now.' : 'Nothing others can move today.'}</p>${r.authorities?.length ? `<p class="why">${r.authorities.length} approval${r.authorities.length > 1 ? 's are' : ' is'} still open on tokens worth nothing in this wallet today. Revoke ${r.authorities.length > 1 ? 'them' : 'it'} when convenient: anything that arrives later could be taken.</p>` : ''}${r.grade !== 'A' ? '<p class="why">The rest of this grade is your own key: a public key and the value behind it, plus any code acting for you. Revoking cannot change that; moving funds to a fresh address that has never signed can.</p>' : ''}</div>` : ''}
    ${fixes.length === 2 ? `<p class="then-one">Next: ${esc(fixes[1].text)}</p>` : fixes.length > 2 ? `<p class="then-h">Then</p><ol class="then">${fixes.slice(1).map((x) => `<li>${esc(x.text)}</li>`).join('')}</ol>` : ''}
    </div><div class="r-side">
    ${r.grade != null ? `<h3 class="sec sec-first">Who can move this money</h3>${SW_KEY}<details class="words"><summary>What these words mean</summary><dl><dt>Approval, spender</dt><dd>When you use an app, you sign an “approve” that lets its contract (the spender) move a token for you. It stays on until you revoke it.</dd><dt>Unlimited</dt><dd>The spender may move all of that token you hold now or later.</dd><dt>Unverified, upgradeable</dt><dd>Unverified: nobody can read its code. Upgradeable: someone can swap its code later.</dd><dt>Permit2</dt><dd>A shared contract many apps use to hold approvals for you.</dd><dt>EIP-7702 delegate</dt><dd>Code you chose to run as your account (a “smart account”). It acts when you sign.</dd><dt>ECDSA, public key</dt><dd>The signature system your wallet uses. Your first transaction reveals your public key; a large future quantum computer could work back from it to your private key.</dd><dt>Provisional grade</dt><dd>We have not yet read every approval this wallet ever signed, only those listed under “What we checked”.</dd></dl></details><ul class="auth">${rows.join('')}</ul><p class="auth-total"><span>Movable by others today, counted once</span><b class="${h.movableUsd > 0 ? 'hot' : ''}">${usd(h.movableUsd)}</b></p>` : `<p class="why">${esc(r.findings?.[0]?.detail || '')}</p>${r.kind === 'contract' ? `<p><button type="button" class="go" data-check-spender="${esc(r.address)}">Check it as a contract to approve</button></p>` : ''}`}
    </div></div>
    <div class="r-cols r-lower"><div class="r-main">
    ${r.factors?.length ? `<h3 class="sec">Why ${esc(r.grade)}: ${r.score} of 100 exposure points</h3><p class="fx-note">Higher means more exposed. A is under 20, B under 40, C under 60, D under 80.</p><dl class="fx">${r.factors.map((f) => `<div><dt>${esc(f.label)}${f.key === 'key' && f.points ? ` <span class="fx-why">Exposure to a future quantum computer, not a risk today: the key is public, so the full 30 apply.</span>` : ''}${f.key === 'authorities' && f.points ? ` <span class="fx-why">${f.points} = ${Math.round(20 * (r.totalUsd ? r.headline.movableUsd / r.totalUsd : 0))} (of 20) for the ${r.totalUsd ? ((100 * r.headline.movableUsd) / r.totalUsd).toFixed(1) : 0}% others can move today${r.authorities.some(isRisky) ? ', plus 5 for a spender to revoke first' : ''}${r.authorities.length && !r.headline.movableUsd ? ', plus 2 for approvals still open on tokens worth $0' : ''}</span>` : ''}${f.key === 'value' ? ` <span class="fx-why">${usd(r.totalUsd)} on a log scale: $10 is 0, $100,000 is 25</span>` : ''}${f.key === 'control' && r.key.delegate ? ` <span class="fx-why">${r.key.delegate.verified === true ? 'A verified EIP-7702 delegate: 10. It can’t move funds without your signature today, but its code is one more thing that has to stay correct.' : r.key.delegate.verified === false ? 'An unverified EIP-7702 delegate: the full 20.' : 'A delegate whose source we could not confirm: 14.'}</span>` : ''}</dt><dd><b>${f.points}</b> of ${f.max}</dd><canvas class="bar" data-fill="${f.points / f.max}" data-hot="${f.key === 'authorities' && first?.urgency === 'now' ? 1 : 0}" aria-hidden="true"></canvas></div>`).join('')}</dl>` : ''}
    ${holdings.length ? `<h3 class="sec">Holdings</h3><ul class="hold">${holdings.slice(0, 12).map((x) => `<li><span class="sym">${x.logo ? `<img src="${esc(x.logo)}" alt="" width="20" height="20" loading="lazy" decoding="async">` : ''}${esc(x.symbol)}</span><span class="qty">${Number(x.amount).toLocaleString('en-US', { maximumFractionDigits: x.amount < 1 ? 6 : 4 })}</span><span class="val">${x.usd == null ? '<span title="No priced pool">—</span>' : `<b class="fgr">${usd(x.usd)}</b>`}${x.usd != null && x.amount > 0 ? ` <span class="note">at ${usd(x.usd / x.amount)}</span>` : ''}${x.estimate ? ' <span class="note">est.</span>' : ''}</span></li>`).join('')}</ul>${holdings.length > 12 ? `<p class="note">${holdings.length - 12} more, all under ${usd(holdings[11].usd)}.</p>` : ''}` : ''}
    </div><div class="r-side">
    <h3 class="sec">What we checked</h3>
    <ul class="cov">${cov.layers.map((l) => `<li ${l.ok ? '' : 'data-off'} data-layer="${esc(l.id)}">${esc(l.text)}</li>`).join('')}</ul>
    ${r.pending?.length ? `<p class="deep">A few readings (${esc(r.pending.join(', '))}) are still arriving; this page updates itself.</p>` : deep && deep.status !== 'done' && deep.status !== 'none' ? `<p class="deep" id="deep-line" data-addr="${esc(r.address)}">Older approvals: reading the wallet’s full history (${deep.status === 'queued' ? 'queued' : Math.round((deep.progress || 0) * 100) + '%'}). Anything found appears here.</p>` : ''}
    <div class="share">
      <button type="button" class="act" data-share>${ACT_G.share}Share</button>
      <a class="act" href="/og/${esc(r.address.toLowerCase())}.png" download="qbitmap-${esc(short(r.address).replace('…', '-'))}.png" data-card>${ACT_G.save}Save card</a>
      <button type="button" class="act" data-watch aria-pressed="${watching}">${ACT_G.watch}<span class="lbl">${watching ? 'Stop watching' : 'Watch'}</span></button>
    </div>
    <p class="meta watch-note">Watch sends this browser a notification when the wallet gets a new, larger or unlimited approval, or a new delegate, or when a contract it approved swaps its code, is upgraded or changes owner. We check about every 10 minutes. We keep the wallet address and this browser’s push address, nothing else; stopping deletes both. On another device, open <a href="/r/${esc(r.address.toLowerCase())}">this result’s link</a>.</p>
    <p class="meta">Read from Robinhood Chain on ${new Date(r.checkedAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}. Prices: ${esc((r.sources?.prices || []).join(', '))}. Spender names: Sourcify.</p>
    </div></div>`;
  out.hidden = false;
  compactInput(r.address);
  // phones scroll past the hero sphere, so the result carries its own small copy of it
  // phones: no mini sphere beside the grade; the hero above already drew this wallet
  $$('.fx .bar', out).forEach((cv) => growBar(cv, Number(cv.dataset.fill), { color: '#f4f4f1', density: 1 }));
  setFavicon(r);
}

// favicon follows the last result: an open rose seam when the key is public and someone else can move funds
function setFavicon(r) {
  const hot = r.headline?.movableUsd > 0, exposed = r.key?.exposed;
  $('#favicon').href = '/icons/fav-' + (hot ? 'rose' : exposed ? 'ink' : 'none') + '.svg?v=1';
}

// ── scan ──
let current = null, inflight = null, retryTimer = 0, deepTimer = 0;
// what the scan reads, in the order it reads it; each step dims to done as the next one starts
const STEPS = ['the key', 'balances in dollars', 'every open approval', 'who the spenders are'];
const stepLine = (i) => '<span class="st-lead">Reading</span> ' + STEPS.map((s, k) => '<span class="st"' + (k < i ? ' data-done' : k === i ? ' data-on' : '') + '>' + s + '</span>').join('<span class="st-sep" aria-hidden="true"> · </span>') + (i >= STEPS.length ? '<span class="st-wait">. Robinhood Chain is slow right now; still waiting.</span>' : '');
async function run(addr, { from = 'form', quiet = false, fresh = false } = {}) {
  if (from !== 'return') $('.hero')?.classList.remove('returning');
  addr = addr.trim();
  if (!isAddr(addr)) {
    status.dataset.state = 'error'; status.textContent = 'That isn’t an address. It starts with 0x and has 40 more letters and digits.';
    input.setAttribute('aria-invalid', 'true'); input.focus(); return;
  }
  input.removeAttribute('aria-invalid');
  inflight?.abort(); clearTimeout(retryTimer); clearTimeout(deepTimer);
  const ctl = (inflight = new AbortController());
  const prev = lastOf(addr);
  if (!quiet) { track('aha_action'); field.reset(); field.setLoading(true); go.setAttribute('aria-busy', 'true'); form.dataset.busy = '1'; }
  status.dataset.state = '';
  let i = 0; status.setAttribute('aria-busy', 'true'); status.innerHTML = stepLine(0);
  const ticker = setInterval(() => { i = Math.min(STEPS.length - 1, i + 1); status.innerHTML = stepLine(i); }, 480), slow = setTimeout(() => { clearInterval(ticker); status.innerHTML = stepLine(STEPS.length); }, 4500);
  try {
    const t0 = performance.now();
    const res = await fetch('/api/v1/scan/' + addr + (fresh ? '?fresh=1' : ''), { signal: AbortSignal.any([ctl.signal, AbortSignal.timeout(25000)]) });
    const r = await res.json().catch(() => ({ error: 'The server sent something unreadable. Try again.' }));
    if (ctl !== inflight) return;
    if (!res.ok || r.error || !r.address) throw Object.assign(new Error(r.error || 'Scan failed. Try again.'), { status: res.status });
    // a cached answer still shows one pass of the reading line (≈ 0.7 s), so the scan is seen as a scan, not a jump cut
    if (!quiet && !reduced) { const wait = 700 - (performance.now() - t0); if (wait > 0) await new Promise((ok) => setTimeout(ok, wait)); if (ctl !== inflight) return; }
    current = r;
    field.setLoading(false); field.show(r, { settled: from === 'revoke' });
    const keepView = quiet && out.dataset.view === 'break';
    const keepPlan = quiet && out.querySelector('[data-moveout][aria-expanded="true"]');
    remember(r); render(r, prev, { revoked: from === 'revoke' });
    if (keepView) out.querySelector('[data-lens="break"]')?.click();
    if (keepPlan) { const mb = out.querySelector('[data-moveout]'); if (mb) openMoveOut(mb); }
    status.dataset.state = 'done'; status.removeAttribute('aria-busy');
    answer(r);
    status.innerHTML = r.grade ? `<span class="fgr ${h0(r) > 0 ? 'hot' : ''}">${usd(h0(r))}</span> movable by others today${r.coverage?.deep && !['done', 'none'].includes(r.coverage.deep.status) ? ' · provisional grade' : ''}<span class="sep"> · </span><button type="button" class="link see" data-see>See the result</button>` : `${esc(verdict(r))} <button type="button" class="link" data-see>Details</button>`;
    // phones stay on the answer: grade, first fix and the sphere with its threads; "See the result" goes down
    if (!quiet) { track('result_shown'); history.replaceState(null, '', '/r/' + r.address.toLowerCase()); if (from !== 'return') { const see = status.querySelector('[data-see]'); if (see && out.getBoundingClientRect().top > innerHeight - 40) see.focus({ preventScroll: true }); else out.focus({ preventScroll: true }); } }
    if (r.pending?.length && !quiet) retryTimer = setTimeout(() => run(addr, { quiet: true }), 4000);
    if (r.coverage?.deep && !['done', 'none'].includes(r.coverage.deep.status)) pollDeep(addr);
  } catch (e) {
    if (e.name === 'AbortError' && ctl !== inflight) return; // superseded by a newer scan
    field.setLoading(false); status.removeAttribute('aria-busy');
    status.dataset.state = 'error';
    status.textContent = e.status === 429 ? 'Too many scans in a row. Wait five seconds and try again.' : e.name === 'TimeoutError' || e.name === 'AbortError' ? 'Robinhood Chain took longer than 25 seconds. The scan may still finish on our side; try again in a moment.' : e instanceof TypeError ? 'Couldn’t reach Qbitmap. Check your connection and try again.' : e.message;
  } finally { clearInterval(ticker); clearTimeout(slow); if (ctl === inflight) { go.removeAttribute('aria-busy'); delete form.dataset.busy; } }
}
function pollDeep(addr) {
  deepTimer = setTimeout(async () => {
    try {
      const d = await (await fetch('/api/v1/deep/' + addr)).json();
      const line = $('#deep-line');
      if (!line || line.dataset.addr.toLowerCase() !== addr.toLowerCase()) return;
      if (d.status === 'done') { line.innerHTML = `Full history walked (${d.events} approval events). <button type="button" class="link" data-rescan>Update the result</button>`; return; }
      line.textContent = `Older approvals: reading the wallet’s full history (${d.status === 'queued' ? `queued${d.position ? `, #${d.position}` : ''}` : Math.round((d.progress || 0) * 100) + '%'}). Anything found appears here.`;
      const lay = $('.cov [data-layer="deep"]'); if (lay) lay.textContent = d.status === 'queued' ? 'full history check queued' : `full history check ${Math.round((d.progress || 0) * 100)}% done`;
      pollDeep(addr);
    } catch { pollDeep(addr); }
  }, 6000);
}

// after a scan the field shows 0x2848…0d74 (the full address comes back on focus), so a phone never cuts it mid-character
function compactInput(a) { if (!isAddr(a)) return; input.dataset.full = a; input.value = document.activeElement === input ? a : short(a); }
input.addEventListener('blur', () => { if (input.dataset.full && input.value === input.dataset.full) input.value = short(input.dataset.full); });
const fieldValue = () => (input.dataset.full && input.value === short(input.dataset.full) ? input.dataset.full : input.value);
const selectIfScanned = () => { if (input.dataset.full && (input.value === short(input.dataset.full) || input.value === input.dataset.full)) { input.value = input.dataset.full; requestAnimationFrame(() => { if (document.activeElement === input) input.select(); }); } };
input.addEventListener('focus', selectIfScanned);
input.addEventListener('pointerup', () => { if (input.dataset.full && input.selectionStart === input.selectionEnd) selectIfScanned(); });
input.addEventListener('input', () => { delete input.dataset.full; });
const norm = (v) => String(v || '').trim().replace(/^0X/, '0x');
form.addEventListener('submit', (e) => { e.preventDefault(); run(norm(fieldValue())); });
input.addEventListener('input', () => { if (input.getAttribute('aria-invalid')) { input.removeAttribute('aria-invalid'); status.textContent = ''; } });
input.addEventListener('paste', (e) => {
  const clip = norm(e.clipboardData?.getData('text'));
  if (isAddr(clip)) { e.preventDefault(); delete input.dataset.full; input.value = clip; run(clip); return; }
  setTimeout(() => { const v = norm(input.value); if (isAddr(v)) run(v); }, 0);
});
$$('[data-example]').forEach((b) => b.addEventListener('click', () => { if (form.dataset.busy && fieldValue() === b.dataset.example) return; track('example_click'); input.value = b.dataset.example; run(b.dataset.example, { from: 'example' }); }));
$$('[data-focus-scan]').forEach((b) => b.addEventListener('click', () => { input.focus({ preventScroll: true }); scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' }); }));

// result interactions (delegated: the result is re-rendered)
status.addEventListener('click', (e) => { if (e.target.closest('[data-see]')) { out.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth' }); out.focus({ preventScroll: true }); } });
// Move-out plan: priced with transfers simulated from this wallet. Read-only; the owner sends every transfer.
let lastPlan = null;
const ethAmt = (n) => (n == null ? '—' : n === 0 ? '0' : n < 0.000001 ? 'under 0.000001' : Number(n).toLocaleString('en-US', { maximumFractionDigits: n < 0.01 ? 6 : 4 }));
const qty = (n) => Number(n).toLocaleString('en-US', { maximumFractionDigits: n < 1 ? 6 : 4 });
function planHTML(p) {
  const g = p.gas || {};
  const big = p.tokens.filter((t) => !(t.usd != null && t.feeUsd != null && t.feeUsd > t.usd));
  const dust = p.tokens.length - big.length;
  const row = (t) => `<li><span class="sym">${esc(t.symbol)}</span><span class="qty">${esc(qty(t.amount))}</span><span class="val">${t.usd == null ? '—' : `<b class="fgr">${usd(t.usd)}</b>`} <span class="note">gas ${t.feeUsd == null ? 'about typical' : usd(t.feeUsd)}</span></span>${t.notes.length ? `<span class="mo-n">${esc(t.notes.join(' '))}</span>` : ''}</li>`;
  const shown = big.slice(0, 8);
  const rest = big.slice(8);
  const s = Object.fromEntries(p.steps.map((x) => [x.id, x]));
  return `<p class="mo-sum">Moving everything: <b>${g.transfers}</b> transfer${g.transfers === 1 ? '' : 's'}${g.feeUsd == null ? '. Gas could not be priced right now (the chain did not answer in time); open the plan again in a minute.' : `, ${g.feeUsd < 0.01 ? 'less than <b>$0.01</b>' : `about <b>${usd(g.feeUsd)}</b>`} in gas${g.priceGwei != null ? ` at ${g.priceGwei.toFixed(3)} gwei` : ''}, simulated from this wallet just now.`}</p>
  <ol class="mo-steps">
    ${s.revoke ? `<li><b>${esc(s.revoke.title)}.</b> ${esc(s.revoke.text)} The Revoke button is in the Today view.</li>` : ''}
    <li><b>${esc(s.fresh.title)}.</b> ${esc(s.fresh.text)}</li>
    <li><b>${esc(s.test.title)}.</b> ${esc(s.test.text)}</li>
    ${big.length ? `<li><b>${esc(s.tokens.title)}.</b> ${esc(s.tokens.text)}<ul class="hold mo-list">${shown.map(row).join('')}</ul>${rest.length ? `<details class="words"><summary>${rest.length} smaller token${rest.length > 1 ? 's' : ''}, ${usd(rest.reduce((a, t) => a + (t.usd || 0), 0))} in all</summary><ul class="hold mo-list">${rest.map(row).join('')}</ul></details>` : ''}${dust ? `<p class="note">${dust} more cost${dust > 1 ? '' : 's'} more in gas than ${dust > 1 ? 'they are' : 'it is'} worth; left out.</p>` : ''}</li>` : ''}
    ${p.eth ? `<li><b>${esc(s.eth.title)}.</b> Keep about ${esc(ethAmt(p.eth.keepEth))} ETH here for the gas above (twice the estimate, in case gas rises), then send ${p.eth.sendEth ? `about ${esc(ethAmt(p.eth.sendEth))} ETH` : 'nothing: the ETH here is about what the transfers cost'}.</li>` : ''}
    <li><b>${esc(s.check.title)}.</b> ${esc(s.check.text)} <button type="button" class="link" data-mo-check>Scan the new address</button></li>
    ${s.vault ? `<li><b>${esc(s.vault.title)}.</b> ${esc(s.vault.text)}</li>` : ''}
  </ol>
  ${p.when ? `<h3 class="mo-h">${esc(p.when.title)}</h3><p class="mo-when">${esc(p.when.text)}</p><ul class="mo-warn mo-trig">${p.when.triggers.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
  ${p.warnings.length ? `<ul class="mo-warn">${p.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
  <p class="meta">${esc(p.note)} Gas: ${esc(p.sources.gas)}.</p>
  <p><button type="button" class="act" data-mo-copy>Copy the plan</button></p>`;
}
function planText(p) {
  if (!p) return '';
  const L = [`Move-out plan for ${p.address} (Qbitmap, ${new Date(p.checkedAt).toUTCString()})`, `About ${p.gas.feeUsd == null ? '—' : usd(p.gas.feeUsd)} in gas for ${p.gas.transfers} transfers.`, ''];
  p.steps.forEach((s, i) => {
    L.push(`${i + 1}. ${s.title}. ${s.text}`);
    if (s.id === 'tokens') p.tokens.forEach((t) => L.push(`   - ${t.symbol} ${qty(t.amount)}${t.usd != null ? ` (${usd(t.usd)})` : ''}`));
    if (s.id === 'eth' && p.eth) L.push(`   Keep about ${ethAmt(p.eth.keepEth)} ETH for gas, send ${ethAmt(p.eth.sendEth)} ETH.`);
  });
  if (p.when) L.push('', `${p.when.title}: ${p.when.text}`, ...p.when.triggers.map((t) => `   - ${t}`));
  if (p.warnings.length) L.push('', ...p.warnings.map((w) => `! ${w}`));
  L.push('', p.note, `${location.origin}/r/${p.address.toLowerCase()}`);
  return L.join('\n');
}
async function openMoveOut(btn) {
  const box = $('#moveout', out);
  if (!box) return;
  if (btn.getAttribute('aria-expanded') === 'true') { box.hidden = true; btn.setAttribute('aria-expanded', 'false'); btn.textContent = 'Plan the move'; return; }
  btn.setAttribute('aria-expanded', 'true'); btn.textContent = 'Hide the plan'; box.hidden = false;
  if (lastPlan && lastPlan.gas.feeUsd != null && lastPlan.address.toLowerCase() === btn.dataset.moveout.toLowerCase()) { box.innerHTML = planHTML(lastPlan); return; }
  box.setAttribute('aria-busy', 'true');
  box.innerHTML = '<p class="mo-sum">Simulating one transfer per token from this wallet…</p>';
  track('moveout_open');
  try {
    const res = await fetch(`/api/v1/moveout/${encodeURIComponent(btn.dataset.moveout)}`, { headers: { accept: 'application/json' } });
    const p = await res.json().catch(() => null);
    if (!res.ok || !p || !p.steps) throw new Error(p?.error || 'The plan did not load.');
    lastPlan = p; box.innerHTML = planHTML(p);
  } catch (err) {
    box.innerHTML = `<p class="mo-sum">${esc(err.message === 'Failed to fetch' ? 'Could not reach Qbitmap. Check your connection and try again.' : err.message)}</p>`;
    btn.setAttribute('aria-expanded', 'false'); btn.textContent = 'Plan the move';
  } finally { box.removeAttribute('aria-busy'); }
}

out.addEventListener('click', async (e) => {
  const lensB = e.target.closest('[data-lens]');
  if (lensB) { $$('[data-lens]', out).forEach((x) => x.setAttribute('aria-pressed', String(x === lensB))); field.setBreak(lensB.dataset.lens === 'break'); out.dataset.view = lensB.dataset.lens; const v = $('#verdict'); if (v && current) v.textContent = lensB.dataset.lens === 'break' ? `Whoever breaks ECDSA could move all ${usd(current.totalUsd)} of this wallet.` : verdict(current); if (lensB.dataset.lens === 'break') track('lens_break'); return; }
  const copy = e.target.closest('[data-copy]');
  if (copy) { await navigator.clipboard?.writeText(copy.dataset.copy).catch(() => {}); copy.dataset.done = '1'; copy.setAttribute('aria-label', 'Copied'); setTimeout(() => { delete copy.dataset.done; copy.setAttribute('aria-label', 'Copy address'); }, 1400); return; }
  const mo = e.target.closest('[data-moveout]');
  if (mo) return openMoveOut(mo);
  if (e.target.closest('[data-mo-copy]')) { const b = e.target.closest('[data-mo-copy]'); await navigator.clipboard?.writeText(planText(lastPlan)).catch(() => {}); b.textContent = 'Copied'; setTimeout(() => { b.textContent = 'Copy the plan'; }, 1400); track('moveout_copy'); return; }
  if (e.target.closest('[data-mo-check]')) { input.value = ''; input.focus({ preventScroll: true }); scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' }); return; }
  if (e.target.closest('[data-rescan]')) return run(current.address, { quiet: false });
  if (e.target.closest('[data-card]')) { track('share_click'); return; }
  const share = e.target.closest('[data-share]');
  if (share && current) {
    track('share_click');
    const url = location.origin + '/r/' + current.address.toLowerCase();
    const text = current.grade ? `My Robinhood Chain wallet scored ${current.grade}. ${current.headline.movableUsd > 0 ? usd(current.headline.movableUsd) + ' of it can be moved by someone else today.' : 'No one else can move it today.'}` : 'See who can move the money in a Robinhood Chain wallet.';
    if (navigator.share && matchMedia('(pointer: coarse)').matches) { navigator.share({ title: 'Qbitmap', text, url }).catch(() => {}); return; }
    await navigator.clipboard?.writeText(url).catch(() => {});
    share.innerHTML = ACT_G.share + 'Link copied'; share.dataset.done = '1';
    setTimeout(() => { share.innerHTML = ACT_G.share + 'Share'; delete share.dataset.done; }, 1600);
    return;
  }
  const w = e.target.closest('[data-watch]');
  if (w && current) {
    const a = current.address.toLowerCase(), on = !mem.watch.includes(a);
    mem.watch = on ? [a, ...mem.watch].slice(0, 5) : mem.watch.filter((x) => x !== a); save(mem);
    w.setAttribute('aria-pressed', String(on)); const wl = w.querySelector('.lbl'); if (wl) wl.textContent = on ? 'Stop watching' : 'Watch'; else w.textContent = on ? 'Stop watching' : 'Watch';
    // say what watching will do, right where the click happened
    const note = w.closest('#result')?.querySelector('.watch-note'); if (note) { note.dataset.flash = on ? '1' : ''; const lead = note.querySelector('.watch-lead') || note.insertAdjacentElement('afterbegin', Object.assign(document.createElement('b'), { className: 'watch-lead' })); lead.textContent = on ? `Saved ${short(a)} in this browser. Your next visit opens with what changed. ` : 'Stopped watching. '; }
    if (on) track('alert_subscribe');
    w.setAttribute('aria-busy', 'true');
    pushWatch(a, on).then((how) => {
      w.removeAttribute('aria-busy');
      const lead = note?.querySelector('.watch-lead'); if (!lead) return;
      lead.textContent = !on ? 'Stopped watching. ' : how === 'on' ? `Watching ${short(a)}. A “Watching” notification should arrive now; the next one comes when something changes. `
        : how === 'denied' ? `Saved ${short(a)} in this browser. Notifications are blocked here, so changes show when you come back. `
        : how === 'unsupported' ? `Saved ${short(a)} in this browser. This browser can’t take notifications (on iPhone, add the page to your Home Screen first). `
        : `Saved ${short(a)} in this browser. Notifications could not be switched on just now${how.startsWith('error:') ? ': ' + how.slice(6) : ''}. `;
    });
  }
  const rv = e.target.closest('[data-revoke]');
  if (rv) startRevoke(rv);
  const ra = e.target.closest('[data-revoke-all]');
  if (ra && current && !ra.dataset.state) revokeAll(ra);
});
// a confirmed revoke is seen where it happened: the thread lets go of the sphere, the row is struck through
function cutRows(spenders, owner) {
  if (current?.address?.toLowerCase() !== String(owner).toLowerCase()) return;
  field.cut(spenders);
  const set = new Set(spenders.map((x) => String(x).toLowerCase()));
  $$('.auth [data-revoke]', out).forEach((b) => { if (set.has(String(b.dataset.spender).toLowerCase())) b.closest('li')?.setAttribute('data-cut', ''); });
}
async function revokeAll(btn) {
  const owner = current.address, list = (current.fixes || []).filter((x) => ['REVOKE', 'TRIM'].includes(x.id) && x.target?.token?.address).map((x) => x.target);
  const msg = btn.parentElement.querySelector('.rv-msg');
  msg.hidden = false; btn.dataset.state = 'busy'; btn.setAttribute('aria-busy', 'true'); track('revoke_click');
  const { revoke } = await import('/js/revoke.js?v=5');
  let done = 0, last = '';
  try {
    for (const t of list) {
      await revoke({ owner, token: t.token.address, spender: t.spender, kind: t.kind }, (state, text, html) => { if (state === 'done') last = html || ''; msg.dataset.state = state === 'done' ? 'wait' : state; msg.innerHTML = `${done + 1} of ${list.length}, ${esc(t.token.symbol)} to ${esc(short(t.spender))}: ` + (html || esc(text)); });
      done++; track('revoke_done');
    }
    cutRows(list.map((t) => t.spender), owner);
    msg.dataset.state = 'done'; msg.innerHTML = `All ${list.length} confirmed. Last one: ${last || 'Re-reading the wallet…'}`;
    setTimeout(() => { if (current?.address?.toLowerCase() === owner.toLowerCase()) run(owner, { from: 'revoke', quiet: true, fresh: true }); }, 1200);
  } catch (err) {
    track('revoke_fail'); msg.dataset.state = 'error';
    msg.innerHTML = (done ? `${done} of ${list.length} confirmed. Stopped at the next one: ` : '') + (err.html || esc(err.message));
    if (done) setTimeout(() => { if (current?.address?.toLowerCase() === owner.toLowerCase()) run(owner, { from: 'revoke', quiet: true, fresh: true }); }, 2500);
  } finally { delete btn.dataset.state; btn.removeAttribute('aria-busy'); }
}
back.addEventListener('click', (e) => { const rv = e.target.closest('[data-revoke]'); if (rv) startRevoke(rv); });
function startRevoke(rv) {
  const owner = rv.dataset.owner || current?.address;
  if (!owner || rv.dataset.state) return;
  {
    const msg = rv.closest('.fix-do')?.querySelector(':scope > .rv-msg') || (rv.nextElementSibling?.classList.contains('rv-msg') ? rv.nextElementSibling : null) || rv.insertAdjacentElement('afterend', Object.assign(document.createElement('p'), { className: 'rv-msg', role: 'status' }));
    msg.hidden = false; msg.dataset.state = '';
    track('revoke_click');
    const label = rv.textContent;
    rv.setAttribute('aria-busy', 'true');
    import('/js/revoke.js?v=5').then(({ revoke }) => revoke({ owner, token: rv.dataset.token, spender: rv.dataset.spender, kind: rv.dataset.kind }, (state, text, html) => { rv.dataset.state = state; msg.dataset.state = state; if (html) msg.innerHTML = html; else msg.textContent = text; }))
      .then(() => { track('revoke_done'); rv.textContent = 'Sent · checking'; cutRows([rv.dataset.spender], owner); const was = current?.address; setTimeout(() => current?.address !== was ? null : run(owner, { from: 'revoke', quiet: current?.address?.toLowerCase() === owner.toLowerCase(), fresh: true }), 1200); })
      .catch((err) => { track('revoke_fail'); delete rv.dataset.state; rv.textContent = label; msg.dataset.state = 'error'; msg.innerHTML = err.html || esc(err.message); })
      .finally(() => rv.removeAttribute('aria-busy'));
  }
}

// Notifications for a watched wallet: this browser's push address goes to our server with the wallet address, nothing else.
const b64uBytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
async function pushWatch(a, on) {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported';
  try {
    if (!on) {
      const sub = await (await navigator.serviceWorker.getRegistration('/'))?.pushManager.getSubscription();
      if (!sub) return 'off';
      const j = await (await fetch('/api/v1/watch', { method: 'POST', body: JSON.stringify({ endpoint: sub.endpoint, address: a, on: false }) })).json();
      if (!j.watching?.length) await sub.unsubscribe();
      return 'off';
    }
    const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
    if (perm !== 'granted') { track('push_denied'); return 'denied'; }
    const reg = await navigator.serviceWorker.register('/sw.js?v=1', { scope: '/' });
    await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) { const { key } = await (await fetch('/api/v1/push/key')).json(); sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uBytes(key) }); }
    const res = await fetch('/api/v1/watch', { method: 'POST', body: JSON.stringify({ endpoint: sub.endpoint, address: a }) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) return 'error:' + (j.error || res.status);
    track('push_on'); return 'on';
  } catch (err) { return 'error:' + String(err?.message || err).slice(0, 80); }
}

// ── second visit: what changed since last time, for the wallet you watch (or last checked) ──
function welcomeBack() {
  const target = mem.watch[0] || mem.history[0]?.a;
  if (!prevVisit || !target || new URLSearchParams(location.search).get('a') || location.pathname.startsWith('/r/')) return;
  const prev = lastOf(target);
  back.innerHTML = `<h2 id="back-h" class="back-h">Welcome back.</h2><p>Checking <bdi>${esc(short(target))}</bdi> again${prev?.grade ? `, last graded ${esc(prev.grade)}` : ''}…</p>`;
  back.hidden = false;
  // a returning visitor's first screen is what changed, not the same question again; the hero follows
  const hero = $('.hero'); if (hero && back.previousElementSibling === hero) { hero.before(back); hero.classList.add('returning'); }
  fetch('/api/v1/scan/' + target).then((r) => (r.ok ? r.json() : Promise.reject(r))).then((r) => {
    const fix = r.fixes?.[0];
    // the greeting follows the direction: a grade that got worse is not a welcome
    const order = 'ABCDF', was = prev?.grade, is = r.grade;
    const since = prev ? new Date(prev.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '';
    const tone = was && is && was !== is ? (order.indexOf(is) > order.indexOf(was) ? `Worse since ${since}.` : `Better since ${since}.`) : 'Welcome back.';
    const fresh = prev ? r.authorities.filter((x) => !prev.auth.includes(x.spender.toLowerCase() + ':' + x.token.address.toLowerCase())) : [];
    const freshList = fresh.length ? `<ul class="back-new">${fresh.slice(0, 3).map((x) => `<li><span class="plus">New</span><span>${x.unlimited ? 'Unlimited' : ''} ${esc(x.token.symbol)} approval to <bdi>${esc(x.spenderName || short(x.spender))}</bdi>${x.atRiskUsd > 0 ? `, <b class="fgr">${usd(x.atRiskUsd)}</b>&nbsp;in&nbsp;reach` : ''}</span><button type="button" class="link rv-row" data-revoke data-owner="${esc(target)}" data-token="${esc(x.token.address)}" data-spender="${esc(x.spender)}" data-kind="${esc(x.kind)}">Revoke<span class="sr"> ${esc(x.token.symbol)} approval to ${esc(short(x.spender))}</span></button></li>`).join('')}</ul>` : '';
    remember(r); // first, so the trail below ends with this check
    back.innerHTML = `<div class="back-copy"><h2 id="back-h" class="back-h">${was && was !== is ? `${esc(was)} → ${esc(is ?? '–')}.` : `Still ${esc(is ?? 'ungraded')}.`} <span${tone.startsWith('Worse') ? ' class="worse"' : ''}>${tone}</span></h2>
      <p class="back-diff">${esc(diffLine(prev, r) || `Grade ${r.grade ?? '–'} for ${short(target)}.`)}${prev && was && is && was !== is && Math.abs((prev.movableUsd || 0) - (r.headline?.movableUsd || 0)) < 1 ? ' The dollars barely moved: it is the same tokens, counted once. The grade changed because of who now holds an approval.' : ''}</p>${freshList}
      ${fix && !fresh.some((x) => fix.target?.spender && x.spender.toLowerCase() === fix.target.spender.toLowerCase()) ? `<p class="back-fix" ${fix.urgency === 'now' ? 'data-now' : ''}><span class="fix-h">Fix first:</span> ${esc(fix.text)} <span class="back-why">${esc(fix.why)}</span></p>` : ''}
      ${trailRow(target)}
      <p class="back-actions"><button type="button" class="go" data-open="${esc(target)}">Open the full result</button><button type="button" class="link" data-remind="${esc(target)}"${mem.watch.includes(target.toLowerCase()) ? ' hidden' : ''}>Remind me in 7 days</button>${mem.watch.includes(target.toLowerCase()) ? '<span class="back-watch">Watching: changes arrive as notifications.</span>' : ''}<span class="meta"><bdi>${esc(short(target))}</bdi> · re-read just now</span></p></div>
      <canvas class="back-field" id="back-field" aria-hidden="true"></canvas>`;
    const bf = createField($('#back-field'), { reduced, labels: false, interactive: false, layout: 'center' }); bf.show(r);
    recheckContracts();
  }).catch(() => { back.innerHTML = `<h2 id="back-h" class="back-h">Welcome back.</h2><p>We couldn’t re-check <bdi>${esc(short(target))}</bdi> just now. <button type="button" class="link" data-open="${esc(target)}">Try again</button></p>`; });
}
// the wallet's grade over your checks, oldest first: real points from this browser only
function trailRow(a, min = 3) {
  const tr = mem.trail?.[a.toLowerCase()] || [];
  if (tr.length < min) return ''; // on the welcome card two points are already the headline; in a result, two points are the story
  const d = (t) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  return `<ol class="trail" aria-label="Grade at each of your checks">${tr.map((p, i) => `<li${i && 'ABCDF'.indexOf(p.g) > 'ABCDF'.indexOf(tr[i - 1].g) ? ' data-worse' : ''}><b>${esc(p.g ?? '–')}</b><span>${d(p.at)}</span><span class="trail-m">${usd(p.m)} movable</span></li>`).join('')}</ol>`;
}
// contracts you checked before: re-read them and say so if one changed its code or its verdict since
async function recheckContracts() {
  const old = mem.checks.filter((c) => Date.now() - c.at > 10 * 60e3).slice(0, 3);
  if (!old.length) return;
  const rs = await Promise.all(old.map((c) => fetch('/api/v1/spender/' + c.a).then((x) => (x.ok ? x.json() : null)).catch(() => null)));
  const lines = rs.map((r, i) => {
    if (!r) return null;
    const c = old[i], codeMoved = (c.impl || null) !== (r.control?.implementation || null), lvl = c.level !== r.level;
    return `<li data-changed="${codeMoved || lvl ? 1 : 0}">${TONE_G[r.level === 'hold' ? 'good' : r.level === 'stop' ? 'bad' : r.level === 'unknown' ? 'unknown' : 'mid']}<span><bdi>${esc(r.name || short(r.address))}</bdi>: ${codeMoved ? 'its code was replaced since you checked it' : lvl ? `${esc(LEVEL_WORD[c.level])} → ${esc(LEVEL_WORD[r.level])}` : `still ${esc(LEVEL_WORD[r.level])}, code unchanged`}.</span> <button type="button" class="link" data-recheck="${esc(r.address)}">Open</button></li>`;
  }).filter(Boolean);
  if (!lines.length) return;
  const box = $('.back-copy', back); if (!box) return;
  box.insertAdjacentHTML('beforeend', `<div class="back-checks"><p class="back-sub">Contracts you checked</p><ul>${lines.join('')}</ul></div>`);
  rs.forEach((r, i) => { if (r) { const c = mem.checks.find((x) => x.a === r.address); if (c) Object.assign(c, { level: r.level, impl: r.control?.implementation || null, at: Date.now() }); } }); save(mem);
}
back.addEventListener('click', (e) => { const rb = e.target.closest('[data-recheck]'); if (rb) { checkInput.value = rb.dataset.recheck; runCheck(rb.dataset.recheck, { from: 'row' }); } });
back.addEventListener('click', (e) => { const b = e.target.closest('[data-open]'); if (b) { input.value = b.dataset.open; run(b.dataset.open, { from: 'return' }); } });

// ── protocol board + quantum claims ──
const CLS_TONE = { 'upgrade-single': 'hot', unread: 'off', 'upgrade-unknown': '', 'upgrade-multisig': '', 'owner-single': '', 'upgrade-timelock': '', 'owner-other': 'calm', immutable: 'calm' };
const CLS_DENSITY = { 'upgrade-single': 1, unread: 0.1, 'upgrade-unknown': 0.75, 'upgrade-multisig': 0.72, 'owner-single': 0.5, 'upgrade-timelock': 0.36, 'owner-other': 0.2, immutable: 0.08 };
const fmtM = (n) => '$' + (n >= 1e9 ? (n / 1e9).toFixed(2) + 'B' : (n / 1e6).toFixed(1) + 'M');
// each label starts exactly where its segment starts (both rows measured from the drawn strip, not estimated)
function placeTvlLabels(body) {
  const cvs = $$('.tvl-strip canvas', body), strip = $('.tvl-strip', body); if (!strip) return;
  const x0 = strip.getBoundingClientRect().left;
  $$('.tvl-labels span', body).forEach((sp) => { const cv = cvs[Number(sp.dataset.i)]; if (!cv) return; const r = cv.getBoundingClientRect(); sp.style.left = (r.left - x0) + 'px'; sp.style.width = r.width + 'px'; });
}
addEventListener('resize', () => { const b = $('#board-body'); if (b) setTimeout(() => placeTvlLabels(b), 950); }, { passive: true });
async function loadBoard() {
  const body = $('#board-body'), claims = $('#claims-body');
  try {
    const b = await (await fetch('/api/v1/board')).json();
    if (b.error) throw new Error(b.error);
    const counted = b.protocols.filter((p) => !p.overlaps), total = counted.reduce((s, p) => s + p.tvlUsd, 0);
    body.innerHTML = `
      <div class="tvl-strip" role="img" aria-label="Share of covered TVL by control class">${counted.map((p) => `<canvas data-w="${p.tvlUsd / total}" data-d="${CLS_DENSITY[p.control.cls]}" data-unk="${p.control.cls === 'upgrade-unknown' || p.control.cls === 'unread' ? 1 : 0}" data-hot="${p.control.cls === 'upgrade-single' ? 1 : 0}" title="${esc(p.name)}: ${esc(p.control.text)}"></canvas>`).join('')}</div>
      <div class="tvl-labels" aria-hidden="true">${counted.map((p, i) => `<span data-i="${i}">${p.tvlUsd / total >= (innerWidth < 760 ? 0.3 : 0.08) ? `${esc(p.name.replace(/\s*\(.*\)$/, ''))}<b>${fmtM(p.tvlUsd)}</b>` : p.tvlUsd / total >= 0.04 ? `<i>${i + 1}</i>` : ''}</span>`).join('')}</div>
      <ol class="strip-order">${counted.map((p) => `<li>${esc(p.name.replace(/\s*\(.*\)$/, ''))} <b>${fmtM(p.tvlUsd)}</b></li>`).join('')}</ol>
      <p class="strip-key">Width is TVL; density is how easily the code or its owner role can change hands; ${counted.some((p) => p.control.cls === 'upgrade-single') ? 'rose is code one key can replace; ' : ''}a sparse hatch is a right we could not trace. What an owner can do depends on each contract. ${fmtM(total)} of the chain’s ${fmtM(b.tvl.chainTvlUsd)} TVL covered (DefiLlama, ${esc(b.tvl.at.slice(0, 10))}).</p>
      <ul class="plist">${b.protocols.map((p) => `<li data-tone="${CLS_TONE[p.control.cls] ?? ''}"${p.overlaps ? ' data-inside' : ''}>
        <div class="pn"><b>${esc(p.name)}</b><span>${esc(p.category)}</span></div>
        <div class="pt">${fmtM(p.tvlUsd)}${p.overlaps ? `<span class="note">inside ${esc(p.overlaps)}</span>` : ''}</div>
        <div class="pc"><p class="cls">${TONE_G[{ hot: 'bad', calm: 'good' }[CLS_TONE[p.control.cls]] || (p.control.cls === 'upgrade-unknown' || p.control.cls === 'unread' ? 'unknown' : 'mid')]}${esc(p.control.text)}</p><p class="det">${esc((p.contracts.map((c) => c.control.detail).filter(Boolean)[0] || '').replace(' What an owner can do depends on the contract.', ''))}</p>
          <details><summary>${p.contracts.length} contract${p.contracts.length > 1 ? 's' : ''} read<span class="sr"> for ${esc(p.name)}</span></summary><ul>${p.contracts.map((c) => `<li><a href="${esc(c.evidence)}" target="_blank" rel="noopener">${esc(c.name || short(c.address))}</a> · ${esc(c.role)} · ${c.verified ? 'verified source' : c.verified === false ? 'source not verified' : 'source unknown'} · ${esc(c.control.text.toLowerCase())}${c.signatures?.length ? ` · ${esc(c.signatures.map((s) => s.text).join('; '))}` : ''} · <a href="${esc(c.source)}" target="_blank" rel="noopener">address source</a></li>`).join('')}</ul></details>
          ${p.incident ? `<p class="det">Incident ${esc(p.incident.date)}: ${esc(p.incident.text)}</p>` : ''}</div>
      </li>`).join('')}</ul>
      <p class="meta">Read ${new Date(b.builtAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })} (${ago(b.builtAt)}), rebuilt every 6 hours. ${esc(b.method)}</p>`;
    requestAnimationFrame(() => $$('.tvl-strip canvas', body).forEach((cv) => { cv.style.flexGrow = cv.dataset.w; }));
    requestAnimationFrame(() => requestAnimationFrame(() => { $$('.tvl-strip canvas', body).forEach((cv) => drawBar(cv, 1, { color: cv.dataset.hot === '1' ? '#ff5c8a' : '#f4f4f1', rows: 42, cell: 1, density: Number(cv.dataset.d), hatch: cv.dataset.unk === '1' })); placeTvlLabels(body); setTimeout(() => { $$('.tvl-strip canvas', body).forEach((cv) => drawBar(cv, 1, { color: cv.dataset.hot === '1' ? '#ff5c8a' : '#f4f4f1', rows: 42, cell: 1, density: Number(cv.dataset.d), hatch: cv.dataset.unk === '1' })); placeTvlLabels(body); }, 950); }));
    const ORDER = { shipped: 0, partial: 1, 'claim only': 2, 'not a PQ claim': 3 };
    claims.innerHTML = `<ul class="qlist">${[...b.pq].sort((x, y) => ORDER[x.class] - ORDER[y.class]).map((p) => `<li data-class="${esc(p.class)}">
      <div class="qn"><b>${esc(p.name)}</b><span class="qc">${TONE_G[p.class === 'shipped' || p.class === 'not a PQ claim' ? 'good' : p.class === 'partial' ? 'mid' : 'bad']}${esc(p.class)}</span></div>
      <div class="qd"><p><span class="q-claim">Claims:</span> ${esc(p.claim)}${p.algorithms.length && !p.algorithms.some((x) => p.claim.includes(x)) ? ` (${esc(p.algorithms.join(', '))})` : ''}.</p><p><span class="q-claim">On-chain:</span> ${esc(p.why)} ${p.notes ? esc(p.notes) : ''}</p>
      <p class="links">${[...p.contracts.map((c) => `<a href="${esc(c.evidence)}" target="_blank" rel="noopener">${esc(c.name || c.role)}</a>`), p.repo ? `<a href="${esc(p.repo)}" target="_blank" rel="noopener">source</a>` : '', p.site ? `<a href="${esc(p.site)}" target="_blank" rel="noopener">site</a>` : ''].filter(Boolean).join(', ')}</p></div>
    </li>`).join('')}</ul><p class="meta">Classes: shipped = a post-quantum verifier deployed on Robinhood Chain with verified source; partial = public code, but nothing post-quantum live on mainnet; claim only = no code found; not a PQ claim = a tool that never claimed post-quantum security, listed so you can see it was checked. Checked ${new Date(b.builtAt).toLocaleDateString('en-US', { dateStyle: 'medium' })}. A project missing? Tell us.</p>`;
  } catch {
    body.innerHTML = '<p class="loading-line">The protocol board is being rebuilt from the chain. Check back in a minute.</p>';
    claims.innerHTML = '<p class="loading-line">Not available right now.</p>';
  }
}
const boardObs = new IntersectionObserver(([e]) => { if (e.isIntersecting) { boardObs.disconnect(); loadBoard(); track('board_open'); } }, { rootMargin: '400px' });
boardObs.observe($('#board'));

// ── scroll story: the sphere is pinned and steps through key → approvals → ECDSA breaks ──
const storyCanvas = $('#story-field');
let storyField = null;
const storyObs = new IntersectionObserver((es) => {
  for (const e of es) if (e.isIntersecting) {
    storyField ||= createField(storyCanvas, { reduced, labels: false, interactive: false, layout: 'center' });
    const steps = $$('.step'), at = steps.indexOf(e.target);
    steps.forEach((s, i) => { s.classList.toggle('on', i === at); s.classList.toggle('past', i < at); });
    storyField.story(e.target.dataset.step);
  }
}, { rootMargin: '-45% 0px -45% 0px' });
$$('.step').forEach((s) => storyObs.observe(s));
// the stage is never empty: an idle, sealed sphere as soon as the section comes near
const stageObs = new IntersectionObserver(([e]) => { if (e.isIntersecting) { stageObs.disconnect(); storyField ||= createField(storyCanvas, { reduced, labels: false, interactive: false, layout: 'center' }); if (!$('.step.on')) storyField.story('idle'); } }, { rootMargin: '200px' });
stageObs.observe($('#story'));

// "why now" record enters once, as one wave
const nowList = $('.now-list');
const vxCanvas = document.getElementById('now-vortex');
if (vxCanvas) { const vxObs = new IntersectionObserver(([e]) => { if (e.isIntersecting) { vxObs.disconnect(); import('/js/vortex.js?v=5').then(({ createVortex }) => { try { createVortex(vxCanvas, { reduced }); vxCanvas.parentElement.classList.add('on'); } catch {} }).catch(() => {}); } }, { rootMargin: '600px' }); vxObs.observe(vxCanvas); }
const nowObs = new IntersectionObserver(([e]) => { if (e.isIntersecting) { nowObs.disconnect(); nowList.classList.add('in'); } }, { threshold: 0.15 });
nowObs.observe(nowList);

// factor bars on the "how" section draw when they enter
const barObs = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) { barObs.unobserve(e.target); growBar(e.target, Number(e.target.dataset.fill) / 0.3); } }, { threshold: 0.6 });
$$('.how .bar').forEach((b) => barObs.observe(b));
addEventListener('resize', () => { $$('.how .bar').forEach((b) => drawBar(b, Number(b.dataset.fill) / 0.3)); $$('.fx .bar', out).forEach((cv) => drawBar(cv, Number(cv.dataset.fill), { color: '#f4f4f1', density: 1 })); }, { passive: true });

// real usage count, shown only when there is one
fetch('/api/v1/stats').then((r) => r.json()).then((s) => { if (s.scansToday > 0) $('#count-line').textContent = `${s.scansToday.toLocaleString('en-US')} scan${s.scansToday > 1 ? 's' : ''} today`; }).catch(() => {});

// a small thing: ↑↑↓↓←→←→BA draws every key on the page as if ECDSA had already broken
const KONAMI = ['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'b', 'a'];
let kpos = 0;
addEventListener('keydown', (e) => { kpos = e.key === KONAMI[kpos] ? kpos + 1 : e.key === KONAMI[0] ? 1 : 0; if (kpos === KONAMI.length) { kpos = 0; document.documentElement.classList.toggle('broken'); field.setBreak(document.documentElement.classList.contains('broken')); } });

// ── check before you approve: one contract, one verdict, its reasons ──
const checkForm = $('#check-form'), checkInput = $('#check-addr'), checkStatus = $('#check-status'), checkOut = $('#check-out'), checkGo = $('#check-go');
// a contract check has its own three marks, apart from the wallet's dither marks: plus = in its favour, dash = worth knowing, cross = a red flag
const ckMark = (rows, k) => px(rows).replace('class="g"', `class="g ck" data-ck="${k}"`);
const TONE_G = {
  good: ckMark(['........', '...##...', '...##...', '.######.', '.######.', '...##...', '...##...', '........'], 'good'),
  mid: ckMark(['........', '........', '........', '########', '########', '........', '........', '........'], 'mid'),
  unknown: ckMark(['..####..', '.##..##.', '.....##.', '....##..', '...##...', '........', '...##...', '........'], 'unknown'),
  bad: ckMark(['##....##', '.##..##.', '..####..', '...##...', '..####..', '.##..##.', '##....##', '........'], 'bad'),
};
for (const d of document.querySelectorAll('.ck-scale [data-level]')) { const s = d.querySelector('svg'); if (s) s.outerHTML = TONE_G[d.dataset.level === 'hold' ? 'good' : d.dataset.level === 'stop' ? 'bad' : d.dataset.level === 'unknown' ? 'unknown' : 'mid']; }
const LEVEL_WORD = { hold: 'Holds up', careful: 'Careful', stop: 'Stop', unknown: 'Unknown' };
mem.checks ||= [];
let checkCtl = null;
async function runCheck(addr, { from = 'form' } = {}) {
  addr = addr.trim();
  if (!isAddr(addr)) { checkStatus.dataset.state = 'error'; checkStatus.textContent = 'That isn’t an address. It starts with 0x and has 40 more letters and digits.'; checkInput.setAttribute('aria-invalid', 'true'); checkInput.focus(); return; }
  checkInput.removeAttribute('aria-invalid');
  checkCtl?.abort(); const ctl = (checkCtl = new AbortController());
  track('check_spender');
  checkGo.setAttribute('aria-busy', 'true'); checkForm.dataset.busy = '1';
  checkStatus.dataset.state = ''; checkStatus.textContent = 'Reading its code, its admin keys and who already approved it…';
  checkOut.dataset.loading = '1';
  try {
    const res = await fetch('/api/v1/spender/' + addr, { signal: AbortSignal.any([ctl.signal, AbortSignal.timeout(20000)]) });
    const r = await res.json().catch(() => ({ error: 'The server sent something unreadable. Try again.' }));
    if (!res.ok) throw Object.assign(new Error(r.error || 'Check failed. Try again.'), { status: res.status });
    const before = mem.checks.find((c) => c.a === r.address);
    const changed = before && (before.level !== r.level || (before.impl || null) !== (r.control?.implementation || null));
    mem.checks = [{ a: r.address, level: r.level, impl: r.control?.implementation || null, name: r.name, at: Date.now() }, ...mem.checks.filter((c) => c.a !== r.address)].slice(0, 12); save(mem);
    const name = r.name || (r.type === 'eoa' ? 'Personal wallet' : r.type === '7702' ? 'Wallet running 7702 code' : r.verified === false ? 'Unverified contract' : 'Contract');
    checkOut.innerHTML = `
      <p class="ck-level" data-level="${esc(r.level)}">${TONE_G[r.level === 'hold' ? 'good' : r.level === 'stop' ? 'bad' : r.level === 'unknown' ? 'unknown' : 'mid']}<span>${esc(LEVEL_WORD[r.level] || '')}</span></p>
      <h3 class="ck-title">${esc(r.title)}</h3>
      <p class="ck-who"><b>${esc(name)}</b> <bdi>${esc(short(r.address))}</bdi> <a class="ev" href="${esc(r.evidence)}" target="_blank" rel="noopener">Explorer&nbsp;↗</a></p>
      ${changed ? `<p class="ck-changed">Changed since you checked it on ${new Date(before.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}: ${before.level !== r.level ? `${esc(LEVEL_WORD[before.level])} → ${esc(LEVEL_WORD[r.level])}` : 'its code was replaced'}.</p>` : ''}
      <ul class="ck-reasons">${(r.reasons || []).map((x) => `<li data-tone="${esc(x.tone)}">${TONE_G[x.tone] || TONE_G.mid}<span>${esc(x.text)}</span></li>`).join('')}</ul>
      <p class="ck-advice"><span class="fix-h">${r.level === 'stop' ? 'Instead:' : 'If you approve:'}</span> ${esc(r.advice)}</p>
      <p class="meta">Read ${new Date(r.checkedAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}${r.cached || r.ms < 50 ? ' (from our 10-minute cache)' : ` in ${(r.ms / 1000).toFixed(1)} s`}. Code and admin keys: Robinhood Chain RPC. Source: Sourcify. Usage: our own index of every approval since ${esc((r.usage?.since || '').slice(0, 10) || 'it started')}. A good answer is not a guarantee: it means nothing here looks wrong.</p>`;
    checkOut.hidden = false; delete checkOut.dataset.loading;
    checkStatus.dataset.state = 'done'; checkStatus.textContent = '';
    if (from !== 'auto') checkOut.focus({ preventScroll: true });
    if (from === 'row') checkOut.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'center' });
  } catch (e) {
    if (e.name === 'AbortError' && ctl !== checkCtl) return;
    delete checkOut.dataset.loading;
    checkStatus.dataset.state = 'error';
    checkStatus.textContent = e.status === 429 ? 'Too many checks in a row. Wait five seconds and try again.' : e.name === 'TimeoutError' ? 'Robinhood Chain took too long. Try again.' : e instanceof TypeError ? 'Couldn’t reach Qbitmap. Check your connection and try again.' : e.message;
  } finally { if (ctl === checkCtl) { checkGo.removeAttribute('aria-busy'); delete checkForm.dataset.busy; } }
}
checkForm.addEventListener('submit', (e) => { e.preventDefault(); runCheck(checkInput.value); });
checkInput.addEventListener('paste', () => setTimeout(() => { const v = checkInput.value.trim(); if (isAddr(v)) runCheck(v); }, 0));
checkInput.addEventListener('input', () => { if (checkInput.getAttribute('aria-invalid')) { checkInput.removeAttribute('aria-invalid'); checkStatus.textContent = ''; } });
$$('[data-check]').forEach((b) => b.addEventListener('click', () => { checkInput.value = b.dataset.check; runCheck(b.dataset.check, { from: 'example' }); }));
// a spender row in a wallet result opens it here
out.addEventListener('click', (e) => { const b = e.target.closest('[data-check-spender]'); if (b) { checkInput.value = b.dataset.checkSpender; runCheck(b.dataset.checkSpender, { from: 'row' }); } });

// entry: a shared link (/r/0x…) or ?a= opens straight into that result
const fromPath = location.pathname.match(/^\/r\/(0x[0-9a-fA-F]{40})/)?.[1] || new URLSearchParams(location.search).get('a');
if (fromPath && isAddr(fromPath)) { input.value = fromPath; skip(); run(fromPath, { from: 'link' }); }
else welcomeBack();

// threads never run through the headline: on narrow screens the canvas stops drawing them above the copy
const copy = $('.hero-copy');
const clipToCopy = () => field.setClip(innerWidth < 760 ? copy.getBoundingClientRect().top - $('#field').getBoundingClientRect().top - 8 : Infinity);
new ResizeObserver(clipToCopy).observe(copy); clipToCopy();

// "Remind me in 7 days": a calendar file made in this browser, nothing sent anywhere
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-remind]'); if (!b) return;
  const a = b.dataset.remind, at = new Date(Date.now() + 7 * 864e5), d = (x) => x.toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
  const url = `${location.origin}/r/${a}`;
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//qbitmap//reminder//EN', 'BEGIN:VEVENT', `UID:${Date.now()}-${a.slice(2, 10)}@qbitmap`, `DTSTAMP:${d(new Date())}`, `DTSTART:${d(at)}`, `DTEND:${d(new Date(at.getTime() + 15 * 6e4))}`, `SUMMARY:Re-check wallet ${short(a)}`, `DESCRIPTION:New approvals or a changed contract since your last check? ${url}`, `URL:${url}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([ics], { type: 'text/calendar' })), download: `recheck-${a.slice(2, 8)}.ics` });
  link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 4000);
  b.textContent = 'Added. Open the file to save it'; track('remind_ics');
});

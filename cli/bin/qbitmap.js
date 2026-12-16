#!/usr/bin/env node
// qbitmap: grade a Robinhood Chain wallet for quantum readiness from the terminal.
import { scan, check, isAddress, resultUrl, QbitmapError, DEFAULT_BASE } from '../index.js';

const HELP = `qbitmap: is your Robinhood Chain wallet ready for quantum?

Usage
  qbitmap <address>            grade a wallet: key state, value behind it,
                               who else can move it, what to fix first
  qbitmap check <address>      a verdict on a contract before you approve it

Options
  --json                       print the raw JSON from the API
  --fail-below <A-F>           exit 2 when the grade is worse than this (for CI)
  --base <url>                 API host (default ${DEFAULT_BASE})
  -h, --help                   show this help
  -v, --version                show the version

Read-only. No wallet connection, no keys. Data: ${DEFAULT_BASE}/api/
Qbitmap has no token. Not financial advice.`;

const GRADES = ['A', 'B', 'C', 'D', 'E', 'F'];
const color = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code) => (s) => (color ? `\x1b[${code}m${s}\x1b[0m` : String(s));
const bold = paint('1'), dim = paint('2'), rose = paint('38;2;255;92;138');

function usd(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '—';
  if (n > 0 && n < 0.1) return `$${n.toFixed(3)}`;
  return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
const short = (a) => (typeof a === 'string' && a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a || '—');

function parse(argv) {
  const o = { json: false, failBelow: null, base: DEFAULT_BASE, args: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') o.json = true;
    else if (a === '-h' || a === '--help') o.help = true;
    else if (a === '-v' || a === '--version') o.version = true;
    else if (a === '--fail-below') o.failBelow = String(argv[++i] || '').toUpperCase();
    else if (a === '--base') o.base = argv[++i];
    else if (a.startsWith('-')) throw new QbitmapError(`Unknown option ${a}. Run qbitmap --help.`, 400);
    else o.args.push(a);
  }
  if (o.failBelow !== null && !GRADES.includes(o.failBelow)) throw new QbitmapError('--fail-below takes a grade from A to F.', 400);
  return o;
}

function printScan(r, base) {
  const h = r.headline || {};
  const out = [];
  out.push('');
  out.push(`  ${bold(`Grade ${r.grade ?? '—'}`)}  ${dim(`${r.score ?? '—'}/100`)}   ${short(r.address)}`);
  out.push(`  ${usd(r.totalUsd)} held · ${h.exposedPct ?? '—'}% behind a public key · ${rose(usd(h.movableUsd))} others can move today`);
  if (r.coverage?.mode && r.coverage.mode !== 'full') out.push(dim(`  Coverage: ${r.coverage.mode}. The grade may be provisional.`));
  if (Array.isArray(r.factors) && r.factors.length) {
    out.push('');
    for (const f of r.factors) out.push(`  ${String(f.points).padStart(3)} / ${String(f.max).padEnd(3)} ${f.label}`);
  }
  const auth = Array.isArray(r.authorities) ? r.authorities : [];
  out.push('');
  out.push(bold(`  Who else can move your funds (${auth.length})`));
  if (!auth.length) out.push(dim('  Nobody else today.'));
  for (const a of auth.slice(0, 12)) {
    const who = a.spenderName || (a.verified ? 'Verified contract' : a.spenderType === 'eoa' ? 'A personal key' : 'Unverified contract');
    const what = `${a.unlimited ? 'all' : 'some'} of your ${a.token?.symbol || 'tokens'}${a.kind === 'permit2' ? ' via Permit2' : ''}`;
    out.push(`  ${a.atRiskUsd ? rose(usd(a.atRiskUsd).padStart(10)) : dim('        $0')}  ${who} ${dim(short(a.spender))} · ${what}`);
  }
  if (auth.length > 12) out.push(dim(`  …and ${auth.length - 12} more`));
  const d = r.key?.delegate;
  if (d) out.push(`  ${dim('  7702 code')}  ${d.name || (d.verified ? 'Verified contract' : 'Unverified contract')} ${dim(short(d.address))} · acts for this wallet when you sign`);
  const fix = Array.isArray(r.fixes) ? r.fixes[0] : null;
  if (fix) {
    out.push('');
    out.push(bold('  Fix first'));
    out.push(`  ${fix.text}`);
    if (fix.why) out.push(dim(`  ${fix.why}`));
  }
  out.push('');
  out.push(dim(`  Full result and one-click revoke: ${resultUrl(r.address, base)}`));
  out.push(dim(`  Checked ${r.checkedAt || 'now'} · read-only · qbitmap.xyz`));
  out.push('');
  return out.join('\n');
}

const TONE = { good: '+', mid: '·', bad: '×' };
function printCheck(r) {
  const out = [''];
  out.push(`  ${bold(r.title || r.level || 'No verdict')}   ${short(r.address)}${r.name ? ` (${r.name})` : ''}`);
  for (const x of r.reasons || []) {
    const mark = TONE[x.tone] || '·';
    out.push(`  ${x.tone === 'bad' ? rose(mark) : mark} ${x.text}`);
  }
  if (r.advice) out.push('', `  ${r.advice}`);
  if (r.evidence) out.push('', dim(`  Evidence: ${r.evidence}`));
  out.push('');
  return out.join('\n');
}

async function main() {
  const o = parse(process.argv.slice(2));
  if (o.version) { console.log('0.1.0'); return 0; }
  let [cmd, target] = o.args;
  if (o.help || !cmd) { console.log(HELP); return o.help ? 0 : 1; }
  if (cmd !== 'check') { target = cmd; cmd = 'scan'; }
  if (!isAddress(target)) throw new QbitmapError(`${target ? `"${target}" is not` : 'Missing'} an EVM address. Use 0x followed by 40 hex characters.`, 400);

  const r = cmd === 'check' ? await check(target, { base: o.base }) : await scan(target, { base: o.base });
  console.log(o.json ? JSON.stringify(r, null, 2) : cmd === 'check' ? printCheck(r) : printScan(r, o.base));

  if (cmd === 'scan' && o.failBelow && GRADES.indexOf(r.grade) > GRADES.indexOf(o.failBelow)) {
    console.error(`Grade ${r.grade} is worse than ${o.failBelow}.`);
    return 2;
  }
  return 0;
}

main().then((code) => { process.exitCode = code; }, (err) => {
  const msg = err instanceof QbitmapError ? err.message : `Something went wrong: ${err?.message || err}`;
  console.error(msg + (err?.retryAfter ? ` Try again in ${err.retryAfter} seconds.` : ''));
  process.exitCode = 1;
});

// Minimal JSON-RPC client with timeout + retry on 429/5xx/network errors.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class RpcError extends Error {
  constructor(message, code) { super(message); this.code = code; }
}

// One IP, one official RPC: interactive scans go first. Background work (full-history walks, the chain follower)
// waits while a scan is running or the RPC has just rate-limited us, so it never starves the person waiting on a result.
// Background calls are also paced (one every BG_MIN_MS) so a full-history walk can never spend the IP's whole RPC budget:
// the official RPC answers 429 "limit will reset in 60 seconds" once a burst goes over, and then every scan fails for a minute.
const BG_MIN_MS = Number(process.env.RPC_BACKGROUND_MIN_MS || 700);
const COOL_MS = 60_000;
// A daily allowance for background calls keeps the walks from eating the budget the interactive scans depend on.
const BG_DAILY = Number(process.env.RPC_BACKGROUND_DAILY || 15000);
const gate = { fg: 0, lastFg: 0, coolUntil: 0, lastBg: 0, limited: 0, day: '', bgToday: 0 };
const today = () => new Date().toISOString().slice(0, 10);
export function foreground(fn) { gate.fg++; return Promise.resolve().then(fn).finally(() => { gate.fg--; gate.lastFg = Date.now(); }); }
export async function backgroundTurn() {
  for (;;) {
    if (gate.day !== today()) { gate.day = today(); gate.bgToday = 0; }
    const busy = gate.fg > 0 || Date.now() - gate.lastFg < 1500 || Date.now() < gate.coolUntil || Date.now() - gate.lastBg < BG_MIN_MS;
    if (!busy && gate.bgToday < BG_DAILY) break;
    await sleep(gate.bgToday >= BG_DAILY ? 60_000 : 250);
  }
  gate.lastBg = Date.now(); gate.bgToday++;
}
export const gateState = () => ({ foreground: gate.fg, coolingMs: Math.max(0, gate.coolUntil - Date.now()), backgroundMinMs: BG_MIN_MS, backgroundToday: gate.bgToday, backgroundDaily: BG_DAILY, rateLimited: gate.limited });
// The cool-down grows with repeated refusals: a lone burst costs 5 s, a hard limit backs off to the RPC's own 60 s window.
const hitLimit = () => {
  const now = Date.now();
  gate.streak = now - (gate.lastLimit || 0) < 120_000 ? (gate.streak || 0) + 1 : 0;
  gate.lastLimit = now; gate.limited++;
  gate.coolUntil = Math.max(gate.coolUntil, now + Math.min(COOL_MS, 5000 * 2 ** gate.streak));
};

export async function rpc(url, method, params = [], { retries = 3, timeout = 12000, background = false } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (background) await backgroundTurn();
    // while the RPC has us rate-limited, a scan does not knock again (each knock restarts its clock): it fails fast and the server serves the last result
    else if (gate.coolUntil - Date.now() > 2500) throw new RpcError('rate limited by the RPC; retry shortly', 429);
    else if (Date.now() < gate.coolUntil) await sleep(gate.coolUntil - Date.now());
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeout);
    try {
      const res = await fetch(url, {
        method: 'POST', signal: ctrl.signal,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      });
      if (res.status === 429) hitLimit();
      if (res.status === 429 || res.status >= 500) throw new RpcError(`HTTP ${res.status}`, res.status);
      const j = await res.json();
      if (j.error) {
        const msg = String(j.error.message || 'rpc error');
        if (j.error.code === 429 || /rate limit/i.test(msg)) hitLimit();
        // Missing state, reverts and bad arguments are final; anything else (rate limits, upstream hiccups) is retried.
        if (/state|not available|revert|invalid|unsupported|not found/i.test(msg)) throw Object.assign(new RpcError(msg, j.error.code), { fatal: true });
        throw new RpcError(msg, j.error.code);
      }
      return j.result;
    } catch (e) {
      lastErr = e;
      if (e.fatal) throw e;
      if (attempt < retries) await sleep(300 * 2 ** attempt + Math.random() * 200);
    } finally { clearTimeout(t); }
  }
  throw lastErr;
}

export const hexToBig = (h) => (h && h !== '0x' ? BigInt(h) : 0n);
export const hexToNum = (h) => Number(hexToBig(h));
export const toHex = (n) => '0x' + BigInt(n).toString(16);

export function ethCall(url, to, data, block = 'latest') {
  return rpc(url, 'eth_call', [{ to, data }, block]);
}

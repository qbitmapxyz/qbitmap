// Qbitmap client: a thin wrapper over the public API at https://qbitmap.xyz/api/.
// No dependencies; needs Node 18+ (global fetch).

export const DEFAULT_BASE = 'https://qbitmap.xyz';
const VERSION = '0.1.0';
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

export class QbitmapError extends Error {
  constructor(message, status, retryAfter) {
    super(message);
    this.name = 'QbitmapError';
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

export function isAddress(value) {
  return typeof value === 'string' && ADDRESS.test(value.trim());
}

async function get(path, { base = DEFAULT_BASE, timeoutMs = 30000, signal } = {}) {
  const url = new URL(path, base);
  const timeout = AbortSignal.timeout(timeoutMs);
  let res;
  try {
    res = await fetch(url, {
      headers: { accept: 'application/json', 'user-agent': `qbitmap-cli/${VERSION}` },
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  } catch (err) {
    if (err?.name === 'TimeoutError') throw new QbitmapError(`No answer from ${url.host} within ${Math.round(timeoutMs / 1000)} seconds.`, 0);
    throw new QbitmapError(`Could not reach ${url.host}: ${err?.message || err}`, 0);
  }
  let body = null;
  try { body = await res.json(); } catch { /* not JSON */ }
  if (!res.ok) {
    const retry = Number(res.headers.get('retry-after')) || undefined;
    throw new QbitmapError(body?.error || `${url.host} answered ${res.status}.`, res.status, retry);
  }
  if (!body || typeof body !== 'object') throw new QbitmapError(`${url.host} sent something that is not JSON.`, res.status);
  return body;
}

function need(address) {
  if (!isAddress(address)) throw new QbitmapError('Not an EVM address. Use 0x followed by 40 hex characters.', 400);
  return address.trim();
}

/** Grade a Robinhood Chain wallet: key state, value behind it, who else can move it, fixes in order. */
export async function scan(address, options) {
  return get(`/api/v1/scan/${need(address)}`, options);
}

/** A verdict on a contract before you approve it. */
export async function check(address, options) {
  return get(`/api/v1/spender/${need(address)}`, options);
}

/** The protocol control board, with the quantum-claims check. */
export async function board(options) {
  return get('/api/v1/board', options);
}

export function resultUrl(address, base = DEFAULT_BASE) {
  return new URL(`/r/${need(address).toLowerCase()}`, base).href;
}

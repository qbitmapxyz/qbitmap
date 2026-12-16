# Security

## Reporting a problem

Please report security issues privately through **GitHub → Security → Report a vulnerability** on this repository. Do not open a public issue for anything that could put a user's funds or privacy at risk.

Include what you found, how to reproduce it, and what an attacker could do with it. We aim to answer within 72 hours.

## What Qbitmap does and does not hold

- No private keys, seed phrases or passwords, ever. Qbitmap will never ask for them. Anyone who does is not us.
- Scanning is read-only and needs no wallet connection.
- The only transaction the site ever prepares is a revoke: `approve(spender, 0)` on a token, or Permit2 `lockdown`. Your wallet shows it before you sign, and it cannot move funds.
- Server data: cached scan results keyed by address (up to a day), watched addresses with their browser push endpoint, and per-day event counts. No IP address is stored next to an address.

## In scope

- the site and API at https://qbitmap.xyz
- the code in this repository

Out of scope: rate-limit bypasses that need many IP addresses, reports from automated scanners with no demonstrated impact, and third-party services (the Robinhood Chain RPC, Blockscout, Sourcify, GeckoTerminal, browser push services).

## Hardening already in place

Content-Security-Policy without inline scripts, `X-Frame-Options: DENY`, HSTS, `nosniff`, per-client rate limits, strict address validation, an allowlist of push-service hosts for Web Push (no SSRF), and a size cap on request bodies.

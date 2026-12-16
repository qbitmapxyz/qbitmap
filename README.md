# Qbitmap

**Is your Robinhood Chain wallet ready for quantum?** Paste an address and see three things in about two seconds:

- how much of the balance sits behind a public key that a future quantum computer could attack,
- every contract that can already move the wallet's tokens today (ERC-20 approvals, Permit2, EIP-7702 delegation),
- the first thing to fix, with a one-click revoke from your own wallet.

Live at **https://qbitmap.xyz**. Free, read-only, no wallet connection needed to scan. Built on Robinhood Chain; not affiliated with Robinhood.

## What it reads

| Question | Source |
|---|---|
| Is the public key exposed? Is the account an EIP-7702 delegate? | `eth_getTransactionCount` and `eth_getCode` on the official Robinhood Chain RPC |
| What is the wallet worth? | `balanceOf` for ETH, WETH, USDG and the listed stock tokens (Multicall3), priced by Chainlink feeds and GeckoTerminal pools |
| Who can spend the tokens? | live `allowance()` for every spender found in four layers: the most-approved spenders on the chain, the newest blocks, a chain-wide approval follower and the wallet's full history (Blockscout PRO API, optional key) |
| Who controls each spender? | EIP-1967 proxy slots, `owner()` and Safe thresholds, Sourcify verification |

Every number on a result links to the explorer. The [methodology](https://qbitmap.xyz/methodology/) page lists the four factors and their weights (key 30, value 25, authorities 25, control 20), and what a scan cannot see.

A grade describes exposure today. It is not a forecast of when quantum computers arrive, and nothing here is "quantum-proof".

## Run it locally

Node 22.13 or newer.

```sh
npm ci
npm run local        # http://localhost:5490
```

Copy `.env.example` to `.env` to change settings. All values are optional; with `BLOCKSCOUT_API_KEY` set, the scan also reads each wallet's full approval history.

Tests:

```sh
npm test             # unit tests, offline
npm run test:server  # starts the server and checks the API
npm run golden       # real wallets against the live chain (slow, needs network)
```

## Public API

JSON, free, rate limited (a burst of 20 new scans, then one every two seconds per client; cached results do not count).

| Endpoint | Returns |
|---|---|
| `GET /api/v1/scan/{address}` | grade, score and factors, key state, priced holdings, every live authority, fixes in order |
| `GET /api/v1/spender/{address}` | a verdict on a contract before you approve it |
| `GET /api/v1/board` | the protocol control board |
| `GET /og/{address}.png` | the share image for one result |

Details: https://qbitmap.xyz/api/. Please credit "Qbitmap" with a link when you show the data.

## Privacy

- Scanning needs no wallet connection, account or signature. A signature is asked for only when you press Revoke, and your wallet shows the exact `approve(spender, 0)` call first.
- Results are cached on the server for up to a day, keyed by address. Addresses are never stored together with an IP address, and the web server keeps no access log on paths that carry an address.
- "Watch" stores only the address and the browser's push endpoint. Turning it off deletes both.
- Event counts are per-day totals with no identity.

## Layout

```
server/   HTTP server, API, pages, rate limits
lib/      scan engine (scan, score, approvals, control, labels, prices, watch, og)
web/      static site (vanilla JS, no build step)
test/     unit, server and golden tests
scripts/  checks, recordings and one-off tools
deploy/   systemd unit and nginx config used in production
```

## License

MIT. See [LICENSE](LICENSE).

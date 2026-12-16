# Qbitmap

**Is your Robinhood Chain wallet ready for quantum?** Paste an address and see three things, usually within a few seconds (live median and 95th percentile are public at [/health](https://qbitmap.xyz/health)):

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

## Verify it yourself

Nothing here asks to be trusted.

- **The live site runs this repo.** [/health](https://qbitmap.xyz/health) returns `build.commit`, and the footer of every page links to that commit. Compare it with the history here.
- **Every finding links to the chain.** Each spender, delegate and contract in a result has an explorer link, so you can check an approval or a code hash on [Blockscout](https://robinhoodchain.blockscout.com) without us.
- **The API returns the raw reading.** `curl https://qbitmap.xyz/api/v1/scan/<address>` gives the same JSON the page draws, with sources and the time of each read.
- **The scoring is code you can run.** `lib/score.mjs` holds every weight; `npm test` runs the unit tests and `npm run golden` replays real addresses against the live chain.
- **No third parties in the page.** The browser talks only to qbitmap.xyz. No analytics script, no ad pixel; visits are counted on our server without names, IPs or addresses.
- **The repository is new.** Qbitmap was started on 15 December 2026 and built in public; the commit history is short because the project is short.

## Token

The Qbitmap token is **$QBIT** on Robinhood Chain, launched on Pons (bonding curve, then Uniswap v4; 2% creator royalty on the curve).

- Contract: `0xb9bfc37046f6a75cbebec15d584d17221ddbcadc` ([explorer](https://robinhoodchain.blockscout.com/token/0xb9bfc37046f6a75cbebec15d584d17221ddbcadc))
- No airdrop, no presale, no promise of price or returns. The scanner does not need the token and stays free.
- Any other "Qbitmap" token is not us. The only official places are qbitmap.xyz, x.com/qbitmap and github.com/qbitmapxyz.

Not financial advice.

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
| `GET /api/v1/moveout/{address}` | a priced plan to move the value to a fresh address (gas simulated from the wallet) |
| `GET /api/v1/board` | the protocol control board |
| `GET /og/{address}.png` | the share image for one result |

From a terminal, with no install: `npx qbitmap <address>` or `npx qbitmap check <contract>` ([npm](https://www.npmjs.com/package/qbitmap), source in [cli/](cli/)).

Details: https://qbitmap.xyz/api/. Please credit "Qbitmap" with a link when you show the data.

## Privacy

- Scanning needs no wallet connection, account or signature. A signature is asked for only when you press Revoke, and your wallet shows the exact `approve(spender, 0)` call first.
- A result is served from cache for 60 seconds; the last one per address is kept up to a day as a fallback. Addresses are never stored together with an IP address, and the web server keeps no access log.
- To read a wallet we call other services: the scanned address goes to Blockscout’s API for its approval history, spender contracts go to Sourcify and an Ethereum RPC (publicnode) to check their source, token addresses go to GeckoTerminal for prices, and stock-token logos load from Robinhood’s CDN.
- "Watch" stores the address, the browser's push endpoint, the last reading of that wallet and up to 7 days of notification texts. Turning it off deletes the push endpoint; the reading stays only while another browser watches the same wallet.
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

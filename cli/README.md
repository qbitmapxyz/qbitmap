# qbitmap

Is your Robinhood Chain wallet ready for quantum? Grade any address from the terminal:
how much of it sits behind a public key, who else can move it today, and what to fix first.

Read-only. No wallet connection, no keys, no signup. Data comes from the public API at
[qbitmap.xyz/api](https://qbitmap.xyz/api/), which reads Robinhood Chain directly.

```sh
npx qbitmap 0x284828d331f387e1a6ed6e6d01f8c4b0c4e20d74
```

```text
  Grade C  55/100   0x2848…0d74
  $70.28 held · 100% behind a public key · $18.59 others can move today

   30 / 30  Key state
    5 / 25  Value behind that key
   10 / 25  Who else can move funds
   10 / 20  Code acting for you

  Who else can move your funds (3)
      $18.59  Unverified contract 0x4217…f53d · all of your USDG
      $18.59  AllowanceHolder 0x0000…2734 · all of your USDG
      $0.024  ERC1967Proxy 0x0000…ebb4 · some of your USDG
    7702 code  SemiModularAccount7702 0x6900…e139 · acts for this wallet when you sign

  Fix first
  Revoke the unlimited USDG approval to the unverified contract 0x4217…f53d.
```

(Example output; the numbers are live and change with the wallet.)

## Commands

| Command | What it does |
|---|---|
| `qbitmap <address>` | Grade a wallet: key state, value behind it, every live approval, Permit2 and EIP-7702 delegation, fixes in order |
| `qbitmap check <address>` | A verdict on a contract before you approve it: verified or not, upgradeable, who owns it |
| `--json` | Print the raw API JSON |
| `--fail-below <A-F>` | Exit with code 2 when the grade is worse, for scripts and CI |

Revoking needs your wallet, so the CLI links to the result page, where one click sends
`approve(spender, 0)` from the wallet you scanned.

## In code

```js
import { scan, check } from 'qbitmap';

const r = await scan('0x284828d331f387e1a6ed6e6d01f8c4b0c4e20d74');
console.log(r.grade, r.headline.movableUsd, r.fixes[0]?.text);

const v = await check('0x42170295f1173c9e5874ea9d00c6d137e1a4f53d');
console.log(v.level, v.title); // "stop", "Unverified. Don't approve it."
```

Node 20 or newer. No dependencies.

## Limits

The API is free and rate limited: a burst of 20 new scans, then one every two seconds per
client; cached results (60 seconds) do not count. Please credit "Qbitmap" with a link when
you show the data.

A grade is a measurement of exposure, not a promise of safety. No quantum computer that can
break ECDSA exists today. The only Qbitmap token is $QBIT (0xb9bfc37046f6a75cbebec15d584d17221ddbcadc); any other is not us. Not financial
advice. Built on Robinhood Chain; not affiliated with Robinhood.

Source: [github.com/qbitmapxyz/qbitmap](https://github.com/qbitmapxyz/qbitmap) · MIT

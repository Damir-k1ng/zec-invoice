# ZEC Invoice: evidence

Everything here is real and can be re-checked. Nothing is simulated unless it says *demo*.

## 1. Real testnet payments

Network: Zcash **testnet**, after NU8 activation (block 4,726,000).
Shop wallet: `zec-shop`, address
`utest1j8rm2x2dyaddncrk8fyyzkjkmz4mv5es56zs64qfgztqt8jnsdxawc339j056dtr48jvxf6v5z2sx7rze0rt9ldpa62syjxmmr0a9hv7tr6sxtl5ldfrx0pglagh7vn56jn8uejcvjqv9ztnrjkjws0mq67wp9mr6kqkhlyshajslq7eavtgkqaqkzzdkyyjjrjhz5j385k65cvx329`,
birthday height 4,762,460. Wallet tool: zcash-devtool `main` at
`8bb1378341765f2f0c88499a0b35581f24c905c1`. Buyer and shop were two wallets on one MacBook.

| # | What happened | Transaction | Block | Result in ZEC Invoice |
|---|---|---|---|---|
| 1 | Valar testnet faucet funds the buyer wallet with 0.125 TAZ | `c6e575d612b8ed26139cf9fdbb97c536d46c6cf6fcc5ae1895f971f38796aa85` | before 4,762,538 | (not a shop payment) |
| 2 | Buyer pays invoice `ZI-5WPV-5YUU` (0.01 TAZ, "Song download") with `zcash-devtool wallet pay --payment-uri` and the exact ZIP-321 URI from the page. Memo `ZEC Invoice ZI-5WPV-5YUU`, pool **Ironwood**, fee 0.00002 TAZ | `884162922cb9435ad3a116ebe917af6d7490b4e92e2934e6e4fd12def5f98b30` | 4,762,675 | **Paid ✓ 0.01 TAZ** |

Edge cases, paid on 19 December 2026 between 16:28 and 16:36 UTC by `npm run testnet-cases`
(each invoice with a fresh random order code; each spend waited for the previous change to
confirm). `npm run verify` confirmed every result on chain (output in section 2):

| # | Case | Order | Invoice | Paid | Transaction(s) | Verified result |
|---|---|---|---|---|---|---|
| 3 | Underpaid, then topped up | `ZI-ADUJ-BAYH` | 0.02 | 0.01 + 0.01 (completed in block 4,762,980) | `5738c7eb22e7e20aa287711f92bff8544a1122c3ee605e3e4716cc6b0287427d`, `cf83bdf8b129aaf0c620e5e50de275f966964f0d6ef1a1cab38a0568c60fa395` | **paid** (two payments add up) |
| 4 | Underpaid | `ZI-RJVS-Z3B8` | 0.02 | 0.005 (block 4,762,985) | `46d20f3e11ae62d44110a0a580a113e7fe0908d3390127e7dbe3aaf7d59a9235` | **underpaid** |
| 5 | Overpaid | `ZI-9FWW-GCUM` | 0.01 | 0.015 (block 4,762,989) | `2149f723e49ca121a96592a26fab15f0c85e352a305019bb84a34fb9bc6400f7` | **paid** |
| 6 | No memo | — | — | 0.005 (block 4,762,994) | `8d8db7a29ca8fab9983371bd9d1fa4d5ad03e09905b5f1c2fab20868cbbfc567` | received, **pays no invoice** |

The ZIP-321 URI that was paid (from the page's **Copy payment request**):

```
zcash:utest1j8rm2x2dyaddncrk8fyyzkjkmz4mv5es56zs64qfgztqt8jnsdxawc339j056dtr48jvxf6v5z2sx7rze0rt9ldpa62syjxmmr0a9hv7tr6sxtl5ldfrx0pglagh7vn56jn8uejcvjqv9ztnrjkjws0mq67wp9mr6kqkhlyshajslq7eavtgkqaqkzzdkyyjjrjhz5j385k65cvx329?amount=0.01&memo=WkVDIEludm9pY2UgWkktNVdQVi01WVVV&message=Song%20download%20(ZI-5WPV-5YUU)
```

`WkVDIEludm9pY2UgWkktNVdQVi01WVVV` is base64url for `ZEC Invoice ZI-5WPV-5YUU`.

What the buyer's wallet showed before sending (zcash-devtool proposal, abridged):

```
Payments (1):
  [0] -> utest1j8rm2x2dyaddncrk8fyyzkjkmz4mv5es56zs64qfgztqt8jnsdxawc339j056dtr48j…
      Amount:   0.01000000 TAZ
      Pool: Ironwood
      Memo (text): ZEC Invoice ZI-5WPV-5YUU
      Message: Song download (ZI-5WPV-5YUU)
Shielded inputs (1) at anchor height 4762655:
  - Ironwood c6e575d612b8ed26139cf9fdbb97c536d46c6cf6fcc5ae1895f971f38796aa85:1    0.12500000 TAZ
Change outputs (1):
  - Ironwood   0.11498000 TAZ
Fee:   0.00002000 TAZ
Sending 1 transaction(s)...
884162922cb9435ad3a116ebe917af6d7490b4e92e2934e6e4fd12def5f98b30
```

What the checker logged, holding only the shop's viewing key (two runs):

```
Synced to block 4762706: 1 incoming payment(s)
  ZI-5WPV-5YUU · 0.01 · block 4762675, 32 conf. · tx 884162922cb9…

Synced to block 4762898: 1 incoming payment(s)
  ZI-5WPV-5YUU · 0.01 · block 4762675, 224 conf. · tx 884162922cb9…
```

The invoice page at that moment (cropped screenshot, nothing else from the screen):

<img src="docs/real-payment-paid.png" width="320" alt="Invoice ZI-5WPV-5YUU marked Paid, 0.01 TAZ, 32 confirmations">

### Bugs that the real run found
- The first checker version saw `1 incoming payment(s)` but no order code: compact blocks
  carry no memo. Fixed by running `zcash-devtool wallet enhance` after each sync
  (commit `e5a4d2b`).
- A zcash-devtool built before NU8 could read the chain but its transactions were rejected
  ("incorrect consensus branch id"). Fixed by building `main`.

## 2. Check it yourself

### A. With the shop's viewing key (strongest)
`npm run verify` builds a **new** watch-only wallet in a temporary folder from the shop's
viewing key, syncs it from the birthday height through `testnet.zec.rocks`, and checks every
claim in [`proof/evidence.json`](proof/evidence.json) with the checker's own matching rules. It
uses nothing from earlier runs.

```sh
export ZCASH_DEVTOOL=/path/to/zcash-devtool        # built as in README section 4
npm run verify
```

Output: one `OK` or `FAIL` line per claim; exit code 0 if every claim holds, 1 if one does
not, 2 if it could not check.

**The demo shop's viewing key is published** in `proof/evidence.json` (`shop_viewing_key`), so
nothing else is needed. It is a **testnet** key (`uviewtest1…`) of the demo shop wallet
`zec-shop` only, a wallet made for this project and used for nothing else: it can see this
demo shop's payments, incoming and outgoing, and **cannot spend**. `npm run verify` refuses a
mainnet key in that field. To check with another key, set `ZEC_INVOICE_UFVK` or
`ZEC_INVOICE_UFVK_FILE`; it takes precedence.

**Run on 19 December 2026 on the author's MacBook (fresh wallet, synced from block 4,762,460):**

```
Evidence: /Users/macbook/zec-invoice/proof/evidence.json
Fresh watch-only wallet in /var/folders/…/zec-invoice-verify-MSXy8X, synced from block 4762460…
Synced to block 4763005: 6 incoming payment(s).

OK   ZI-5WPV-5YUU for 0.01 is paid
     chain says paid, received 0.01, block 4762675, 331 conf.
OK   ZI-ADUJ-BAYH for 0.02 is paid
     chain says paid, received 0.02, block 4762980, 26 conf.
OK   ZI-RJVS-Z3B8 for 0.02 is underpaid
     chain says underpaid, received 0.005, block 4762985, 21 conf.
OK   ZI-9FWW-GCUM for 0.01 is paid
     chain says paid, received 0.015, block 4762989, 17 conf.
OK   tx 8d8db7a29ca8… arrived without an order code and paid no invoice
     chain says 0.005 received, order code none, block 4762994

All claims hold.
```

**Second run, the judge's path** (no key set, the published key from the evidence file, a new
temporary wallet):

```
Using the demo shop's published testnet viewing key (can see, cannot spend).
Synced to block 4763024: 6 incoming payment(s).
OK   ZI-5WPV-5YUU for 0.01 is paid           (block 4762675, 350 conf.)
OK   ZI-ADUJ-BAYH for 0.02 is paid           (block 4762980, 45 conf.)
OK   ZI-RJVS-Z3B8 for 0.02 is underpaid      (block 4762985, 40 conf.)
OK   ZI-9FWW-GCUM for 0.01 is paid           (block 4762989, 36 conf.)
OK   tx 8d8db7a29ca8… arrived without an order code and paid no invoice (block 4762994)
All claims hold.
```

### B. Without any key
Look up the two txids on any Zcash testnet block explorer: both transactions exist in the
blocks above. Because they are shielded, an explorer shows neither amounts nor memos; only a
viewing key reveals them (A).

### C. The rules, without a wallet
`npm run demo` and the **try to cheat** buttons run the same matching code on simulated
payments: underpaid, top-up, edited link, another order's code, no memo
(`test/demo.test.js`).

## 3. Claims and where they are proven

| Claim (README) | Proven by |
|---|---|
| Real shielded payments are found by memo with the viewing key only | 6 payments above, checker log, screenshot, `npm run verify`: all claims hold |
| Payments reach the shop through the NU8 Ironwood pool | buyer wallet proposal above (`Pool: Ironwood`) |
| The QR code holds exactly the payment request | headless-browser check that decodes the QR (described in README section 6) |
| Unified Addresses are decoded under ZIP 316, Orchard required | `test/zip316.test.js`: all 60 vectors of zcash-test-vectors, one refusal per rule |
| Transparent and Sapling-only addresses are refused | `test/zip321.test.js` "rejects transparent addresses", "rejects Sapling-only addresses" |
| Underpaid, split and overpaid payments are judged correctly | testnet cases 3–5 above, `test/checker.test.js`, `test/demo.test.js` |
| A payment with another code or no memo never pays an order | testnet case 6 above, `test/checker.test.js` "a payment for another order…", `test/demo.test.js` |
| Bad settings stop the checker (no NaN confirmations) | `test/config.test.js` "the checker stops with exit code 1 on a bad number" |
| The viewing key is never on the command line, in logs or in errors | `test/config.test.js` "--ufvk is refused…", "a failing zcash-devtool never puts the key in the error" |
| The sales log stays in the browser; CSV cells cannot run as formulas | `web/app.js` (no network call), `test/zip321.test.js` "csvCell…" |
| 77 tests pass on Node 22 and 24 | GitHub Actions badge in the README |

## 4. What is not proven here
- Mainnet: never tested.
- That other wallets keep the memo when they pay a ZIP-321 URI: only zcash-devtool was used.
- Wallets other than zcash-devtool were not used for the edge cases.

# ZEC Invoice

> Work in progress. Built during Zcash Build Weekend (19–20 December 2026, UTC+5).
> Category: **Payments, Finance & Commerce**. Network: **Zcash testnet**.

## 1. Team
- Damir Kabdulla — solo builder

## 2. Project description
ZEC Invoice lets a small seller (a shop, a freelancer, a musician) accept private
Zcash payments without manual reconciliation:

1. The seller enters an amount and a description.
2. The page shows a QR code with a ZIP-321 payment request: shielded address,
   amount and a random order code in the encrypted memo.
3. The buyer scans it with any Zcash wallet and pays.
4. A watch-only checker uses the seller's **viewing key** to find the incoming
   payment by its order code and marks the invoice as paid.

## 3. Zcash integration
- Shielded Unified Addresses only (`u1…` / `utest1…`). Transparent `t…` addresses
  are rejected (the payment would be public), and so are Sapling-only `zs…`
  addresses, because NU8 forbids a net deposit into the Sapling pool.
- ZIP-321 payment URIs with `amount`, base64url `memo` and `message`
  (`web/zip321.js`).
- Payment detection with a viewing key via `zcash-devtool` (watch-only — no
  spending key is ever used by the project).
- Real testnet run on 19 December 2026 (NU8 is active on testnet since block 4,726,000):

  | Step | Transaction | Block |
  |---|---|---|
  | Buyer wallet funded by the faucet (0.125 TAZ) | `c6e575d612b8ed26139cf9fdbb97c536d46c6cf6fcc5ae1895f971f38796aa85` | 4,762,5xx |
  | Buyer pays invoice `ZI-5WPV-5YUU` (0.01 TAZ, memo `ZEC Invoice ZI-5WPV-5YUU`, Ironwood pool) with `zcash-devtool wallet pay --payment-uri` and the exact ZIP-321 URI from the page | `884162922cb9435ad3a116ebe917af6d7490b4e92e2934e6e4fd12def5f98b30` | 4,762,675 |

  The checker, holding only the shop's viewing key, found the payment, read the order
  code from the memo, and the page switched to **Paid ✓ 0.01 TAZ · 32 confirmations**.

### What we learned on the way
- **NU8 needs a current wallet.** A `zcash-devtool` built before NU8 still syncs, but its
  transactions are rejected ("incorrect consensus branch id"). Build it from `main`.
- **Memos are not in compact blocks.** A plain `sync` sees the note and its value, but
  not the memo. The checker runs `zcash-devtool wallet enhance` after each sync to fetch
  the full transactions, so the order code becomes readable.

## 4. Installation
The invoice page needs nothing: it is static HTML and JavaScript with no build step
and no external requests (the QR library is vendored in `web/vendor/`).

For the tests you need [Node.js](https://nodejs.org) 22.13 or newer. There are no
dependencies to install.

## 5. Running
- Online: **<https://damir-k1ng.github.io/zec-invoice/>** (invoice page, QR code and
  links work there; the payment check needs the checker below, which runs next to the
  seller's wallet so the viewing key never leaves the seller's computer).
  `npm run pages` publishes `web/` to the `gh-pages` branch.
- Locally: `python3 -m http.server 8000 --directory web`, then open <http://localhost:8000>.

Paste a shielded Unified Address (`utest1…` on testnet), enter an amount and press
**Create invoice**. The page shows a QR code with a ZIP-321 payment request.
**Copy link for the customer** gives a link that opens the same invoice on the
customer's phone; the invoice data travels in the URL fragment (`#…`), which browsers
never send to a server.

### Payment checker (watch-only)
`server/` is a small Node.js program (no dependencies) that serves the page and answers
`GET /api/invoices/<order>?zats=<amount>` with `waiting`, `underpaid`, `mined` or `paid`.

- **Demo, no wallet needed:** `npm run demo`, open <http://localhost:8787>, create an
  invoice: a simulated payment appears after 15 s and is confirmed after ~35 s. The page
  marks every status as *demo, simulated*.
- **Real testnet payments:** build the current
  [zcash-devtool](https://github.com/zcash/zcash-devtool) (NU8-aware), export the
  seller's viewing key, then
  `ZCASH_DEVTOOL=$(which zcash-devtool) ZEC_INVOICE_UFVK=uviewtest1… npm start`.
  The checker imports the key into a watch-only wallet (`init-fvk`), syncs it every 20 s
  through `testnet.zec.rocks`, reads the incoming notes from the wallet database and
  matches them to orders by the code in the memo. An order is paid after 3 confirmations
  (`--confirmations N`); several payments for one order add up, and a short payment shows
  as underpaid.

## 6. Testing
```
npm test
```
`npm test` runs 30 tests. The invoice tests cover address checks (transparent and Sapling-only addresses are
refused, typos are caught by the Bech32m checksum), amount parsing without floating
point, base64url memos (checked against the ZIP-321 example), order codes, ZIP-321
URIs and shared invoice links. The checker tests cover ZIP 302 memo decoding, grouping
of outputs by transaction, the waiting / underpaid / mined / paid rules, reading a wallet
database, and the HTTP server (security headers, bad order codes and amounts, path
traversal).

## 7. Privacy and security
- No spending keys in the project, only a viewing key.
- The memo carries only a random order code — no names, phones or emails.
- No buyer data is stored.
- No secrets in this repository (see `.gitignore`).

## 8. Limitations
_To be completed._

## 9. Demo
- Video: _link_
- App: <https://damir-k1ng.github.io/zec-invoice/>

## 10. Existing work and AI assistance
Before the event: nothing. Everything in this repository was written during
Build Weekend. Code was written with the help of Claude (Claude Code).

## 11. License
MIT

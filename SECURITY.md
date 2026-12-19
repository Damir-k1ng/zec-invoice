# ZEC Invoice: threat model

What is protected, from whom, how, and what is left. Each mitigation names the code or test
that implements it. Testnet only so far.

## What is worth protecting

| Asset | Where it lives | If it leaks |
|---|---|---|
| Shop **spending key** (seed) | the seller's wallet (zcash-devtool, encrypted with an age identity) | funds can be stolen. ZEC Invoice never sees, asks for or stores it. |
| Shop **viewing key** (UFVK) | env `ZEC_INVOICE_UFVK` or a chmod-600 file; the watch-only wallet database in `~/.zec-invoice/watch-*` | the shop's whole history becomes visible (incoming and, with a full viewing key, outgoing). No funds can be moved. |
| Sales list | the seller's browser `localStorage` | who bought what on this device is visible to someone with access to the browser. |
| Invoice data (address, amount, order code, description) | the invoice link's URL fragment | public by design: the buyer needs it to pay. |

## Who might attack, and what stops them

| Attacker / observer | What they try or see | Mitigation | Left over |
|---|---|---|---|
| **Anyone on the network or chain** | read amounts, memos, sender | Zcash shielded notes: amount, recipient and memo are encrypted; Orchard receiver required (`web/zip321.js` `checkAddress`, `test/zip316.test.js`) | the transaction's existence and timing are public |
| **A buyer who pays less** | underpay and still get "Paid" | the amount is compared with the seller's invoice; split payments add up (`server/checker.js` `invoiceStatus`, `test/checker.test.js`) | none known |
| **A buyer who edits their copy of the link** | lower the amount in the link | the seller's page checks against the seller's own invoice, so it shows `underpaid` (`test/demo.test.js` "underpay and edited-link…") | none known |
| **A buyer reusing another order's payment** | pay once, claim two orders | a payment counts only for the order code in its memo (`test/checker.test.js`, `test/demo.test.js` "wrong-code…") | someone who knows an order code can pay that order (it is an identifier, not a secret) |
| **Someone guessing order codes** | find other people's orders | 8 random characters (~40 bits) from `crypto.getRandomValues`, not sequential (`newOrderCode`, `test/zip321.test.js` "order codes are random…") | — |
| **A wallet that drops the memo** | — (accident) | the payment is shown as `no order code`, never counted for an order (`test/demo.test.js` "no-memo") | the seller must match it by hand |
| **Other users on the seller's computer** | read the viewing key | no `--ufvk` flag (`ps`); key file must be chmod 600; env variable removed before child processes; watch-only folder 0700 (`server/config.js`, `server/wallet.js`, `test/config.test.js`) | `zcash-devtool init-fvk` takes the key only as an argument, so it is visible in `ps` for a few seconds during the one-time import |
| **Logs, error messages, API replies** | leak the key | every zcash-devtool error and `/api/health` reply is redacted (`redact`, `test/config.test.js` "a failing zcash-devtool never puts the key in the error") | a key printed in a format other than `uview…` would not be recognised |
| **A malicious web page in the seller's browser** | read the checker's answers on 127.0.0.1, also through DNS rebinding | the checker answers only requests addressed to `127.0.0.1:<port>` or `localhost:<port>` (421 otherwise), sends no CORS headers, so other sites cannot read its replies; it accepts only `GET`/`HEAD`, changes nothing (no write endpoint), validates order codes and amounts, and sends `Content-Security-Policy: default-src 'self'`, `frame-ancestors 'none'`, `nosniff`, `no-referrer` (`server/server.js`; `test/demo.test.js` "checker answers only requests addressed to 127.0.0.1…") | another page can still make the checker do a status lookup it cannot read |
| **Path traversal on the checker** | read files outside `web/` | paths are resolved and must stay inside `web/` (`test/checker.test.js` "demo server: serves the page and the status API, refuses bad input") | — |
| **Stored-data tampering (XSS)** | inject HTML via the sales log | the log is validated on read (`parseSales`) and rendered with `textContent` only (`web/app.js`, `test/zip321.test.js`) | — |
| **Spreadsheet formula injection** | a CSV cell that runs as a formula | cells starting with `= + - @`, tab or CR get an apostrophe (`csvCell`, `test/zip321.test.js`) | — |
| **Bad settings** | `--confirmations abc` gives NaN and nothing is ever paid | every number is validated at start, exit code 1 (`server/config.js`, `test/config.test.js`) | — |
| **lightwalletd operator** (`testnet.zec.rocks` by default) | learn about the seller | never gets the viewing key; compact blocks are decrypted locally | sees the seller's IP and sync timing, and, through `enhance`, which txids belong to the seller. Use `--server host:port` with your own lightwalletd. |
| **GitHub Pages** | see invoices | serves static files only; the invoice is in the URL fragment, which is never sent | sees that someone loaded the page |

## Out of scope
- A compromised seller computer: whoever controls it can read the viewing key and the wallet.
- A compromised browser extension on the seller's or the buyer's side: it can rewrite the
  page and the QR code. (A separate check of the QR against the seller's record, as in tools
  like ZecGuard, would help; not built.)
- Mainnet operation and production-grade wallet software: zcash-devtool is a developer tool.

## Reporting
Open an issue on the repository. Do not post keys or seed phrases anywhere, including issues.

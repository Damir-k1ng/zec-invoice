# ZEC Invoice

[![test](https://github.com/Damir-k1ng/zec-invoice/actions/workflows/test.yml/badge.svg)](https://github.com/Damir-k1ng/zec-invoice/actions/workflows/test.yml)
[![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/Damir-k1ng/zec-invoice)

**Get paid in Zcash by QR code. The payment stays private, and it finds its order by itself.**

A payment-link generator stops at the QR code. ZEC Invoice also closes the loop: every invoice
carries a random order code in the **encrypted memo**, and a watch-only checker that holds
**only the seller's viewing key** finds the payment by that code and marks the invoice
**Paid ✓**. No screenshots from buyers, no manual matching, no spending key on any server.

Built at **Zcash Build Weekend** (19–20 December 2026, UTC+5) ·
Category: **Payments, Finance & Commerce** · Network: **Zcash testnet (NU8)**

### Judge quick start
Needs [Node.js](https://nodejs.org) 22.13+ and nothing else (no npm dependencies):

```sh
git clone https://github.com/Damir-k1ng/zec-invoice && cd zec-invoice
npm test        # 77 tests
npm run demo    # open http://localhost:8787, create an invoice, watch it turn Paid (simulated),
                # then press the "try to cheat" buttons
```

- **Evidence:** [PROOF.md](PROOF.md) lists every real testnet payment. Re-check them on chain
  yourself with `npm run verify` (needs zcash-devtool, see section 4): it rebuilds a
  watch-only wallet from the demo shop's **published testnet viewing key** and checks each
  claim.
- **Threat model:** [SECURITY.md](SECURITY.md).

- **Live app (no install):** <https://damir-k1ng.github.io/zec-invoice/>
- **Demo video (70 seconds):** <https://youtu.be/6r8OWkt1SbQ>
- **Real testnet payments:** 6 payments to the demo shop (paid, top-up, underpaid, overpaid,
  no memo), all re-checked on chain by `npm run verify`: **all claims hold** ([PROOF.md](PROOF.md))

<p align="center">
  <img src="docs/real-payment-paid.png" width="360" alt="A real testnet invoice marked Paid with 32 confirmations">
</p>

## 1. Team
- **Damir Nurkenov**, solo builder

## 2. Project description

### The problem
A small seller (a shop, a freelancer, a musician selling songs) who wants to accept
Zcash runs into two problems:

1. **Which payment is for which order?** Shielded payments are private, so the seller
   sees "0.01 ZEC arrived", not who paid it or for what. Today that means asking every
   buyer for a screenshot and checking each one by hand.
2. **Privacy is easy to lose.** Paying to a transparent address, or putting a name or a
   phone number in the memo, leaks exactly what Zcash protects.

### The solution
ZEC Invoice turns every sale into an invoice with its own random order code:

1. The seller enters an amount and what it is for. The page shows a **QR code** with a
   standard **ZIP-321 payment request**: the seller's shielded address, the amount, and
   the order code in the **encrypted memo**.
2. The buyer scans it with any Zcash wallet (or opens the link) and pays.
3. A small **watch-only checker** next to the seller's wallet uses only the **viewing
   key**. It finds the incoming payment, reads the order code from the memo, checks the
   amount, waits for confirmations, and the invoice turns **Paid ✓** by itself.

No accounts, no server-side database, no payment processor, and no third party ever sees
the seller's sales: the chain only holds an encrypted note, and the viewing key stays on the
seller's computer.

| | Plain payment-link / QR generator | ZEC Invoice |
|---|---|---|
| ZIP-321 QR code and link | ✅ | ✅ |
| Knows which payment belongs to which order | ❌ the seller matches by hand | ✅ order code in the encrypted memo |
| Confirms payment automatically | ❌ | ✅ waiting → mined → paid, underpaid, split payments |
| Keys it needs | none | the **viewing key** only (cannot spend) |
| Refuses addresses that would make the sale public | varies by tool | ✅ transparent and Orchard-less addresses refused |


```
 Seller's browser                       Buyer's wallet                 Zcash testnet
┌──────────────────────┐   QR / link   ┌──────────────┐   shielded    ┌────────────┐
│ web/ invoice page    │ ───────────▶  │ pays the     │ ────────────▶ │ encrypted  │
│ ZIP-321 + order code │   zcash:…     │ ZIP-321 URI  │   tx + memo   │ note       │
└─────────┬────────────┘               └──────────────┘               └─────┬──────┘
          │ GET /api/invoices/ZI-…                                          │
          ▼                                                                 │ lightwalletd
┌──────────────────────┐  init-fvk / sync / enhance  ┌───────────────┐      │ (zec.rocks)
│ server/ checker      │ ──────────────────────────▶ │ zcash-devtool │ ◀────┘
│ 127.0.0.1 only       │ ◀── wallet DB (notes+memos) │ watch-only    │
└──────────────────────┘                             └───────────────┘
```

## 3. Zcash integration

| What | How |
|---|---|
| **Unified Addresses decoded under ZIP 316** | The page runs the ZIP 316 decoding procedure in the browser: Bech32m (no 90-character limit), 5-to-8-bit conversion with a zero tail, **F4Jumble⁻¹** (BLAKE2b with the `UA_F4Jumble_H` / `UA_F4Jumble_G` personalizations, written out because neither Web Crypto nor Node expose BLAKE2b personalization), the 16-byte HRP padding check, canonical compactSize typecodes and lengths in strictly ascending order, receiver lengths, no MUST-understand metadata in a Revision 0 address, not both P2PKH and P2SH, at least one shielded receiver. Tested against **all 60 Unified Address vectors** of `zcash/zcash-test-vectors`, receiver by receiver. |
| **Orchard receiver required** | An invoice address must contain an **Orchard** receiver. Transparent `t…` / `tex1…` addresses are refused (the payment would be public). Sapling-only `zs…` addresses and Unified Addresses with only Sapling and transparent receivers are refused too: **NU8 forbids a net deposit into the Sapling pool**, so the payer would hit that rule or fall back to the transparent receiver. |
| **ZIP-321 payment requests** | `zcash:<address>?amount=…&memo=<base64url>&message=…`, built in `web/zip321.js`: amounts in zatoshis (no floating point), memo as base64url without padding, at most 512 bytes, checked against the ZIP-321 example. The same URI goes into the QR code, the "Open in wallet" link and the "Copy payment request" button. |
| **Encrypted memo as the order link** | The memo is `ZEC Invoice ZI-XXXX-XXXX`: a random 8-character code (about 40 bits, no look-alike characters). Nothing else about the order goes on chain. |
| **Viewing key, never a spending key** | The checker imports the seller's **Unified Full Viewing Key** with `zcash-devtool wallet init-fvk`. It can see incoming payments and can never spend. |
| **Reading the payments** | After each `sync`, the checker runs `zcash-devtool wallet enhance`, because compact blocks carry the note value but not the memo. It then reads `v_tx_outputs` / `v_transactions` from the wallet database (`zcash_client_sqlite`): incoming outputs only, change and self-transfers excluded, ZIP 302 text memos decoded. |
| **Payment rules** | `waiting` → `mined` (in a block) → `paid` after 3 confirmations (configurable). Several payments for one order add up, a short payment shows as `underpaid`, and a payment with another order code never marks this one paid. |
| **NU8 / Ironwood** | Tested on testnet after NU8 activation (block 4,726,000). The real payment went through the new **Ironwood** shielded pool, and the checker matched it like any other shielded note. |

### Real testnet run
On 19 December 2026, on Zcash testnet, with two wallets on a MacBook (a buyer and a shop):

| Step | Transaction | Block |
|---|---|---|
| Buyer wallet funded by the Valar testnet faucet (0.125 TAZ) | `c6e575d612b8ed26139cf9fdbb97c536d46c6cf6fcc5ae1895f971f38796aa85` | before 4,762,538 |
| Buyer pays invoice `ZI-5WPV-5YUU`: 0.01 TAZ, memo `ZEC Invoice ZI-5WPV-5YUU`, **Ironwood** pool, fee 0.00002 TAZ, paid with `zcash-devtool wallet pay --payment-uri` and the exact URI from the page | `884162922cb9435ad3a116ebe917af6d7490b4e92e2934e6e4fd12def5f98b30` | 4,762,675 |

The checker, holding only the shop's viewing key, logged:

```
Synced to block 4762706: 1 incoming payment(s)
  ZI-5WPV-5YUU · 0.01 · block 4762675, 32 conf. · tx 884162922cb9…
```

and the invoice page switched to **Paid ✓ 0.01 TAZ · 32 confirmations** (screenshot above).

### What we learned on the way
- **NU8 needs a current wallet.** A `zcash-devtool` built before NU8 still syncs, but the
  network rejects its transactions ("transaction uses an incorrect consensus branch
  id"). The fix is to build it from `main`. One public faucet failed for the same reason
  during the event.
- **Memos are not in compact blocks.** A plain `sync` finds the note and its value but
  not its memo, so the first version saw "1 incoming payment" without an order code. The
  checker now runs `wallet enhance` after every sync.

## 4. Installation

| You want to… | You need |
|---|---|
| use the invoice page | nothing: open the [live app](https://damir-k1ng.github.io/zec-invoice/) |
| run the tests or the demo | [Node.js](https://nodejs.org) **22.13+** (no npm dependencies) |
| check real testnet payments | Node.js 22.13+, [Rust](https://rustup.rs), and **zcash-devtool built from `main`** |

```sh
git clone https://github.com/Damir-k1ng/zec-invoice
cd zec-invoice
npm test          # 77 tests, no install step
```

The page is static HTML, CSS and JavaScript with no build step and no external requests:
the QR library ([qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator),
MIT) is vendored in `web/vendor/`.

For real payments, build the wallet tool (about 20 minutes on a 2015 MacBook Pro). The real
run in this README used commit `8bb13783` of zcash-devtool `main` (17 December 2026, NU8-aware);
pin it for the same result:

```sh
cargo install --git https://github.com/zcash/zcash-devtool --rev 8bb1378341765f2f0c88499a0b35581f24c905c1 --features qr zcash-devtool
export ZCASH_DEVTOOL=$HOME/.cargo/bin/zcash-devtool
```

## 5. Running

### A. Demo, no wallet needed (the fastest way to see everything)
```sh
npm run demo
```
Open <http://localhost:8787>, paste any testnet Unified Address (for example the shop
address at the end of this section), enter `0.01` and press **Create invoice**. A
simulated payment appears after 15 s and is confirmed after about 35 s. Every status says
*demo, simulated*.

Then use the **Demo: try to cheat** panel under the status. Each button replays the invoice
with another payment, and the verdict comes from the same matching code that judges real
payments:

| Button | What the simulated buyer does | Result |
|---|---|---|
| Pay in full | pays the amount with the invoice's memo | mined → **paid** |
| Pay half | pays 50 % | **underpaid**, forever |
| Pay half, then the rest | two payments with the same order code | underpaid → mined → **paid** |
| Edit the amount in the link | changes the amount in their copy of the link to 10 % | **underpaid** |
| Use another order's code | pays in full, memo of a different order | **waiting**: not counted |
| Pay without a memo | pays in full, no memo | **waiting**: not counted |

The panel lists what the wallet saw and whether each payment counted for this order.

### B. Real testnet payments
1. **Two testnet wallets.** The quickest way is
   [`zcash-testnet-wallet`](https://github.com/anukulpandey/zcash-testnet-wallet) with the
   fresh build from step 4 (`ZCASH_DEVTOOL` set):
   ```sh
   npx zcash-testnet-wallet --no-fund                    # buyer: prints a utest1… address
   npx zcash-testnet-wallet --dir ~/zec-shop --no-fund   # shop: prints its utest1… address
   ```
   Fund the buyer at a testnet faucet, for example <https://faucet.testnet.valargroup.dev/>.
2. **Start the checker with the shop's viewing key.** The key is never accepted on the
   command line (`ps` would show it to other users). Either keep it in this shell:
   ```sh
   export ZEC_INVOICE_UFVK=$(npx zcash-testnet-wallet viewkey --dir ~/zec-shop)
   npm start
   ```
   or in a file that only you can read (the checker refuses the file otherwise):
   ```sh
   mkdir -p ~/.zec-invoice && (umask 077; npx zcash-testnet-wallet viewkey --dir ~/zec-shop > ~/.zec-invoice/ufvk)
   ZEC_INVOICE_UFVK_FILE=~/.zec-invoice/ufvk npm start
   ```
   It prints `Viewing key imported (watch-only…)`, then a line whenever the payments change.
3. **Create an invoice** at <http://127.0.0.1:8787> for the shop address and press
   **Copy payment request**.
4. **Pay it from the buyer wallet** with the copied URI (`pbpaste` reads the clipboard on
   macOS):
   ```sh
   W=~/.zcash-testnet-wallet/wallet
   $ZCASH_DEVTOOL wallet -w $W upgrade -i $W/identity.txt   # once, if the wallet is older
   $ZCASH_DEVTOOL wallet -w $W sync
   $ZCASH_DEVTOOL wallet -w $W pay -i $W/identity.txt --payment-uri "$(pbpaste)"
   ```
   Answer `y`. Proving takes a minute or two on old hardware.
5. **Watch the invoice:** *Payment found in block …* after the next block, then
   **Paid ✓** after 3 confirmations (about 4 minutes on testnet).

Checker options, all checked at start (a bad value stops the checker with a message and exit
code 1):

| Option | Environment | Default | Allowed |
|---|---|---|---|
| `--port` | `PORT` | 8787 | whole number 1–65535 |
| `--confirmations` | `ZEC_INVOICE_CONFIRMATIONS` | 3 | whole number 1–100 |
| `--sync-seconds` | `ZEC_INVOICE_SYNC_SECONDS` | 20 | whole number 5–3600 |
| `--birthday` | `ZEC_INVOICE_BIRTHDAY` | wallet default | whole number ≥ 1 |
| `--server` | `ZEC_INVOICE_SERVER` | `zecrocks` | `zecrocks`, `ywallet` or `host:port` |
| `--demo` | `ZEC_INVOICE_DEMO=1` | off | |
| | `ZEC_INVOICE_UFVK` or `ZEC_INVOICE_UFVK_FILE` | | the viewing key (one of the two) |
| | `ZCASH_DEVTOOL` | `zcash-devtool` on `PATH` | path to the binary |

The checker always listens on `127.0.0.1`.

### C. Page only
The [live app](https://damir-k1ng.github.io/zec-invoice/) (or
`python3 -m http.server 8000 --directory web`) creates invoices, QR codes and customer
links. Without a checker, the status says that the seller's checker confirms the order.
**Copy link for the customer** opens the same invoice on the buyer's phone: the invoice
travels in the URL fragment (`#…`), which browsers never send to a server.
`npm run pages` publishes `web/` to the `gh-pages` branch.

**Sales on this device:** invoices created on the seller's device are listed under the form
(order code, amount, status, time). The list is kept only in that browser's `localStorage`,
is never sent anywhere, and **Clear** deletes it. Demo payments are marked *(demo)*.
**Export CSV** downloads it with the txids, for a spreadsheet or an accountant. Cells that a
spreadsheet would run as a formula (starting with `=`, `+`, `-`, `@`) get a leading
apostrophe.

**Alerts:** when an invoice turns paid, the seller's page beeps and the tab title changes;
**🔔 Alert me when paid** also turns on system notifications.

**For an accountant:** give them the shop's viewing key and the CSV. With
`npm run verify` (or the checker) they can confirm every sale on chain themselves, and they
cannot spend anything. The key shows them the shop wallet's whole history, incoming and
outgoing, so use a wallet that is only for the shop.

Shop address used in the real run (testnet):
`utest1j8rm2x2dyaddncrk8fyyzkjkmz4mv5es56zs64qfgztqt8jnsdxawc339j056dtr48jvxf6v5z2sx7rze0rt9ldpa62syjxmmr0a9hv7tr6sxtl5ldfrx0pglagh7vn56jn8uejcvjqv9ztnrjkjws0mq67wp9mr6kqkhlyshajslq7eavtgkqaqkzzdkyyjjrjhz5j385k65cvx329`

## 6. Testing
```sh
npm test
```
77 tests with Node's built-in test runner, no dependencies. GitHub Actions runs them on
Node 22 and 24 for every push (badge at the top).

- **Demo scenarios and host check** (`test/demo.test.js`, 8 tests): pay, underpay, top-up,
  edited link, another order's code and no memo end in the statuses in the table above;
  switching scenario restarts the clock; unknown scenarios are refused by the server; the
  checker refuses requests for any host name other than `127.0.0.1` / `localhost` (DNS
  rebinding).
- **Evidence check** (`test/verify.test.js`, 8 tests): claims hold, fail on a wrong status,
  amount or missing txid; unmatched payments; malformed claims fail; the committed
  `proof/evidence.json` is well-formed and holds no key except a testnet one; a published key
  must be a testnet viewing key; `verify` exits 2 when it cannot check;
  `npm run testnet-cases --dry-run` plans the four edge cases and sends nothing.
- **Unified Address decoding** (`test/zip316.test.js`, 10 tests): BLAKE2b digests (checked
  against Python's `hashlib.blake2b`, with and without personalization); the F4Jumble
  vectors and **all 60 Unified Address vectors** from
  [zcash-test-vectors](https://github.com/zcash/zcash-test-vectors), every receiver compared
  byte for byte; the two real testnet addresses; one refused address for each ZIP 316 rule
  (wrong HRP padding, order, duplicates, P2PKH + P2SH, no shielded receiver, MUST-understand
  metadata, wrong receiver length, truncation, metadata only, non-canonical compactSize,
  non-zero tail bits); unknown typecodes ignored; Orchard-less addresses refused.
- **Settings and the viewing key** (`test/config.test.js`, 15 tests): whole-number parsing
  (empty, letters, 0, negative, fractions, exponents, too large); flags, environment and
  defaults; the real checker exiting with code 1 on `--confirmations abc` and friends;
  `--ufvk` refused without echoing the key; the key file (chmod 600 accepted, 644 refused,
  missing file, folder, both sources set); redaction of the key in a failing
  zcash-devtool's stderr and command line; the watch-only folder created 0700; the bounded
  demo memory (1,000 orders, oldest forgotten) and demo timing.
- **Invoice logic** (`test/zip321.test.js`, 25 tests): a real testnet Unified Address
  from zcash-devtool; transparent and Sapling-only addresses refused; typos caught by the
  Bech32m checksum; amounts parsed into zatoshis without floating point; the base64url
  memo checked against the ZIP-321 example; 1,000 random order codes, all distinct and
  readable; ZIP-321 URIs built and parsed back, including UTF-8 memos; the 512-byte memo
  limit; shared invoice links, with tampered links refused; the sales log (newest first,
  status never goes back, capped at 200, tampered storage ignored, txids kept) and the CSV
  export with formula cells neutralised.
- **Payment checker** (`test/checker.test.js`, 11 tests): ZIP 302 memo decoding; outputs
  grouped by transaction; `waiting` / `underpaid` / `mined` / `paid`, including split
  payments, overpayment, unmined payments and payments for other orders; reading a
  wallet database with change excluded; the HTTP server in demo mode (security headers,
  bad order codes and amounts, path traversal, wrong methods).

The full path was also tested by hand on testnet (see [Real testnet run](#real-testnet-run))
and in a headless browser: the QR code decodes to exactly the payment request, and the
copy button puts exactly that URI on the clipboard.

<p align="center">
  <img src="docs/form-checks.png" width="360" alt="The form refuses a transparent address and a zero amount">
  &nbsp;
  <img src="docs/demo-phone.png" width="240" alt="Demo mode on a phone: Paid after 3 simulated confirmations">
</p>

## 7. Privacy and security

### What Zcash provides
- **Encrypted notes and memos.** The amount, the recipient and the memo (with the order
  code) are encrypted on chain. Only holders of the recipient's viewing key can read them.
- **Hidden sender and amount.** A shielded payment does not reveal on chain who paid or how
  much. The real payment in this README went through the Ironwood shielded pool.

### What depends on this app and on the servers it uses
- **The lightwalletd server sees the seller.** The checker syncs through
  `testnet.zec.rocks` by default: that server sees the seller's IP address and when and how
  often the wallet syncs. It never receives the viewing key: compact blocks are downloaded
  and decrypted on the seller's computer. But `enhance` then asks the server for the full
  transactions of the seller's new notes by txid, so **the server can tell which
  transactions belong to the seller** (not their amounts or memos, which stay encrypted).
  Use `--server host:port` with your own lightwalletd to avoid this.
- **The viewing key reveals the wallet's whole history**: every incoming payment (amounts,
  memos, times) and, because a *full* viewing key also holds the outgoing viewing key, what
  that wallet sent. It cannot spend. zcash-devtool's `init-fvk` needs a full viewing key (an
  incoming-only UIVK is not accepted), so give the checker the key of a wallet that is used
  only for the shop. Treat it as private: the checker accepts it only from
  `ZEC_INVOICE_UFVK` or a chmod-600 `ZEC_INVOICE_UFVK_FILE`, removes the variable from its
  environment before starting zcash-devtool, hides the key in every error, log line and
  `/api/health` reply, and creates the watch-only wallet folder (which stores the key) with
  mode 0700.
- **The order code is an identifier, not a secret.** About 40 random bits: enough that two
  orders do not collide by chance, but anyone with the invoice link knows it. It only links a
  payment to an order. Knowing it lets someone pay that invoice, nothing more; it gives no
  access to the wallet or to other orders.
- **Nothing personal on chain.** The memo holds only the order code. The description goes
  into the ZIP-321 `message`, which only the payer's wallet shows and which is not part of
  the transaction.
- **Shielded only.** Transparent and Orchard-less addresses are refused with an
  explanation, so a seller cannot make sales public by accident.
- **No server holds invoices.** Invoices live in the URL fragment, which browsers never send
  to any server. GitHub Pages only serves static files. The sales log stays in the seller's
  browser.
- **The checker stays local.** It listens on `127.0.0.1` only, answers only requests
  addressed to `127.0.0.1` or `localhost` (against DNS rebinding), serves only the `web/` folder
  (path traversal refused, and tested), accepts only `GET` and `HEAD`, validates the order
  code format and the amount, and sends a strict `Content-Security-Policy`
  (`default-src 'self'`, no inline scripts) together with `nosniff`, `no-referrer` and
  `frame-ancestors 'none'`.
- **The page loads nothing from other sites** (no CDN, analytics or web fonts), and builds
  the sales table with `textContent` only.
- **Mainnet looks different.** A `u1…` address switches the banner to red and the unit to
  ZEC. On testnet the banner warns that TAZ has no value.
- **No secrets in the repository.** `.gitignore` keeps wallets, keys and `.env` files out.
  The test key in `test/config.test.js` is a made-up string that is not a real key.

## 8. Limitations
- **Testnet only so far.** Mainnet addresses are recognised and labelled, but the full flow
  was tested only on testnet.
- **zcash-devtool is a developer tool**, "not production-ready" by its own README. A real
  shop would need a production light-wallet backend (for example `zcash_client_backend`
  used directly).
- **The viewing key is visible in `ps` once, during the first import.** zcash-devtool's
  `init-fvk` (and `import-ufvk`) accept the key only as a command-line argument: there is no
  stdin or environment option (checked in its source, `src/commands/wallet/init_fvk.rs`).
  The import runs once, for a few seconds, when the watch-only wallet is created; later
  syncs do not pass the key.
- **No mempool stage.** A payment shows up once it is mined (about 75 s on testnet).
  lightwalletd has `GetMempoolStream` / `GetMempoolTx`, but zcash-devtool has no command
  that lets a watch-only wallet read the mempool, and decoding mempool transactions here
  would mean a gRPC client plus note decryption. So there is no `pending` status.
- **No sales accounting on a server**, on purpose: nothing about the seller's sales is
  stored outside the seller's own devices. The only list is the optional log in the seller's
  browser, which is lost if the browser data is cleared.
- **The checker runs on the seller's computer.** By design, the public page cannot confirm
  payments by itself: otherwise the viewing key would have to live on a server.
- **The buyer must keep the memo.** A wallet that drops or edits the memo pays without an
  order code. The checker then logs the payment as `no order code` and the invoice stays
  waiting. Not every wallet supports ZIP-321 memos yet.
- **The amount comes from the seller's own invoice.** A buyer who edits their copy of the
  link to a lower amount shows up as `underpaid` on the seller's screen.
- **Address checks stop short of curve arithmetic.** The ZIP 316 structure and the presence
  of an Orchard receiver are checked, but not that the Sapling or Orchard receiver is a valid
  curve point, which ZIP 316 also requires of a Consumer. Revision 2 addresses (`zu…`,
  `tu…`, still a draft) are not accepted yet.
- **One address for all invoices.** Orders are told apart only by the memo, and every
  buyer sees the same shop address. zcash-devtool can derive a fresh Orchard address per
  invoice from the viewing key (`wallet gen-addr --pool orchard`), which would add a second
  way to match payments and keep buyers unlinkable; that is not built yet.
- **No fiat prices.** A price in KZT or USD would need an exchange-rate request from the page,
  and testnet TAZ has no price.
- **One account per checker**, and no refunds or invoice expiry yet.

## 9. Demo
- **Video (70 seconds):** <https://youtu.be/6r8OWkt1SbQ>
- **Live app:** <https://damir-k1ng.github.io/zec-invoice/>
- **Without a wallet:** `npm run demo`

## 10. Existing work and AI assistance
- **Before the event:** nothing. The repository was created on 19 December 2026, and
  every commit in it was made during Build Weekend.
- **AI assistance:** the code, the tests and this README were written with **Claude
  (Claude Code)**. Damir chose the project, ran every wallet and testnet step on his own
  MacBook, found the usability problems (the hidden payment request, the missing order
  code) and checked the result on desktop and phone.
- **Third-party work used:**
  - [zcash-devtool](https://github.com/zcash/zcash-devtool) for the wallet (`init-fvk`,
    `sync`, `enhance`, `pay`);
  - [zcash-testnet-wallet](https://github.com/anukulpandey/zcash-testnet-wallet) to create
    the testnet wallets. Its watcher showed which wallet views to read; the checker here is
    a separate implementation;
  - [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) by Kazuhiko
    Arase (MIT, vendored);
  - test vectors from [zcash-test-vectors](https://github.com/zcash/zcash-test-vectors)
    (MIT or Apache-2.0), copied into `test/vectors/zip316.json` with their source commit;
  - the ZIP 316 and ZIP 321 specifications from [zcash/zips](https://github.com/zcash/zips);
  - the Valar testnet faucet and the `testnet.zec.rocks` lightwalletd server.

## 11. License
MIT, see [LICENSE](LICENSE).

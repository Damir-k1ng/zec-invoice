# ZEC Invoice

**Get paid in Zcash by QR code. The payment stays private, and it finds its order by itself.**

Built at **Zcash Build Weekend** (19–20 December 2026, UTC+5) ·
Category: **Payments, Finance & Commerce** · Network: **Zcash testnet (NU8)**

- **Live app:** <https://damir-k1ng.github.io/zec-invoice/>
- **Demo video:** _link to the Telegram submission post_
- **Real testnet payment:** tx [`884162922cb9…f98b30`](#real-testnet-run) in block 4,762,675

<p align="center">
  <img src="docs/real-payment-paid.png" width="360" alt="A real testnet invoice marked Paid with 32 confirmations">
</p>

## 1. Team
- **Damir Kabdulla**, solo builder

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

No accounts, no database, no payment processor, and no third party ever sees the
seller's sales: the chain only holds an encrypted note, and the viewing key stays on the
seller's computer.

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
| **Shielded addresses only** | The page accepts only Unified Addresses (`u1…` / `utest1…`) and verifies their **Bech32m checksum** (ZIP 316), so a typo is caught before anyone pays. Transparent `t…` / `tex1…` addresses are refused (the payment would be public). Sapling-only `zs…` addresses are refused too, because **NU8 forbids a net deposit into the Sapling pool**. |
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
npm test          # 30 tests, no install step
```

The page is static HTML, CSS and JavaScript with no build step and no external requests:
the QR library ([qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator),
MIT) is vendored in `web/vendor/`.

For real payments, build the wallet tool (about 20 minutes on a 2015 MacBook Pro):

```sh
cargo install --git https://github.com/zcash/zcash-devtool --features qr zcash-devtool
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

### B. Real testnet payments
1. **Two testnet wallets.** The quickest way is
   [`zcash-testnet-wallet`](https://github.com/anukulpandey/zcash-testnet-wallet) with the
   fresh build from step 4 (`ZCASH_DEVTOOL` set):
   ```sh
   npx zcash-testnet-wallet --no-fund                    # buyer: prints a utest1… address
   npx zcash-testnet-wallet --dir ~/zec-shop --no-fund   # shop: prints its utest1… address
   ```
   Fund the buyer at a testnet faucet, for example <https://faucet.testnet.valargroup.dev/>.
2. **Start the checker with the shop's viewing key** (it stays in this shell):
   ```sh
   export ZEC_INVOICE_UFVK=$(npx zcash-testnet-wallet viewkey --dir ~/zec-shop)
   npm start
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

Checker options: `--port 8787`, `--confirmations 3`, `--sync-seconds 20`,
`--server zecrocks|host:port`, `--birthday <height>`, or the environment variables
`ZEC_INVOICE_UFVK`, `ZEC_INVOICE_BIRTHDAY`, `ZEC_INVOICE_CONFIRMATIONS`,
`ZEC_INVOICE_SERVER` and `ZCASH_DEVTOOL`.

### C. Page only
The [live app](https://damir-k1ng.github.io/zec-invoice/) (or
`python3 -m http.server 8000 --directory web`) creates invoices, QR codes and customer
links. Without a checker, the status says that the seller's checker confirms the order.
**Copy link for the customer** opens the same invoice on the buyer's phone: the invoice
travels in the URL fragment (`#…`), which browsers never send to a server.
`npm run pages` publishes `web/` to the `gh-pages` branch.

Shop address used in the real run (testnet):
`utest1j8rm2x2dyaddncrk8fyyzkjkmz4mv5es56zs64qfgztqt8jnsdxawc339j056dtr48jvxf6v5z2sx7rze0rt9ldpa62syjxmmr0a9hv7tr6sxtl5ldfrx0pglagh7vn56jn8uejcvjqv9ztnrjkjws0mq67wp9mr6kqkhlyshajslq7eavtgkqaqkzzdkyyjjrjhz5j385k65cvx329`

## 6. Testing
```sh
npm test
```
30 tests with Node's built-in test runner, no dependencies:

- **Invoice logic** (`test/zip321.test.js`, 19 tests): a real testnet Unified Address
  from zcash-devtool; transparent and Sapling-only addresses refused; typos caught by the
  Bech32m checksum; amounts parsed into zatoshis without floating point; the base64url
  memo checked against the ZIP-321 example; 1,000 random order codes, all distinct and
  readable; ZIP-321 URIs built and parsed back, including UTF-8 memos; the 512-byte memo
  limit; shared invoice links, with tampered links refused.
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
- **Only a viewing key.** The checker can see incoming payments and can never spend. The
  spending key stays in the seller's wallet, encrypted by zcash-devtool.
- **Nothing personal on chain.** The memo holds only a random order code. The
  description goes into the ZIP-321 `message`, which only the payer's wallet shows and
  which is not part of the transaction.
- **Shielded only.** Transparent addresses are refused with an explanation, so a seller
  cannot make sales public by accident.
- **No server holds invoices.** Invoices live in the URL fragment, which browsers never
  send to any server. GitHub Pages only serves static files.
- **The checker stays local.** It listens on `127.0.0.1` only, serves only the `web/`
  folder (path traversal refused, and tested), accepts only `GET` and `HEAD`, validates
  the order code format and the amount, and sends a strict `Content-Security-Policy`
  (`default-src 'self'`, no inline scripts) together with `nosniff`, `no-referrer` and
  `frame-ancestors 'none'`.
- **The page loads nothing from other sites**: no CDN, no analytics, no web fonts.
- **Mainnet looks different.** A `u1…` address switches the banner to red and the unit to
  ZEC. On testnet the banner warns that TAZ has no value.
- **No secrets in the repository.** `.gitignore` keeps wallets, keys and `.env` files out.

## 8. Limitations
- **Testnet only so far.** Mainnet addresses are recognised and labelled, but the full
  flow was tested only on testnet.
- **zcash-devtool is a developer tool**, "not production-ready" by its own README. A real
  shop would need a production light-wallet backend (for example `zcash_client_backend`
  used directly).
- **The checker runs on the seller's computer.** By design, the public page cannot
  confirm payments by itself: otherwise the viewing key would have to live on a server.
- **The buyer must keep the memo.** A wallet that drops or edits the memo pays without an
  order code. The checker then logs the payment as `no order code` and the invoice stays
  waiting. Not every wallet supports ZIP-321 memos yet.
- **The amount comes from the seller's own invoice.** A buyer who edits their copy of the
  link to a lower amount shows up as `underpaid` on the seller's screen.
- **No mempool stage.** A payment appears once it is mined (about 75 s on testnet).
- **The address check is syntactic.** It verifies the Unified Address encoding and
  checksum, not which receivers the address contains. A Unified Address without an
  Orchard receiver could still be hard to pay after NU8.
- **One account per checker**, and no refunds, invoice expiry or fiat prices yet.

## 9. Demo
- **Video:** _link to the Telegram submission post_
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
  - the Valar testnet faucet and the `testnet.zec.rocks` lightwalletd server.

## 11. License
MIT, see [LICENSE](LICENSE).

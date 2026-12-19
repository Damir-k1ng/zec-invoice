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
- Shielded (unified / Orchard / Sapling) addresses only; transparent `t…`
  addresses are rejected.
- ZIP-321 payment URIs with `amount` and base64url `memo`.
- Payment detection with a viewing key via `zcash-devtool` (watch-only — no
  spending key is ever used by the project).
- Real testnet transactions: _txids will be listed here_.

## 4. Installation
_To be completed._

## 5. Running
_To be completed._

## 6. Testing
_To be completed._

## 7. Privacy and security
- No spending keys in the project, only a viewing key.
- The memo carries only a random order code — no names, phones or emails.
- No buyer data is stored.
- No secrets in this repository (see `.gitignore`).

## 8. Limitations
_To be completed._

## 9. Demo
- Video: _link_
- App: _GitHub Pages link_

## 10. Existing work and AI assistance
Before the event: nothing. Everything in this repository was written during
Build Weekend. Code was written with the help of Claude (Claude Code).

## 11. License
MIT

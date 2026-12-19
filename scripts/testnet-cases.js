#!/usr/bin/env node
// Pays real testnet invoices from the buyer wallet, one case after another, so the evidence in
// PROOF.md covers more than the happy path. Testnet only: it refuses any other network.
//
//   export ZCASH_DEVTOOL=$HOME/.cargo/bin/zcash-devtool
//   npm run testnet-cases              (add --dry-run to only print what it would do)
//
// Cases (about 0.045 TAZ plus fees, about 25 minutes; each spend waits until the previous
// change has the 3 confirmations zcash-devtool needs):
//   topup     invoice 0.02, paid 0.01 + 0.01 with the same order code  -> paid
//   underpay  invoice 0.02, paid 0.005                                 -> underpaid
//   overpay   invoice 0.01, paid 0.015                                 -> paid
//   no-memo   0.005 sent to the shop with no memo                      -> no order code, pays nothing
//
// At the end it prints a JSON block to add to proof/evidence.json, and writes the same to
// proof/testnet-cases-<time>.json. Nothing here touches the shop wallet or any key file.
"use strict";
const { execFile } = require("node:child_process");
const { writeFileSync } = require("node:fs");
const { homedir } = require("node:os");
const { join } = require("node:path");
const Z = require("../web/zip321.js");
const evidence = require("../proof/evidence.json");

const args = process.argv.slice(2);
const DRY = args.includes("--dry-run");
const opt = (n, d) => (args.indexOf(n) >= 0 ? args[args.indexOf(n) + 1] : d);
const DEVTOOL = process.env.ZCASH_DEVTOOL || "zcash-devtool";
const W = opt("--wallet", join(homedir(), ".zcash-testnet-wallet", "wallet"));
const ID = opt("--identity", join(W, "identity.txt"));
const SHOP = evidence.shop_address;
const FEE_MARGIN = 100000; // 0.001 TAZ: well above a ZIP 317 fee for these small payments
const WAIT_MINUTES = 25;

if (!Z.checkAddress(SHOP).ok || Z.checkAddress(SHOP).network !== "testnet") {
  console.error("The shop address in proof/evidence.json is not a valid testnet address. Stopping.");
  process.exit(2);
}

function devtool(cmdArgs, input = "") {
  return new Promise((resolve, reject) => {
    const p = execFile(DEVTOOL, ["wallet", "-w", W, ...cmdArgs], { timeout: 20 * 60 * 1000, maxBuffer: 64 << 20 }, (err, stdout, stderr) =>
      err ? reject(new Error(String(stderr || err.message).trim().split("\n").slice(-3).join(" "))) : resolve(String(stdout)));
    p.stdin.end(input);
  });
}

async function spendable() {
  await devtool(["sync"]);
  const b = JSON.parse((await devtool(["balance", "--json"])).trim().split("\n").pop());
  return { zats: (b.sapling_spendable || 0) + (b.orchard_spendable || 0) + (b.ironwood_spendable || 0), tip: b.chain_tip_height };
}

// Waits until the buyer wallet can spend `need` zatoshis (the last change has enough confirmations).
async function waitSpendable(need) {
  const until = Date.now() + WAIT_MINUTES * 60 * 1000;
  for (;;) {
    const s = await spendable();
    if (s.zats >= need) return s;
    if (Date.now() > until) throw new Error(`still only ${s.zats / 1e8} TAZ spendable after ${WAIT_MINUTES} minutes`);
    console.log(`  waiting for change to confirm: ${s.zats / 1e8} TAZ spendable at block ${s.tip}, need ${need / 1e8}…`);
    await new Promise((r) => setTimeout(r, 30000));
  }
}

const txidIn = (out) => {
  const m = out.match(/^[0-9a-f]{64}$/m);
  if (!m) throw new Error("no txid in zcash-devtool output: " + out.trim().split("\n").slice(-2).join(" "));
  return m[0];
};

async function pay(order, invoiceZats, payZats, description) {
  const uri = Z.buildPaymentUri({ address: SHOP, amount: Z.formatZec(payZats), memo: Z.memoFor(order), message: `${description} (${order})` });
  console.log(`  pay ${Z.formatZec(payZats)} TAZ for ${order} (invoice ${Z.formatZec(invoiceZats)})\n    ${uri.slice(0, 60)}…${uri.slice(-60)}`);
  if (DRY) return "dry-run";
  await waitSpendable(payZats + FEE_MARGIN);
  const txid = txidIn(await devtool(["pay", "-i", ID, "--payment-uri", uri, "--disable-confirmation"], "y\n"));
  console.log(`    sent: ${txid}`);
  return txid;
}

async function sendNoMemo(zats) {
  console.log(`  send ${Z.formatZec(zats)} TAZ to the shop with no memo`);
  if (DRY) return "dry-run";
  await waitSpendable(zats + FEE_MARGIN);
  const txid = txidIn(await devtool(["send", "-i", ID, "--address", SHOP, "--value", String(zats)], "y\n"));
  console.log(`    sent: ${txid}`);
  return txid;
}

const invoiceLink = (order, zats, description) =>
  "http://127.0.0.1:8787/" + Z.encodeInvoice({ address: SHOP, amount: Z.formatZec(zats), order, description });

async function main() {
  console.log(`Buyer wallet: ${W}\nShop: ${SHOP.slice(0, 24)}… (testnet)${DRY ? "\nDRY RUN: nothing is sent." : ""}\n`);
  if (!DRY) {
    const s = await spendable();
    console.log(`Buyer can spend ${s.zats / 1e8} TAZ at block ${s.tip}.\n`);
    if (s.zats < 4_600_000) throw new Error("not enough TAZ for all cases (about 0.046 needed); get more from a faucet");
  }
  const orders = [];
  const unmatched = [];
  const started = new Date().toISOString();

  const A = Z.newOrderCode();
  console.log(`Case topup: invoice ${A} for 0.02, paid in two halves\n  open: ${invoiceLink(A, 2_000_000, "T-shirt")}`);
  const a1 = await pay(A, 2_000_000, 1_000_000, "T-shirt");
  const a2 = await pay(A, 2_000_000, 1_000_000, "T-shirt");
  orders.push({ order: A, zats: 2_000_000, expect: "paid", txids: [a1, a2], case: "underpaid, then topped up with a second payment" });

  const B = Z.newOrderCode();
  console.log(`\nCase underpay: invoice ${B} for 0.02, paid 0.005\n  open: ${invoiceLink(B, 2_000_000, "Hoodie")}`);
  const b1 = await pay(B, 2_000_000, 500_000, "Hoodie");
  orders.push({ order: B, zats: 2_000_000, expect: "underpaid", txids: [b1], case: "paid a quarter of the invoice" });

  const C = Z.newOrderCode();
  console.log(`\nCase overpay: invoice ${C} for 0.01, paid 0.015\n  open: ${invoiceLink(C, 1_000_000, "Sticker pack")}`);
  const c1 = await pay(C, 1_000_000, 1_500_000, "Sticker pack");
  orders.push({ order: C, zats: 1_000_000, expect: "paid", txids: [c1], case: "paid more than the invoice" });

  console.log("\nCase no-memo: a payment without an order code");
  const d1 = await sendNoMemo(500_000);
  unmatched.push({ txid: d1, zats: 500_000, case: "sent without a memo: must not pay any invoice" });

  const result = { started, finished: new Date().toISOString(), orders, unmatched };
  const text = JSON.stringify(result, null, 2);
  console.log("\nDone. Add this to proof/evidence.json (or send it to whoever maintains it):\n\n" + text);
  if (!DRY) {
    const file = join(__dirname, "..", "proof", `testnet-cases-${started.replace(/[:.]/g, "-")}.json`);
    writeFileSync(file, text + "\n");
    console.log(`\nSaved: ${file}\nThe invoices turn paid / underpaid after 3 confirmations (about 4 minutes after the last payment).`);
  }
}

main().catch((e) => {
  console.error("\nStopped: " + e.message);
  process.exit(1);
});

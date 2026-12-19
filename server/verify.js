#!/usr/bin/env node
// Independent check of the evidence in proof/evidence.json:
//
//   ZEC_INVOICE_UFVK=uviewtest1… npm run verify            (or ZEC_INVOICE_UFVK_FILE=…)
//
// It builds a fresh watch-only wallet from the shop's viewing key in a temporary folder, syncs it
// from the shop's birthday height, and checks every claim in the evidence file against what the
// chain shows, using the same matching rules as the checker. It trusts nothing from this project's
// earlier runs: no cached wallet, no logs.
//
// Exit codes: 0 every claim holds, 1 at least one claim does not, 2 could not check (setup error).
"use strict";
const { mkdtempSync, rmSync, readFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const { invoiceStatus } = require("./checker.js");
const { isOrderCode } = require("../web/zip321.js");

const STATUSES = ["waiting", "underpaid", "mined", "paid"];

// Checks the claims of an evidence file against payments (as groupPayments returns them).
// Pure, so it is tested without a wallet (test/verify.test.js). Returns [{ ok, claim, detail }].
function checkEvidence(evidence, payments, required) {
  const results = [];
  const byTxid = new Map(payments.map((p) => [p.txid, p]));
  for (const c of evidence.orders || []) {
    if (!isOrderCode(c.order) || !Number.isSafeInteger(c.zats) || c.zats <= 0 || !STATUSES.includes(c.expect)) {
      results.push({ ok: false, claim: JSON.stringify(c), detail: "malformed claim" });
      continue;
    }
    const s = invoiceStatus(c.order, c.zats, payments, required);
    const missing = (c.txids || []).filter((t) => !s.txids.includes(t));
    const ok = s.status === c.expect && missing.length === 0;
    results.push({
      ok,
      claim: `${c.order} for ${c.zats / 1e8} is ${c.expect}`,
      detail: `chain says ${s.status}, received ${s.zats / 1e8}` +
        (s.height ? `, block ${s.height}, ${s.confirmations} conf.` : "") +
        (missing.length ? `; missing tx ${missing.map((t) => t.slice(0, 12) + "…").join(", ")}` : ""),
    });
  }
  for (const c of evidence.unmatched || []) {
    const p = byTxid.get(c.txid);
    const ok = !!p && !p.order && (c.zats == null || p.zats === c.zats);
    results.push({
      ok,
      claim: `tx ${String(c.txid).slice(0, 12)}… arrived without an order code and paid no invoice`,
      detail: p ? `chain says ${p.zats / 1e8} received, order code ${p.order || "none"}, block ${p.height}` : "transaction not found in the shop's wallet",
    });
  }
  return results;
}

// A key published in an evidence file must be a testnet Unified Full Viewing Key.
function publishedTestnetKey(key) {
  const { UFVK_RE } = require("./config.js");
  const k = String(key).trim();
  if (!UFVK_RE.test(k) || !k.startsWith("uviewtest1")) {
    throw new Error("shop_viewing_key in the evidence file must be a testnet viewing key (uviewtest1…).");
  }
  return k;
}

async function main() {
  const { loadUfvk, redact } = require("./config.js");
  const { WatchWallet } = require("./wallet.js");
  const file = resolve(process.argv[2] || join(__dirname, "..", "proof", "evidence.json"));
  let evidence, ufvk;
  try {
    evidence = JSON.parse(readFileSync(file, "utf8"));
    if (process.env.ZEC_INVOICE_UFVK != null || process.env.ZEC_INVOICE_UFVK_FILE != null) {
      ufvk = loadUfvk(process.env);
    } else if (evidence.shop_viewing_key) {
      // The demo shop's TESTNET viewing key, published on purpose so anyone can re-check the claims.
      // It can see the demo shop's payments and cannot spend; a mainnet key is refused here.
      ufvk = publishedTestnetKey(evidence.shop_viewing_key);
      console.log("Using the demo shop's published testnet viewing key (can see, cannot spend).");
    } else {
      ufvk = loadUfvk(process.env); // throws the "No viewing key" hint
    }
  } catch (e) {
    console.error("verify: " + redact(e.message));
    process.exit(2);
  }
  delete process.env.ZEC_INVOICE_UFVK;
  const required = evidence.confirmations || 3;
  const dir = mkdtempSync(join(tmpdir(), "zec-invoice-verify-"));
  console.log(`Evidence: ${file}`);
  console.log(`Fresh watch-only wallet in ${dir}, synced from block ${evidence.birthday}…`);
  const wallet = new WatchWallet({ ufvk, birthday: evidence.birthday, dir, server: process.env.ZEC_INVOICE_SERVER || "zecrocks" });
  let code = 0;
  try {
    await wallet.init();
    await wallet.sync();
    if (wallet.lastError) throw new Error(wallet.lastError);
    console.log(`Synced to block ${wallet.tip}: ${wallet.payments.length} incoming payment(s).\n`);
    for (const r of checkEvidence(evidence, wallet.payments, required)) {
      console.log(`${r.ok ? "OK  " : "FAIL"} ${r.claim}\n     ${r.detail}`);
      if (!r.ok) code = 1;
    }
    console.log(code === 0 ? "\nAll claims hold." : "\nSome claims do not hold.");
  } catch (e) {
    console.error("verify: could not check: " + e.message);
    code = 2;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  process.exit(code);
}

if (require.main === module) main();

module.exports = { checkEvidence, publishedTestnetKey };

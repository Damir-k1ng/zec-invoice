// Tests for the independent evidence check (server/verify.js). Run with: npm test
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { join } = require("node:path");
const { checkEvidence, publishedTestnetKey } = require("../server/verify.js");
const evidenceFile = require("../proof/evidence.json");

const TX1 = "884162922cb9435ad3a116ebe917af6d7490b4e92e2934e6e4fd12def5f98b30";
const pay = (txid, zats, order, height, confirmations) => ({ txid, zats, order, height, confirmations, memos: [] });

test("all claims hold when the chain shows them", () => {
  const ev = { orders: [{ order: "ZI-5WPV-5YUU", zats: 1000000, expect: "paid", txids: [TX1] }], unmatched: [{ txid: "aa".repeat(32), zats: 500 }] };
  const payments = [pay(TX1, 1000000, "ZI-5WPV-5YUU", 4762675, 224), pay("aa".repeat(32), 500, null, 4762700, 10)];
  const r = checkEvidence(ev, payments, 3);
  assert.equal(r.length, 2);
  assert.ok(r.every((x) => x.ok), JSON.stringify(r));
  assert.match(r[0].detail, /chain says paid, received 0.01, block 4762675, 224 conf/);
});

test("a claim fails when the status, the amount or a txid does not match", () => {
  const payments = [pay(TX1, 400000, "ZI-5WPV-5YUU", 4762675, 224)];
  const [a] = checkEvidence({ orders: [{ order: "ZI-5WPV-5YUU", zats: 1000000, expect: "paid" }] }, payments, 3);
  assert.equal(a.ok, false);
  assert.match(a.detail, /chain says underpaid/);
  const [b] = checkEvidence({ orders: [{ order: "ZI-5WPV-5YUU", zats: 400000, expect: "paid", txids: ["bb".repeat(32)] }] }, payments, 3);
  assert.equal(b.ok, false);
  assert.match(b.detail, /missing tx bbbbbbbbbbbb/);
  const [c] = checkEvidence({ orders: [{ order: "ZI-2222-3333", zats: 1, expect: "paid" }] }, payments, 3);
  assert.equal(c.ok, false);
  assert.match(c.detail, /chain says waiting/);
});

test("an 'unmatched' claim fails if the payment has an order code or is not there", () => {
  const payments = [pay(TX1, 1000000, "ZI-5WPV-5YUU", 1, 9)];
  assert.equal(checkEvidence({ unmatched: [{ txid: TX1 }] }, payments, 3)[0].ok, false);
  assert.equal(checkEvidence({ unmatched: [{ txid: "cc".repeat(32) }] }, payments, 3)[0].ok, false);
});

test("malformed claims fail instead of passing silently", () => {
  for (const bad of [{ order: "x", zats: 1, expect: "paid" }, { order: "ZI-5WPV-5YUU", zats: -1, expect: "paid" }, { order: "ZI-5WPV-5YUU", zats: 1, expect: "stolen" }]) {
    assert.equal(checkEvidence({ orders: [bad] }, [], 3)[0].ok, false);
  }
});

test("the committed evidence file is well-formed", () => {
  assert.equal(evidenceFile.network, "testnet");
  assert.ok(Number.isSafeInteger(evidenceFile.birthday));
  assert.ok(evidenceFile.orders.length >= 1);
  // Every claim is checkable: an empty payment list makes each one fail, none is malformed.
  for (const r of checkEvidence(evidenceFile, [], 3)) assert.doesNotMatch(r.detail, /malformed/);
  // The only key allowed in the evidence file is the demo shop's published TESTNET viewing key.
  const { shop_viewing_key: key, ...rest } = evidenceFile;
  assert.ok(!JSON.stringify(rest).match(/uview|seed|mnemonic|identity/i), "no other keys in the evidence file");
  if (key !== undefined) assert.equal(publishedTestnetKey(key), key.trim());
});

test("verify stops with exit code 2 when it cannot check (no key, or no zcash-devtool)", async () => {
  const env = { ...process.env, ZCASH_DEVTOOL: "/nonexistent/zcash-devtool" };
  delete env.ZEC_INVOICE_UFVK;
  delete env.ZEC_INVOICE_UFVK_FILE;
  const code = await new Promise((resolve) => {
    const p = spawn(process.execPath, [join(__dirname, "..", "server", "verify.js")], { env, stdio: "ignore" });
    p.on("exit", resolve);
  });
  assert.equal(code, 2);
});

test("testnet-cases --dry-run plans four cases and sends nothing", async () => {
  const out = await new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [join(__dirname, "..", "scripts", "testnet-cases.js"), "--dry-run"], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, ZCASH_DEVTOOL: "/nonexistent/zcash-devtool" } });
    let s = "";
    p.stdout.on("data", (d) => (s += d));
    p.stderr.on("data", (d) => (s += d));
    p.on("exit", (code) => (code === 0 ? resolve(s) : reject(new Error("exit " + code + ": " + s))));
  });
  assert.match(out, /DRY RUN: nothing is sent/);
  for (const c of ["Case topup", "Case underpay", "Case overpay", "Case no-memo"]) assert.match(out, new RegExp(c));
  const plan = JSON.parse(out.slice(out.indexOf("{\n")));
  assert.deepEqual(plan.orders.map((o) => o.expect), ["paid", "underpaid", "paid"]);
  assert.equal(plan.unmatched.length, 1);
  // The plan's claims are well-formed for npm run verify.
  for (const r of checkEvidence(plan, [], 3)) assert.doesNotMatch(r.detail, /malformed/);
});

test("a published key must be a testnet viewing key", () => {
  assert.throws(() => publishedTestnetKey("uview1" + "qpzry9x8gf2tvdw0s3jn54khce6mua7l".repeat(4)), /testnet viewing key/);
  assert.throws(() => publishedTestnetKey("abandon abandon ability"), /testnet viewing key/);
  const k = "uviewtest1" + "qpzry9x8gf2tvdw0s3jn54khce6mua7l".repeat(4);
  assert.equal(publishedTestnetKey(" " + k + "\n"), k);
});

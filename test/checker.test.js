// Tests for the payment checker (server/). Run with: npm test
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { memoText, groupPayments, invoiceStatus } = require("../server/checker.js");
const { readPayments } = require("../server/wallet.js");

const memo = (text) => {
  const b = Buffer.alloc(512);
  b.write(text, "utf8");
  return b;
};
const txid = (n) => Buffer.from(String(n).padStart(64, "0"), "hex");

// --- memos ---
test("reads a ZIP 302 text memo and drops the zero padding", () => {
  assert.equal(memoText(memo("ZEC Invoice ZI-7F3K-9QXA")), "ZEC Invoice ZI-7F3K-9QXA");
});

test("an empty memo (0xF6) or binary memo is not text", () => {
  assert.equal(memoText(Buffer.from([0xf6, 0, 0])), null);
  assert.equal(memoText(Buffer.from([0xff, 1, 2])), null);
  assert.equal(memoText(null), null);
});

// --- grouping ---
test("groups outputs by transaction and finds the order code", () => {
  const rows = [
    { txid: txid(1), value: 6_000_000, memo: memo("ZEC Invoice ZI-7F3K-9QXA"), mined_height: 100 },
    { txid: txid(1), value: 4_000_000, memo: Buffer.from([0xf6]), mined_height: 100 },
    { txid: txid(2), value: 5_000_000, memo: memo("hello"), mined_height: null },
  ];
  const [a, b] = groupPayments(rows, 102);
  assert.equal(a.zats, 10_000_000);
  assert.equal(a.order, "ZI-7F3K-9QXA");
  assert.equal(a.confirmations, 3);
  assert.equal(a.txid, Buffer.from(txid(1)).reverse().toString("hex"));
  assert.equal(b.order, null);
  assert.equal(b.confirmations, 0); // not mined yet
});

// --- invoice status ---
const pay = (order, zats, height, confirmations, id = order + height) => ({ txid: id, zats, order, height, confirmations, memos: [] });

test("waiting when nothing carries the order code", () => {
  const s = invoiceStatus("ZI-AAAA-AAAA", 10_000_000, [pay("ZI-BBBB-BBBB", 10_000_000, 100, 5)], 3);
  assert.equal(s.status, "waiting");
});

test("a payment for another order never marks this one as paid", () => {
  const s = invoiceStatus("ZI-AAAA-AAAA", 1, [pay(null, 99_000_000, 100, 9)], 3);
  assert.equal(s.status, "waiting");
});

test("mined, then paid once confirmations are reached", () => {
  assert.equal(invoiceStatus("ZI-AAAA-AAAA", 10_000_000, [pay("ZI-AAAA-AAAA", 10_000_000, 100, 1)], 3).status, "mined");
  const s = invoiceStatus("ZI-AAAA-AAAA", 10_000_000, [pay("ZI-AAAA-AAAA", 10_000_000, 100, 3)], 3);
  assert.equal(s.status, "paid");
  assert.equal(s.confirmations, 3);
});

test("underpaid when the amount is short, paid when a second payment completes it", () => {
  const first = pay("ZI-AAAA-AAAA", 4_000_000, 100, 6);
  assert.equal(invoiceStatus("ZI-AAAA-AAAA", 10_000_000, [first], 3).status, "underpaid");
  const second = pay("ZI-AAAA-AAAA", 6_000_000, 104, 2);
  const s = invoiceStatus("ZI-AAAA-AAAA", 10_000_000, [first, second], 3);
  assert.equal(s.status, "mined"); // counted from the completing payment, which has 2 of 3
  assert.equal(s.zats, 10_000_000);
  assert.equal(invoiceStatus("ZI-AAAA-AAAA", 10_000_000, [first, { ...second, confirmations: 3 }], 3).status, "paid");
});

test("an overpayment still counts as paid", () => {
  assert.equal(invoiceStatus("ZI-AAAA-AAAA", 10_000_000, [pay("ZI-AAAA-AAAA", 12_000_000, 100, 3)], 3).status, "paid");
});

test("an unmined payment is not counted yet", () => {
  const s = invoiceStatus("ZI-AAAA-AAAA", 10_000_000, [{ ...pay("ZI-AAAA-AAAA", 10_000_000, null, 0) }], 3);
  assert.equal(s.status, "waiting");
});

// --- reading the wallet database ---
test("reads incoming payments from the wallet database and skips change", () => {
  const { DatabaseSync } = require("node:sqlite");
  const dir = mkdtempSync(join(tmpdir(), "zec-invoice-"));
  const file = join(dir, "data.sqlite");
  const db = new DatabaseSync(file);
  // Same columns as zcash_client_sqlite's views.
  db.exec(`CREATE TABLE v_transactions (txid BLOB, mined_height INTEGER);
           CREATE TABLE v_tx_outputs (txid BLOB, value INTEGER, memo BLOB, to_account_uuid TEXT, from_account_uuid TEXT, is_change INTEGER);`);
  const insTx = db.prepare("INSERT INTO v_transactions VALUES (?, ?)");
  const insOut = db.prepare("INSERT INTO v_tx_outputs VALUES (?, ?, ?, ?, ?, ?)");
  insTx.run(txid(1), 100);
  insOut.run(txid(1), 10_000_000, memo("ZEC Invoice ZI-7F3K-9QXA"), "acct", null, 0); // incoming
  insTx.run(txid(2), 101);
  insOut.run(txid(2), 5_000_000, memo("change"), "acct", "acct", 1); // our own change
  db.close();
  try {
    const payments = readPayments(file, 102);
    assert.equal(payments.length, 1);
    assert.equal(payments[0].order, "ZI-7F3K-9QXA");
    assert.equal(payments[0].confirmations, 3);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// --- the HTTP server in demo mode ---
test("demo server: serves the page and the status API, refuses bad input", async (t) => {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const proc = spawn(process.execPath, [join(__dirname, "..", "server", "server.js"), "--demo", "--port", String(port)], { stdio: "pipe" });
  t.after(() => proc.kill());
  await new Promise((resolve, reject) => {
    proc.stdout.on("data", (d) => String(d).includes("http://") && resolve());
    proc.on("exit", () => reject(new Error("server exited")));
  });
  const base = `http://127.0.0.1:${port}`;

  const page = await fetch(base + "/");
  assert.equal(page.status, 200);
  assert.match(await page.text(), /ZEC Invoice/);
  assert.match(page.headers.get("content-security-policy"), /default-src 'self'/);

  const s = await (await fetch(base + "/api/invoices/ZI-7F3K-9QXA?zats=10000000")).json();
  assert.equal(s.status, "waiting");
  assert.equal(s.demo, true);

  assert.equal((await fetch(base + "/api/invoices/not-a-code?zats=1")).status, 400);
  assert.equal((await fetch(base + "/api/invoices/ZI-7F3K-9QXA?zats=-5")).status, 400);
  for (const evil of ["/..%2f..%2fpackage.json", "/..%2fserver%2fserver.js", "/%2e%2e/%2e%2e/etc/passwd", "/%E0%A4%A"]) {
    const r = await fetch(base + evil);
    assert.ok(r.status === 400 || r.status === 404, evil + " -> " + r.status);
    assert.doesNotMatch(await r.text(), /"scripts"|require\(|root:/);
  }
  assert.equal((await fetch(base + "/api/invoices/ZI-7F3K-9QXA", { method: "POST" })).status, 405);
});

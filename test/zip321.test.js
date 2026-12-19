// Tests for web/zip321.js. Run with: npm test   (Node.js 22 or newer, no dependencies)
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const Z = require("../web/zip321.js");

// --- real addresses: zcash-devtool on testnet, and a mainnet ZIP 316 test vector with Orchard ---
// (Before Unified Addresses were decoded under ZIP 316, these tests used random Bech32m strings;
// the stricter check now refuses those, as it should.)
const TEST_UA = "utest1j8rm2x2dyaddncrk8fyyzkjkmz4mv5es56zs64qfgztqt8jnsdxawc339j056dtr48jvxf6v5z2sx7rze0rt9ldpa62syjxmmr0a9hv7tr6sxtl5ldfrx0pglagh7vn56jn8uejcvjqv9ztnrjkjws0mq67wp9mr6kqkhlyshajslq7eavtgkqaqkzzdkyyjjrjhz5j385k65cvx329";
const MAIN_UA = require("./vectors/zip316.json").unified_address.find((v) => v.orchard_raw_addr).unified_addr;

// --- addresses ---
test("accepts a testnet Unified Address", () => {
  const r = Z.checkAddress("  " + TEST_UA + "\n");
  assert.equal(r.ok, true);
  assert.equal(r.network, "testnet");
  assert.equal(r.address, TEST_UA);
});

// A real testnet Unified Address made by zcash-devtool (Orchard + Sapling + transparent receivers).
const REAL_UA = "utest1v3d2wvchq0ca6g5d4uwwumdu79r7zw3xqtfmxpke5dr5dp9v8hp0mqy392uvgwnwjdjj0ngh5yaya2j6nry6rdnnud4lptul2drcer7jurlazs7xdfp5dmw32c7k3pmk82zkawpz0sl493nledeh7kp95aawr53nqvqfmfugpsp37lp393m0a7y0jtgwseglwk4aq8v33rpd6zgnqvy";

test("accepts a real testnet Unified Address from zcash-devtool", () => {
  const r = Z.checkAddress(REAL_UA);
  assert.equal(r.ok, true);
  assert.equal(r.network, "testnet");
  // 3 receivers (Orchard 43 + Sapling 43 + P2PKH 20 bytes, each with a 2-byte header) + 16 padding bytes
  assert.equal(Math.floor((Z.decodeBech32m(REAL_UA).data.length * 5) / 8), 128);
});

test("accepts a mainnet Unified Address and labels it mainnet", () => {
  const r = Z.checkAddress(MAIN_UA);
  assert.equal(r.ok, true);
  assert.equal(r.network, "mainnet");
});

test("rejects transparent addresses (the payment would be public)", () => {
  for (const t of ["tmBsTi2xWTjUdEXnuTceL7fecEQKeWaPDJd", "t1Hsc1LR8yKnbbe3twRp88p6vFfC5t7DLbs", "tex1s2rt77ggv6q989lr49rkgzmh5slsksa9khdgte"]) {
    const r = Z.checkAddress(t);
    assert.equal(r.ok, false);
    assert.equal(r.code, "transparent");
  }
});

test("rejects Sapling-only addresses (NU8 forbids paying into Sapling)", () => {
  const r = Z.checkAddress("ztestsapling10yy2ex5dcqkclhc7z7yrnjq2z6feyjad56ptwlfgmy77dmaqqrl9gyhprdx59qgmsnyfska2kez");
  assert.equal(r.ok, false);
  assert.equal(r.code, "sapling");
});

test("catches a typo in the address through the Bech32m checksum", () => {
  const last = TEST_UA.slice(-1);
  const typo = TEST_UA.slice(0, -1) + (last === "q" ? "p" : "q");
  const r = Z.checkAddress(typo);
  assert.equal(r.ok, false);
  assert.equal(r.code, "checksum");
});

test("rejects empty input and random text", () => {
  assert.equal(Z.checkAddress("").code, "empty");
  assert.equal(Z.checkAddress("hello").code, "unknown");
  assert.equal(Z.checkAddress("utest1notreallyanaddress").code, "checksum");
});

// --- amounts ---
test("parses amounts into zatoshis without floating point errors", () => {
  assert.equal(Z.parseAmount("0.1").zats, 10_000_000);
  assert.equal(Z.parseAmount("1,5").zats, 150_000_000);
  assert.equal(Z.parseAmount("0.00000001").zats, 1);
  assert.equal(Z.parseAmount("0.3").zats, 30_000_000); // 0.1 + 0.2 style float bugs cannot happen
});

test("rejects bad amounts", () => {
  for (const bad of ["", "0", "-1", "abc", "0.000000001", "1e3", "21000001"]) {
    assert.equal(Z.parseAmount(bad).ok, false, bad);
  }
});

test("formats zatoshis as a ZIP-321 amount", () => {
  assert.equal(Z.formatZec(10_000_000), "0.1");
  assert.equal(Z.formatZec(100_000_000), "1");
  assert.equal(Z.formatZec(123_456_789), "1.23456789");
  assert.equal(Z.formatZec(1), "0.00000001");
});

// --- memos and order codes ---
test("base64url matches the ZIP-321 example memo", () => {
  const bytes = [...Buffer.from("This is a simple memo.", "utf8")];
  assert.equal(Z.base64url(bytes), "VGhpcyBpcyBhIHNpbXBsZSBtZW1vLg");
  assert.deepEqual(Z.fromBase64url("VGhpcyBpcyBhIHNpbXBsZSBtZW1vLg"), bytes);
});

test("order codes are random, readable and recognised", () => {
  const seen = new Set();
  for (let i = 0; i < 1000; i++) {
    const c = Z.newOrderCode();
    assert.ok(Z.isOrderCode(c), c);
    assert.doesNotMatch(c.slice(3), /[01OIL]/);
    seen.add(c);
  }
  assert.equal(seen.size, 1000);
});

test("finds the order code in a received memo", () => {
  assert.equal(Z.orderCodeInMemo("ZEC Invoice ZI-7F3K-9QXA"), "ZI-7F3K-9QXA");
  assert.equal(Z.orderCodeInMemo("thanks! zi-7f3k-9qxa"), "ZI-7F3K-9QXA");
  assert.equal(Z.orderCodeInMemo("no code here"), null);
});

test("the memo carries the order code only", () => {
  assert.equal(Z.memoFor("ZI-7F3K-9QXA"), "ZEC Invoice ZI-7F3K-9QXA");
});

// --- ZIP-321 payment URIs ---
test("builds a ZIP-321 URI with amount, memo and message", () => {
  const uri = Z.buildPaymentUri({ address: TEST_UA, amount: "0.10", memo: "ZEC Invoice ZI-7F3K-9QXA", message: "T-shirt & cap" });
  assert.ok(uri.startsWith("zcash:" + TEST_UA + "?amount=0.1&memo="));
  assert.ok(uri.endsWith("&message=T-shirt%20%26%20cap"));
  const back = Z.parsePaymentUri(uri);
  assert.equal(back.address, TEST_UA);
  assert.equal(back.amount, "0.1");
  assert.equal(back.memo, "ZEC Invoice ZI-7F3K-9QXA");
  assert.equal(back.message, "T-shirt & cap");
});

test("memo survives non-ASCII text (UTF-8)", () => {
  const uri = Z.buildPaymentUri({ address: TEST_UA, amount: "1", memo: "Спасибо ⓩ" });
  assert.equal(Z.parsePaymentUri(uri).memo, "Спасибо ⓩ");
});

test("refuses to build a URI that a wallet would reject", () => {
  assert.throws(() => Z.buildPaymentUri({ address: "tmBsTi2xWTjUdEXnuTceL7fecEQKeWaPDJd", amount: "1" }), /Transparent/);
  assert.throws(() => Z.buildPaymentUri({ address: TEST_UA, amount: "0" }), /more than zero/);
  assert.throws(() => Z.buildPaymentUri({ address: TEST_UA, amount: "1", memo: "x".repeat(513) }), /512 bytes/);
});

// --- shareable invoice links ---
test("an invoice survives the trip through a shared link", () => {
  const inv = { address: TEST_UA, amount: "0.25", order: "ZI-7F3K-9QXA", description: "Song download #1" };
  assert.deepEqual(Z.decodeInvoice(Z.encodeInvoice(inv)), inv);
});

test("a tampered or broken link is not shown as an invoice", () => {
  assert.equal(Z.decodeInvoice(""), null);
  assert.equal(Z.decodeInvoice("#to=tmBsTi2xWTjUdEXnuTceL7fecEQKeWaPDJd&amt=1&order=ZI-7F3K-9QXA"), null);
  assert.equal(Z.decodeInvoice("#to=" + TEST_UA + "&amt=1&order=hack"), null);
  assert.equal(Z.decodeInvoice("#to=" + TEST_UA + "&amt=-1&order=ZI-7F3K-9QXA"), null);
  assert.equal(Z.decodeInvoice("#to=%E0%A4%A&amt=1"), null);
});

// --- the seller's sales log (localStorage only) ---
test("sales log: a new invoice goes first, a status update keeps its creation time", () => {
  let list = Z.updateSales([], { order: "ZI-7F3K-9QXA", address: TEST_UA, amount: "0.01", status: "waiting", createdAt: 1000 });
  list = Z.updateSales(list, { order: "ZI-2222-3333", address: TEST_UA, amount: "0.5", status: "waiting", createdAt: 2000 });
  assert.deepEqual(list.map((e) => e.order), ["ZI-2222-3333", "ZI-7F3K-9QXA"]);
  list = Z.updateSales(list, { order: "ZI-7F3K-9QXA", address: TEST_UA, amount: "0.01", status: "paid", createdAt: 9999, paidAt: 5000 });
  assert.equal(list[0].order, "ZI-7F3K-9QXA");
  assert.equal(list[0].status, "paid");
  assert.equal(list[0].createdAt, 1000);
  assert.equal(list[0].paidAt, 5000);
  assert.equal(list.length, 2);
});

test("sales log: a status never goes back, and paid time is kept", () => {
  let list = Z.updateSales([], { order: "ZI-7F3K-9QXA", address: TEST_UA, amount: "0.01", status: "paid", createdAt: 1, paidAt: 5 });
  list = Z.updateSales(list, { order: "ZI-7F3K-9QXA", address: TEST_UA, amount: "0.01", status: "mined", createdAt: 2, paidAt: 9 });
  assert.equal(list[0].status, "paid");
  assert.equal(list[0].paidAt, 5);
});

test("sales log: demo entries are marked, and the list is capped", () => {
  let list = Z.updateSales([], { order: "ZI-7F3K-9QXA", address: TEST_UA, amount: "0.01", status: "paid", createdAt: 1, paidAt: 2, demo: true });
  assert.equal(list[0].demo, true);
  // 205 distinct valid order codes: i written in base 31 with the order-code alphabet.
  const ALPHA = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
  const code = (i) => {
    let d = "";
    for (let k = 0; k < 8; k++) { d = ALPHA[i % 31] + d; i = Math.floor(i / 31); }
    return "ZI-" + d.slice(0, 4) + "-" + d.slice(4);
  };
  list = [];
  for (let i = 0; i < 205; i++) {
    assert.ok(Z.isOrderCode(code(i)));
    list = Z.updateSales(list, { order: code(i), address: TEST_UA, amount: "1", status: "waiting", createdAt: i });
  }
  assert.equal(list.length, 200);
  assert.equal(list[0].order, code(204)); // newest first
  assert.ok(!list.some((e) => e.order === code(0))); // oldest dropped
});

test("sales log: broken or tampered storage is ignored, bad entries are not stored", () => {
  assert.deepEqual(Z.parseSales("not json"), []);
  assert.deepEqual(Z.parseSales('{"a":1}'), []);
  assert.deepEqual(Z.parseSales(null), []);
  const stored = JSON.stringify([
    { order: "ZI-7F3K-9QXA", address: TEST_UA, amount: "0.01", status: "paid", createdAt: 1 },
    { order: "<img src=x onerror=alert(1)>", address: TEST_UA, amount: "0.01", status: "paid", createdAt: 1 },
    { order: "ZI-7F3K-9QXB", address: "tmBsTi2xWTjUdEXnuTceL7fecEQKeWaPDJd", amount: "0.01", status: "paid", createdAt: 1 },
    { order: "ZI-7F3K-9QXC", address: TEST_UA, amount: "-1", status: "paid", createdAt: 1 },
    { order: "ZI-7F3K-9QXD", address: TEST_UA, amount: "1", status: "stolen", createdAt: 1 },
  ]);
  assert.deepEqual(Z.parseSales(stored).map((e) => e.order), ["ZI-7F3K-9QXA"]);
  const before = [{ order: "ZI-7F3K-9QXA", address: TEST_UA, amount: "0.01", status: "waiting", createdAt: 1 }];
  assert.deepEqual(Z.updateSales(before, { order: "bad", address: TEST_UA, amount: "1", status: "paid", createdAt: 2 }), before);
});

test("sales log keeps txids, and CSV export neutralises spreadsheet formulas", () => {
  const tx = "884162922cb9435ad3a116ebe917af6d7490b4e92e2934e6e4fd12def5f98b30";
  let list = Z.updateSales([], { order: "ZI-7F3K-9QXA", address: TEST_UA, amount: "0.01", status: "waiting", createdAt: Date.UTC(2026, 11, 19, 14, 0) });
  list = Z.updateSales(list, { order: "ZI-7F3K-9QXA", address: TEST_UA, amount: "0.01", status: "paid", createdAt: 0, paidAt: Date.UTC(2026, 11, 19, 14, 5), txids: [tx] });
  assert.deepEqual(list[0].txids, [tx]);
  // A later update without txids keeps them; a bad txid makes the entry invalid, so it is not stored.
  list = Z.updateSales(list, { order: "ZI-7F3K-9QXA", address: TEST_UA, amount: "0.01", status: "paid", createdAt: 0 });
  assert.deepEqual(list[0].txids, [tx]);
  assert.deepEqual(Z.updateSales(list, { order: "ZI-2222-3333", address: TEST_UA, amount: "1", status: "paid", createdAt: 1, txids: ["=HYPERLINK(1)"] }), list);
  const csv = Z.salesToCsv(list);
  assert.equal(csv, "order,amount,unit,status,demo,created_at,paid_at,txids\r\n" +
    `ZI-7F3K-9QXA,0.01,TAZ,paid,no,2026-12-19T14:00:00.000Z,2026-12-19T14:05:00.000Z,${tx}\r\n`);
  assert.equal(Z.salesToCsv([]), "order,amount,unit,status,demo,created_at,paid_at,txids\r\n");
});

test("csvCell: formulas get an apostrophe, commas and quotes are quoted", () => {
  assert.equal(Z.csvCell("=1+1"), "'=1+1");
  assert.equal(Z.csvCell("+1"), "'+1");
  assert.equal(Z.csvCell("-1"), "'-1");
  assert.equal(Z.csvCell("@SUM(A1)"), "'@SUM(A1)");
  assert.equal(Z.csvCell("\tx"), "'\tx");
  assert.equal(Z.csvCell("a,b"), '"a,b"');
  assert.equal(Z.csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(Z.csvCell("=a,b"), '"\'=a,b"');
  assert.equal(Z.csvCell(null), "");
  assert.equal(Z.csvCell("0.01"), "0.01");
});

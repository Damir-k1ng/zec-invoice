// Tests for web/zip321.js. Run with: npm test   (Node.js 22 or newer, no dependencies)
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const Z = require("../web/zip321.js");

// --- helpers: build syntactically valid Bech32m strings for the tests ---
const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
function polymod(values) {
  const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const v of values) {
    const top = chk >>> 25;
    chk = (((chk & 0x1ffffff) << 5) ^ v) >>> 0;
    for (let j = 0; j < 5; j++) if ((top >>> j) & 1) chk = (chk ^ GEN[j]) >>> 0;
  }
  return chk;
}
function bech32mEncode(hrp, data) {
  const exp = [...hrp].map((c) => c.charCodeAt(0) >> 5).concat([0], [...hrp].map((c) => c.charCodeAt(0) & 31));
  const mod = polymod(exp.concat(data, [0, 0, 0, 0, 0, 0])) ^ 0x2bc830a3;
  const checksum = [0, 1, 2, 3, 4, 5].map((i) => (mod >>> (5 * (5 - i))) & 31);
  return hrp + "1" + data.concat(checksum).map((d) => CHARSET[d]).join("");
}
const data = Array.from({ length: 170 }, (_, i) => (i * 7 + 3) % 32);
const TEST_UA = bech32mEncode("utest", data);
const MAIN_UA = bech32mEncode("u", data);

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

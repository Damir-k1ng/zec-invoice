// Tests for Unified Address decoding (ZIP 316): BLAKE2b, F4Jumble and receiver parsing.
// Vectors: test/vectors/zip316.json, taken from zcash/zcash-test-vectors (see its "source").
// Run with: npm test
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const Z = require("../web/zip321.js");
const V = require("./vectors/zip316.json");

const hexBytes = (h) => [...Buffer.from(h, "hex")];
const toHex = (b) => Buffer.from(b).toString("hex");

// --- helpers that build Unified Addresses, to test what the decoder must refuse ---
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
function bech32mEncode(hrp, data5) {
  const exp = [...hrp].map((c) => c.charCodeAt(0) >> 5).concat([0], [...hrp].map((c) => c.charCodeAt(0) & 31));
  const mod = polymod(exp.concat(data5, [0, 0, 0, 0, 0, 0])) ^ 0x2bc830a3;
  const checksum = [0, 1, 2, 3, 4, 5].map((i) => (mod >>> (5 * (5 - i))) & 31);
  return hrp + "1" + data5.concat(checksum).map((d) => CHARSET[d]).join("");
}
function eightToFive(bytes) {
  let acc = 0, bits = 0;
  const out = [];
  for (const b of bytes) {
    acc = (acc << 8) | b;
    bits += 8;
    while (bits >= 5) { bits -= 5; out.push((acc >> bits) & 31); }
    acc &= (1 << bits) - 1;
  }
  if (bits) out.push((acc << (5 - bits)) & 31);
  return out;
}
const item = (typecode, len, fill = 7) => [typecode, len, ...Array(len).fill(fill)];
// Raw items -> UA string, the way a wallet (the "Producer" in ZIP 316) makes it.
function makeUa(items, { hrp = "utest", paddingHrp = hrp } = {}) {
  const pad = [...Buffer.from(paddingHrp)];
  while (pad.length < 16) pad.push(0);
  return bech32mEncode(hrp, eightToFive(Z.f4jumble(items.flat().concat(pad))));
}
const ORCHARD = item(3, 43, 1);
const SAPLING = item(2, 43, 2);
const P2PKH = item(0, 20, 3);

// --- BLAKE2b ---
test("BLAKE2b matches the reference digests, with and without personalization", () => {
  assert.ok(V.blake2b.length >= 6);
  for (const v of V.blake2b) {
    const got = Z.blake2b(hexBytes(v.message), v.size, v.person ? hexBytes(v.person) : null);
    assert.equal(toHex(got), v.digest, `${v.message.length / 2} bytes, person ${v.person}`);
  }
});

// --- F4Jumble ---
test("F4Jumble and its inverse match the zcash-test-vectors", () => {
  assert.ok(V.f4jumble.length >= 6);
  for (const v of V.f4jumble) {
    assert.equal(toHex(Z.f4jumble(hexBytes(v.normal))), v.jumbled, `${v.normal.length / 2} bytes`);
    assert.equal(toHex(Z.f4jumbleInv(hexBytes(v.jumbled))), v.normal, `${v.normal.length / 2} bytes inverse`);
  }
});

test("F4Jumble refuses inputs outside 38..4194368 bytes", () => {
  assert.throws(() => Z.f4jumble(Array(37).fill(0)), /length out of range/);
  assert.doesNotThrow(() => Z.f4jumble(Array(38).fill(0)));
});

// --- the 60 Unified Address vectors ---
test("decodes all 60 Unified Address test vectors into exactly their receivers", () => {
  assert.equal(V.unified_address.length, 60);
  for (const v of V.unified_address) {
    const r = Z.parseUnifiedAddress(v.unified_addr);
    assert.equal(r.ok, true, v.unified_addr + " " + r.reason);
    assert.equal(r.network, "mainnet");
    const want = [];
    if (v.p2pkh_bytes) want.push({ typecode: 0, hex: v.p2pkh_bytes });
    if (v.p2sh_bytes) want.push({ typecode: 1, hex: v.p2sh_bytes });
    if (v.sapling_raw_addr) want.push({ typecode: 2, hex: v.sapling_raw_addr });
    if (v.orchard_raw_addr) want.push({ typecode: 3, hex: v.orchard_raw_addr });
    if (v.unknown_typecode != null) want.push({ typecode: v.unknown_typecode, hex: v.unknown_bytes });
    want.sort((a, b) => a.typecode - b.typecode);
    assert.deepEqual(r.receivers.map(({ typecode, hex }) => ({ typecode, hex })), want, v.unified_addr);
  }
});

test("checkAddress accepts vectors with an Orchard receiver and refuses those without one", () => {
  let withOrchard = 0, without = 0;
  for (const v of V.unified_address) {
    const r = Z.checkAddress(v.unified_addr);
    if (v.orchard_raw_addr) {
      withOrchard++;
      assert.equal(r.ok, true, v.unified_addr);
      assert.ok(r.receivers.includes("orchard"));
    } else {
      without++;
      assert.equal(r.ok, false, v.unified_addr);
      assert.equal(r.code, "no-orchard");
      assert.match(r.message, /no Orchard receiver/);
    }
  }
  assert.ok(withOrchard > 0 && without > 0);
});

test("real testnet addresses from zcash-devtool: p2pkh + sapling + orchard", () => {
  for (const a of [
    "utest1v3d2wvchq0ca6g5d4uwwumdu79r7zw3xqtfmxpke5dr5dp9v8hp0mqy392uvgwnwjdjj0ngh5yaya2j6nry6rdnnud4lptul2drcer7jurlazs7xdfp5dmw32c7k3pmk82zkawpz0sl493nledeh7kp95aawr53nqvqfmfugpsp37lp393m0a7y0jtgwseglwk4aq8v33rpd6zgnqvy",
    "utest1j8rm2x2dyaddncrk8fyyzkjkmz4mv5es56zs64qfgztqt8jnsdxawc339j056dtr48jvxf6v5z2sx7rze0rt9ldpa62syjxmmr0a9hv7tr6sxtl5ldfrx0pglagh7vn56jn8uejcvjqv9ztnrjkjws0mq67wp9mr6kqkhlyshajslq7eavtgkqaqkzzdkyyjjrjhz5j385k65cvx329",
  ]) {
    const r = Z.parseUnifiedAddress(a);
    assert.equal(r.ok, true);
    assert.equal(r.network, "testnet");
    assert.deepEqual(r.receivers.map((x) => x.name), ["p2pkh", "sapling", "orchard"]);
    assert.equal(Z.checkAddress(a).ok, true);
  }
});

// --- what ZIP 316 says a Consumer MUST reject ---
test("a well-formed address built by the test helper decodes (the helper itself is right)", () => {
  const r = Z.parseUnifiedAddress(makeUa([P2PKH, SAPLING, ORCHARD]));
  assert.equal(r.ok, true, r.reason);
  assert.deepEqual(r.receivers.map((x) => x.name), ["p2pkh", "sapling", "orchard"]);
});

test("refuses addresses that break the ZIP 316 rules", () => {
  const cases = {
    "hrp-padding": makeUa([ORCHARD], { hrp: "utest", paddingHrp: "u" }), // jumbled for mainnet, labelled testnet
    order: makeUa([ORCHARD, SAPLING]), // must be ascending typecode order
    "order (duplicate)": makeUa([SAPLING, ORCHARD, ORCHARD]),
    "p2pkh-and-p2sh": makeUa([P2PKH, item(1, 20), ORCHARD]),
    "no-shielded": makeUa([P2PKH]), // a Revision 0 UA needs a Sapling or Orchard receiver
    "must-understand": makeUa([ORCHARD, item(0xe0, 4)]),
    "receiver-length": makeUa([item(3, 42)]),
    truncated: makeUa([[3, 43, ...Array(30).fill(1)]]),
    "no-items": makeUa([item(0xc0, 30)]), // metadata only, no receiver at all
  };
  for (const [want, ua] of Object.entries(cases)) {
    const r = Z.parseUnifiedAddress(ua);
    assert.equal(r.ok, false, want);
    assert.equal(r.reason, want.split(" ")[0], want + " -> " + r.reason);
    assert.equal(Z.checkAddress(ua).code, "invalid", want);
  }
});

test("refuses non-canonical compactSize and a non-zero 5-bit tail", () => {
  // 0xfd 0x03 0x00 encodes 3 in 3 bytes: canonical form is the single byte 0x03.
  const r = Z.parseUnifiedAddress(makeUa([[0xfd, 0x03, 0x00, 43, ...Array(43).fill(1)]]));
  assert.equal(r.ok, false);
  assert.equal(r.reason, "typecode");
  // Flip the last data character's low bits: checksum fixed up, but the padding bits are not zero.
  const good = makeUa([ORCHARD]);
  const dec = Z.decodeBech32m(good);
  const data = dec.data.slice();
  data[data.length - 1] |= 1;
  const bad = bech32mEncode("utest", data);
  // ORCHARD + padding = 61 bytes = 488 bits, sent as 98 groups of 5 (490 bits): 2 tail bits.
  assert.equal(Z.parseUnifiedAddress(bad).reason, "padding-bits");
});

test("ignores unknown typecodes but still needs an Orchard receiver for an invoice", () => {
  const withUnknown = makeUa([SAPLING, ORCHARD, item(0x10, 5)]);
  const r = Z.parseUnifiedAddress(withUnknown);
  assert.equal(r.ok, true, r.reason);
  assert.deepEqual(r.receivers.map((x) => x.name), ["sapling", "orchard", "unknown"]);
  assert.equal(Z.checkAddress(withUnknown).ok, true);
  const saplingOnly = makeUa([P2PKH, SAPLING]);
  assert.equal(Z.parseUnifiedAddress(saplingOnly).ok, true);
  const c = Z.checkAddress(saplingOnly);
  assert.equal(c.code, "no-orchard");
  assert.match(c.message, /it has: p2pkh, sapling/);
});

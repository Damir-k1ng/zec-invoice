// ZEC Invoice core logic: address checks, amounts, memos and ZIP-321 payment URIs.
// Plain script: works in the browser (window.ZecInvoice) and in Node (module.exports),
// so the page and the tests use exactly the same code.
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.ZecInvoice = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // ---------------------------------------------------------------- Bech32m
  // Unified Addresses are Bech32m strings without the usual 90-character limit (ZIP 316).
  var CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
  var BECH32M_CONST = 0x2bc830a3;

  function polymod(values) {
    var GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
    var chk = 1;
    for (var i = 0; i < values.length; i++) {
      var top = chk >>> 25;
      chk = (((chk & 0x1ffffff) << 5) ^ values[i]) >>> 0;
      for (var j = 0; j < 5; j++) {
        if ((top >>> j) & 1) chk = (chk ^ GEN[j]) >>> 0;
      }
    }
    return chk;
  }

  function hrpExpand(hrp) {
    var out = [];
    for (var i = 0; i < hrp.length; i++) out.push(hrp.charCodeAt(i) >> 5);
    out.push(0);
    for (var k = 0; k < hrp.length; k++) out.push(hrp.charCodeAt(k) & 31);
    return out;
  }

  // Returns { hrp, data } when the string is a valid Bech32m string, otherwise null.
  function decodeBech32m(str) {
    if (str !== str.toLowerCase() && str !== str.toUpperCase()) return null;
    var s = str.toLowerCase();
    var pos = s.lastIndexOf("1");
    if (pos < 1 || pos + 7 > s.length) return null;
    var hrp = s.slice(0, pos);
    var data = [];
    for (var i = pos + 1; i < s.length; i++) {
      var v = CHARSET.indexOf(s.charAt(i));
      if (v === -1) return null;
      data.push(v);
    }
    if (polymod(hrpExpand(hrp).concat(data)) !== BECH32M_CONST) return null;
    return { hrp: hrp, data: data.slice(0, -6) };
  }

  // ---------------------------------------------------------------- BLAKE2b
  // RFC 7693 BLAKE2b with a 16-byte personalization, as F4Jumble needs (ZIP 316). Written out
  // here because neither Web Crypto nor Node's crypto expose BLAKE2b personalization.
  var MASK64 = (BigInt(1) << BigInt(64)) - BigInt(1);
  var B2B_IV = [
    "6a09e667f3bcc908", "bb67ae8584caa73b", "3c6ef372fe94f82b", "a54ff53a5f1d36f1",
    "510e527fade682d1", "9b05688c2b3e6c1f", "1f83d9abfb41bd6b", "5be0cd19137e2179"
  ].map(function (h) { return BigInt("0x" + h); });
  var B2B_SIGMA = [
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
    [11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4],
    [7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8],
    [9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13],
    [2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9],
    [12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11],
    [13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10],
    [6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5],
    [10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0]
  ];

  function readU64LE(bytes, off) {
    var v = BigInt(0);
    for (var i = 7; i >= 0; i--) v = (v << BigInt(8)) | BigInt(bytes[off + i] || 0);
    return v;
  }

  function rotr64(x, n) {
    var b = BigInt(n);
    return ((x >> b) | (x << (BigInt(64) - b))) & MASK64;
  }

  function b2bCompress(h, block, counter, last) {
    var v = h.slice().concat(B2B_IV.slice());
    v[12] ^= counter & MASK64;
    v[13] ^= (counter >> BigInt(64)) & MASK64;
    if (last) v[14] ^= MASK64;
    var m = [];
    for (var i = 0; i < 16; i++) m.push(readU64LE(block, i * 8));
    function G(a, b, c, d, x, y) {
      v[a] = (v[a] + v[b] + x) & MASK64; v[d] = rotr64(v[d] ^ v[a], 32);
      v[c] = (v[c] + v[d]) & MASK64;     v[b] = rotr64(v[b] ^ v[c], 24);
      v[a] = (v[a] + v[b] + y) & MASK64; v[d] = rotr64(v[d] ^ v[a], 16);
      v[c] = (v[c] + v[d]) & MASK64;     v[b] = rotr64(v[b] ^ v[c], 63);
    }
    for (var r = 0; r < 12; r++) {
      var s = B2B_SIGMA[r % 10];
      G(0, 4, 8, 12, m[s[0]], m[s[1]]);  G(1, 5, 9, 13, m[s[2]], m[s[3]]);
      G(2, 6, 10, 14, m[s[4]], m[s[5]]); G(3, 7, 11, 15, m[s[6]], m[s[7]]);
      G(0, 5, 10, 15, m[s[8]], m[s[9]]); G(1, 6, 11, 12, m[s[10]], m[s[11]]);
      G(2, 7, 8, 13, m[s[12]], m[s[13]]); G(3, 4, 9, 14, m[s[14]], m[s[15]]);
    }
    for (var k = 0; k < 8; k++) h[k] ^= v[k] ^ v[k + 8];
  }

  // blake2b(data, outLen 1..64, personal 16 bytes or null) -> array of bytes. Unkeyed, no salt.
  function blake2b(data, outLen, personal) {
    if (!(outLen >= 1 && outLen <= 64)) throw new Error("BLAKE2b output length must be 1..64");
    var h = B2B_IV.slice();
    h[0] ^= BigInt(0x01010000 ^ outLen);
    if (personal) {
      if (personal.length !== 16) throw new Error("BLAKE2b personalization must be 16 bytes");
      h[6] ^= readU64LE(personal, 0);
      h[7] ^= readU64LE(personal, 8);
    }
    var n = data.length;
    var off = 0;
    while (n - off > 128) {
      b2bCompress(h, data.slice(off, off + 128), BigInt(off + 128), false);
      off += 128;
    }
    var lastBlock = new Array(128).fill(0);
    for (var i = off; i < n; i++) lastBlock[i - off] = data[i];
    b2bCompress(h, lastBlock, BigInt(n), true);
    var out = [];
    for (var j = 0; j < outLen; j++) out.push(Number((h[j >> 3] >> BigInt(8 * (j & 7))) & BigInt(255)));
    return out;
  }

  // -------------------------------------------------------------- F4Jumble
  // ZIP 316, "Jumbling": a 4-round unkeyed Feistel construction over BLAKE2b.
  var F4_LH = 64;
  var F4_MIN = 38;
  var F4_MAX = (65536 + 1) * F4_LH; // 4194368

  function asciiBytes(s) {
    var out = [];
    for (var i = 0; i < s.length; i++) out.push(s.charCodeAt(i));
    return out;
  }

  function f4H(i, u, lL) {
    return blake2b(u, lL, asciiBytes("UA_F4Jumble_H").concat([i, 0, 0]));
  }

  function f4G(i, u, lR) {
    var out = [];
    for (var j = 0; j < Math.ceil(lR / F4_LH); j++) {
      out = out.concat(blake2b(u, 64, asciiBytes("UA_F4Jumble_G").concat([i, j & 255, (j >> 8) & 255])));
    }
    return out.slice(0, lR);
  }

  function xorBytes(a, b) {
    var out = [];
    for (var i = 0; i < a.length; i++) out.push(a[i] ^ b[i]);
    return out;
  }

  function f4Split(M) {
    if (M.length < F4_MIN || M.length > F4_MAX) throw new Error("F4Jumble input length out of range");
    var lL = Math.min(F4_LH, Math.floor(M.length / 2));
    return { lL: lL, lR: M.length - lL, left: M.slice(0, lL), right: M.slice(lL) };
  }

  function f4jumble(M) {
    var p = f4Split(M);
    var x = xorBytes(p.right, f4G(0, p.left, p.lR));
    var y = xorBytes(p.left, f4H(0, x, p.lL));
    var d = xorBytes(x, f4G(1, y, p.lR));
    var c = xorBytes(y, f4H(1, d, p.lL));
    return c.concat(d);
  }

  function f4jumbleInv(M) {
    var p = f4Split(M);
    var c = p.left, d = p.right;
    var y = xorBytes(c, f4H(1, d, p.lL));
    var x = xorBytes(d, f4G(1, y, p.lR));
    var a = xorBytes(y, f4H(0, x, p.lL));
    var b = xorBytes(x, f4G(0, a, p.lR));
    return a.concat(b);
  }

  // ------------------------------------------------------- Unified Addresses
  // Decoding procedure of ZIP 316 ("Encoding of Unified Addresses"), Revision 0 HRPs u / utest.
  var RECEIVER_NAMES = { 0: "p2pkh", 1: "p2sh", 2: "sapling", 3: "orchard" };
  var RECEIVER_LENGTHS = { 0: 20, 1: 20, 2: 43, 3: 43 };

  // 5-bit groups -> bytes. The incomplete group at the end must be 4 bits or fewer and all zero.
  function fiveToEight(data) {
    var acc = 0, bits = 0, out = [];
    for (var i = 0; i < data.length; i++) {
      acc = (acc << 5) | data[i];
      bits += 5;
      if (bits >= 8) {
        bits -= 8;
        out.push((acc >> bits) & 255);
      }
      acc &= (1 << bits) - 1;
    }
    if (bits > 4 || acc !== 0) return null;
    return out;
  }

  // Bitcoin compactSize, canonical form only. Returns { value, next } or null.
  function readCompactSize(bytes, i) {
    if (i >= bytes.length) return null;
    var first = bytes[i];
    if (first < 0xfd) return { value: first, next: i + 1 };
    if (first === 0xfd) {
      if (i + 3 > bytes.length) return null;
      var v2 = bytes[i + 1] | (bytes[i + 2] << 8);
      return v2 >= 0xfd ? { value: v2, next: i + 3 } : null;
    }
    if (first === 0xfe) {
      if (i + 5 > bytes.length) return null;
      var v4 = (bytes[i + 1] | (bytes[i + 2] << 8) | (bytes[i + 3] << 16)) + bytes[i + 4] * 0x1000000;
      return v4 >= 0x10000 ? { value: v4, next: i + 5 } : null;
    }
    return null; // 0xff: an 8-byte value is always above the 0x2000000 limit
  }

  function hex(bytes) {
    var s = "";
    for (var i = 0; i < bytes.length; i++) s += (bytes[i] < 16 ? "0" : "") + bytes[i].toString(16);
    return s;
  }

  // Returns { ok: true, network, receivers: [{ typecode, name, hex }] } or { ok: false, reason }.
  // What it checks: every rule of the ZIP 316 decoding procedure and of "Requirements for both
  // Unified Addresses and Unified Viewing Keys" that can be checked without elliptic-curve
  // arithmetic. What it cannot check: that a Sapling or Orchard receiver is a valid curve point.
  function parseUnifiedAddress(str) {
    var decoded = decodeBech32m(str);
    if (!decoded) return { ok: false, reason: "checksum" };
    var network = decoded.hrp === "u" ? "mainnet" : decoded.hrp === "utest" ? "testnet" : null;
    if (!network) return { ok: false, reason: "hrp" };
    var raw = fiveToEight(decoded.data);
    if (!raw) return { ok: false, reason: "padding-bits" };
    if (raw.length < F4_MIN || raw.length > F4_MAX) return { ok: false, reason: "length" };
    var M = f4jumbleInv(raw);
    var padding = asciiBytes(decoded.hrp);
    while (padding.length < 16) padding.push(0);
    for (var p = 0; p < 16; p++) {
      if (M[M.length - 16 + p] !== padding[p]) return { ok: false, reason: "hrp-padding" };
    }
    M = M.slice(0, M.length - 16);

    var receivers = [];
    var i = 0, prev = -1;
    while (i < M.length) {
      var tc = readCompactSize(M, i);
      if (!tc || tc.value > 0x2000000) return { ok: false, reason: "typecode" };
      var len = readCompactSize(M, tc.next);
      if (!len || len.value > 0x2000000) return { ok: false, reason: "length-field" };
      var end = len.next + len.value;
      if (end > M.length) return { ok: false, reason: "truncated" };
      if (tc.value <= prev) return { ok: false, reason: "order" }; // ascending, so also no duplicates
      if (tc.value >= 0xe0 && tc.value <= 0xfc) return { ok: false, reason: "must-understand" };
      if (RECEIVER_LENGTHS[tc.value] != null && RECEIVER_LENGTHS[tc.value] !== len.value) {
        return { ok: false, reason: "receiver-length" };
      }
      receivers.push({ typecode: tc.value, name: RECEIVER_NAMES[tc.value] || "unknown", hex: hex(M.slice(len.next, end)) });
      prev = tc.value;
      i = end;
    }
    var codes = receivers.map(function (r) { return r.typecode; });
    var isMeta = function (c) { return c >= 0xc0 && c <= 0xfc; };
    if (!codes.some(function (c) { return !isMeta(c); })) return { ok: false, reason: "no-items" };
    if (codes.indexOf(0) !== -1 && codes.indexOf(1) !== -1) return { ok: false, reason: "p2pkh-and-p2sh" };
    if (codes.indexOf(2) === -1 && codes.indexOf(3) === -1) return { ok: false, reason: "no-shielded" };
    return { ok: true, network: network, receivers: receivers };
  }

  // -------------------------------------------------------------- Addresses
  // Only shielded Unified Addresses are accepted:
  //  - transparent addresses (t1…, tm…) would make the payment public;
  //  - Sapling-only addresses (zs…, ztestsapling…) cannot be paid from Orchard after NU8,
  //    which forbids a net deposit into the Sapling pool;
  //  - the Unified Address must decode under ZIP 316 and contain an Orchard receiver. A UA with
  //    only Sapling (and transparent) receivers hits the same NU8 rule, or makes the wallet fall
  //    back to its transparent receiver, which would make the payment public.
  function checkAddress(raw) {
    var addr = String(raw || "").trim();
    if (!addr) return { ok: false, code: "empty", message: "Enter the address that should receive the payment." };
    var lower = addr.toLowerCase();
    if (/^t[1-9a-z]/i.test(addr) || lower.indexOf("tex1") === 0 || lower.indexOf("textest1") === 0) {
      return { ok: false, code: "transparent", message: "Transparent addresses are not accepted: everyone could see the payment. Use a shielded Unified Address (u1… or utest1…)." };
    }
    if (lower.indexOf("zs1") === 0 || lower.indexOf("ztestsapling1") === 0) {
      return { ok: false, code: "sapling", message: "Sapling-only addresses are not accepted: after NU8 a wallet cannot pay into Sapling. Use a Unified Address (u1… or utest1…)." };
    }
    var network = null;
    if (lower.indexOf("utest1") === 0) network = "testnet";
    else if (lower.indexOf("u1") === 0) network = "mainnet";
    if (!network) return { ok: false, code: "unknown", message: "This does not look like a Zcash Unified Address (u1… or utest1…)." };
    var decoded = decodeBech32m(addr);
    if (!decoded || (decoded.hrp !== "u" && decoded.hrp !== "utest")) {
      return { ok: false, code: "checksum", message: "The address has a typo: its checksum does not match. Copy it again from the wallet." };
    }
    var ua = parseUnifiedAddress(addr);
    if (!ua.ok) {
      return { ok: false, code: "invalid", reason: ua.reason, message: "This is not a valid Unified Address (" + ua.reason + "). Copy it again from the wallet." };
    }
    var names = ua.receivers.map(function (r) { return r.name; });
    if (names.indexOf("orchard") === -1) {
      return { ok: false, code: "no-orchard", receivers: names, message: "This Unified Address has no Orchard receiver (it has: " + names.join(", ") + "). Use an address from a wallet that supports Orchard." };
    }
    return { ok: true, address: lower, network: network, receivers: names };
  }

  // ---------------------------------------------------------------- Amounts
  var ZATS_PER_ZEC = 100000000;
  var MAX_ZATS = 21000000 * ZATS_PER_ZEC;

  // Parses "0.1" / "1,5" into zatoshis without floating point. Returns { ok, zats } or { ok:false, message }.
  function parseAmount(raw) {
    var s = String(raw == null ? "" : raw).trim().replace(",", ".");
    if (!s) return { ok: false, message: "Enter an amount." };
    var m = /^(\d{1,8})(?:\.(\d{1,8}))?$/.exec(s);
    if (!m) return { ok: false, message: "Use a number like 0.1 (at most 8 digits after the point)." };
    var whole = parseInt(m[1], 10);
    var frac = parseInt(((m[2] || "") + "00000000").slice(0, 8), 10);
    var zats = whole * ZATS_PER_ZEC + frac;
    if (zats <= 0) return { ok: false, message: "The amount must be more than zero." };
    if (zats > MAX_ZATS) return { ok: false, message: "The amount is larger than all ZEC that will ever exist." };
    return { ok: true, zats: zats };
  }

  // 10000000 -> "0.1" (ZIP-321 amount format: no exponent, at most 8 decimals, no trailing zeros).
  function formatZec(zats) {
    var whole = Math.floor(zats / ZATS_PER_ZEC);
    var frac = String(zats % ZATS_PER_ZEC);
    while (frac.length < 8) frac = "0" + frac;
    frac = frac.replace(/0+$/, "");
    return frac ? whole + "." + frac : String(whole);
  }

  // ------------------------------------------------------------------ Memos
  function utf8Bytes(str) {
    if (typeof TextEncoder !== "undefined") return Array.from(new TextEncoder().encode(str));
    return Array.from(Buffer.from(str, "utf8"));
  }

  function utf8String(bytes) {
    if (typeof TextDecoder !== "undefined") return new TextDecoder().decode(new Uint8Array(bytes));
    return Buffer.from(bytes).toString("utf8");
  }

  var B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

  // base64url without padding, as ZIP-321 requires for the memo parameter.
  function base64url(bytes) {
    var out = "";
    for (var i = 0; i < bytes.length; i += 3) {
      var n = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0);
      out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63];
      if (i + 1 < bytes.length) out += B64[(n >> 6) & 63];
      if (i + 2 < bytes.length) out += B64[n & 63];
    }
    return out;
  }

  function fromBase64url(s) {
    var bytes = [];
    var buf = 0, bits = 0;
    for (var i = 0; i < s.length; i++) {
      var v = B64.indexOf(s.charAt(i));
      if (v === -1) throw new Error("bad base64url");
      buf = (buf << 6) | v;
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        bytes.push((buf >> bits) & 255);
      }
    }
    return bytes;
  }

  // ------------------------------------------------------------ Order codes
  // Unambiguous characters only (no 0/O, 1/I/L), so a code can also be read aloud.
  var CODE_CHARS = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

  function randomInt(max) {
    var c = (typeof crypto !== "undefined" && crypto.getRandomValues) ? crypto : require("crypto").webcrypto;
    var limit = 256 - (256 % max);
    var b = new Uint8Array(1);
    do { c.getRandomValues(b); } while (b[0] >= limit);
    return b[0] % max;
  }

  // "ZI-7F3K-9QXA": 8 random characters, about 40 bits, so two orders will not collide by chance.
  function newOrderCode() {
    var s = "";
    for (var i = 0; i < 8; i++) s += CODE_CHARS.charAt(randomInt(CODE_CHARS.length));
    return "ZI-" + s.slice(0, 4) + "-" + s.slice(4);
  }

  function isOrderCode(s) {
    return /^ZI-[23456789A-HJKMNP-Z]{4}-[23456789A-HJKMNP-Z]{4}$/.test(String(s));
  }

  // The memo holds the order code only: no names, phone numbers or descriptions go on chain.
  function memoFor(orderCode) {
    return "ZEC Invoice " + orderCode;
  }

  // Finds the order code inside a received memo (wallets may add text around it).
  function orderCodeInMemo(memo) {
    var m = /ZI-[23456789A-HJKMNP-Z]{4}-[23456789A-HJKMNP-Z]{4}/.exec(String(memo || "").toUpperCase());
    return m ? m[0] : null;
  }

  // ---------------------------------------------------------------- ZIP-321
  // zcash:<address>?amount=<ZEC>&memo=<base64url>&message=<text for the payer's wallet>
  // The message is only shown by the payer's wallet; it is not written to the chain.
  function buildPaymentUri(opts) {
    var a = checkAddress(opts.address);
    if (!a.ok) throw new Error(a.message);
    var amt = parseAmount(opts.amount);
    if (!amt.ok) throw new Error(amt.message);
    var memoBytes = utf8Bytes(opts.memo || "");
    if (memoBytes.length > 512) throw new Error("A memo can hold at most 512 bytes.");
    var params = ["amount=" + formatZec(amt.zats)];
    if (memoBytes.length) params.push("memo=" + base64url(memoBytes));
    if (opts.message) params.push("message=" + encodeURIComponent(String(opts.message).slice(0, 200)));
    return "zcash:" + a.address + "?" + params.join("&");
  }

  // Reads back a single-payment ZIP-321 URI (used by the tests and the "pay this invoice" view).
  function parsePaymentUri(uri) {
    var m = /^zcash:([^?]+)(?:\?(.*))?$/i.exec(String(uri));
    if (!m) throw new Error("Not a zcash: URI");
    var out = { address: m[1] };
    (m[2] || "").split("&").filter(Boolean).forEach(function (kv) {
      var i = kv.indexOf("=");
      var k = kv.slice(0, i), v = kv.slice(i + 1);
      if (k === "amount") out.amount = v;
      else if (k === "memo") out.memo = utf8String(fromBase64url(v));
      else if (k === "message") out.message = decodeURIComponent(v);
      else if (k === "label") out.label = decodeURIComponent(v);
    });
    return out;
  }

  // ------------------------------------------------------ Shareable invoices
  // An invoice travels in the URL fragment (#…), which browsers never send to any server.
  function encodeInvoice(inv) {
    return "#" + [
      "to=" + encodeURIComponent(inv.address),
      "amt=" + encodeURIComponent(inv.amount),
      "order=" + encodeURIComponent(inv.order),
      inv.description ? "desc=" + encodeURIComponent(inv.description) : null
    ].filter(Boolean).join("&");
  }

  function decodeInvoice(hash) {
    var h = String(hash || "").replace(/^#/, "");
    if (!h) return null;
    var inv = {};
    h.split("&").forEach(function (kv) {
      var i = kv.indexOf("=");
      if (i < 0) return;
      var k = kv.slice(0, i);
      var v;
      try { v = decodeURIComponent(kv.slice(i + 1)); } catch (e) { return; }
      if (k === "to") inv.address = v;
      else if (k === "amt") inv.amount = v;
      else if (k === "order") inv.order = v;
      else if (k === "desc") inv.description = v;
    });
    if (!inv.address || !inv.amount || !isOrderCode(inv.order)) return null;
    if (!checkAddress(inv.address).ok || !parseAmount(inv.amount).ok) return null;
    return inv;
  }

  // ------------------------------------------------------------- Sales log
  // The seller's list of invoices, kept only in this browser (localStorage). Pure helpers: the
  // page passes in what it read and stores what they return.
  var SALE_STATUSES = { waiting: 0, underpaid: 1, mined: 2, paid: 3 };

  function isSale(e) {
    return !!e && isOrderCode(e.order) && checkAddress(e.address).ok && parseAmount(e.amount).ok &&
      SALE_STATUSES.hasOwnProperty(e.status) && typeof e.createdAt === "number" &&
      (e.demo === undefined || typeof e.demo === "boolean") &&
      (e.txids === undefined || (Array.isArray(e.txids) && e.txids.length <= 20 && e.txids.every(isTxid)));
  }

  // A real txid (64 hex digits, explorer order) or a simulated demo one.
  function isTxid(t) {
    return typeof t === "string" && /^([0-9a-f]{64}|demo-[A-Za-z0-9-]{1,40})$/.test(t);
  }

  // Reads stored JSON; anything broken or tampered with is dropped instead of breaking the page.
  function parseSales(json) {
    var list;
    try { list = JSON.parse(json || "[]"); } catch (e) { return []; }
    return Array.isArray(list) ? list.filter(isSale) : [];
  }

  // Adds or updates one invoice, newest first, at most `max` entries. A status never goes back
  // (a late "mined" reply cannot undo "paid").
  function updateSales(list, entry, max) {
    max = max || 200;
    var old = null;
    var rest = (list || []).filter(function (e) {
      if (e.order === entry.order) { old = e; return false; }
      return true;
    });
    var merged = {
      order: entry.order,
      address: entry.address || (old && old.address),
      amount: entry.amount || (old && old.amount),
      status: entry.status,
      createdAt: old ? old.createdAt : entry.createdAt,
      paidAt: (old && old.paidAt) || (entry.status === "paid" ? entry.paidAt : undefined),
      demo: entry.demo !== undefined ? entry.demo : old ? old.demo : undefined,
      txids: entry.txids && entry.txids.length ? entry.txids.slice(0, 20) : old ? old.txids : undefined
    };
    if (old && SALE_STATUSES[old.status] > SALE_STATUSES[entry.status]) merged.status = old.status;
    if (merged.paidAt === undefined) delete merged.paidAt;
    if (merged.demo === undefined) delete merged.demo;
    if (merged.txids === undefined) delete merged.txids;
    if (!isSale(merged)) return list || [];
    return [merged].concat(rest).slice(0, max);
  }

  // One CSV cell. A spreadsheet runs a cell that starts with = + - @ (or tab / CR) as a formula,
  // so such cells get a leading apostrophe; cells with commas, quotes or line breaks are quoted.
  function csvCell(v) {
    var t = v == null ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(t)) t = "'" + t;
    return /[",\r\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
  }

  function salesToCsv(list) {
    var rows = [["order", "amount", "unit", "status", "demo", "created_at", "paid_at", "txids"]];
    (list || []).forEach(function (e) {
      var unit = checkAddress(e.address).network === "mainnet" ? "ZEC" : "TAZ";
      rows.push([
        e.order, e.amount, unit, e.status, e.demo ? "yes" : "no",
        new Date(e.createdAt).toISOString(),
        e.paidAt ? new Date(e.paidAt).toISOString() : "",
        (e.txids || []).join(" ")
      ]);
    });
    return rows.map(function (r) { return r.map(csvCell).join(","); }).join("\r\n") + "\r\n";
  }

  return {
    csvCell: csvCell,
    salesToCsv: salesToCsv,
    parseSales: parseSales,
    updateSales: updateSales,
    decodeBech32m: decodeBech32m,
    blake2b: blake2b,
    f4jumble: f4jumble,
    f4jumbleInv: f4jumbleInv,
    parseUnifiedAddress: parseUnifiedAddress,
    checkAddress: checkAddress,
    parseAmount: parseAmount,
    formatZec: formatZec,
    base64url: base64url,
    fromBase64url: fromBase64url,
    newOrderCode: newOrderCode,
    isOrderCode: isOrderCode,
    memoFor: memoFor,
    orderCodeInMemo: orderCodeInMemo,
    buildPaymentUri: buildPaymentUri,
    parsePaymentUri: parsePaymentUri,
    encodeInvoice: encodeInvoice,
    decodeInvoice: decodeInvoice
  };
});

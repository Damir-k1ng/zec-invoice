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

  // -------------------------------------------------------------- Addresses
  // Only shielded Unified Addresses are accepted:
  //  - transparent addresses (t1…, tm…) would make the payment public;
  //  - Sapling-only addresses (zs…, ztestsapling…) cannot be paid from Orchard after NU8,
  //    which forbids a net deposit into the Sapling pool.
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
    return { ok: true, address: lower, network: network };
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

  return {
    decodeBech32m: decodeBech32m,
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

// Payment matching: turns the incoming notes of a watch-only wallet into an invoice status.
// Pure functions, no I/O, so they are easy to test (see test/checker.test.js).
"use strict";
const { orderCodeInMemo } = require("../web/zip321.js");

// ZIP 302 memo bytes -> text. 0xF6 means "no memo"; a first byte above 0xF4 is not text.
function memoText(bytes) {
  if (!bytes || !bytes.length || bytes[0] > 0xf4) return null;
  let end = bytes.length;
  while (end > 0 && bytes[end - 1] === 0) end--;
  return Buffer.from(bytes.subarray ? bytes.subarray(0, end) : bytes.slice(0, end)).toString("utf8");
}

// Rows from the wallet database (one per received output) -> one payment per transaction.
// Change and transfers between our own accounts are left out by the SQL query that feeds this.
function groupPayments(rows, tipHeight) {
  const byTx = new Map();
  for (const r of rows) {
    const txid = Buffer.from(r.txid).reverse().toString("hex"); // the DB keeps txids in internal byte order
    const p = byTx.get(txid) || { txid, zats: 0, memos: [], height: r.mined_height == null ? null : Number(r.mined_height) };
    p.zats += Number(r.value);
    const m = memoText(r.memo);
    if (m && !p.memos.includes(m)) p.memos.push(m);
    byTx.set(txid, p);
  }
  return [...byTx.values()].map((p) => ({
    ...p,
    order: p.memos.map(orderCodeInMemo).find(Boolean) || null,
    confirmations: p.height && tipHeight ? Math.max(0, tipHeight - p.height + 1) : 0,
  }));
}

// Status of one invoice, given every payment the wallet has seen.
//  waiting   - nothing with this order code yet
//  underpaid - payments for this order arrived, but they add up to less than the invoice
//  mined     - the full amount is in a block, waiting for `required` confirmations
//  paid      - the full amount has at least `required` confirmations
function invoiceStatus(order, expectedZats, payments, required) {
  const mine = payments.filter((p) => p.order === order && p.height);
  const total = mine.reduce((s, p) => s + p.zats, 0);
  const base = { order, expected: expectedZats, required, zats: total, txids: mine.map((p) => p.txid) };
  if (!mine.length) return { ...base, status: "waiting", confirmations: 0, height: null };
  if (total < expectedZats) {
    return { ...base, status: "underpaid", confirmations: Math.min(...mine.map((p) => p.confirmations)), height: Math.max(...mine.map((p) => p.height)) };
  }
  // The invoice is settled by the payment that completed it: count confirmations from there.
  const byHeight = [...mine].sort((a, b) => a.height - b.height);
  let sum = 0;
  let completing = byHeight[byHeight.length - 1];
  for (const p of byHeight) {
    sum += p.zats;
    if (sum >= expectedZats) { completing = p; break; }
  }
  const confirmations = completing.confirmations;
  return {
    ...base,
    status: confirmations >= required ? "paid" : "mined",
    confirmations,
    height: completing.height,
  };
}

module.exports = { memoText, groupPayments, invoiceStatus };

// Demo payment source: no wallet, no network. The first time an order is asked about, a payment
// for it "appears" 15 seconds later and gets one confirmation every 10 seconds.
// The clock and the size limit are injectable for the tests (test/demo.test.js).
"use strict";
const { invoiceStatus } = require("./checker.js");

function createDemoSource({ required, maxOrders = 1000, now = Date.now } = {}) {
  // Map keeps insertion order, so the first key is always the oldest order.
  const started = new Map();
  return {
    mode: "demo",
    status(order, zats) {
      if (!started.has(order)) {
        if (started.size >= maxOrders) started.delete(started.keys().next().value);
        started.set(order, now());
      }
      const age = (now() - started.get(order)) / 1000;
      const confirmations = age < 15 ? 0 : 1 + Math.floor((age - 15) / 10);
      const payments = confirmations
        ? [{ txid: "demo-" + order, zats, memos: ["ZEC Invoice " + order], order, height: 1000, confirmations }]
        : [];
      return { ...invoiceStatus(order, zats, payments, required), demo: true };
    },
    health: () => ({ mode: "demo", orders: started.size }),
    size: () => started.size,
  };
}

module.exports = { createDemoSource };

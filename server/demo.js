// Demo payment source: no wallet, no network. The first time an order is asked about, a payment
// for it "appears" 15 seconds later and gets one confirmation every 10 seconds.
//
// "Try to cheat" scenarios replace that payment with a dishonest or broken one. Each scenario
// only builds the list of payments that a wallet would have seen; the verdict comes from the
// same invoiceStatus() that judges real payments, so the demo shows the real rules at work.
// The clock and the size limit are injectable for the tests (test/demo.test.js).
"use strict";
const { invoiceStatus } = require("./checker.js");
const { newOrderCode } = require("../web/zip321.js");

const SCENARIOS = {
  pay: "The buyer pays the full amount with the invoice's memo.",
  underpay: "The buyer pays only half of the amount.",
  topup: "The buyer pays half, then pays the rest in a second transaction.",
  "edited-link": "The buyer edited the amount in their copy of the link to a tenth.",
  "wrong-code": "The buyer pays the full amount, but with another order's code in the memo.",
  "no-memo": "The buyer pays the full amount without a memo.",
};

function simulatedPayments(order, zats, scenario, confirmations, otherOrder) {
  if (!confirmations) return [];
  const p = (suffix, amount, memo, conf = confirmations, height = 1000) => ({
    txid: "demo-" + order + "-" + suffix,
    zats: amount,
    memos: memo ? [memo] : [],
    order: memo ? memo.replace(/^ZEC Invoice /, "") : null,
    height,
    confirmations: conf,
  });
  const memo = "ZEC Invoice " + order;
  switch (scenario) {
    case "underpay": return [p("half", Math.floor(zats / 2), memo)];
    case "topup": {
      const first = p("half", Math.floor(zats / 2), memo);
      // The second payment comes 2 blocks later, so it has 2 confirmations fewer.
      if (confirmations <= 2) return [first];
      return [first, p("rest", zats - Math.floor(zats / 2), memo, confirmations - 2, 1002)];
    }
    case "edited-link": return [p("edited", Math.max(1, Math.floor(zats / 10)), memo)];
    case "wrong-code": return [p("other", zats, "ZEC Invoice " + otherOrder)];
    case "no-memo": return [p("nomemo", zats, null)];
    default: return [p("full", zats, memo)];
  }
}

function createDemoSource({ required, maxOrders = 1000, now = Date.now } = {}) {
  // Map keeps insertion order, so the first key is always the oldest order.
  const started = new Map();
  return {
    mode: "demo",
    scenarios: Object.keys(SCENARIOS),
    // scenario: one of SCENARIOS; choosing a different one restarts that order's clock.
    status(order, zats, scenario = "pay") {
      if (!SCENARIOS[scenario]) throw new Error("unknown scenario");
      let s = started.get(order);
      if (!s || s.scenario !== scenario) {
        if (!s && started.size >= maxOrders) started.delete(started.keys().next().value);
        s = { at: now(), scenario, other: newOrderCode() };
        started.delete(order);
        started.set(order, s);
      }
      const age = (now() - s.at) / 1000;
      const confirmations = age < 15 ? 0 : 1 + Math.floor((age - 15) / 10);
      const payments = simulatedPayments(order, zats, scenario, confirmations, s.other);
      return {
        ...invoiceStatus(order, zats, payments, required),
        demo: true,
        scenario,
        explanation: SCENARIOS[scenario],
        // What the wallet saw, and whether it counted for this order (for the demo panel).
        seen: payments.map((x) => ({ zats: x.zats, memo: x.memos[0] || null, counted: x.order === order })),
      };
    },
    health: () => ({ mode: "demo", orders: started.size }),
    size: () => started.size,
  };
}

module.exports = { createDemoSource, SCENARIOS };

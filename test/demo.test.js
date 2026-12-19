// Tests for the demo "try to cheat" scenarios: each must end in the status that the real
// matching rules give. Run with: npm test
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { join } = require("node:path");
const { createDemoSource, SCENARIOS } = require("../server/demo.js");

const O = "ZI-7F3K-9QXA";
const Z1 = 10_000_000; // 0.1

// Status of one order under one scenario after `seconds` of simulated time.
function after(scenario, seconds) {
  let t = 0;
  const demo = createDemoSource({ required: 3, now: () => t });
  demo.status(O, Z1, scenario);
  t = seconds * 1000;
  return demo.status(O, Z1, scenario);
}

test("every scenario starts as waiting, before the first block", () => {
  for (const sc of Object.keys(SCENARIOS)) assert.equal(after(sc, 10).status, "waiting", sc);
});

test("pay: mined, then paid after 3 confirmations", () => {
  assert.equal(after("pay", 16).status, "mined");
  const s = after("pay", 40);
  assert.equal(s.status, "paid");
  assert.deepEqual(s.seen, [{ zats: Z1, memo: "ZEC Invoice " + O, counted: true }]);
});

test("underpay and edited-link stay underpaid, however long you wait", () => {
  for (const sc of ["underpay", "edited-link"]) {
    const s = after(sc, 600);
    assert.equal(s.status, "underpaid", sc);
    assert.ok(s.zats < Z1);
  }
  assert.equal(after("edited-link", 600).zats, Z1 / 10);
});

test("topup: underpaid first, paid once the second payment has 3 confirmations", () => {
  assert.equal(after("topup", 16).status, "underpaid");
  assert.equal(after("topup", 50).status, "mined"); // rest has 2 of 3
  const s = after("topup", 60);
  assert.equal(s.status, "paid");
  assert.equal(s.zats, Z1);
  assert.equal(s.txids.length, 2);
});

test("wrong-code and no-memo never pay this order, even with the full amount", () => {
  for (const sc of ["wrong-code", "no-memo"]) {
    const s = after(sc, 600);
    assert.equal(s.status, "waiting", sc);
    assert.equal(s.zats, 0);
    assert.equal(s.seen.length, 1);
    assert.equal(s.seen[0].counted, false);
    assert.equal(s.seen[0].zats, Z1);
  }
  assert.match(after("wrong-code", 600).seen[0].memo, /^ZEC Invoice ZI-/);
  assert.notEqual(after("wrong-code", 600).seen[0].memo, "ZEC Invoice " + O);
  assert.equal(after("no-memo", 600).seen[0].memo, null);
});

test("switching scenario restarts the order's clock; unknown scenarios are refused", () => {
  let t = 0;
  const demo = createDemoSource({ required: 3, now: () => t });
  demo.status(O, Z1, "pay");
  t = 60_000;
  assert.equal(demo.status(O, Z1, "pay").status, "paid");
  assert.equal(demo.status(O, Z1, "underpay").status, "waiting");
  assert.equal(demo.size(), 1);
  assert.throws(() => demo.status(O, Z1, "steal"), /unknown scenario/);
});

test("demo server: scenario parameter accepted, unknown scenario refused", async (t) => {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const proc = spawn(process.execPath, [join(__dirname, "..", "server", "server.js"), "--demo", "--port", String(port)], { stdio: "pipe" });
  t.after(() => proc.kill());
  await new Promise((resolve, reject) => {
    proc.stdout.on("data", (d) => String(d).includes("http://") && resolve());
    proc.on("exit", () => reject(new Error("server exited")));
  });
  const base = `http://127.0.0.1:${port}/api/invoices/${O}?zats=${Z1}`;
  const s = await (await fetch(base + "&scenario=wrong-code")).json();
  assert.equal(s.scenario, "wrong-code");
  assert.match(s.explanation, /another order's code/);
  assert.equal((await fetch(base + "&scenario=steal")).status, 400);
  assert.equal((await (await fetch(base)).json()).scenario, "pay");
});

test("checker answers only requests addressed to 127.0.0.1 or localhost (DNS rebinding)", async (t) => {
  const http = require("node:http");
  const port = 20000 + Math.floor(Math.random() * 20000);
  const proc = spawn(process.execPath, [join(__dirname, "..", "server", "server.js"), "--demo", "--port", String(port)], { stdio: "pipe" });
  t.after(() => proc.kill());
  await new Promise((resolve, reject) => {
    proc.stdout.on("data", (d) => String(d).includes("http://") && resolve());
    proc.on("exit", () => reject(new Error("server exited")));
  });
  // host === null: send no Host header at all (Node would otherwise add the right one itself).
  const get = (host) => new Promise((resolve, reject) => {
    const opts = { host: "127.0.0.1", port, path: "/api/health", setHost: host !== null, headers: host ? { Host: host } : {} };
    http.get(opts, (r) => { r.resume(); resolve(r.statusCode); }).on("error", reject);
  });
  assert.equal(await get(`127.0.0.1:${port}`), 200);
  assert.equal(await get(`localhost:${port}`), 200);
  assert.equal(await get(`evil.example:${port}`), 421);
  assert.equal(await get("127.0.0.1"), 421);
  // No Host header at all: Node itself refuses an HTTP/1.1 request like that (400).
  assert.ok([400, 421].includes(await get(null)));
});

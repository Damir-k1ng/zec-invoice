// Tests for the checker's settings, viewing-key loading, redaction and the demo source.
// Run with: npm test
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { mkdtempSync, writeFileSync, chmodSync, rmSync, mkdirSync, statSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { parseIntOption, parseConfig, loadUfvk, redact } = require("../server/config.js");
const { createDemoSource } = require("../server/demo.js");
const { WatchWallet } = require("../server/wallet.js");

const SERVER = join(__dirname, "..", "server", "server.js");
// Syntactically valid testnet UFVK prefix + Bech32 characters. Not a real key: nothing here can
// see or spend any funds. Real keys never go into the repository.
const FAKE_UFVK = "uviewtest1" + "qpzry9x8gf2tvdw0s3jn54khce6mua7l".repeat(8);

const tmp = () => mkdtempSync(join(tmpdir(), "zec-invoice-"));

// Runs the checker and collects its exit code and output. The test fails if it does not exit.
function runServer(args, env = {}) {
  return new Promise((resolve, reject) => {
    const cleanEnv = { ...process.env, ZEC_INVOICE_UFVK: undefined, ZEC_INVOICE_UFVK_FILE: undefined, PORT: undefined, ...env };
    for (const k of Object.keys(cleanEnv)) if (cleanEnv[k] === undefined) delete cleanEnv[k];
    const p = spawn(process.execPath, [SERVER, ...args], { env: cleanEnv, stdio: "pipe" });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (out += d));
    const t = setTimeout(() => { p.kill(); reject(new Error("server did not exit: " + out)); }, 5000);
    p.on("exit", (code) => { clearTimeout(t); resolve({ code, out }); });
  });
}

// --- task 1: whole numbers in range ---
test("parseIntOption accepts plain whole numbers in range", () => {
  assert.equal(parseIntOption("--confirmations", "3", { min: 1, max: 100 }), 3);
  assert.equal(parseIntOption("--confirmations", " 100 ", { min: 1, max: 100 }), 100);
  assert.equal(parseIntOption("--port", "65535", { min: 1, max: 65535 }), 65535);
  assert.equal(parseIntOption("--sync-seconds", "5", { min: 5 }), 5);
});

test("parseIntOption refuses empty, letters, zero, negative, fractions and too large", () => {
  const bad = ["", "   ", "abc", "3abc", "0", "-1", "+3", "1.5", "1e3", "0x10", "101", "99999999999999999999", null, undefined];
  for (const raw of bad) {
    assert.throws(() => parseIntOption("--confirmations", raw, { min: 1, max: 100 }), /--confirmations must be/, String(raw));
  }
  assert.throws(() => parseIntOption("--port", "70000", { min: 1, max: 65535 }), /from 1 to 65535, got 70000/);
  assert.throws(() => parseIntOption("--sync-seconds", "4", { min: 5 }), /at least 5, got 4/);
});

test("parseConfig: defaults, flags, environment, and flags win over the environment", () => {
  const d = parseConfig([], {});
  assert.deepEqual(d, { demo: false, port: 8787, confirmations: 3, syncSeconds: 20, birthday: null, server: "zecrocks" });
  const c = parseConfig(["--demo", "--port", "9000", "--confirmations", "5", "--sync-seconds", "10", "--birthday", "4762500", "--server", "localhost:9067"], {});
  assert.deepEqual(c, { demo: true, port: 9000, confirmations: 5, syncSeconds: 10, birthday: 4762500, server: "localhost:9067" });
  assert.equal(parseConfig([], { PORT: "8080", ZEC_INVOICE_CONFIRMATIONS: "2" }).port, 8080);
  assert.equal(parseConfig([], { ZEC_INVOICE_CONFIRMATIONS: "2" }).confirmations, 2);
  assert.equal(parseConfig(["--confirmations", "7"], { ZEC_INVOICE_CONFIRMATIONS: "2" }).confirmations, 7);
});

test("parseConfig names the bad setting, from a flag or from the environment", () => {
  assert.throws(() => parseConfig(["--confirmations", "abc"], {}), /--confirmations must be a whole number/);
  assert.throws(() => parseConfig([], { ZEC_INVOICE_CONFIRMATIONS: "abc" }), /ZEC_INVOICE_CONFIRMATIONS must be/);
  assert.throws(() => parseConfig([], { PORT: "0" }), /PORT must be from 1 to 65535/);
  assert.throws(() => parseConfig([], { PORT: "" }), /PORT must be a whole number/);
  assert.throws(() => parseConfig(["--port"], {}), /--port needs a value/);
  assert.throws(() => parseConfig(["--port", "--demo"], {}), /--port needs a value/);
  assert.throws(() => parseConfig(["--cofirmations", "3"], {}), /Unknown option "--cofirmations"/);
  assert.throws(() => parseConfig(["--host", "0.0.0.0"], {}), /Unknown option "--host"/);
  assert.throws(() => parseConfig(["--server", "evil server"], {}), /--server must be/);
  assert.throws(() => parseConfig(["--server", "host:99999"], {}), /--server must be/);
});

test("the checker stops with exit code 1 on a bad number (the NaN bug)", async () => {
  for (const args of [["--demo", "--confirmations", "abc"], ["--demo", "--port", "99999"], ["--demo", "--sync-seconds", "1"]]) {
    const r = await runServer(args);
    assert.equal(r.code, 1, args.join(" "));
    assert.match(r.out, /must be/);
  }
  const r = await runServer(["--demo"], { ZEC_INVOICE_CONFIRMATIONS: "1.5" });
  assert.equal(r.code, 1);
  assert.match(r.out, /ZEC_INVOICE_CONFIRMATIONS must be a whole number/);
});

// --- task 2: the viewing key never on the command line, never in output ---
test("--ufvk is refused, and the key it was given is not printed", async () => {
  assert.throws(() => parseConfig(["--ufvk", FAKE_UFVK], {}), /--ufvk was removed/);
  const r = await runServer(["--ufvk", FAKE_UFVK]);
  assert.equal(r.code, 1);
  assert.match(r.out, /--ufvk was removed/);
  assert.ok(!r.out.includes(FAKE_UFVK.slice(10, 40)), "key leaked: " + r.out);
});

test("loadUfvk reads ZEC_INVOICE_UFVK", () => {
  assert.equal(loadUfvk({ ZEC_INVOICE_UFVK: "  " + FAKE_UFVK + "\n" }), FAKE_UFVK);
});

test("loadUfvk reads a chmod-600 key file and refuses a file other users can read", (t) => {
  const dir = tmp();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "ufvk");
  writeFileSync(file, FAKE_UFVK + "\n");
  chmodSync(file, 0o600);
  assert.equal(loadUfvk({ ZEC_INVOICE_UFVK_FILE: file }), FAKE_UFVK);
  if (process.platform !== "win32") {
    chmodSync(file, 0o644);
    assert.throws(() => loadUfvk({ ZEC_INVOICE_UFVK_FILE: file }), /can be read by other users \(mode 644\)/);
    chmodSync(file, 0o620);
    assert.throws(() => loadUfvk({ ZEC_INVOICE_UFVK_FILE: file }), /other users/);
  }
});

test("loadUfvk refuses: both sources, none, a missing file, a folder, a non-key", (t) => {
  const dir = tmp();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.throws(() => loadUfvk({ ZEC_INVOICE_UFVK: FAKE_UFVK, ZEC_INVOICE_UFVK_FILE: "/x" }), /not both/);
  assert.throws(() => loadUfvk({}), /No viewing key/);
  assert.throws(() => loadUfvk({ ZEC_INVOICE_UFVK_FILE: join(dir, "missing") }), /Cannot read ZEC_INVOICE_UFVK_FILE \(ENOENT\)/);
  mkdirSync(join(dir, "folder"), { mode: 0o700 });
  assert.throws(() => loadUfvk({ ZEC_INVOICE_UFVK_FILE: join(dir, "folder") }), /not a regular file/);
  assert.throws(() => loadUfvk({ ZEC_INVOICE_UFVK: "uview1short!" }), /must be a Unified Full Viewing Key/);
  // A spending key or seed phrase pasted by mistake is refused and not echoed.
  try { loadUfvk({ ZEC_INVOICE_UFVK: "abandon abandon ability" }); } catch (e) { assert.doesNotMatch(e.message, /abandon/); }
});

test("the checker without a key exits with a hint instead of running", async () => {
  const r = await runServer([]);
  assert.equal(r.code, 1);
  assert.match(r.out, /No viewing key/);
});

test("redact hides viewing keys in any text", () => {
  const msg = `Command failed: zcash-devtool wallet init-fvk --fvk ${FAKE_UFVK} -s zecrocks`;
  const out = redact(msg, [FAKE_UFVK]);
  assert.ok(!out.includes(FAKE_UFVK.slice(10)));
  assert.match(out, /--fvk \[viewing key hidden\] -s zecrocks/);
  assert.match(redact("error: invalid value 'uview1acdefghjkmnpqr' for '--fvk'"), /\[viewing key hidden\]/);
  assert.equal(redact("Synced to block 5"), "Synced to block 5");
});

test("a failing zcash-devtool never puts the key in the error (stderr or command line)", async (t) => {
  if (process.platform === "win32") return;
  const dir = tmp();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // A stand-in zcash-devtool that fails and prints its whole command line to stderr.
  const fake = join(dir, "fake-devtool");
  writeFileSync(fake, `#!/bin/sh\necho "error: bad call: $*" >&2\nexit 2\n`);
  chmodSync(fake, 0o700);
  const w = new WatchWallet({ ufvk: FAKE_UFVK, devtool: fake, dir: join(dir, "watch") });
  await assert.rejects(w.init(), (e) => {
    assert.match(e.message, /init-fvk --name zec-invoice --fvk \[viewing key hidden\]/);
    assert.ok(!e.message.includes(FAKE_UFVK.slice(10, 40)));
    return true;
  });
  await w.sync();
  assert.ok(w.lastError && !w.lastError.includes(FAKE_UFVK.slice(10, 40)));
  assert.ok(!JSON.stringify(w).includes(FAKE_UFVK.slice(10, 40)), "the key must not be serialisable");
  if (process.platform !== "win32") assert.equal(statSync(join(dir, "watch")).mode & 0o777, 0o700);
});

test("a missing zcash-devtool gives a clear error", async (t) => {
  const dir = tmp();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const w = new WatchWallet({ ufvk: FAKE_UFVK, devtool: join(dir, "nope"), dir: join(dir, "watch") });
  await assert.rejects(w.init(), /zcash-devtool not found/);
});

// --- task 3: demo memory is bounded ---
test("demo source keeps at most maxOrders orders and forgets the oldest", () => {
  let t = 0;
  const demo = createDemoSource({ required: 3, maxOrders: 1000, now: () => t });
  // The server validates order codes before the demo source sees them; here any distinct keys do.
  const orders = new Set();
  for (let i = 0; orders.size < 1001; i++) orders.add("order-" + i);
  const list = [...orders];
  for (const o of list) demo.status(o, 10_000_000);
  assert.equal(demo.size(), 1000);
  assert.equal(demo.health().orders, 1000);
  // The first order was evicted: asking again starts its clock again (waiting), the newest is kept.
  t = 20_000;
  assert.equal(demo.status(list[1000], 10_000_000).status, "mined");
  assert.equal(demo.status(list[0], 10_000_000).status, "waiting");
  assert.equal(demo.size(), 1000);
});

test("demo source timing: waiting, then mined, then paid", () => {
  let t = 0;
  const demo = createDemoSource({ required: 3, now: () => t });
  const o = "ZI-7F3K-9QXA";
  assert.equal(demo.status(o, 10_000_000).status, "waiting");
  t = 14_999; assert.equal(demo.status(o, 10_000_000).status, "waiting");
  t = 15_000; assert.equal(demo.status(o, 10_000_000).status, "mined");
  t = 35_000; const s = demo.status(o, 10_000_000);
  assert.equal(s.status, "paid");
  assert.equal(s.demo, true);
});

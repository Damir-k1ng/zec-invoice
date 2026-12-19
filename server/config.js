// Command-line and environment settings of the checker, validated before anything starts.
// Pure functions (no I/O except reading a key file), so they are easy to test (test/config.test.js).
"use strict";
const fs = require("node:fs");

// A whole number written as plain digits (no sign, no decimal point, no exponent), in [min, max].
// Throws an Error with a message meant for the person who typed the value.
function parseIntOption(name, raw, { min, max }) {
  const s = raw == null ? "" : String(raw).trim();
  if (!/^\d+$/.test(s)) {
    throw new Error(`${name} must be a whole number${max != null ? ` from ${min} to ${max}` : ` of at least ${min}`}, got "${raw == null ? "" : raw}".`);
  }
  const n = Number(s);
  if (!Number.isSafeInteger(n) || n < min || (max != null && n > max)) {
    throw new Error(`${name} must be ${max != null ? `from ${min} to ${max}` : `at least ${min}`}, got ${s}.`);
  }
  return n;
}

const FLAGS = {
  "--demo": { value: false },
  "--port": { value: true },
  "--confirmations": { value: true },
  "--sync-seconds": { value: true },
  "--server": { value: true },
  "--birthday": { value: true },
};

// argv: process.argv.slice(2); env: process.env (only read, never changed here).
function parseConfig(argv, env) {
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--ufvk") {
      throw new Error("--ufvk was removed: a key on the command line is visible to every user of this computer (ps). " +
        "Use ZEC_INVOICE_UFVK or ZEC_INVOICE_UFVK_FILE instead.");
    }
    const spec = FLAGS[a];
    if (!spec) throw new Error(`Unknown option "${a}". Options: ${Object.keys(FLAGS).join(", ")}.`);
    if (spec.value) {
      const v = argv[i + 1];
      if (v == null || v.startsWith("--")) throw new Error(`${a} needs a value.`);
      flags[a] = v;
      i++;
    } else {
      flags[a] = true;
    }
  }
  const pick = (flag, envName, fallback) => {
    if (flags[flag] != null) return { raw: flags[flag], from: flag };
    if (env[envName] != null) return { raw: env[envName], from: envName };
    return { raw: fallback, from: flag };
  };

  const port = pick("--port", "PORT", "8787");
  const conf = pick("--confirmations", "ZEC_INVOICE_CONFIRMATIONS", "3");
  const sync = pick("--sync-seconds", "ZEC_INVOICE_SYNC_SECONDS", "20");
  const birthday = pick("--birthday", "ZEC_INVOICE_BIRTHDAY", null);
  const server = pick("--server", "ZEC_INVOICE_SERVER", "zecrocks");

  return {
    demo: flags["--demo"] === true || env.ZEC_INVOICE_DEMO === "1",
    port: parseIntOption(port.from, port.raw, { min: 1, max: 65535 }),
    confirmations: parseIntOption(conf.from, conf.raw, { min: 1, max: 100 }),
    syncSeconds: parseIntOption(sync.from, sync.raw, { min: 5, max: 3600 }),
    birthday: birthday.raw == null ? null : parseIntOption(birthday.from, birthday.raw, { min: 1 }),
    server: checkServer(server.from, server.raw),
  };
}

// zcash-devtool accepts "zecrocks", "ywallet", or a comma-separated list of host:port (src/remote.rs).
function checkServer(name, raw) {
  const s = String(raw).trim();
  const hostPort = (p) => {
    const m = /^([a-z0-9.-]+):(\d{1,5})$/i.exec(p);
    return m && Number(m[2]) >= 1 && Number(m[2]) <= 65535;
  };
  if (s !== "zecrocks" && s !== "ywallet" && !(s && s.split(",").every(hostPort))) {
    throw new Error(`${name} must be "zecrocks", "ywallet" or host:port, got "${raw}".`);
  }
  return s;
}

const UFVK_RE = /^uview(test)?1[02-9ac-hj-np-z]+$/;

// The viewing key comes from ZEC_INVOICE_UFVK or from the file named by ZEC_INVOICE_UFVK_FILE.
// It is never accepted on the command line, where `ps` would show it to other users.
// `stat` and `read` are injectable for the tests.
function loadUfvk(env, { stat = fs.statSync, read = fs.readFileSync, platform = process.platform } = {}) {
  const inline = env.ZEC_INVOICE_UFVK;
  const file = env.ZEC_INVOICE_UFVK_FILE;
  if (inline != null && file != null) {
    throw new Error("Set either ZEC_INVOICE_UFVK or ZEC_INVOICE_UFVK_FILE, not both.");
  }
  let key;
  if (file != null) {
    let st;
    try { st = stat(file); } catch (e) { throw new Error(`Cannot read ZEC_INVOICE_UFVK_FILE (${e.code || "error"}): ${file}`); }
    if (!st.isFile()) throw new Error(`ZEC_INVOICE_UFVK_FILE is not a regular file: ${file}`);
    // On Unix the key file must not be readable or writable by the group or by others (chmod 600).
    if (platform !== "win32" && (st.mode & 0o077) !== 0) {
      throw new Error(`ZEC_INVOICE_UFVK_FILE can be read by other users (mode ${(st.mode & 0o777).toString(8)}). Run: chmod 600 ${file}`);
    }
    if (st.size > 4096) throw new Error("ZEC_INVOICE_UFVK_FILE is too large to hold a viewing key.");
    key = String(read(file, "utf8")).trim();
  } else if (inline != null) {
    key = String(inline).trim();
  } else {
    throw new Error("No viewing key: set ZEC_INVOICE_UFVK, or ZEC_INVOICE_UFVK_FILE to a chmod-600 file. " +
      "For a demo without a wallet, run: npm run demo");
  }
  if (!UFVK_RE.test(key)) {
    throw new Error("The viewing key must be a Unified Full Viewing Key (uviewtest1… or uview1…).");
  }
  return key;
}

// Hides viewing keys (and any other secret given) in text that may reach a log, stderr or the API.
function redact(text, secrets = []) {
  let s = String(text == null ? "" : text);
  for (const secret of secrets) if (secret) s = s.split(secret).join("[viewing key hidden]");
  return s.replace(/uview(test)?1[02-9ac-hj-np-z]{8,}/gi, "[viewing key hidden]");
}

module.exports = { parseIntOption, parseConfig, loadUfvk, redact, UFVK_RE };

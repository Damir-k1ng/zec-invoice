// Watch-only wallet: imports the seller's viewing key into zcash-devtool, syncs it with a
// lightwalletd server, and reads the received payments from the wallet database.
// A viewing key can see incoming payments but can never spend them.
"use strict";
const { execFile } = require("node:child_process");
const { createHash } = require("node:crypto");
const { existsSync, mkdirSync, chmodSync } = require("node:fs");
const { homedir } = require("node:os");
const { join } = require("node:path");
const { groupPayments } = require("./checker.js");
const { redact, UFVK_RE } = require("./config.js");

// Runs zcash-devtool. Its error text (stderr, or Node's "Command failed: <full command line>")
// can contain the viewing key, so every message is redacted before it goes anywhere.
function runDevtool(bin, args, secrets = []) {
  return new Promise((resolve, reject) => {
    const p = execFile(bin, args, { timeout: 15 * 60 * 1000, maxBuffer: 64 << 20 }, (err, stdout, stderr) => {
      if (err) {
        const raw = (stderr && String(stderr).trim()) || (err.code === "ENOENT" ? `zcash-devtool not found at "${bin}"` : err.message);
        const msg = String(raw).replace(/\x1b\[[0-9;]*m/g, "").trim().split("\n").slice(-3).join(" ");
        reject(new Error(redact(msg, secrets)));
      } else resolve(stdout);
    });
    p.stdin.end(); // some commands read optional input from stdin; never let them wait for it
  });
}

class WatchWallet {
  #ufvk; // private: never part of JSON, logs or the API

  constructor({ ufvk, birthday, devtool = process.env.ZCASH_DEVTOOL || "zcash-devtool", server = "zecrocks", dir }) {
    if (!UFVK_RE.test(ufvk || "")) {
      throw new Error("A Unified Full Viewing Key (uviewtest1… or uview1…) is needed.");
    }
    this.#ufvk = ufvk;
    this.birthday = birthday;
    this.devtool = devtool;
    this.server = server;
    // One folder per key, so a different shop never mixes up its payments with this one.
    const id = createHash("sha256").update(ufvk).digest("hex").slice(0, 12);
    this.home = dir ? null : join(homedir(), ".zec-invoice"); // our own folder, safe to chmod
    this.dir = dir || join(this.home, "watch-" + id);
    this.tip = null;
    this.payments = [];
    this.lastSync = null;
    this.lastError = null;
  }

  wallet(args) {
    return runDevtool(this.devtool, ["wallet", "-w", this.dir, ...args], [this.#ufvk]);
  }

  async init() {
    // The wallet database stores the viewing key: only this user may open the folder.
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    for (const d of [this.home, this.dir].filter(Boolean)) {
      try { chmodSync(d, 0o700); } catch { /* not ours to change, e.g. on Windows */ }
    }
    if (existsSync(join(this.dir, "data.sqlite"))) return false;
    // zcash-devtool takes the key only as an argument (no stdin or environment option), so
    // `ps` can show it while this one-time import runs. See "Limitations" in the README.
    const args = ["init-fvk", "--name", "zec-invoice", "--fvk", this.#ufvk, "-s", this.server];
    if (this.birthday) args.push("--birthday", String(this.birthday));
    await this.wallet(args);
    return true;
  }

  async sync() {
    try {
      // Compact blocks carry the note value but not the memo. `enhance` downloads the full
      // transactions of new notes, so the memo with the order code becomes readable.
      await this.wallet(["sync", "-s", this.server]);
      await this.wallet(["enhance", "-s", this.server]);
      const out = await this.wallet(["balance", "--json"]);
      this.tip = JSON.parse(out.trim().split("\n").pop()).chain_tip_height;
      this.payments = readPayments(join(this.dir, "data.sqlite"), this.tip);
      this.lastSync = new Date();
      this.lastError = null;
    } catch (e) {
      this.lastError = e.message;
    }
    return this;
  }
}

// Incoming outputs only: to one of our accounts, not from one of them, and not change.
function readPayments(dbFile, tip) {
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(dbFile, { readOnly: true });
  try {
    const rows = db.prepare(`
      SELECT o.txid, o.value, o.memo, t.mined_height
      FROM v_tx_outputs o JOIN v_transactions t ON t.txid = o.txid
      WHERE o.to_account_uuid IS NOT NULL AND o.from_account_uuid IS NULL AND o.is_change = 0
    `).all();
    return groupPayments(rows, tip);
  } finally {
    db.close();
  }
}

module.exports = { WatchWallet, readPayments };

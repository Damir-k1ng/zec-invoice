// Watch-only wallet: imports the seller's viewing key into zcash-devtool, syncs it with a
// lightwalletd server, and reads the received payments from the wallet database.
// A viewing key can see incoming payments but can never spend them.
"use strict";
const { execFile } = require("node:child_process");
const { createHash } = require("node:crypto");
const { existsSync, mkdirSync } = require("node:fs");
const { homedir } = require("node:os");
const { join } = require("node:path");
const { groupPayments } = require("./checker.js");

function runDevtool(bin, args) {
  return new Promise((resolve, reject) => {
    const p = execFile(bin, args, { timeout: 15 * 60 * 1000, maxBuffer: 64 << 20 }, (err, stdout, stderr) => {
      if (err) {
        const msg = (stderr || err.message).replace(/\x1b\[[0-9;]*m/g, "").trim().split("\n").slice(-3).join(" ");
        reject(new Error(msg));
      } else resolve(stdout);
    });
    p.stdin.end(); // some commands read optional input from stdin; never let them wait for it
  });
}

class WatchWallet {
  constructor({ ufvk, birthday, devtool = process.env.ZCASH_DEVTOOL || "zcash-devtool", server = "zecrocks", dir }) {
    if (!/^uview(test)?1[02-9ac-hj-np-z]+$/.test(ufvk || "")) {
      throw new Error("A Unified Full Viewing Key (uviewtest1… or uview1…) is needed.");
    }
    this.ufvk = ufvk;
    this.birthday = birthday;
    this.devtool = devtool;
    this.server = server;
    // One folder per key, so a different shop never mixes up its payments with this one.
    const id = createHash("sha256").update(ufvk).digest("hex").slice(0, 12);
    this.dir = dir || join(homedir(), ".zec-invoice", "watch-" + id);
    this.tip = null;
    this.payments = [];
    this.lastSync = null;
    this.lastError = null;
  }

  wallet(args) {
    return runDevtool(this.devtool, ["wallet", "-w", this.dir, ...args]);
  }

  async init() {
    if (existsSync(join(this.dir, "data.sqlite"))) return false;
    mkdirSync(this.dir, { recursive: true });
    const args = ["init-fvk", "--name", "zec-invoice", "--fvk", this.ufvk, "-s", this.server];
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

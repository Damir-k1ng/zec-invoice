#!/usr/bin/env node
// ZEC Invoice payment checker: serves the invoice page and tells it when an order is paid.
//
//   ZEC_INVOICE_UFVK=uviewtest1… npm start      real payments, watch-only wallet (zcash-devtool)
//   npm run demo                                 no wallet needed: payments are simulated
//
// It listens on 127.0.0.1 only: the viewing key and the list of payments stay on this computer.
"use strict";
const http = require("node:http");
const { readFile } = require("node:fs/promises");
const { join, resolve, sep, extname } = require("node:path");
const { isOrderCode } = require("../web/zip321.js");
const { invoiceStatus } = require("./checker.js");

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};

const DEMO = args.includes("--demo") || process.env.ZEC_INVOICE_DEMO === "1";
const PORT = Number(opt("--port", process.env.PORT || 8787));
const HOST = opt("--host", "127.0.0.1");
const REQUIRED = Number(opt("--confirmations", process.env.ZEC_INVOICE_CONFIRMATIONS || 3));
const SYNC_SECONDS = Number(opt("--sync-seconds", 20));
const WEB = resolve(__dirname, "..", "web");

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon" };

// ------------------------------------------------------------ payment source
let source;
if (DEMO) {
  // Simulated chain: the first time an order is asked about, a payment for it appears
  // 15 seconds later and gets one confirmation every 10 seconds.
  const started = new Map();
  source = {
    mode: "demo",
    status(order, zats) {
      if (!started.has(order)) started.set(order, Date.now());
      const age = (Date.now() - started.get(order)) / 1000;
      const confirmations = age < 15 ? 0 : 1 + Math.floor((age - 15) / 10);
      const payments = confirmations ? [{ txid: "demo-" + order, zats, memos: ["ZEC Invoice " + order], order, height: 1000, confirmations }] : [];
      return { ...invoiceStatus(order, zats, payments, REQUIRED), demo: true };
    },
    health: () => ({ mode: "demo" }),
  };
} else {
  const { WatchWallet } = require("./wallet.js");
  const wallet = new WatchWallet({
    ufvk: opt("--ufvk", process.env.ZEC_INVOICE_UFVK),
    birthday: opt("--birthday", process.env.ZEC_INVOICE_BIRTHDAY),
    server: opt("--server", process.env.ZEC_INVOICE_SERVER || "zecrocks"),
  });
  source = {
    mode: "wallet",
    status: (order, zats) => ({ ...invoiceStatus(order, zats, wallet.payments, REQUIRED), tip: wallet.tip, synced: !!wallet.lastSync }),
    health: () => ({ mode: "wallet", tip: wallet.tip, lastSync: wallet.lastSync, lastError: wallet.lastError, payments: wallet.payments.length }),
  };
  (async () => {
    console.log("Watch-only wallet folder: " + wallet.dir);
    if (await wallet.init().catch((e) => { console.error("Could not import the viewing key: " + e.message); process.exit(1); })) {
      console.log("Viewing key imported (watch-only: it can see payments, never spend).");
    }
    let lastDetails = null;
    for (;;) {
      await wallet.sync();
      if (wallet.lastError) console.error("Sync failed, will retry: " + wallet.lastError);
      else {
        // Print only when something changed, so the log stays readable.
        const details = wallet.payments.map((p) => `\n  ${p.order || "no order code"} · ${p.zats / 1e8} · ` +
          (p.height ? `block ${p.height}, ${p.confirmations} conf.` : "not mined yet") + ` · tx ${p.txid.slice(0, 12)}…`).join("");
        if (details !== lastDetails) {
          console.log(`Synced to block ${wallet.tip}: ${wallet.payments.length} incoming payment(s)${details}`);
        }
        lastDetails = details;
      }
      await new Promise((r) => setTimeout(r, SYNC_SECONDS * 1000));
    }
  })();
}

// ---------------------------------------------------------------- HTTP server
function send(res, code, body, type = "application/json; charset=utf-8") {
  res.writeHead(code, {
    "Content-Type": type,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'",
  });
  res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, { error: "method not allowed" });

  const m = /^\/api\/invoices\/([^/]+)$/.exec(url.pathname);
  if (m) {
    const order = decodeURIComponent(m[1]);
    const zats = Number(url.searchParams.get("zats"));
    if (!isOrderCode(order)) return send(res, 400, { error: "bad order code" });
    if (!Number.isSafeInteger(zats) || zats <= 0) return send(res, 400, { error: "bad amount" });
    return send(res, 200, source.status(order, zats));
  }
  if (url.pathname === "/api/health") return send(res, 200, source.health());

  // Static files from web/ only.
  let path;
  try { path = decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname); } catch { return send(res, 400, { error: "bad path" }); }
  const file = resolve(WEB, "." + path);
  if (path.includes("\0") || !file.startsWith(WEB + sep)) return send(res, 400, { error: "bad path" });
  try {
    const body = await readFile(file);
    send(res, 200, body, TYPES[extname(file)] || "application/octet-stream");
  } catch {
    send(res, 404, { error: "not found" });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`ZEC Invoice ${DEMO ? "(DEMO, simulated payments) " : ""}on http://${HOST === "0.0.0.0" ? "localhost" : HOST}:${PORT}`);
  console.log(`An order counts as paid after ${REQUIRED} confirmation(s).`);
});

module.exports = server;

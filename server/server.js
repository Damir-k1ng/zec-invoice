#!/usr/bin/env node
// ZEC Invoice payment checker: serves the invoice page and tells it when an order is paid.
//
//   ZEC_INVOICE_UFVK=uviewtest1… npm start      real payments, watch-only wallet (zcash-devtool)
//   ZEC_INVOICE_UFVK_FILE=~/.zec-invoice/ufvk npm start   the same, key read from a chmod-600 file
//   npm run demo                                 no wallet needed: payments are simulated
//
// It listens on 127.0.0.1 only: the viewing key and the list of payments stay on this computer.
"use strict";
const http = require("node:http");
const { readFile } = require("node:fs/promises");
const { join, resolve, sep, extname } = require("node:path");
const { isOrderCode } = require("../web/zip321.js");
const { invoiceStatus } = require("./checker.js");

const { parseConfig, loadUfvk, redact } = require("./config.js");
const { createDemoSource } = require("./demo.js");

// Every setting is checked before anything starts: a typo must stop the checker, not leave
// it running with a value (like NaN confirmations) that would never mark an order paid.
let config;
let ufvk = null;
try {
  config = parseConfig(process.argv.slice(2), process.env);
  if (!config.demo) ufvk = loadUfvk(process.env);
} catch (e) {
  console.error("ZEC Invoice: " + redact(e.message));
  process.exit(1);
}
// Child processes (zcash-devtool) must not inherit the key through the environment.
delete process.env.ZEC_INVOICE_UFVK;

const HOST = "127.0.0.1";
const { port: PORT, confirmations: REQUIRED, syncSeconds: SYNC_SECONDS } = config;
const WEB = resolve(__dirname, "..", "web");

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon" };

// ------------------------------------------------------------ payment source
let source;
if (config.demo) {
  source = createDemoSource({ required: REQUIRED });
} else {
  const { WatchWallet } = require("./wallet.js");
  const wallet = new WatchWallet({ ufvk, birthday: config.birthday, server: config.server });
  ufvk = null;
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
  // DNS rebinding guard: a web page whose domain is made to resolve to 127.0.0.1 would send
  // its own host name here. Only answer requests addressed to this computer by name.
  const host = String(req.headers.host || "").toLowerCase();
  if (host !== `127.0.0.1:${PORT}` && host !== `localhost:${PORT}`) return send(res, 421, { error: "wrong host" });
  const url = new URL(req.url, "http://localhost");
  if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, { error: "method not allowed" });

  const m = /^\/api\/invoices\/([^/]+)$/.exec(url.pathname);
  if (m) {
    const order = decodeURIComponent(m[1]);
    const zats = Number(url.searchParams.get("zats"));
    if (!isOrderCode(order)) return send(res, 400, { error: "bad order code" });
    if (!Number.isSafeInteger(zats) || zats <= 0) return send(res, 400, { error: "bad amount" });
    // Demo only: a "try to cheat" scenario chosen on the page. A real wallet ignores it.
    const scenario = url.searchParams.get("scenario");
    if (source.mode === "demo") {
      if (scenario != null && !source.scenarios.includes(scenario)) return send(res, 400, { error: "unknown scenario" });
      return send(res, 200, source.status(order, zats, scenario || "pay"));
    }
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

server.on("error", (e) => {
  console.error(`ZEC Invoice: cannot listen on ${HOST}:${PORT} (${e.code || e.message}).` + (e.code === "EADDRINUSE" ? " Is it already running? Try --port 8788." : ""));
  process.exit(1);
});
server.listen(PORT, HOST, () => {
  console.log(`ZEC Invoice ${config.demo ? "(DEMO, simulated payments) " : ""}on http://${HOST}:${PORT}`);
  console.log(`An order counts as paid after ${REQUIRED} confirmation(s).`);
});

module.exports = server;

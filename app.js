// ZEC Invoice page: create an invoice, show its QR code, and follow the payment.
(function () {
  "use strict";
  var Z = window.ZecInvoice;
  var $ = function (id) { return document.getElementById(id); };

  var form = $("invoice-form");
  var addressEl = $("address");
  var amountEl = $("amount");
  var descEl = $("description");
  var pollTimer = null;
  var current = null;

  // The seller's address is public information, so it is fine to remember it on this device.
  var saved = localStorage.getItem("zec-invoice:address");
  if (saved) addressEl.value = saved;

  function showError(el, errEl, message) {
    errEl.textContent = message || "";
    el.classList.toggle("invalid", !!message);
  }

  function unitFor(network) { return network === "mainnet" ? "ZEC" : "TAZ"; }

  function setNetwork(network) {
    var banner = $("network-banner");
    var unit = unitFor(network);
    $("unit").textContent = unit;
    $("inv-unit").textContent = unit;
    if (network === "mainnet") {
      banner.textContent = "Mainnet: this invoice asks for real ZEC.";
      banner.classList.add("mainnet");
    } else {
      banner.textContent = "Testnet demo: TAZ coins have no value. Never send real ZEC to a testnet address.";
      banner.classList.remove("mainnet");
    }
  }

  addressEl.addEventListener("input", function () {
    var a = Z.checkAddress(addressEl.value);
    if (a.ok) setNetwork(a.network);
    if (addressEl.classList.contains("invalid")) showError(addressEl, $("address-error"), a.ok ? "" : a.message);
  });

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var a = Z.checkAddress(addressEl.value);
    var amt = Z.parseAmount(amountEl.value);
    showError(addressEl, $("address-error"), a.ok ? "" : a.message);
    showError(amountEl, $("amount-error"), amt.ok ? "" : amt.message);
    if (!a.ok || !amt.ok) return;

    localStorage.setItem("zec-invoice:address", a.address);
    var inv = {
      address: a.address,
      amount: Z.formatZec(amt.zats),
      order: Z.newOrderCode(),
      description: descEl.value.trim()
    };
    history.replaceState(null, "", Z.encodeInvoice(inv));
    rememberOwnOrder(inv.order);
    showInvoice(inv, true);
  });

  function showInvoice(inv, isSeller) {
    current = inv;
    var a = Z.checkAddress(inv.address);
    setNetwork(a.network);
    var memo = Z.memoFor(inv.order);
    var uri = Z.buildPaymentUri({
      address: inv.address,
      amount: inv.amount,
      memo: memo,
      message: inv.description ? inv.description + " (" + inv.order + ")" : inv.order
    });

    $("inv-order").textContent = inv.order;
    $("inv-amount").textContent = inv.amount;
    $("inv-desc").textContent = inv.description || "";
    $("inv-address").textContent = inv.address;
    $("inv-memo").textContent = memo;
    $("inv-uri").textContent = uri;
    $("open-wallet").href = uri;

    // Error correction level M keeps the long Unified Address readable for phone cameras.
    var qr = qrcode(0, "M");
    qr.addData(uri);
    qr.make();
    $("qr").innerHTML = qr.createSvgTag({ cellSize: 4, margin: 4, scalable: true });

    $("create").classList.add("hidden");
    $("invoice").classList.remove("hidden");
    $("seller-actions").classList.toggle("hidden", !isSeller);
    setStatus("waiting", "Waiting for payment…");
    startPolling(inv);
  }

  function setStatus(kind, text) {
    $("status").className = "status " + kind;
    $("status-text").textContent = text;
  }

  // The payment checker (server/) runs next to the seller's watch-only wallet and serves this page.
  // On a static host (GitHub Pages) there is no checker, so the page says where the check happens.
  function startPolling(inv) {
    clearTimeout(pollTimer);
    var zats = Z.parseAmount(inv.amount).zats;
    var url = "api/invoices/" + encodeURIComponent(inv.order) + "?zats=" + zats;

    function tick() {
      fetch(url, { cache: "no-store" })
        .then(function (r) {
          if (!r.ok) throw new Error("HTTP " + r.status);
          return r.json();
        })
        .then(function (s) {
          if (current !== inv) return;
          var tag = s.demo ? " (demo, simulated)" : "";
          var unit = unitFor(Z.checkAddress(inv.address).network);
          if (s.status === "paid") {
            setStatus("paid", "Paid ✓ " + Z.formatZec(s.zats) + " " + unit + " · " + s.confirmations + " confirmations" + tag);
            return; // final state: stop polling
          }
          if (s.status === "underpaid") {
            setStatus("mined", "Received " + Z.formatZec(s.zats) + " of " + inv.amount + " " + unit + ": waiting for the rest…" + tag);
          } else if (s.status === "mined") {
            setStatus("mined", "Payment found in block " + s.height + ", waiting for confirmations (" +
              s.confirmations + "/" + s.required + ")…" + tag);
          } else {
            setStatus("waiting", "Waiting for payment…" + tag);
          }
          pollTimer = setTimeout(tick, 5000);
        })
        .catch(function () {
          if (current !== inv) return;
          setStatus("offline", "The seller's payment checker confirms this order once the payment arrives.");
        });
    }
    tick();
  }

  function toast(text) {
    $("toast").textContent = text;
    setTimeout(function () { $("toast").textContent = ""; }, 2500);
  }

  function copy(text, done) {
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(function () { toast(done); });
    } else {
      window.prompt("Copy this:", text);
    }
  }

  $("copy-link").addEventListener("click", function () {
    copy(location.href.split("#")[0] + Z.encodeInvoice(current), "Link copied: send it to the customer.");
  });
  $("copy-uri").addEventListener("click", function () {
    var btn = $("copy-uri");
    copy($("inv-uri").textContent, "Payment request copied: paste it into your wallet.");
    btn.textContent = "Copied ✓";
    setTimeout(function () { btn.textContent = "Copy payment request"; }, 2000);
  });
  $("new-invoice").addEventListener("click", function () {
    clearTimeout(pollTimer);
    current = null;
    history.replaceState(null, "", location.pathname);
    amountEl.value = "";
    descEl.value = "";
    $("invoice").classList.add("hidden");
    $("create").classList.remove("hidden");
  });

  // Orders created on this device: after a reload the seller still sees the seller buttons.
  function ownOrders() {
    try { return JSON.parse(localStorage.getItem("zec-invoice:orders") || "[]"); } catch (e) { return []; }
  }
  function rememberOwnOrder(order) {
    var list = ownOrders().filter(function (o) { return o !== order; });
    list.unshift(order);
    localStorage.setItem("zec-invoice:orders", JSON.stringify(list.slice(0, 50)));
  }

  // Opening a shared link (…#to=…&amt=…&order=…) shows the invoice to the customer.
  var shared = Z.decodeInvoice(location.hash);
  if (shared) showInvoice(shared, ownOrders().indexOf(shared.order) !== -1);
})();

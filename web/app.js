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
    recordSale({ order: inv.order, address: inv.address, amount: inv.amount, status: "waiting", createdAt: Date.now() });
    showInvoice(inv, true);
  });

  function showInvoice(inv, isSeller) {
    current = inv;
    demoScenario = "pay";
    document.title = "ZEC Invoice: private Zcash payments by QR code";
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
    $("sales").classList.add("hidden");
    $("invoice").classList.remove("hidden");
    $("seller-actions").classList.toggle("hidden", !isSeller);
    setStatus("waiting", "Waiting for payment…");
    startPolling(inv, isSeller);
  }

  function setStatus(kind, text) {
    $("status").className = "status " + kind;
    $("status-text").textContent = text;
  }

  // The payment checker (server/) runs next to the seller's watch-only wallet and serves this page.
  // On a static host (GitHub Pages) there is no checker, so the page says where the check happens.
  var demoScenario = "pay";
  var notifiedPaid = {};

  function startPolling(inv, isSeller) {
    clearTimeout(pollTimer);
    var zats = Z.parseAmount(inv.amount).zats;

    function tick() {
      var url = "api/invoices/" + encodeURIComponent(inv.order) + "?zats=" + zats +
        (demoScenario !== "pay" ? "&scenario=" + encodeURIComponent(demoScenario) : "");
      fetch(url, { cache: "no-store" })
        .then(function (r) {
          if (!r.ok) throw new Error("HTTP " + r.status);
          return r.json();
        })
        .then(function (s) {
          if (current !== inv) return;
          var tag = s.demo ? " (demo, simulated)" : "";
          showDemoPanel(s);
          // Demo statuses are simulated: they are logged, but marked as demo.
          if (isSeller) {
            recordSale({ order: inv.order, address: inv.address, amount: inv.amount, status: s.status,
              createdAt: Date.now(), paidAt: Date.now(), demo: !!s.demo, txids: s.txids || [] });
          }
          var unit = unitFor(Z.checkAddress(inv.address).network);
          if (s.status === "paid") {
            setStatus("paid", "Paid ✓ " + Z.formatZec(s.zats) + " " + unit + " · " + s.confirmations + " confirmations" + tag);
            if (isSeller) announcePaid(inv, Z.formatZec(s.zats) + " " + unit);
            return; // final state: stop polling (a demo scenario button starts it again)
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
          $("demo-panel").classList.add("hidden");
          setStatus("offline", "The seller's payment checker confirms this order once the payment arrives.");
        });
    }
    tick();
  }

  // ------------------------------------------------- demo: "try to cheat"
  // Only shown when the checker runs with --demo. Each button replays this invoice with a
  // dishonest or broken payment; the verdict comes from the checker's real matching rules.
  function showDemoPanel(s) {
    var panel = $("demo-panel");
    if (!s.demo) { panel.classList.add("hidden"); return; }
    panel.classList.remove("hidden");
    var buttons = panel.querySelectorAll("button[data-scenario]");
    for (var i = 0; i < buttons.length; i++) {
      buttons[i].classList.toggle("active", buttons[i].getAttribute("data-scenario") === s.scenario);
    }
    $("demo-explanation").textContent = s.explanation || "";
    var list = $("demo-seen");
    list.textContent = "";
    (s.seen || []).forEach(function (x) {
      var li = document.createElement("li");
      li.textContent = "Wallet saw " + Z.formatZec(x.zats) + " with memo " + (x.memo ? "\u201c" + x.memo + "\u201d" : "(none)") +
        (x.counted ? ": counted for this order" : ": not counted for this order");
      li.className = x.counted ? "counted" : "ignored";
      list.appendChild(li);
    });
    if (!(s.seen || []).length) {
      var li = document.createElement("li");
      li.textContent = "No payment in a block yet.";
      list.appendChild(li);
    }
  }

  $("demo-panel").addEventListener("click", function (e) {
    var b = e.target.closest("button[data-scenario]");
    if (!b || !current) return;
    demoScenario = b.getAttribute("data-scenario");
    delete notifiedPaid[current.order];
    setStatus("waiting", "Waiting for payment… (demo, simulated)");
    startPolling(current, $("seller-actions").classList.contains("hidden") === false);
  });

  // ------------------------------------------------------ "paid" alerts
  // A short beep, the tab title, and a system notification if the seller allowed them.
  var audio = null;
  function beep() {
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      var o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = 880;
      g.gain.setValueAtTime(0.15, audio.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.4);
      o.connect(g); g.connect(audio.destination);
      o.start(); o.stop(audio.currentTime + 0.4);
    } catch (e) { /* no audio: the status line still says Paid */ }
  }
  function announcePaid(inv, amountText) {
    if (notifiedPaid[inv.order]) return;
    notifiedPaid[inv.order] = true;
    document.title = "✅ Paid · " + inv.order;
    beep();
    if (window.Notification && Notification.permission === "granted") {
      try { new Notification("Order " + inv.order + " paid", { body: amountText + " received." }); } catch (e) { /* ignore */ }
    }
  }
  $("notify").addEventListener("click", function () {
    beep(); // unlocks audio with this click
    if (!window.Notification) { toast("This browser has no notifications; you will still hear a beep."); return; }
    Notification.requestPermission().then(function (p) {
      toast(p === "granted" ? "You will get a notification when an order is paid." : "Notifications are off; you will still hear a beep.");
    });
  });

  function toast(text) {
    $("toast").textContent = text;
    setTimeout(function () { $("toast").textContent = ""; }, 2500);
  }

  function copy(text, done) {
    if (navigator.clipboard && window.isSecureContext) {
      // If the browser refuses (no focus, permission), show the text instead of pretending.
      navigator.clipboard.writeText(text).then(function () { toast(done); }, function () { window.prompt("Copy this:", text); });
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
    renderSales();
  });

  // ------------------------------------------------------------ sales log
  function readSales() {
    try { return Z.parseSales(localStorage.getItem("zec-invoice:sales")); } catch (e) { return []; }
  }
  function recordSale(entry) {
    try { localStorage.setItem("zec-invoice:sales", JSON.stringify(Z.updateSales(readSales(), entry))); } catch (e) { /* storage full or off */ }
  }
  var STATUS_TEXT = { waiting: "Waiting", underpaid: "Underpaid", mined: "In a block", paid: "Paid ✓" };
  function cell(tr, text, cls) {
    var td = document.createElement("td");
    td.textContent = text;
    if (cls) td.className = cls;
    tr.appendChild(td);
    return td;
  }
  // Built with textContent only: stored data is never parsed as HTML.
  function renderSales() {
    var list = readSales();
    var body = $("sales-rows");
    body.textContent = "";
    list.forEach(function (e) {
      var tr = document.createElement("tr");
      var td = cell(tr, "");
      var a = document.createElement("a");
      a.href = Z.encodeInvoice({ address: e.address, amount: e.amount, order: e.order });
      a.textContent = e.order;
      td.appendChild(a);
      cell(tr, e.amount + " " + unitFor(Z.checkAddress(e.address).network));
      cell(tr, STATUS_TEXT[e.status] + (e.demo ? " (demo)" : ""), e.status === "paid" ? "paid" : "muted");
      var when = new Date(e.paidAt || e.createdAt);
      cell(tr, when.toLocaleDateString() + " " + when.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }), "muted");
      body.appendChild(tr);
    });
    $("sales").classList.toggle("hidden", list.length === 0);
  }
  $("sales-export").addEventListener("click", function () {
    var csv = Z.salesToCsv(readSales());
    var url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    var a = document.createElement("a");
    a.href = url;
    a.download = "zec-invoice-sales-" + new Date().toISOString().slice(0, 10) + ".csv";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  });
  $("sales-clear").addEventListener("click", function () {
    if (!window.confirm("Delete the sales list on this device? Payments on chain are not affected.")) return;
    localStorage.removeItem("zec-invoice:sales");
    renderSales();
  });
  window.addEventListener("hashchange", function () {
    var inv = Z.decodeInvoice(location.hash);
    if (inv) showInvoice(inv, ownOrders().indexOf(inv.order) !== -1);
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
  else renderSales();
})();

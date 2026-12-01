// ART intake form: five sections, live order summary, prefill from links, draft saved in the browser.
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var form = $("intakeForm");
  var steps = Array.prototype.slice.call(document.querySelectorAll(".step"));
  var stepperItems = Array.prototype.slice.call(document.querySelectorAll("#stepper li"));
  var errorsBox = $("errors");
  var current = 1;
  var cfg = { prices: { serviceFee: 7900, subscriptionYearly: 14900, stateFeeForProfit: 700, stateFeeNonprofit: 0 }, entityTypes: {}, testMode: false };
  var DRAFT_KEY = "art_intake_draft_v1";
  var params = new URLSearchParams(location.search);
  var leadCode = "", leadSource = "";

  if ($("yr")) $("yr").textContent = new Date().getFullYear();
  var money = function (c) { return "$" + (c / 100).toFixed(2); };
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };

  // ---------- repeatable people rows ----------
  var GOV_TITLES = ["Member", "Manager", "Managing Member", "Director", "General Partner", "Partner", "Trustee"];
  var OFF_TITLES = ["President", "Secretary", "Treasurer", "Vice President", "Chief Executive Officer"];
  function personRow(container, kind, data, removable) {
    var titles = kind === "gov" ? GOV_TITLES : OFF_TITLES;
    var div = document.createElement("div");
    div.className = "person";
    div.innerHTML =
      (removable ? '<button type="button" class="remove">Remove</button>' : "") +
      '<div class="cols"><div class="form-field"><label>Full name or entity name' + (kind === "gov" ? ' <span class="req">*</span>' : "") + '</label><input class="p-name"></div>' +
      '<div class="form-field"><label>Title</label><select class="p-title">' + titles.map(function (t) { return "<option>" + t + "</option>"; }).join("") + "</select></div></div>" +
      '<div class="form-field"><label>Address</label><input class="p-address" placeholder="Street, city, state, ZIP"></div>';
    container.appendChild(div);
    if (data) {
      div.querySelector(".p-name").value = data.name || "";
      if (data.title) div.querySelector(".p-title").value = data.title;
      div.querySelector(".p-address").value = data.address || "";
    }
    var rm = div.querySelector(".remove");
    if (rm) rm.addEventListener("click", function () { div.remove(); save(); });
    div.addEventListener("input", save);
    return div;
  }
  function readPeople(container) {
    return Array.prototype.map.call(container.querySelectorAll(".person"), function (d) {
      return { name: d.querySelector(".p-name").value.trim(), title: d.querySelector(".p-title").value, address: d.querySelector(".p-address").value.trim() };
    }).filter(function (p) { return p.name; });
  }
  $("addGovernor").addEventListener("click", function () { personRow($("governors"), "gov", null, true); });
  $("addOfficer").addEventListener("click", function () { personRow($("officers"), "off", null, true); });

  // ---------- collect / restore ----------
  function val(id) { return $(id).value.trim(); }
  function collect() {
    var regMode = form.querySelector('input[name="regMode"]:checked').value;
    var reg = { mode: regMode, line1: val("regLine1"), line2: val("regLine2"), city: val("regCity"), state: "PA", zip: val("regZip"), county: val("regCounty"), cropName: val("cropName"), cropCounty: val("cropCounty") };
    var same = $("sameAsReg").checked && regMode === "address";
    var principal = same ? { line1: reg.line1, line2: reg.line2, city: reg.city, state: "PA", zip: reg.zip }
      : { line1: val("prLine1"), line2: val("prLine2"), city: val("prCity"), state: val("prState").toUpperCase(), zip: val("prZip") };
    return {
      plan: form.querySelector('input[name="plan"]:checked').value,
      entityType: $("entityType").value,
      entityName: val("entityName"),
      entityNumber: val("entityNumber"),
      jurisdiction: val("jurisdiction") || "Pennsylvania",
      registered: reg,
      principal: principal,
      sameAsReg: $("sameAsReg").checked,
      governors: readPeople($("governors")),
      officers: readPeople($("officers")),
      changes: val("changes"),
      contact: { name: val("contactName"), email: val("contactEmail"), phone: val("contactPhone") },
      filer: { name: val("filerName"), title: val("filerTitle") },
      authorized: $("authorized").checked,
      acknowledged: $("acknowledged").checked,
      source: params.get("utm_source") || leadSource,
      leadCode: leadCode,
    };
  }
  function restore(d) {
    if (!d) return;
    if (d.leadCode) { leadCode = d.leadCode; leadSource = d.source || "mail"; }
    var set = function (id, v) { if (v != null && $(id)) $(id).value = v; };
    if (d.plan) { var p = form.querySelector('input[name="plan"][value="' + d.plan + '"]'); if (p) p.checked = true; }
    set("entityType", d.entityType); set("entityName", d.entityName); set("entityNumber", d.entityNumber); set("jurisdiction", d.jurisdiction);
    if (d.registered) {
      var m = form.querySelector('input[name="regMode"][value="' + (d.registered.mode || "address") + '"]'); if (m) m.checked = true;
      set("regLine1", d.registered.line1); set("regLine2", d.registered.line2); set("regCity", d.registered.city); set("regZip", d.registered.zip);
      set("regCounty", d.registered.county); set("cropName", d.registered.cropName); set("cropCounty", d.registered.cropCounty);
    }
    if (d.principal) { set("prLine1", d.principal.line1); set("prLine2", d.principal.line2); set("prCity", d.principal.city); set("prState", d.principal.state || "PA"); set("prZip", d.principal.zip); }
    $("sameAsReg").checked = !!d.sameAsReg;
    if (d.governors && d.governors.length) { $("governors").innerHTML = ""; d.governors.forEach(function (g, i) { personRow($("governors"), "gov", g, i > 0); }); }
    if (d.officers && d.officers.length) { $("officers").innerHTML = ""; d.officers.forEach(function (o) { personRow($("officers"), "off", o, true); }); }
    set("changes", d.changes);
    if (d.contact) { set("contactName", d.contact.name); set("contactEmail", d.contact.email); set("contactPhone", d.contact.phone); }
    if (d.filer) { set("filerName", d.filer.name); set("filerTitle", d.filer.title); }
  }
  function save() {
    try { var d = collect(); d.authorized = false; d.acknowledged = false; localStorage.setItem(DRAFT_KEY, JSON.stringify(d)); } catch (e) {}
    refresh();
  }

  // ---------- conditional fields ----------
  function refresh() {
    var regMode = form.querySelector('input[name="regMode"]:checked').value;
    $("regAddress").hidden = regMode !== "address";
    $("regCrop").hidden = regMode !== "crop";
    var sameRow = $("sameAsReg").closest(".check-line");
    sameRow.hidden = regMode !== "address";
    $("principalFields").hidden = regMode === "address" && $("sameAsReg").checked;
    var type = $("entityType").value;
    $("officerSet").hidden = !(type === "corp" || type === "nonprofit");
    if (!$("officerSet").hidden && !$("officers").children.length) personRow($("officers"), "off", null, true);
    updateSummary();
  }

  function dueText(type) {
    var DUE = { llc: [9, 30], corp: [6, 30], nonprofit: [6, 30], lp: [12, 31], llp: [12, 31], trust: [12, 31], pa: [12, 31] };
    var M = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    var md = DUE[type]; if (!md) return "";
    var now = new Date(), y = now.getFullYear(), due = new Date(y, md[0] - 1, md[1], 23, 59);
    if (now <= due) return "<b>" + y + " report due " + M[md[0] - 1] + " " + md[1] + ", " + y + "</b>";
    return "<b>" + y + " report was due " + M[md[0] - 1] + " " + md[1] + ", " + y + "</b><br>Past-due reports can still be filed.";
  }

  function prices(d) {
    var t = cfg.entityTypes[d.entityType];
    var state = t && t.forProfit === false ? cfg.prices.stateFeeNonprofit : cfg.prices.stateFeeForProfit;
    if (d.plan === "subscription") return { lines: [["Annual Compliance Subscription", cfg.prices.subscriptionYearly - state], ["Includes state filing fee", state]], total: cfg.prices.subscriptionYearly, suffix: " / year" };
    var lines = [["Annual report filing service", cfg.prices.serviceFee]];
    lines.push(["State filing fee", state]);
    return { lines: lines, total: cfg.prices.serviceFee + state, suffix: "" };
  }

  function updateSummary() {
    var d = collect();
    $("sEntity").textContent = d.entityName || "Your entity";
    var opt = $("entityType").selectedOptions[0];
    $("sType").textContent = d.entityType ? opt.textContent : "Select an entity type";
    var p = prices(d);
    $("sLines").innerHTML = p.lines.map(function (l) { return '<div class="s-line"><span>' + esc(l[0]) + "</span><span>" + money(l[1]) + "</span></div>"; }).join("");
    $("sTotal").textContent = money(p.total) + p.suffix;
    var dt = dueText(d.entityType);
    $("sDue").hidden = !dt; $("sDue").innerHTML = dt;
  }

  // ---------- validation ----------
  function check(d, step) {
    var e = [];
    var bad = function (id, msg) { e.push(msg); if (id && $(id)) $(id).closest(".form-field").classList.add("invalid"); };
    document.querySelectorAll(".step[data-step='" + step + "'] .invalid").forEach(function (x) { x.classList.remove("invalid"); });
    if (step === 1) {
      if (!d.entityType) bad("entityType", "Choose the entity type.");
      if (!d.entityName) bad("entityName", "Enter the registered entity name.");
    }
    if (step === 2) {
      if (d.registered.mode === "address") {
        if (!d.registered.line1) bad("regLine1", "Enter the registered office street address.");
        if (!d.registered.city) bad("regCity", "Enter the registered office city.");
        if (!/^\d{5}(-\d{4})?$/.test(d.registered.zip)) bad("regZip", "Enter a valid ZIP code for the registered office.");
      } else if (!d.registered.cropName) bad("cropName", "Enter your registered office provider's name.");
      if (!d.sameAsReg || d.registered.mode !== "address") {
        if (!d.principal.line1) bad("prLine1", "Enter the principal office street address.");
        if (!d.principal.city) bad("prCity", "Enter the principal office city.");
        if (!d.principal.zip) bad("prZip", "Enter the principal office ZIP code.");
      }
    }
    if (step === 3 && !d.governors.length) e.push("List at least one governor (member, manager, director, or partner).");
    if (step === 4) {
      if (!d.contact.name) bad("contactName", "Enter your name.");
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(d.contact.email)) bad("contactEmail", "Enter a valid email address.");
      if (!d.filer.name) bad("filerName", "Enter the name of the person authorizing the filing.");
      if (!d.authorized) e.push("Confirm that you're authorized to file for this entity.");
      if (!d.acknowledged) e.push("Agree to the Terms of Service to continue.");
    }
    return e;
  }
  function showErrors(list) {
    if (!list.length) { errorsBox.classList.remove("show"); errorsBox.innerHTML = ""; return; }
    errorsBox.innerHTML = "<b>Please fix the following:</b><ul>" + list.map(function (m) { return "<li>" + esc(m) + "</li>"; }).join("") + "</ul>";
    errorsBox.classList.add("show");
    errorsBox.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  // ---------- navigation ----------
  function go(n) {
    current = n;
    steps.forEach(function (s) { s.hidden = Number(s.dataset.step) !== n; });
    stepperItems.forEach(function (li) {
      var k = Number(li.dataset.step);
      li.className = k === n ? "on" : k < n ? "done" : "";
    });
    if (n === 5) renderReview();
    showErrors([]);
    window.scrollTo({ top: document.querySelector(".intake-head").offsetTop - 80, behavior: "smooth" });
  }
  form.addEventListener("click", function (ev) {
    if (ev.target.hasAttribute("data-next")) {
      var errs = check(collect(), current);
      if (errs.length) return showErrors(errs);
      save(); go(current + 1);
    }
    if (ev.target.hasAttribute("data-back")) go(current - 1);
  });
  stepperItems.forEach(function (li) {
    li.style.cursor = "pointer";
    li.addEventListener("click", function () {
      var target = Number(li.dataset.step);
      if (target < current) return go(target);
      var d = collect();
      for (var s = current; s < target; s++) { var errs = check(d, s); if (errs.length) { go(s); return showErrors(errs); } }
      go(target);
    });
  });

  function renderReview() {
    var d = collect();
    var opt = $("entityType").selectedOptions[0];
    var addr = function (a) { return [a.line1, a.line2, a.city, [a.state, a.zip].filter(Boolean).join(" ")].filter(Boolean).join(", "); };
    var people = function (list) { return list.map(function (p) { return esc(p.name) + (p.title ? " <span style='font-weight:400;color:var(--ink-soft)'>(" + esc(p.title) + ")</span>" : ""); }).join("<br>") || "—"; };
    var p = prices(d);
    var rows = [
      ["Filing option", d.plan === "subscription" ? "Annual Compliance Subscription" : "Annual Report Filing"],
      ["Entity name", esc(d.entityName)], ["Entity type", esc(opt.textContent)], ["Entity number", esc(d.entityNumber) || "We'll look it up"],
      ["Formed in", esc(d.jurisdiction)],
      ["Registered office", d.registered.mode === "crop" ? esc(d.registered.cropName) + (d.registered.cropCounty ? ", " + esc(d.registered.cropCounty) + " County" : "") : esc(addr(d.registered))],
      ["Principal office", esc(addr(d.principal))],
      ["Governors", people(d.governors)],
    ];
    if (d.officers.length) rows.push(["Officers", people(d.officers)]);
    if (d.changes) rows.push(["Changes noted", esc(d.changes)]);
    rows.push(["Contact", esc(d.contact.name) + "<br>" + esc(d.contact.email) + (d.contact.phone ? "<br>" + esc(d.contact.phone) : "")]);
    rows.push(["Authorized by", esc(d.filer.name) + (d.filer.title ? ", " + esc(d.filer.title) : "")]);
    p.lines.forEach(function (l) { rows.push([esc(l[0]), money(l[1])]); });
    rows.push(["Total due today", "<span style='font-family:var(--mono);font-size:16px'>" + money(p.total) + "</span>" + (p.suffix ? " <span style='font-weight:400'>(renews yearly)</span>" : "")]);
    $("reviewBody").innerHTML = "<dl>" + rows.map(function (r) { return "<dt>" + r[0] + "</dt><dd>" + r[1] + "</dd>"; }).join("") + "</dl>";
  }

  // ---------- submit ----------
  form.addEventListener("submit", function (ev) {
    ev.preventDefault();
    var d = collect();
    for (var s = 1; s <= 4; s++) { var errs = check(d, s); if (errs.length) { go(s); return showErrors(errs); } }
    var btn = $("payBtn");
    btn.disabled = true; btn.textContent = "Starting secure checkout…";
    fetch("/api/orders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(d) })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, body: j }; }); })
      .then(function (res) {
        if (!res.ok) throw res.body.errors || ["Something went wrong."];
        try { localStorage.removeItem(DRAFT_KEY); } catch (e) {}
        window.location.href = res.body.url;
      })
      .catch(function (errs) {
        showErrors(Array.isArray(errs) ? errs : ["We couldn't reach the server. Check your connection and try again."]);
        btn.disabled = false; btn.textContent = "Continue to Secure Payment";
      });
  });

  // ---------- init ----------
  form.addEventListener("input", save);
  form.addEventListener("change", save);
  personRow($("governors"), "gov", null, false);

  try { restore(JSON.parse(localStorage.getItem(DRAFT_KEY) || "null")); } catch (e) {}
  if (params.get("plan")) { var pl = form.querySelector('input[name="plan"][value="' + params.get("plan") + '"]'); if (pl) pl.checked = true; }
  if (params.get("type")) $("entityType").value = params.get("type");
  if (params.get("name")) $("entityName").value = params.get("name");
  if (params.get("number")) $("entityNumber").value = params.get("number");
  refresh();

  fetch("/api/config").then(function (r) { return r.json(); }).then(function (c) {
    cfg = c;
    $("planOnePrice").textContent = money(c.prices.serviceFee).replace(".00", "") + " + state fee";
    $("planSubPrice").textContent = money(c.prices.subscriptionYearly).replace(".00", "") + " / year";
    if (c.testMode) $("testBanner").style.display = "block";
    updateSummary();
  }).catch(function () {});

  var resume = params.get("resume");
  if (resume) fetch("/api/resume/" + encodeURIComponent(resume)).then(function (r) { return r.ok ? r.json() : null; }).then(function (d) { if (d) { restore(d); refresh(); } });

  // jump straight to section 2 when arriving from the start page with a name filled in
  go(1);
  if (params.get("type") && params.get("name")) go(2);

  // arriving with a secure code from a letter: fill in the public record, then let them confirm it
  var code = params.get("code");
  if (/^\d{6}$/.test(code || "")) {
    fetch("/api/code/" + code).then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
      if (!d) return;
      $("governors").innerHTML = "";
      d.sameAsReg = true;
      restore(d);
      if (!$("governors").children.length) personRow($("governors"), "gov", null, false);
      refresh(); save();
      var n = $("codeNotice");
      n.textContent = "We found " + d.entityName + " (entity #" + d.entityNumber + ") and filled in what the state has on record. Check each section and update anything that changed.";
      n.hidden = false;
      go(2);
    }).catch(function () {});
  }
})();

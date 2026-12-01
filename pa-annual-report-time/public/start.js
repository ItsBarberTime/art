// Start Filing: 6-digit code from a mailed letter, or start with a business name.
(function () {
  var boxes = Array.prototype.slice.call(document.querySelectorAll("#codeBoxes input"));
  var wrap = document.getElementById("codeBoxes");
  var btn = document.getElementById("codeBtn");
  var msg = document.getElementById("codeMsg");
  var form = document.getElementById("codeForm");

  function code() { return boxes.map(function (b) { return b.value; }).join(""); }
  function update() { btn.disabled = code().length !== 6; wrap.classList.remove("bad"); msg.textContent = ""; msg.className = "code-msg"; }

  boxes.forEach(function (box, i) {
    box.addEventListener("input", function () {
      var digits = box.value.replace(/\D/g, "");
      if (digits.length > 1) { fill(digits, i); return; } // pasted or autofilled
      box.value = digits;
      if (digits && i < 5) boxes[i + 1].focus();
      update();
      if (digits && code().length === 6) submit();
    });
    box.addEventListener("keydown", function (e) {
      if (e.key === "Backspace" && !box.value && i > 0) { boxes[i - 1].focus(); boxes[i - 1].value = ""; update(); e.preventDefault(); }
      if (e.key === "ArrowLeft" && i > 0) boxes[i - 1].focus();
      if (e.key === "ArrowRight" && i < 5) boxes[i + 1].focus();
    });
    box.addEventListener("paste", function (e) {
      var t = (e.clipboardData || window.clipboardData).getData("text").replace(/\D/g, "");
      if (t) { e.preventDefault(); fill(t, i); }
    });
    box.addEventListener("focus", function () { box.select(); });
  });

  function fill(digits, from) {
    for (var k = 0; k < digits.length && from + k < 6; k++) boxes[from + k].value = digits[k];
    boxes[Math.min(from + digits.length, 5)].focus();
    update();
    if (code().length === 6) submit();
  }

  var busy = false;
  function submit() { if (!busy) form.requestSubmit ? form.requestSubmit() : form.dispatchEvent(new Event("submit", { cancelable: true })); }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var c = code();
    if (c.length !== 6 || busy) return;
    busy = true;
    btn.disabled = true;
    msg.className = "code-msg ok"; msg.textContent = "Checking your code…";
    fetch("/api/code/" + c).then(function (r) { return r.json().then(function (j) { return { ok: r.ok, status: r.status, body: j }; }); })
      .then(function (res) {
        if (!res.ok) {
          wrap.classList.add("bad");
          msg.className = "code-msg";
          msg.textContent = res.status === 429 ? "Too many tries. Please wait a few minutes." : (res.body.error || "We couldn't find that code.");
          btn.disabled = false; busy = false;
          return;
        }
        msg.textContent = "Found " + res.body.entityName + ". Opening your filing…";
        window.location.href = "/file?code=" + c;
      })
      .catch(function () { msg.className = "code-msg"; msg.textContent = "We couldn't connect. Check your internet and try again."; btn.disabled = false; busy = false; });
  });

  var params = new URLSearchParams(location.search);
  if (/^\d{6}$/.test(params.get("code") || "")) fill(params.get("code"), 0); else boxes[0].focus();

  // ---- no code: due date + business name ----
  var DUE = { llc: [9, 30], corp: [6, 30], nonprofit: [6, 30], lp: [12, 31], llp: [12, 31], trust: [12, 31] };
  var M = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  var toggle = document.getElementById("noCodeToggle");
  var panel = document.getElementById("noCode");
  var type = document.getElementById("ncType");
  var name = document.getElementById("ncName");
  var due = document.getElementById("ncDue");
  var go = document.getElementById("ncGo");

  toggle.addEventListener("click", function () {
    panel.hidden = !panel.hidden;
    toggle.setAttribute("aria-expanded", String(!panel.hidden));
    if (!panel.hidden) type.focus();
  });
  if (params.get("nocode")) { panel.hidden = false; toggle.setAttribute("aria-expanded", "true"); }

  function link() {
    var q = new URLSearchParams();
    if (type.value) q.set("type", type.value);
    if (name.value.trim()) q.set("name", name.value.trim());
    go.href = "/file" + (q.toString() ? "?" + q : "");
  }
  type.addEventListener("change", function () {
    link();
    var md = DUE[type.value];
    if (!md) { due.classList.remove("show"); return; }
    var now = new Date(), y = now.getFullYear(), d = new Date(y, md[0] - 1, md[1], 23, 59);
    if (now <= d) {
      var days = Math.ceil((d - now) / 864e5);
      due.innerHTML = "Your " + y + " report is due<b>" + M[md[0] - 1] + " " + md[1] + ", " + y + "</b>" + days + " day" + (days === 1 ? "" : "s") + " from today";
    } else {
      due.innerHTML = "Your next report is due<b>" + M[md[0] - 1] + " " + md[1] + ", " + (y + 1) + "</b>Filing opens January 1, " + (y + 1) +
        '<span class="late">The ' + y + " report was due " + M[md[0] - 1] + " " + md[1] + ". If it wasn't filed, it can still be filed now.</span>";
    }
    due.classList.add("show");
  });
  name.addEventListener("input", link);
})();

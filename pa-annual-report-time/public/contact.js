// Contact form: sends to the owner's inbox through /api/contact.
(function () {
  var form = document.getElementById("contactForm");
  var ok = document.getElementById("contactOk");
  var err = document.getElementById("contactErr");
  var btn = document.getElementById("cSend");
  var topic = new URLSearchParams(location.search).get("topic");
  if (topic && form.topic.querySelector('option[value="' + topic + '"]')) form.topic.value = topic;
  var placeholders = { update: "What changed? For example: new principal office address, a member left, a new manager.", agent: "Tell us about your business and we'll email you when registered agent service opens.", cancel: "Your business name and the email on your subscription." };
  function ph() { form.message.placeholder = placeholders[form.topic.value] || ""; }
  form.topic.addEventListener("change", ph); ph();

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var body = {};
    ["topic", "name", "phone", "email", "business", "message", "website"].forEach(function (k) { body[k] = form[k].value; });
    btn.disabled = true;
    err.classList.remove("show");
    fetch("/api/contact", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, body: j }; }); })
      .then(function (res) {
        if (!res.ok) throw res.body.errors || ["Something went wrong. Please email us instead."];
        form.hidden = true; ok.hidden = false;
      })
      .catch(function (list) {
        list = Array.isArray(list) ? list : ["We couldn't send that. Check your connection, or email us instead."];
        err.innerHTML = "<b>Please fix the following:</b><ul>" + list.map(function (m) { return "<li>" + String(m).replace(/</g, "&lt;") + "</li>"; }).join("") + "</ul>";
        err.classList.add("show");
        btn.disabled = false;
      });
  });
})();

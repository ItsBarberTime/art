// Shared page behavior: scroll-in animation, real reviews, real filing count.
(function () {
  // Fade sections in as they scroll into view.
  var items = document.querySelectorAll(".reveal");
  if ("IntersectionObserver" in window) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } });
    }, { rootMargin: "0px 0px -8% 0px" });
    items.forEach(function (el) { io.observe(el); });
  } else {
    items.forEach(function (el) { el.classList.add("in"); });
  }

  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
  var STAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.1l-5.7 3.2 1.2-6.4L2.8 9.5l6.4-.8z"/></svg>';

  // Reviews: only real ones you add in Admin → Reviews. The section stays hidden until there are some.
  var reviewSection = document.getElementById("reviews");
  if (reviewSection) {
    fetch("/api/reviews").then(function (r) { return r.json(); }).then(function (list) {
      if (!list || !list.length) return;
      document.getElementById("reviewList").innerHTML = list.slice(0, 6).map(function (r) {
        var stars = ""; for (var i = 0; i < (r.rating || 5); i++) stars += STAR;
        var who = [r.title, r.business].filter(Boolean).join(", ") + (r.city ? " — " + r.city : "");
        return '<figure class="card review-card"><div class="stars" aria-label="' + (r.rating || 5) + ' out of 5 stars">' + stars + '</div>' +
          '<blockquote>“' + esc(r.body) + '”</blockquote><figcaption class="who"><b>' + esc(r.name) + '</b><span>' + esc(who) + '</span></figcaption></figure>';
      }).join("");
      reviewSection.hidden = false;
    }).catch(function () {});
  }

  // Filing count: shown only once it's a real number worth showing.
  var statBox = document.getElementById("realStats");
  if (statBox) {
    fetch("/api/stats").then(function (r) { return r.json(); }).then(function (s) {
      if (!s || s.filed < 50) return;
      var rounded = s.filed >= 1000 ? Math.floor(s.filed / 100) * 100 : Math.floor(s.filed / 10) * 10;
      document.getElementById("statFiled").textContent = rounded.toLocaleString() + "+";
      document.getElementById("statCustomers").textContent = Math.max(s.customers, 0).toLocaleString();
      statBox.hidden = false;
    }).catch(function () {});
  }
})();

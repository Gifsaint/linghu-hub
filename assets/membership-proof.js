/* Shows the buyer rating and the founding seats left. Figures older than 14 days are not shown. */
(function () {
"use strict";
var s = window.LINGHU_STATS || {};
var at = Date.parse(s.asOf || "");
if (isNaN(at) || Date.now() - at > 14 * 864e5) return;
var each = function (sel, fn) { Array.prototype.forEach.call(document.querySelectorAll(sel), fn); };
if (s.rating >= 4 && s.ratingCount > 0) each("[data-member-rating]", function (n) {
  n.textContent = "★ " + Number(s.rating).toFixed(1) + " / 5 · 创始终身会员在 Gumroad 上的 " + Number(s.ratingCount) + " 个评分";
  n.hidden = false;
});
if (s.lifetimeLeft > 0 && s.lifetimeLeft < 100) each("[data-seats-left]", function (n) { n.textContent = " · 还剩 " + Number(s.lifetimeLeft) + " 席"; });
})();

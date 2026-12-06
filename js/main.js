(function () {
  "use strict";

  var STORAGE_KEY = "oao-lang";
  var html = document.documentElement;
  var topbar = document.querySelector(".topbar");
  var langButtons = document.querySelectorAll("[data-set-lang]");

  function getPreferredLang() {
    try {
      var saved = localStorage.getItem(STORAGE_KEY);
      if (saved === "zh" || saved === "en") return saved;
    } catch (e) {}
    return "zh";
  }

  function applyLang(lang) {
    var next = lang === "en" ? "en" : "zh";
    html.lang = next === "zh" ? "zh-CN" : "en";
    html.dataset.lang = next;

    document.querySelectorAll("[data-i18n]").forEach(function (el) {
      var value = el.getAttribute("data-" + next);
      if (value != null) {
        if (el.tagName === "TITLE") {
          document.title = value;
        } else {
          el.textContent = value;
        }
      }
    });

    document.querySelectorAll("[data-i18n-aria]").forEach(function (el) {
      var value = el.getAttribute("data-aria-" + next);
      if (value != null) el.setAttribute("aria-label", value);
    });

    langButtons.forEach(function (btn) {
      var pressed = btn.getAttribute("data-set-lang") === next;
      btn.setAttribute("aria-pressed", pressed ? "true" : "false");
    });

    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch (e) {}
  }

  applyLang(getPreferredLang());

  langButtons.forEach(function (btn) {
    btn.addEventListener("click", function () {
      applyLang(btn.getAttribute("data-set-lang"));
    });
  });

  function onScroll() {
    if (!topbar) return;
    topbar.classList.toggle("is-scrolled", window.scrollY > 8);
  }

  onScroll();
  window.addEventListener("scroll", onScroll, { passive: true });

  var reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!reduceMotion && "IntersectionObserver" in window) {
    var observer = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-in");
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.12, rootMargin: "0px 0px -8% 0px" }
    );
    document.querySelectorAll(".reveal").forEach(function (el) {
      observer.observe(el);
    });
  } else {
    document.querySelectorAll(".reveal").forEach(function (el) {
      el.classList.add("is-in");
    });
  }
})();

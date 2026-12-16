/* 三个页面共用的主题状态。只保留奶蛙、浅色和深色；旧 auto 统一迁移为奶蛙。 */
(function () {
  "use strict";

  var STORAGE_KEY = "nai-theme";
  var THEMES = ["naiwa", "light", "dark"];
  var THEME_NAMES = { naiwa: "奶蛙", light: "浅色", dark: "深色" };
  var THEME_ICONS = {
    naiwa: "tabler:baby-bottle",
    light: "lucide:sun",
    dark: "lucide:moon"
  };
  var THEME_COLORS = { naiwa: "#FFE45C", light: "#F4F1EA", dark: "#19181B" };

  function normalize(theme) {
    if (theme === "auto") return "naiwa";
    return THEMES.indexOf(theme) === -1 ? "naiwa" : theme;
  }

  function readTheme() {
    try {
      return localStorage.getItem(STORAGE_KEY);
    } catch (err) {
      return null;
    }
  }

  function saveTheme(theme) {
    try {
      localStorage.setItem(STORAGE_KEY, theme);
    } catch (err) {
      // 隐私模式或存储配额限制不影响本次页面切换。
    }
  }

  function current() {
    var root = document.documentElement;
    return normalize((root && root.dataset && root.dataset.theme) || readTheme());
  }

  function syncControls(theme) {
    var label = "主题：" + THEME_NAMES[theme];
    var toggle = document.getElementById("themeToggle");
    var mobileToggle = document.getElementById("mobileTheme");
    var icon = document.getElementById("themeIcon");
    var meta = document.querySelector('meta[name="theme-color"]');

    if (toggle) {
      toggle.title = label;
      toggle.setAttribute("aria-label", label);
    }
    if (mobileToggle) {
      mobileToggle.title = label;
      mobileToggle.setAttribute("aria-label", label);
    }
    if (icon) {
      icon.setAttribute("data-icon", THEME_ICONS[theme]);
      if (window.NaiIcons && typeof window.NaiIcons.svg === "function") {
        icon.innerHTML = window.NaiIcons.svg(THEME_ICONS[theme], 18);
      }
    }
    if (meta) meta.setAttribute("content", THEME_COLORS[theme]);

    document.querySelectorAll("[data-naiwa-toggle]").forEach(function (node) {
      var on = theme === "naiwa";
      var action = on ? "切换到浅色主题" : "切换到奶蛙主题";
      node.classList.toggle("is-on", on);
      node.setAttribute("aria-pressed", String(on));
      node.title = action;
      node.setAttribute("aria-label", action);
    });
  }

  function announce(previous, theme) {
    if (previous === theme || typeof document.dispatchEvent !== "function" || typeof CustomEvent !== "function") return;
    document.dispatchEvent(new CustomEvent("nai-theme-change", {
      detail: { previous: previous, theme: theme, name: THEME_NAMES[theme] }
    }));
  }

  function apply(theme) {
    var next = normalize(theme);
    var previous = current();
    document.documentElement.dataset.theme = next;
    saveTheme(next);
    syncControls(next);
    announce(previous, next);
    return next;
  }

  function cycle() {
    var index = THEMES.indexOf(current());
    return apply(THEMES[(index + 1) % THEMES.length]);
  }

  function toggleNaiwa() {
    return apply(current() === "naiwa" ? "light" : "naiwa");
  }

  function init() {
    return apply(readTheme() || current());
  }

  window.NaiTheme = {
    apply: apply,
    cycle: cycle,
    toggleNaiwa: toggleNaiwa,
    current: current,
    init: init
  };

  // 在样式表之前恢复已保存主题，避免深色/浅色用户先看到奶蛙默认色。
  apply(readTheme());
})();

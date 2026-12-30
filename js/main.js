(function () {
  "use strict";

  /* —— Config (change LOGIN_API_BASE after Worker deploy) —— */
  var LOGIN_API_BASE = "https://oao-logins.wh529007.workers.dev";
  var MCP_ENDPOINT = "https://oao-executor.wh529007.workers.dev/mcp";
  var MCP_PROTOCOL = "2025-06-18";
  var LANG_KEY = "oao-lang";
  var THEME_KEY = "oao-theme";
  var SESSION_KEY = "oao-login-session";
  /* WalletConnect / Reown project ID intentionally empty — do not invent secrets.
     When set (https://dashboard.reown.com), QR / mobile WalletConnect can be enabled. */
  var WALLETCONNECT_PROJECT_ID = "";

  /* Extensible wallet directory (RainbowKit / ENS App–style). Detected EIP-6963 providers
     are matched by rdns; others show as install / deep-link options. */
  var WALLET_CATALOG = [
    { id: "metamask", name: "MetaMask", rdns: "io.metamask", install: "https://metamask.io/download/", icon: "M" },
    { id: "rabby", name: "Rabby", rdns: "io.rabby", install: "https://rabby.io/", icon: "R" },
    { id: "coinbase", name: "Coinbase Wallet", rdns: "com.coinbase.wallet", install: "https://www.coinbase.com/wallet/downloads", icon: "C" },
    { id: "rainbow", name: "Rainbow", rdns: "me.rainbow", install: "https://rainbow.me/download", icon: "🌈" },
    { id: "okx", name: "OKX Wallet", rdns: "com.okex.wallet", install: "https://www.okx.com/web3", icon: "O" },
    { id: "trust", name: "Trust Wallet", rdns: "com.trustwallet.app", install: "https://trustwallet.com/download", icon: "T" },
    { id: "brave", name: "Brave Wallet", rdns: "com.brave.wallet", install: "https://brave.com/wallet/", icon: "B" },
    { id: "phantom", name: "Phantom", rdns: "app.phantom", install: "https://phantom.app/download", icon: "P" },
    { id: "bitget", name: "Bitget Wallet", rdns: "com.bitget.web3", install: "https://web3.bitget.com/en/wallet", icon: "G" },
    { id: "zerion", name: "Zerion", rdns: "io.zerion.wallet", install: "https://zerion.io/download", icon: "Z" },
    { id: "frame", name: "Frame", rdns: "sh.frame", install: "https://frame.sh/", icon: "F" },
    { id: "imtoken", name: "imToken", rdns: "im.token.app", install: "https://token.im/download", icon: "i" },
  ];

  var html = document.documentElement;
  var topbar = document.querySelector(".topbar");
  var langButtons = document.querySelectorAll("[data-set-lang]");
  var themeButtons = document.querySelectorAll("[data-set-theme]");

  var state = {
    lang: "zh",
    theme: "system",
    address: null,
    ensName: null,
    loggedIn: false, // only true after successful personal_sign in one login flow
    provider: null,
    providerInfo: null,
    mcpId: 1,
    lastScanInput: null,
    eip6963: [],
  };

  function t(zh, en) {
    return state.lang === "en" ? en : zh;
  }

  function truncateAddr(addr) {
    if (!addr || addr.length < 12) return addr || "";
    return addr.slice(0, 6) + "…" + addr.slice(-4);
  }

  function escapeHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  /* —— Language —— */
  function getPreferredLang() {
    try {
      var saved = localStorage.getItem(LANG_KEY);
      if (saved === "zh" || saved === "en") return saved;
    } catch (e) {}
    return "zh";
  }

  function applyLang(lang) {
    var next = lang === "en" ? "en" : "zh";
    state.lang = next;
    html.lang = next === "zh" ? "zh-CN" : "en";
    html.dataset.lang = next;

    document.querySelectorAll("[data-i18n]").forEach(function (el) {
      var value = el.getAttribute("data-" + next);
      if (value == null) return;
      if (el.tagName === "TITLE") document.title = value;
      else el.textContent = value;
    });
    document.querySelectorAll("[data-i18n-placeholder]").forEach(function (el) {
      var ph = el.getAttribute(next === "en" ? "data-ph-en" : "data-ph-zh");
      if (ph != null) el.setAttribute("placeholder", ph);
    });

    document.querySelectorAll("[data-i18n-aria]").forEach(function (el) {
      var value = el.getAttribute("data-aria-" + next);
      if (value != null) el.setAttribute("aria-label", value);
    });
    document.querySelectorAll("[data-i18n-title]").forEach(function (el) {
      var value = el.getAttribute(next === "en" ? "data-title-en" : "data-title-zh");
      if (value != null) el.setAttribute("title", value);
    });

    langButtons.forEach(function (btn) {
      btn.setAttribute("aria-pressed", btn.getAttribute("data-set-lang") === next ? "true" : "false");
    });

    try { localStorage.setItem(LANG_KEY, next); } catch (e) {}
    refreshWalletLabels();
    rerenderScanReportForLang();
    if (whatsOnCache && whatsOnCache.length) renderWhatsOn(whatsOnCache);
  }

  /* —— Theme —— */
  function getPreferredTheme() {
    try {
      var saved = localStorage.getItem(THEME_KEY);
      if (saved === "light" || saved === "dark" || saved === "system") return saved;
    } catch (e) {}
    return "system";
  }

  function updateThemeColorMeta(mode) {
    var meta = document.getElementById("theme-color-dynamic");
    if (!meta) return;
    var resolved = mode;
    if (mode === "system") {
      resolved = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    }
    meta.setAttribute("content", resolved === "dark" ? "#000000" : "#f5f5f7");
  }

  function applyTheme(mode) {
    var next = mode === "light" || mode === "dark" ? mode : "system";
    state.theme = next;
    html.classList.remove("theme-light", "theme-dark");
    if (next === "system") {
      html.removeAttribute("data-theme");
      html.style.colorScheme = "";
    } else {
      html.setAttribute("data-theme", next);
      html.classList.add(next === "dark" ? "theme-dark" : "theme-light");
      html.style.colorScheme = next;
    }
    themeButtons.forEach(function (btn) {
      btn.setAttribute("aria-pressed", btn.getAttribute("data-set-theme") === next ? "true" : "false");
    });
    try { localStorage.setItem(THEME_KEY, next); } catch (e) {}
    updateThemeColorMeta(next);
  }

  /* —— Single login system: Connect → Sign → Logged in / Sign out —— */
  /*
   * One complete login (ENS App–aligned, without Smart Sessions):
   *  1) Open wallet chooser (detected EIP-6963 + full catalog)
   *  2) eth_requestAccounts + personal_sign in the same flow
   *  3) Only after signature → logged in (ENS name / address + login count)
   * Cancel / fail at any step → fully logged out (no half state).
   * Sign out clears session + best-effort wallet_revokePermissions.
   */

  function clearLoginSession() {
    try { sessionStorage.removeItem(SESSION_KEY); } catch (e) {}
  }

  function saveLoginSession() {
    if (!state.loggedIn || !state.address) {
      clearLoginSession();
      return;
    }
    try {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify({
        address: state.address,
        ensName: state.ensName || null,
        loggedIn: true,
        rdns: (state.providerInfo && state.providerInfo.rdns) || null,
        at: Date.now(),
      }));
    } catch (e) {}
  }

  function setWalletError(msg) {
    var el = document.getElementById("wallet-error");
    if (!el) return;
    if (!msg) {
      el.hidden = true;
      el.textContent = "";
      return;
    }
    el.hidden = false;
    el.textContent = msg;
  }

  function setBusy(busy) {
    ["wallet-btn", "wallet-btn-card", "wallet-logout"].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.disabled = !!busy;
    });
  }

  function resetToLoggedOut(opts) {
    opts = opts || {};
    state.address = null;
    state.ensName = null;
    state.loggedIn = false;
    if (!opts.keepProvider) {
      state.provider = null;
      state.providerInfo = null;
    }
    clearLoginSession();
    if (!opts.keepError) setWalletError("");
    refreshWalletLabels();
  }

  function refreshWalletLabels() {
    var status = document.getElementById("wallet-status");
    var btn = document.getElementById("wallet-btn");
    var btnCard = document.getElementById("wallet-btn-card");
    var logout = document.getElementById("wallet-logout");
    var stage = document.getElementById("wallet-stage");
    if (!status) return;

    if (state.loggedIn && state.address) {
      var label = state.ensName || truncateAddr(state.address);
      status.textContent = label;
      status.classList.add("is-logged-in");
      status.removeAttribute("data-i18n");
      if (btn) {
        btn.textContent = label;
        btn.removeAttribute("data-i18n");
        btn.setAttribute("aria-expanded", "false");
      }
      if (btnCard) {
        btnCard.hidden = true;
      }
      if (logout) logout.hidden = false;
      if (stage) {
        stage.hidden = false;
        stage.textContent = t("已登录。可随时退出。", "Signed in. You can sign out anytime.");
      }
    } else {
      status.textContent = t("未登录", "Not signed in");
      status.classList.remove("is-logged-in");
      status.setAttribute("data-i18n", "");
      status.setAttribute("data-zh", "未登录");
      status.setAttribute("data-en", "Not signed in");
      if (btn) {
        btn.textContent = t("连接登录", "Sign in");
        btn.setAttribute("data-i18n", "");
        btn.setAttribute("data-zh", "连接登录");
        btn.setAttribute("data-en", "Sign in");
      }
      if (btnCard) {
        btnCard.hidden = false;
        btnCard.textContent = t("连接登录", "Sign in");
        btnCard.setAttribute("data-i18n", "");
        btnCard.setAttribute("data-zh", "连接登录");
        btnCard.setAttribute("data-en", "Sign in");
      }
      if (logout) logout.hidden = true;
      if (stage) {
        stage.hidden = false;
        stage.textContent = t(
          "一次完成：选择钱包 → 批准连接 → 签名验证。浏览、进入空间与扫描无需登录。",
          "One flow: choose a wallet → approve → sign. Browse, enter the space, and scan without signing in."
        );
      }
    }
  }

  function discoverEip6963Providers() {
    state.eip6963 = [];
    var seen = {};
    function addDetail(detail) {
      if (!detail || !detail.provider || !detail.info) return;
      var key = detail.info.uuid || detail.info.rdns || detail.info.name;
      if (!key || seen[key]) return;
      seen[key] = true;
      state.eip6963.push({ info: detail.info, provider: detail.provider, source: "eip6963" });
    }
    function onAnnounce(event) {
      if (event && event.detail) addDetail(event.detail);
    }
    window.addEventListener("eip6963:announceProvider", onAnnounce);
    try { window.dispatchEvent(new Event("eip6963:requestProvider")); } catch (e) {}
    // Keep listening briefly for late announcers.
    setTimeout(function () {
      window.removeEventListener("eip6963:announceProvider", onAnnounce);
    }, 500);
    return state.eip6963;
  }

  function legacyProviderEntries() {
    var list = [];
    if (!window.ethereum) return list;
    var eth = window.ethereum;
    var providers = Array.isArray(eth.providers) && eth.providers.length ? eth.providers.slice() : [eth];
    providers.forEach(function (p, idx) {
      if (!p) return;
      var name = "Browser wallet";
      var rdns = "injected." + idx;
      if (p.isMetaMask && !p.isRabby && !p.isBraveWallet) { name = "MetaMask"; rdns = "io.metamask"; }
      else if (p.isRabby) { name = "Rabby"; rdns = "io.rabby"; }
      else if (p.isCoinbaseWallet) { name = "Coinbase Wallet"; rdns = "com.coinbase.wallet"; }
      else if (p.isOkxWallet || p.isOKExWallet) { name = "OKX Wallet"; rdns = "com.okex.wallet"; }
      else if (p.isBraveWallet) { name = "Brave Wallet"; rdns = "com.brave.wallet"; }
      else if (p.isTrust) { name = "Trust Wallet"; rdns = "com.trustwallet.app"; }
      else if (p.isBitKeep || p.isBitget) { name = "Bitget Wallet"; rdns = "com.bitget.web3"; }
      list.push({ info: { name: name, rdns: rdns, uuid: "legacy-" + rdns, icon: "" }, provider: p, source: "injected" });
    });
    return list;
  }

  function matchCatalogProvider(entry, detected) {
    var rdns = (entry.rdns || "").toLowerCase();
    var name = (entry.name || "").toLowerCase();
    for (var i = 0; i < detected.length; i++) {
      var d = detected[i];
      var dr = ((d.info && d.info.rdns) || "").toLowerCase();
      var dn = ((d.info && d.info.name) || "").toLowerCase();
      if (rdns && dr === rdns) return d;
      if (name && dn.indexOf(name.split(" ")[0]) !== -1) return d;
    }
    return null;
  }

  function buildWalletMenuItems() {
    discoverEip6963Providers();
    var detected = state.eip6963.slice();
    if (!detected.length) detected = legacyProviderEntries();

    var items = [];
    var used = {};

    // 1) Detected providers first (installed / available now)
    detected.forEach(function (d) {
      var key = (d.info && (d.info.rdns || d.info.uuid || d.info.name)) || Math.random();
      used[String(key).toLowerCase()] = true;
      items.push({
        kind: "provider",
        name: (d.info && d.info.name) || "Wallet",
        rdns: (d.info && d.info.rdns) || "",
        iconUrl: (d.info && d.info.icon) || "",
        iconText: ((d.info && d.info.name) || "?").charAt(0),
        provider: d.provider,
        info: d.info,
        badge: t("已检测到", "Detected"),
      });
    });

    // 2) Full catalog: if not already listed, show install / open option
    WALLET_CATALOG.forEach(function (entry) {
      var matched = matchCatalogProvider(entry, detected);
      if (matched) return; // already in detected list
      items.push({
        kind: "install",
        id: entry.id,
        name: entry.name,
        rdns: entry.rdns,
        iconText: entry.icon || entry.name.charAt(0),
        install: entry.install,
        badge: t("安装 / 打开", "Install / open"),
      });
    });

    // 3) WalletConnect slot only when project ID exists
    if (typeof WALLETCONNECT_PROJECT_ID === "string" && WALLETCONNECT_PROJECT_ID.trim()) {
      items.push({
        kind: "walletconnect",
        name: "WalletConnect",
        rdns: "walletconnect",
        iconText: "W",
        badge: t("扫码", "QR"),
      });
    }

    return items;
  }

  function randomNonce() {
    var bytes = new Uint8Array(16);
    if (window.crypto && window.crypto.getRandomValues) {
      window.crypto.getRandomValues(bytes);
    } else {
      for (var i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
    return Array.prototype.map.call(bytes, function (b) {
      return ("0" + b.toString(16)).slice(-2);
    }).join("");
  }

  function buildLoginMessage(address) {
    return [
      "OAO.eth Login",
      "",
      "Sign this message to prove you control this address.",
      "This does not cost gas and does not grant spending permission.",
      "",
      "Address: " + address,
      "Origin: " + window.location.origin,
      "Issued At: " + new Date().toISOString(),
      "Nonce: " + randomNonce(),
    ].join("\n");
  }

  function toHexUtf8(str) {
    var enc = new TextEncoder().encode(str);
    var hex = "0x";
    for (var i = 0; i < enc.length; i++) hex += ("0" + enc[i].toString(16)).slice(-2);
    return hex;
  }

  async function resolveEnsName(address) {
    try {
      var res = await fetch("https://api.ensideas.com/ens/resolve/" + encodeURIComponent(address), {
        headers: { Accept: "application/json" },
      });
      if (!res.ok) return null;
      var data = await res.json();
      if (data && typeof data.name === "string" && data.name.indexOf(".") !== -1) return data.name;
      if (data && typeof data.reverseRecord === "string" && data.reverseRecord.indexOf(".") !== -1) {
        return data.reverseRecord;
      }
    } catch (e) {}
    return null;
  }

  async function requestAccounts(provider) {
    var accounts = await provider.request({ method: "eth_requestAccounts" });
    if (!accounts || !accounts.length) throw new Error("no_accounts");
    return accounts[0];
  }

  async function readAccounts(provider) {
    try {
      var accounts = await provider.request({ method: "eth_accounts" });
      if (accounts && accounts.length) return accounts[0];
    } catch (e) {}
    return null;
  }

  async function personalSign(provider, address, message) {
    var hex = toHexUtf8(message);
    return provider.request({
      method: "personal_sign",
      params: [hex, address],
    });
  }

  async function postLogin(address, message, signature) {
    var res = await fetch(LOGIN_API_BASE.replace(/\/$/, "") + "/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ address: address, message: message, signature: signature }),
    });
    var data = null;
    try { data = await res.json(); } catch (e) {}
    if (!res.ok) {
      var err = (data && data.error) || ("http_" + res.status);
      throw new Error(err);
    }
    return data;
  }

  async function fetchLoginStats() {
    var pending = document.getElementById("login-count-pending");
    var valueEl = document.getElementById("login-count-value");
    var labelEl = document.getElementById("login-count-label");
    try {
      var res = await fetch(LOGIN_API_BASE.replace(/\/$/, "") + "/stats", {
        headers: { Accept: "application/json" },
      });
      if (!res.ok) throw new Error("stats_failed");
      var data = await res.json();
      if (typeof data.uniqueLogins !== "number") throw new Error("bad_stats");
      if (pending) pending.hidden = true;
      if (valueEl) {
        valueEl.hidden = false;
        valueEl.textContent = String(data.uniqueLogins);
      }
      if (labelEl) labelEl.hidden = false;
      return data.uniqueLogins;
    } catch (e) {
      if (pending) pending.hidden = false;
      if (valueEl) valueEl.hidden = true;
      if (labelEl) labelEl.hidden = true;
      return null;
    }
  }

  function showLoginCount(n) {
    var pending = document.getElementById("login-count-pending");
    var valueEl = document.getElementById("login-count-value");
    var labelEl = document.getElementById("login-count-label");
    if (typeof n !== "number") return;
    if (pending) pending.hidden = true;
    if (valueEl) {
      valueEl.hidden = false;
      valueEl.textContent = String(n);
    }
    if (labelEl) labelEl.hidden = false;
  }

  function getWalletModal() { return document.getElementById("wallet-modal"); }

  function closeWalletModal() {
    var modal = getWalletModal();
    if (!modal) return;
    if (typeof modal.close === "function" && modal.open) modal.close();
    else {
      modal.hidden = true;
      modal.setAttribute("aria-hidden", "true");
      document.body.classList.remove("modal-open");
    }
  }

  function openWalletModal() {
    var modal = getWalletModal();
    var list = document.getElementById("wallet-provider-list");
    var empty = document.getElementById("wallet-modal-empty");
    var wcNote = document.getElementById("wallet-modal-wc");
    if (!modal || !list) return;

    setWalletError("");
    var items = buildWalletMenuItems();
    list.innerHTML = "";
    list.hidden = false;
    if (empty) empty.hidden = true;

    items.forEach(function (item) {
      var li = document.createElement("li");
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "wallet-choice" + (item.kind === "install" ? " wallet-choice--install" : "");
      var iconHtml = item.iconUrl
        ? '<img class="wallet-choice__icon" src="' + escapeHtml(item.iconUrl) + '" alt="" width="28" height="28" loading="lazy">'
        : '<span class="wallet-choice__icon wallet-choice__icon--fallback" aria-hidden="true">' + escapeHtml(item.iconText || "?") + "</span>";
      btn.innerHTML =
        iconHtml +
        '<span class="wallet-choice__meta">' +
          '<span class="wallet-choice__name">' + escapeHtml(item.name) + "</span>" +
          '<span class="wallet-choice__rdns">' + escapeHtml(item.badge || item.rdns || "") + "</span>" +
        "</span>" +
        '<span class="wallet-choice__go" aria-hidden="true">' + (item.kind === "install" ? "↗" : "→") + "</span>";

      if (item.kind === "provider") {
        btn.addEventListener("click", function () { loginWithProvider(item); });
      } else if (item.kind === "install") {
        btn.addEventListener("click", function () {
          window.open(item.install, "_blank", "noopener,noreferrer");
        });
      } else if (item.kind === "walletconnect") {
        btn.addEventListener("click", function () {
          setWalletError(t(
            "WalletConnect project ID 已配置，但本预览版尚未接入扫码 SDK。请先用浏览器扩展钱包。",
            "WalletConnect project ID is set, but the QR SDK is not wired in this preview. Use a browser extension wallet first."
          ));
          closeWalletModal();
        });
      }
      li.appendChild(btn);
      list.appendChild(li);
    });

    if (wcNote) {
      if (typeof WALLETCONNECT_PROJECT_ID === "string" && WALLETCONNECT_PROJECT_ID.trim()) {
        wcNote.textContent = t(
          "WalletConnect project ID 已配置。完整扫码 SDK 可在后续接入。",
          "WalletConnect project ID is configured. Full QR SDK can be wired later."
        );
      } else {
        wcNote.textContent = t(
          "WalletConnect / 手机扫码需要 Reown project ID，当前未配置，故不提供扫码入口。未安装的钱包可点「安装 / 打开」。",
          "WalletConnect / mobile QR needs a Reown project ID (not set), so QR is omitted. Uninstalled wallets offer Install / open."
        );
      }
    }

    if (typeof modal.showModal === "function") {
      if (!modal.open) modal.showModal();
    } else {
      modal.hidden = false;
      modal.setAttribute("aria-hidden", "false");
      document.body.classList.add("modal-open");
    }
  }

  function beginLoginFlow() {
    if (state.loggedIn) return;
    openWalletModal();
  }

  function isUserRejected(err) {
    var code = err && (err.code || err.message);
    return code === 4001 || String(code).indexOf("rejected") !== -1 || String(code).indexOf("denied") !== -1 || String(code).indexOf("User rejected") !== -1;
  }

  async function loginWithProvider(item) {
    if (!item || !item.provider) return;
    closeWalletModal();
    setWalletError("");
    setBusy(true);

    // Never show logged-in UI until signature succeeds.
    state.provider = item.provider;
    state.providerInfo = item.info || { name: item.name, rdns: item.rdns };
    state.address = null;
    state.ensName = null;
    state.loggedIn = false;
    refreshWalletLabels();

    try {
      var address = await requestAccounts(item.provider);
      var message = buildLoginMessage(address);
      var signature = await personalSign(item.provider, address, message);

      var ensName = await resolveEnsName(address);
      state.address = address;
      state.ensName = ensName;
      state.loggedIn = true;
      saveLoginSession();
      refreshWalletLabels();

      try {
        var result = await postLogin(address, message, signature);
        if (result && typeof result.uniqueLogins === "number") showLoginCount(result.uniqueLogins);
      } catch (apiErr) {
        setWalletError(t(
          "已登录，但登录计数服务暂不可用（" + (apiErr.message || "offline") + "）。",
          "Signed in, but the login-count API is unavailable (" + (apiErr.message || "offline") + ")."
        ));
      }
    } catch (err) {
      if (isUserRejected(err)) {
        setWalletError(t("你取消了登录。", "You cancelled sign-in."));
      } else if (String(err && err.message) === "no_accounts") {
        setWalletError(t("钱包未返回账户。", "Wallet returned no accounts."));
      } else {
        setWalletError(t("登录失败：", "Sign-in failed: ") + (err && err.message ? err.message : String(err)));
      }
      // Full rollback — no half-connected state.
      resetToLoggedOut({ keepError: true });
    } finally {
      setBusy(false);
      refreshWalletLabels();
    }
  }

  async function signOut() {
    setWalletError("");
    var provider = state.provider;
    // Best-effort revoke (MetaMask etc.); ignore failures.
    if (provider && typeof provider.request === "function") {
      try {
        await provider.request({
          method: "wallet_revokePermissions",
          params: [{ eth_accounts: {} }],
        });
      } catch (e) {}
    }
    resetToLoggedOut();
  }

  async function restoreLoginIfPossible() {
    // Restore logged-in UI only if:
    //  - this tab has a prior successful signature session, AND
    //  - eth_accounts still authorizes the same address (no selectedAddress inventing).
    var raw = null;
    try { raw = sessionStorage.getItem(SESSION_KEY); } catch (e) {}
    if (!raw) {
      resetToLoggedOut();
      return;
    }
    var data = null;
    try { data = JSON.parse(raw); } catch (e) {}
    if (!data || data.loggedIn !== true || typeof data.address !== "string" || !data.address) {
      clearLoginSession();
      resetToLoggedOut();
      return;
    }

    discoverEip6963Providers();
    var detected = state.eip6963.slice();
    if (!detected.length) detected = legacyProviderEntries();
    if (!detected.length) {
      clearLoginSession();
      resetToLoggedOut();
      return;
    }

    var choice = null;
    if (data.rdns) {
      for (var i = 0; i < detected.length; i++) {
        if (detected[i].info && detected[i].info.rdns === data.rdns) { choice = detected[i]; break; }
      }
    }
    if (!choice) choice = detected[0];

    state.provider = choice.provider;
    state.providerInfo = choice.info || null;
    var address = await readAccounts(choice.provider);
    if (!address || address.toLowerCase() !== data.address.toLowerCase()) {
      clearLoginSession();
      resetToLoggedOut();
      return;
    }

    state.address = address;
    state.ensName = data.ensName || (await resolveEnsName(address));
    state.loggedIn = true;
    saveLoginSession();
    refreshWalletLabels();
  }

  /* —— MCP Scanner —— */
  async function mcpCall(method, params, signal) {
    var id = state.mcpId++;
    var controller = new AbortController();
    var onAbort = function () { controller.abort(); };
    if (signal) {
      if (signal.aborted) controller.abort();
      else signal.addEventListener("abort", onAbort);
    }
    var timer = setTimeout(function () { controller.abort(); }, 90000);
    try {
      var res = await fetch(MCP_ENDPOINT, {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          "MCP-Protocol-Version": MCP_PROTOCOL,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: id, method: method, params: params || {} }),
      });
      if (!res.ok) throw new Error("MCP HTTP " + res.status);
      var data = await res.json();
      if (data.error) throw new Error(data.error.message || JSON.stringify(data.error));
      return data.result;
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", onAbort);
    }
  }

  async function callTool(name, input, signal) {
    var result = await mcpCall("tools/call", {
      name: name,
      arguments: { input: input },
    }, signal);
    if (!result) {
      throw new Error(t("服务无响应。", "Empty response from scanner."));
    }
    if (result.isError) {
      var errText = "";
      try {
        if (result.content && result.content[0] && result.content[0].text) errText = result.content[0].text;
      } catch (e) {}
      throw new Error(errText || t("扫描工具返回错误。", "Scanner tool returned an error."));
    }
    if (!result.content || !result.content.length) {
      throw new Error(t("扫描结果为空。", "Empty scan result."));
    }
    var payload = result.content[0].text;
    if (typeof payload !== "string" || !payload.trim()) {
      throw new Error(t("扫描结果无法解析。", "Unreadable scan payload."));
    }
    try {
      return JSON.parse(payload);
    } catch (e) {
      throw new Error(t("扫描结果不是有效 JSON。", "Scan result was not valid JSON."));
    }
  }

  function formatEth(v) {
    if (v == null || v === "") return null;
    var n = Number(v);
    if (!Number.isFinite(n)) return null;
    if (n === 0) return "0 ETH";
    if (n < 0.0001) return n.toExponential(2) + " ETH";
    return n.toFixed(n < 1 ? 5 : 4) + " ETH";
  }

  function humanizeUpstream(status) {
    if (!status || status === "ok") return "";
    var s = String(status);
    if (/402/.test(s) || /Credit limit/i.test(s) || /额度/.test(s)) {
      return t("数据源额度不足", "Upstream quota exhausted");
    }
    if (/429/.test(s) || /rate limit/i.test(s) || /Max calls/i.test(s)) {
      return t("上游限流", "Upstream rate-limited");
    }
    if (/NOTOK/i.test(s)) {
      return t("上游限流", "Upstream rate-limited");
    }
    if (/not_configured|not_available/i.test(s)) {
      return t("暂未配置", "Not configured");
    }
    return t("暂不可用", "Temporarily unavailable");
  }

  function metricUnavailable(reason) {
    return (
      '<span class="metric__value metric__value--na">' + escapeHtml(t("暂不可用", "Unavailable")) + "</span>" +
      (reason ? '<span class="metric__hint">' + escapeHtml(reason) + "</span>" : "")
    );
  }

  function formatDate(iso) {
    if (!iso) return "—";
    try {
      var d = new Date(iso);
      if (isNaN(d.getTime())) return String(iso);
      return d.toISOString().slice(0, 10);
    } catch (e) {
      return String(iso);
    }
  }

  function shortAddr(a) {
    if (!a) return "—";
    var s = String(a);
    if (s.length < 12) return s;
    return s.slice(0, 6) + "…" + s.slice(-4);
  }

  function tokenAmount(raw, decimals) {
    try {
      var d = typeof decimals === "number" ? decimals : 18;
      var s = String(raw || "0");
      if (!/^\d+$/.test(s)) return s;
      if (s.length <= d) {
        var frac = ("0".repeat(d) + s).slice(-d).replace(/0+$/, "");
        return "0" + (frac ? "." + frac : "");
      }
      var whole = s.slice(0, s.length - d);
      var part = s.slice(s.length - d).replace(/0+$/, "");
      return whole + (part ? "." + part : "");
    } catch (e) {
      return String(raw);
    }
  }

  function renderReport(data) {
    var root = document.getElementById("scanner-report");
    if (!root) return;
    var target = data.target || {};
    var wallet = data.wallet || {};
    var assessment = data.assessment || {};
    var risk = data.risk || {};
    var activity = data.activity || {};
    var nft = data.nft || {};
    var coverage = data.coverage || {};
    var display = target.displayName || target.ensName || shortAddr(target.resolvedAddress) || target.input || "—";
    var avatar = target.avatar;
    var avatarHtml = avatar
      ? '<img class="report__avatar" src="' + escapeHtml(avatar) + '" alt="" width="56" height="56" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.display=\'none\';this.nextElementSibling.hidden=false">' +
        '<div class="report__avatar report__avatar--fallback" hidden aria-hidden="true">O</div>'
      : '<div class="report__avatar report__avatar--fallback" aria-hidden="true">' + escapeHtml(String(display).charAt(0).toUpperCase()) + "</div>";

    var windows = (activity.windows || []).map(function (w) {
      return (
        '<div class="window">' +
          '<div class="window__days">' + escapeHtml(String(w.days)) + "d</div>" +
          '<div class="window__stats">' +
            escapeHtml(String(w.transactionCount != null ? w.transactionCount : "—")) + " tx · " +
            escapeHtml(String(w.activeDays != null ? w.activeDays : "—")) + " " + t("活跃日", "active days") +
          "</div>" +
        "</div>"
      );
    }).join("");

    var dataStatus = data.dataStatus || (coverage.details || {});
    var ethStatus = dataStatus.ethereumBalance || (coverage.details && coverage.details.ethereumBalance) || "";
    var ethFormatted = formatEth(wallet.ethBalance);
    var ethMetric = ethFormatted
      ? '<span class="metric__value">' + escapeHtml(ethFormatted) + "</span>"
      : metricUnavailable(humanizeUpstream(ethStatus) || t("上游限流 / 暂不可用", "Rate-limited / unavailable"));

    var nftReason = humanizeUpstream(nft.status || dataStatus.nftHoldings || (coverage.details && coverage.details.nftHoldings) || "");
    var nftMetric = nft.nftCount == null
      ? metricUnavailable(nftReason || t("数据源额度不足", "Upstream quota exhausted"))
      : '<span class="metric__value">' + escapeHtml(String(nft.nftCount)) + "</span>";
    var nftNote = nft.nftCount == null
      ? '<p class="empty-note">' + escapeHtml(t("NFT 持仓暂不可用", "NFT holdings unavailable") + (nftReason ? "（" + nftReason + "）" : "。")) + "</p>"
      : "";

    var transfers = (activity.recentERC20Transfers || []).slice(0, 8).map(function (tx) {
      return (
        "<tr>" +
          "<td>" + escapeHtml(formatDate(tx.timestamp)) + "</td>" +
          "<td>" + escapeHtml(tx.tokenSymbol || tx.tokenName || shortAddr(tx.tokenContract)) + "</td>" +
          "<td>" + escapeHtml(tokenAmount(tx.valueRaw, tx.tokenDecimals)) + "</td>" +
          "<td>" + escapeHtml(shortAddr(tx.hash)) + "</td>" +
        "</tr>"
      );
    }).join("");

    var contracts = ((data.contracts && data.contracts.topInteractedContracts) || []).slice(0, 8).map(function (c) {
      var note = c.hasCode == null
        ? t("代码查询受限", "code lookup limited")
        : c.hasCode
          ? t("有代码", "has code")
          : t("无代码", "no code");
      return (
        "<tr>" +
          "<td>" + escapeHtml(shortAddr(c.address)) + "</td>" +
          "<td>" + escapeHtml(String(c.interactions != null ? c.interactions : "—")) + "</td>" +
          "<td>" + escapeHtml(note) + "</td>" +
        "</tr>"
      );
    }).join("");

    var covPct = coverage.percentage != null ? coverage.percentage + "%" : "—";
    var riskLevel = assessment.riskLevel || risk.riskLevel || "—";
    var explanation = assessment.explanation || risk.explanation || "";

    root.innerHTML =
      '<div class="report">' +
        '<div class="report__header">' +
          avatarHtml +
          "<div>" +
            '<p class="report__name">' + escapeHtml(display) + "</p>" +
            '<p class="report__addr">' + escapeHtml(target.resolvedAddress || "") + "</p>" +
          "</div>" +
        "</div>" +
        '<div class="metric-grid">' +
          '<div class="metric"><span class="metric__label">ETH</span>' + ethMetric + "</div>" +
          '<div class="metric"><span class="metric__label">' + escapeHtml(t("钱包年龄", "Wallet age")) + '</span><span class="metric__value">' + escapeHtml(wallet.walletAgeYears != null ? wallet.walletAgeYears + "y" : "—") + "</span></div>" +
          '<div class="metric"><span class="metric__label">' + escapeHtml(t("活跃分", "Activity")) + '</span><span class="metric__value">' + escapeHtml(String(assessment.activityScore != null ? assessment.activityScore : "—")) + "</span></div>" +
          '<div class="metric"><span class="metric__label">' + escapeHtml(t("风险分", "Risk")) + '</span><span class="metric__value">' + escapeHtml(String(assessment.riskScore != null ? assessment.riskScore : "—")) + "</span></div>" +
        "</div>" +
        '<div class="metric-grid">' +
          '<div class="metric"><span class="metric__label">' + escapeHtml(t("首笔交易", "First tx")) + '</span><span class="metric__value">' + escapeHtml(formatDate(wallet.firstTransaction)) + "</span></div>" +
          '<div class="metric"><span class="metric__label">' + escapeHtml(t("最近交易", "Latest tx")) + '</span><span class="metric__value">' + escapeHtml(formatDate(wallet.latestTransaction)) + "</span></div>" +
          '<div class="metric"><span class="metric__label">NFT</span>' + nftMetric + "</div>" +
          '<div class="metric"><span class="metric__label">' + escapeHtml(t("数据覆盖", "Coverage")) + '</span><span class="metric__value">' + escapeHtml(String(covPct)) + "</span></div>" +
        "</div>" +
        nftNote +
        '<div class="report-section">' +
          "<h3>" + escapeHtml(t("活跃窗口", "Activity windows")) + "</h3>" +
          '<div class="windows">' + (windows || '<p class="empty-note">—</p>') + "</div>" +
        "</div>" +
        '<div class="report-section">' +
          "<h3>" + escapeHtml(t("评估与风险", "Assessment & risk")) + "</h3>" +
          "<p><strong>" + escapeHtml(riskLevel) + "</strong></p>" +
          "<p>" + escapeHtml(explanation) + "</p>" +
          '<div class="caveat">' +
            escapeHtml(t(
              "启发式信号，不是审计。恶意地址库与授权检查在本 Agent 中可能为 not_configured / not_available。",
              "Heuristic signals, not an audit. Malicious-address and approval checks may be not_configured / not_available on this agent."
            )) +
          "</div>" +
        "</div>" +
        '<div class="report-section">' +
          "<h3>" + escapeHtml(t("更多细节", "More detail")) + "</h3>" +
          '<div class="tabs" role="tablist">' +
            '<button type="button" class="tabs__btn" role="tab" aria-selected="true" data-tab="transfers">' + escapeHtml(t("代币转账", "Token transfers")) + "</button>" +
            '<button type="button" class="tabs__btn" role="tab" aria-selected="false" data-tab="contracts">' + escapeHtml(t("合约互动", "Contracts")) + "</button>" +
          "</div>" +
          '<div class="tab-panel is-active" data-panel="transfers">' +
            (transfers
              ? '<table class="data-table"><thead><tr><th>' + escapeHtml(t("日期", "Date")) + "</th><th>Token</th><th>" + escapeHtml(t("数量", "Amount")) + "</th><th>Tx</th></tr></thead><tbody>" + transfers + "</tbody></table>"
              : '<p class="empty-note">' + escapeHtml(t("暂无近期 ERC-20 转账。", "No recent ERC-20 transfers.")) + "</p>") +
          "</div>" +
          '<div class="tab-panel" data-panel="contracts">' +
            (contracts
              ? '<table class="data-table"><thead><tr><th>' + escapeHtml(t("地址", "Address")) + "</th><th>" + escapeHtml(t("互动", "Hits")) + "</th><th>" + escapeHtml(t("备注", "Note")) + "</th></tr></thead><tbody>" + contracts + "</tbody></table>"
              : '<p class="empty-note">' + escapeHtml(t("暂无合约互动数据。", "No contract interaction data.")) + "</p>") +
          "</div>" +
        "</div>" +
        '<p class="empty-note" style="margin-top:1rem">' +
          escapeHtml(t("生成于 ", "Generated ") + (data.generatedAt ? formatDate(data.generatedAt) : "—")) +
          " · " + escapeHtml(data.agent || "OAO ENS Identity Scanner") +
          (data.version ? " v" + escapeHtml(data.version) : "") +
        "</p>" +
      "</div>";

    root.hidden = false;

    root.querySelectorAll("[data-tab]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var name = btn.getAttribute("data-tab");
        root.querySelectorAll("[data-tab]").forEach(function (b) {
          b.setAttribute("aria-selected", b === btn ? "true" : "false");
        });
        root.querySelectorAll("[data-panel]").forEach(function (p) {
          p.classList.toggle("is-active", p.getAttribute("data-panel") === name);
        });
      });
    });
  }

  var lastScanReport = null;
  function rerenderScanReportForLang() {
    updateScanLanguage();
    var root = document.getElementById("scanner-report");
    if (!lastScanReport || !root || root.hidden) return;
    var active = root.querySelector("[data-tab][aria-selected='true']");
    var tab = active ? active.getAttribute("data-tab") : null;
    renderReport(lastScanReport);
    if (tab && tab !== "transfers") {
      var btn = root.querySelector('[data-tab="' + tab + '"]');
      if (btn) btn.click();
    }
  }

  var scanTimer = null;
  var scanStartedAt = 0;
  var scanSeq = 0;
  var scanController = null;
  var scanState = { subject: null, status: "idle", error: null, noRetry: false };

  function isNoAddressError(err) {
    if (!err || err.name === "AbortError") return false;
    var m = String(err.message || err || "");
    return /did not resolve|does not resolve|could not resolve|cannot resolve|unable to resolve|failed to resolve|no (?:ethereum |eth )?address|unregistered|resolve to a valid|未解析|无法解析到|未绑定/i.test(m);
  }

  function notifyScan() {
    if (window.OAOEnsLookup && typeof window.OAOEnsLookup.updateScan === "function") {
      window.OAOEnsLookup.updateScan();
    }
  }

  function stopCurrentScan() {
    scanSeq++;
    var c = scanController;
    scanController = null;
    if (c) {
      try { c.abort(); } catch (e) {}
    }
    hideScanStatus();
  }

  function clearScanOutput() {
    var error = document.getElementById("scanner-error");
    var report = document.getElementById("scanner-report");
    var notice = document.getElementById("scanner-notice");
    lastScanReport = null;
    if (error) { error.hidden = true; error.innerHTML = ""; }
    if (report) { report.hidden = true; report.innerHTML = ""; }
    if (notice) { notice.hidden = true; notice.textContent = ""; }
  }

  function showScanStatus(input) {
    var status = document.getElementById("scanner-status");
    var textEl = document.getElementById("scanner-status-text");
    var elapsedEl = document.getElementById("scanner-status-elapsed");
    if (!status) return;
    status.hidden = false;
    if (textEl) {
      textEl.textContent = t("正在扫描 " + input + "…", "Scanning " + input + "…");
    }
    scanStartedAt = Date.now();
    function tick() {
      if (!elapsedEl) return;
      var sec = Math.floor((Date.now() - scanStartedAt) / 1000);
      elapsedEl.textContent = sec + "s";
    }
    tick();
    if (scanTimer) clearInterval(scanTimer);
    scanTimer = setInterval(tick, 1000);
  }

  function hideScanStatus() {
    var status = document.getElementById("scanner-status");
    if (scanTimer) {
      clearInterval(scanTimer);
      scanTimer = null;
    }
    if (status) status.hidden = true;
  }

  function renderScanMessage() {
    var error = document.getElementById("scanner-error");
    var notice = document.getElementById("scanner-notice");
    if (notice) {
      notice.hidden = scanState.status !== "noaddress";
      notice.textContent = scanState.status === "noaddress"
        ? t(scanState.subject + " 未关联以太坊地址，因此无法进行钱包扫描。", scanState.subject + " has no linked Ethereum address, so a wallet scan is not applicable.")
        : "";
    }
    if (!error) return;
    if (scanState.status !== "error") {
      error.hidden = true;
      error.innerHTML = "";
      return;
    }
    var err = scanState.error;
    var msg;
    if (scanState.noRetry) {
      msg = t("请输入 ENS 名称或 0x 地址。", "Enter an ENS name or 0x address.");
    } else if (err && err.name === "AbortError") {
      msg = t("扫描超时（超过 90 秒）。请稍后重试。", "Scan timed out (over 90s). Please try again.");
    } else {
      var detail = err && err.message ? err.message : String(err == null ? "" : err);
      if (err && err.i18n) detail = t(err.i18n[0], err.i18n[1]);
      msg = t("扫描失败：", "Scan failed: ") + detail;
    }
    var retryInput = scanState.subject || "";
    error.hidden = false;
    error.innerHTML =
      '<p class="scanner-error__msg">' + escapeHtml(msg) + "</p>" +
      (scanState.noRetry ? "" :
        '<button type="button" class="btn btn--ghost scanner-error__retry" id="scanner-retry">' +
          escapeHtml(t("重试", "Retry")) +
        "</button>");
    var retry = document.getElementById("scanner-retry");
    if (retry) {
      retry.addEventListener("click", function () {
        if (scanState.status === "error") runScan(retryInput || state.lastScanInput || "");
      });
    }
  }

  function markScanNoAddress(input) {
    if (!scanState.subject || scanState.subject !== input) return;
    if (scanState.status === "noaddress") return;
    stopCurrentScan();
    clearScanOutput();
    scanState = { subject: input, status: "noaddress", error: null, noRetry: false };
    renderScanMessage();
    notifyScan();
  }

  function updateScanLanguage() {
    if (scanState.status === "running") {
      var textEl = document.getElementById("scanner-status-text");
      var elapsedEl = document.getElementById("scanner-status-elapsed");
      if (textEl) textEl.textContent = t("正在扫描 " + scanState.subject + "…", "Scanning " + scanState.subject + "…");
      if (elapsedEl) elapsedEl.textContent = Math.floor((Date.now() - scanStartedAt) / 1000) + "s";
    } else {
      renderScanMessage();
    }
  }

  async function runScan(rawInput) {
    var input = (rawInput || "").trim();
    if (!input) {
      stopCurrentScan();
      clearScanOutput();
      scanState = { subject: null, status: "error", error: null, noRetry: true };
      renderScanMessage();
      notifyScan();
      return;
    }
    stopCurrentScan();
    var token = scanSeq;
    var controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    scanController = controller;
    clearScanOutput();
    state.lastScanInput = input;
    scanState = { subject: input, status: "running", error: null, noRetry: false };
    showScanStatus(input);
    notifyScan();

    var removeAbort = function () {};
    try {
      var request = callTool("analyze_ens", input, controller ? controller.signal : undefined);
      var data;
      if (controller) {
        data = await new Promise(function (resolve, reject) {
          var onAbort = function () {
            var e = new Error("Aborted");
            e.name = "AbortError";
            reject(e);
          };
          controller.signal.addEventListener("abort", onAbort);
          removeAbort = function () { controller.signal.removeEventListener("abort", onAbort); };
          request.then(resolve, reject);
        });
      } else {
        data = await request;
      }
      if (token !== scanSeq) return;
      hideScanStatus();
      if (!/^0x[0-9a-f]{40}$/i.test(input) && data && data.target &&
          Object.prototype.hasOwnProperty.call(data.target, "resolvedAddress") &&
          (!data.target.resolvedAddress || /^0x0{40}$/i.test(data.target.resolvedAddress))) {
        scanState.status = "noaddress";
        renderScanMessage();
      } else {
        lastScanReport = data;
        renderReport(data);
        scanState.status = "done";
      }
    } catch (err) {
      if (token !== scanSeq) return;
      hideScanStatus();
      lastScanReport = null;
      var report = document.getElementById("scanner-report");
      if (report) { report.hidden = true; report.innerHTML = ""; }
      scanState.status = isNoAddressError(err) && !/^0x[0-9a-f]{40}$/i.test(input) ? "noaddress" : "error";
      scanState.error = err;
      renderScanMessage();
    } finally {
      removeAbort();
      if (token === scanSeq) {
        scanController = null;
        notifyScan();
      }
    }
  }

  /* —— Init —— */
  applyTheme(getPreferredTheme());
  applyLang(getPreferredLang());

  // Inline boot script may already own theme/lang clicks via __oaoThemeBound.
  if (window.__oaoThemeBound) {
    window.__oaoApplyTheme = applyTheme;
    var prevLang = window.__oaoApplyLang;
    window.__oaoApplyLang = function (lang) {
      applyLang(lang);
      if (typeof prevLang === "function" && prevLang !== applyLang) {
        // keep inline DOM updates if ever diverged; applyLang already covers i18n
      }
    };
  } else {
    langButtons.forEach(function (btn) {
      btn.addEventListener("click", function () {
        applyLang(btn.getAttribute("data-set-lang"));
      });
    });
    themeButtons.forEach(function (btn) {
      btn.addEventListener("click", function () {
        applyTheme(btn.getAttribute("data-set-theme"));
      });
    });
    window.__oaoThemeBound = true;
  }

  // Sync state when the inline boot script handles theme/lang clicks.
  document.addEventListener("click", function (e) {
    var themeBtn = e.target && e.target.closest && e.target.closest("[data-set-theme]");
    var langBtn = e.target && e.target.closest && e.target.closest("[data-set-lang]");
    if (!themeBtn && !langBtn) return;
    setTimeout(function () {
      if (themeBtn) {
        var mode = html.getAttribute("data-theme");
        state.theme = mode === "light" || mode === "dark" ? mode : "system";
      }
      if (langBtn) {
        state.lang = html.dataset.lang === "en" ? "en" : "zh";
        refreshWalletLabels();
        rerenderScanReportForLang();
      }
    }, 0);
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
    document.querySelectorAll(".reveal").forEach(function (el) { observer.observe(el); });
  } else {
    document.querySelectorAll(".reveal").forEach(function (el) { el.classList.add("is-in"); });
  }

  var walletBtn = document.getElementById("wallet-btn");
  var walletBtnCard = document.getElementById("wallet-btn-card");
  var walletLogout = document.getElementById("wallet-logout");
  if (walletBtn) walletBtn.addEventListener("click", beginLoginFlow);
  if (walletBtnCard) walletBtnCard.addEventListener("click", beginLoginFlow);
  if (walletLogout) walletLogout.addEventListener("click", function () { signOut(); });

  var walletModal = document.getElementById("wallet-modal");
  var walletModalClose = document.getElementById("wallet-modal-close");
  if (walletModalClose) walletModalClose.addEventListener("click", closeWalletModal);
  if (walletModal) {
    walletModal.addEventListener("cancel", function (e) {
      e.preventDefault();
      closeWalletModal();
    });
    walletModal.addEventListener("click", function (e) {
      if (e.target === walletModal) closeWalletModal();
    });
  }


  /* —— Decentraland All Events (date tabs + short card grid, no featured) —— */
  /* Official catalog: GET /api/events?list=active&order=asc&limit=200 (CORS *)
     UI: one container = title + date nav + that day's cards (UTC+8). */
  var DCL_EVENTS_API = "https://events.decentraland.org/api/events?list=active&order=asc&limit=200";
  var DCL_EVENTS_HOME = "oao.dcl.eth";
  var WHATS_ON_DAY_COUNT = 14;
  var WHATS_ON_WINDOW = 7;
  var whatsOnCache = [];
  var whatsOnLoading = false;
  var whatsOnSelectedDay = "";
  var whatsOnDateOffset = 0;

  function isHomeEvent(ev) {
    if (!ev) return false;
    var server = String(ev.server || "").toLowerCase();
    var url = String(ev.url || "").toLowerCase();
    return server === DCL_EVENTS_HOME || url.indexOf("realm=" + DCL_EVENTS_HOME) !== -1;
  }

  function eventStartMs(ev) {
    var iso = ev && (ev.next_start_at || ev.start_at);
    var t = iso ? Date.parse(iso) : NaN;
    return Number.isFinite(t) ? t : Number.POSITIVE_INFINITY;
  }

  function utc8Parts(ms) {
    var d = new Date(ms + 8 * 60 * 60 * 1000);
    return {
      y: d.getUTCFullYear(),
      m: d.getUTCMonth() + 1,
      day: d.getUTCDate(),
      hh: d.getUTCHours(),
      mm: d.getUTCMinutes()
    };
  }

  function pad2(n) {
    return n < 10 ? "0" + n : String(n);
  }

  function dayKeyFromMs(ms) {
    var p = utc8Parts(ms);
    return p.y + "-" + pad2(p.m) + "-" + pad2(p.day);
  }

  function todayUtc8Key() {
    return dayKeyFromMs(Date.now());
  }

  function addDaysToKey(key, n) {
    var parts = String(key).split("-").map(Number);
    var ms = Date.UTC(parts[0], parts[1] - 1, parts[2], 0, 0, 0) - 8 * 60 * 60 * 1000;
    ms += n * 24 * 60 * 60 * 1000;
    return dayKeyFromMs(ms);
  }

  function dayKeysFromToday(count) {
    var keys = [];
    var base = todayUtc8Key();
    for (var i = 0; i < count; i++) keys.push(addDaysToKey(base, i));
    return keys;
  }

  function formatUtc8DateTime(iso) {
    var ms = Date.parse(iso || "");
    if (!Number.isFinite(ms)) return "";
    var p = utc8Parts(ms);
    return p.y + "-" + pad2(p.m) + "-" + pad2(p.day) + " " + pad2(p.hh) + ":" + pad2(p.mm) + " UTC+8";
  }

  function eventPlaceLabel(ev) {
    if (isHomeEvent(ev)) return "oao.dcl.eth";
    if (ev.world && ev.server) return String(ev.server);
    if (ev.scene_name) return String(ev.scene_name);
    if (Array.isArray(ev.coordinates) && ev.coordinates.length >= 2) {
      return ev.coordinates[0] + ", " + ev.coordinates[1];
    }
    if (ev.x != null && ev.y != null) return ev.x + ", " + ev.y;
    return "Decentraland";
  }

  function eventHref(ev) {
    return (ev && ev.url) || "https://decentraland.org/events/";
  }

  function eventId(ev) {
    return ev && ev.id != null ? String(ev.id) : "";
  }

  /* Day membership follows start moments in UTC+8.
     Live events also belong to "today" (they are happening now), but a future-dated
     event (e.g. Dec 8 flag ceremony) must NOT appear under Today. */
  function eventDayKeys(ev) {
    var keys = {};
    var today = todayUtc8Key();
    if (ev && ev.live) keys[today] = true;
    var moments = [];
    if (ev && ev.next_start_at) moments.push(ev.next_start_at);
    if (ev && Array.isArray(ev.recurrent_dates)) {
      ev.recurrent_dates.forEach(function (d) { moments.push(d); });
    } else if (ev && ev.start_at && !ev.next_start_at) {
      moments.push(ev.start_at);
    }
    moments.forEach(function (iso) {
      var ms = Date.parse(iso || "");
      if (Number.isFinite(ms)) keys[dayKeyFromMs(ms)] = true;
    });
    return Object.keys(keys);
  }

  function eventOnDay(ev, dayKey) {
    return eventDayKeys(ev).indexOf(dayKey) !== -1;
  }

  /* For the selected day, prefer that day's recurrent occurrence so the card
     time matches the date tab (not a stale next_start_at from another day). */
  function occurrenceIsoForDay(ev, dayKey) {
    if (!ev) return "";
    var moments = [];
    if (Array.isArray(ev.recurrent_dates)) {
      ev.recurrent_dates.forEach(function (d) { moments.push(d); });
    }
    if (ev.next_start_at) moments.push(ev.next_start_at);
    if (ev.start_at) moments.push(ev.start_at);
    for (var i = 0; i < moments.length; i++) {
      var ms = Date.parse(moments[i] || "");
      if (Number.isFinite(ms) && dayKeyFromMs(ms) === dayKey) return moments[i];
    }
    // Live-on-today with no start moment that day: fall back to next_start/start.
    if (ev.live && dayKey === todayUtc8Key()) {
      return ev.next_start_at || ev.start_at || "";
    }
    return ev.next_start_at || ev.start_at || "";
  }

  function eventsForDay(all, dayKey) {
    return (all || []).filter(function (ev) { return eventOnDay(ev, dayKey); }).slice().sort(function (a, b) {
      var ha = isHomeEvent(a) ? 1 : 0;
      var hb = isHomeEvent(b) ? 1 : 0;
      if (hb !== ha) return hb - ha;
      var la = a && a.live ? 1 : 0;
      var lb = b && b.live ? 1 : 0;
      if (lb !== la) return lb - la;
      return eventStartMs(a) - eventStartMs(b);
    });
  }

  function countsByDay(all, dayKeys) {
    var map = {};
    dayKeys.forEach(function (k) { map[k] = 0; });
    (all || []).forEach(function (ev) {
      eventDayKeys(ev).forEach(function (k) {
        if (map[k] != null) map[k] += 1;
      });
    });
    return map;
  }

  function pickDefaultDay(all, dayKeys) {
    var today = dayKeys[0];
    if (eventsForDay(all, today).length) return today;
    for (var i = 0; i < dayKeys.length; i++) {
      if (eventsForDay(all, dayKeys[i]).length) return dayKeys[i];
    }
    return today;
  }

  function setWhatsOnStatus(text, isError) {
    var el = document.getElementById("whats-on-status");
    if (!el) return;
    el.hidden = !text;
    el.textContent = text || "";
    el.classList.toggle("is-error", !!isError);
    if (text) {
      el.removeAttribute("data-i18n");
      el.removeAttribute("data-zh");
      el.removeAttribute("data-en");
    }
  }

  function formatDateTabLabel(dayKey, indexFromToday) {
    if (indexFromToday === 0) return t("今日", "Today");
    if (indexFromToday === 1) return t("明日", "Tomorrow");
    var parts = dayKey.split("-").map(Number);
    var weekdaysZh = ["日", "一", "二", "三", "四", "五", "六"];
    var ms = Date.UTC(parts[0], parts[1] - 1, parts[2], 12, 0, 0) - 8 * 60 * 60 * 1000;
    var wd = new Date(ms + 8 * 60 * 60 * 1000).getUTCDay();
    if (state.lang === "en") {
      var en = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
      return en[wd] + " " + pad2(parts[1]) + "/" + pad2(parts[2]);
    }
    return "周" + weekdaysZh[wd] + " " + parts[1] + "/" + parts[2];
  }

  function renderEventCard(ev, dayKey) {
    var href = escapeHtml(eventHref(ev));
    var name = escapeHtml(ev.name || t("活动", "Event"));
    var whenIso = occurrenceIsoForDay(ev, dayKey);
    var when = escapeHtml(formatUtc8DateTime(whenIso));
    var place = escapeHtml(eventPlaceLabel(ev));
    var by = String(ev.user_name || "").trim();
    var img = ev.image ? escapeHtml(ev.image) : "";
    var badges = "";
    if (ev.live) {
      badges += '<span class="event-badge event-badge--live">' + escapeHtml(t("进行中", "LIVE")) + "</span>";
    }
    if (isHomeEvent(ev)) {
      badges += '<span class="event-badge event-badge--home">oao.dcl.eth</span>';
    }
    var media = img
      ? '<img src="' + img + '" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">'
      : '<div class="event-card__media-fallback" aria-hidden="true"></div>';
    var byLine = by
      ? '<p class="event-card__by">' + escapeHtml(t("主办 · ", "By ") + by) + "</p>"
      : "";
    var attendees = Number(ev.total_attendees) || 0;
    var crowd = attendees > 0
      ? '<p class="event-card__crowd">' + escapeHtml(t("参加 · ", "Attending · ") + String(attendees)) + "</p>"
      : "";
    return (
      '<a class="event-card event-card--grid" href="' + href + '" target="_blank" rel="noopener noreferrer">' +
        '<div class="event-card__media">' + media +
          (badges ? '<div class="event-card__badges">' + badges + "</div>" : "") +
        "</div>" +
        '<div class="event-card__body">' +
          '<h3 class="event-card__name">' + name + "</h3>" +
          '<p class="event-card__meta">' + when + (when && place ? " · " : "") + place + "</p>" +
          byLine +
          crowd +
          '<span class="event-card__cta">' + escapeHtml(t("进入活动", "Enter event")) + " ↗</span>" +
        "</div>" +
      "</a>"
    );
  }


  function renderDateBar(dayKeys, counts) {
    var track = document.getElementById("whats-on-dates-track");
    var prev = document.getElementById("whats-on-dates-prev");
    var next = document.getElementById("whats-on-dates-next");
    if (!track) return;

    var maxOffset = Math.max(0, dayKeys.length - WHATS_ON_WINDOW);
    if (whatsOnDateOffset < 0) whatsOnDateOffset = 0;
    if (whatsOnDateOffset > maxOffset) whatsOnDateOffset = maxOffset;

    var end = Math.min(dayKeys.length, whatsOnDateOffset + WHATS_ON_WINDOW);
    var html = "";
    for (var i = whatsOnDateOffset; i < end; i++) {
      var key = dayKeys[i];
      var active = key === whatsOnSelectedDay ? " is-active" : "";
      var has = (counts[key] || 0) > 0 ? " has-events" : "";
      var label = escapeHtml(formatDateTabLabel(key, i));
      var count = counts[key] || 0;
      var countHtml = count
        ? '<span class="whats-on__date-count">·' + count + "</span>"
        : "";
      html +=
        '<button type="button" class="whats-on__date-tab' + active + has + '" role="tab" aria-selected="' +
        (key === whatsOnSelectedDay ? "true" : "false") +
        '" data-day="' + escapeHtml(key) + '">' + label + countHtml + "</button>";
    }
    track.innerHTML = html;
    track.querySelectorAll(".whats-on__date-tab").forEach(function (btn) {
      btn.addEventListener("click", function () {
        whatsOnSelectedDay = btn.getAttribute("data-day") || whatsOnSelectedDay;
        renderWhatsOn(whatsOnCache);
      });
    });

    if (prev) {
      prev.disabled = whatsOnDateOffset <= 0;
      prev.onclick = function () {
        whatsOnDateOffset = Math.max(0, whatsOnDateOffset - WHATS_ON_WINDOW);
        renderWhatsOn(whatsOnCache);
      };
    }
    if (next) {
      next.disabled = whatsOnDateOffset >= maxOffset;
      next.onclick = function () {
        whatsOnDateOffset = Math.min(maxOffset, whatsOnDateOffset + WHATS_ON_WINDOW);
        renderWhatsOn(whatsOnCache);
      };
    }
  }

  function renderWhatsOn(events) {
    var body = document.getElementById("whats-on-body");
    var gridEl = document.getElementById("whats-on-grid");
    if (!body || !gridEl) return;

    var all = (events || []).slice();
    var dayKeys = dayKeysFromToday(WHATS_ON_DAY_COUNT);
    var counts = countsByDay(all, dayKeys);

    if (!all.length) {
      body.hidden = true;
      gridEl.innerHTML = "";
      setWhatsOnStatus(
        t(
          "官方目录暂无进行中或即将开始的活动。可稍后再试，或打开官方活动页。",
          "No live or upcoming events in the official catalog right now. Try again later, or open the official events page."
        ),
        false
      );
      return;
    }

    if (!whatsOnSelectedDay || dayKeys.indexOf(whatsOnSelectedDay) === -1) {
      whatsOnSelectedDay = pickDefaultDay(all, dayKeys);
    }
    var selIdx = dayKeys.indexOf(whatsOnSelectedDay);
    if (selIdx >= 0) {
      if (selIdx < whatsOnDateOffset || selIdx >= whatsOnDateOffset + WHATS_ON_WINDOW) {
        whatsOnDateOffset = Math.floor(selIdx / WHATS_ON_WINDOW) * WHATS_ON_WINDOW;
      }
    }

    setWhatsOnStatus("", false);
    body.hidden = false;
    renderDateBar(dayKeys, counts);

    var dayList = eventsForDay(all, whatsOnSelectedDay);

    if (!dayList.length) {
      gridEl.innerHTML =
        '<p class="whats-on__day-empty">' +
        escapeHtml(t("这一天暂无活动，可切换其他日期。", "No events this day — try another date.")) +
        "</p>";
      return;
    }

    gridEl.innerHTML = dayList.map(function (ev) { return renderEventCard(ev, whatsOnSelectedDay); }).join("");
    // Reset scroll to top when switching days (official-style window)
    var sc = document.getElementById("whats-on-scroll");
    if (sc) sc.scrollTop = 0;
  }

  function loadWhatsOn(force) {
    var panel = document.getElementById("whats-on-panel");
    if (!panel) return Promise.resolve();
    if (whatsOnLoading && !force) return Promise.resolve();
    whatsOnLoading = true;
    if (!whatsOnCache.length) {
      setWhatsOnStatus(t("正在加载活动…", "Loading events…"), false);
    }
    return fetch(DCL_EVENTS_API, { cache: "no-store", credentials: "omit" })
      .then(function (res) {
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.json();
      })
      .then(function (json) {
        var data = json && Array.isArray(json.data) ? json.data : [];
        whatsOnCache = data;
        whatsOnSelectedDay = "";
        whatsOnDateOffset = 0;
        renderWhatsOn(whatsOnCache);
      })
      .catch(function (err) {
        console.warn("[OAO] DCL events load failed", err);
        if (whatsOnCache.length) {
          renderWhatsOn(whatsOnCache);
          setWhatsOnStatus(
            t("刷新失败，仍显示上次成功加载的活动。", "Refresh failed; showing the last successful load."),
            true
          );
        } else {
          var body = document.getElementById("whats-on-body");
          if (body) body.hidden = true;
          setWhatsOnStatus(
            t(
              "活动加载失败。请检查网络后重试，或打开官方活动页。",
              "Could not load events. Check your network and retry, or open the official events page."
            ),
            true
          );
        }
      })
      .finally(function () {
        whatsOnLoading = false;
      });
  }

  var whatsOnRefresh = document.getElementById("whats-on-refresh");
  if (whatsOnRefresh) {
    whatsOnRefresh.addEventListener("click", function () {
      loadWhatsOn(true);
    });
  }

  /* ENS lookup module (preview 20261230d): lazy-loaded on first scanner interaction.
     The form runs the public on-chain lookup and the deep scan in parallel. */
  var ensLookupPromise = null;
  function loadEnsLookup() {
    if (window.OAOEnsLookup) return Promise.resolve(window.OAOEnsLookup);
    if (ensLookupPromise) return ensLookupPromise;
    ensLookupPromise = new Promise(function (resolve, reject) {
      var s = document.createElement("script");
      s.src = "./js/ens-lookup.js?v=20261230d&rev=2";
      s.defer = true;
      s.onload = function () { resolve(window.OAOEnsLookup); };
      s.onerror = function () { ensLookupPromise = null; reject(new Error("lookup module failed")); };
      document.head.appendChild(s);
    });
    return ensLookupPromise;
  }
  function requestLookup(value) {
    window.OAO.pendingLookup = { value: value };
    loadEnsLookup().then(function (mod) {
      if (mod && window.OAO.pendingLookup) {
        var p = window.OAO.pendingLookup;
        window.OAO.pendingLookup = null;
        mod.lookup(p.value, p.opts || {});
      }
    }).catch(function () {
      var err = document.getElementById("ens-lookup-error");
      if (err) {
        err.hidden = false;
        err.innerHTML = '<p class="scanner-error__msg">' + escapeHtml(t("查询模块加载失败，请刷新页面重试。", "Could not load the lookup module. Please refresh and try again.")) + "</p>";
      }
    });
  }
  var form = document.getElementById("scanner-form");
  if (form) {
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var input = document.getElementById("scanner-input");
      var value = input ? input.value : "";
      if (window.OAOEnsLookup) window.OAOEnsLookup.lookup(value);
      else requestLookup(value);
    });
    var scannerSection = document.getElementById("scanner");
    var warm = function () { loadEnsLookup().catch(function () {}); };
    if (scannerSection) {
      scannerSection.addEventListener("focusin", warm, { once: true });
      scannerSection.addEventListener("pointerenter", warm, { once: true });
      scannerSection.addEventListener("touchstart", warm, { once: true, passive: true });
    }
    var deepHost = document.getElementById("ens-panel-scan");
    if (deepHost) deepHost.addEventListener("click", function (e) {
      var b = e.target && e.target.closest && e.target.closest("#ens-deep-scan");
      if (!b || window.OAOEnsLookup) return;
      var input = document.getElementById("scanner-input");
      var v = (input && input.value.trim()) || "";
      if (v) requestLookup(v);
    });
  }

  // Ensure scanner is not prefilled with a personal ENS/address.
  var scanInput = document.getElementById("scanner-input");
  if (scanInput && scanInput.value) {
    var v = scanInput.value.trim().toLowerCase();
    if (v === "oao.eth" || v.indexOf("0x") === 0) scanInput.value = "";
  }

  restoreLoginIfPossible().finally(function () {
    fetchLoginStats();
    refreshWalletLabels();
  });

  loadWhatsOn(false);

  try { discoverEip6963Providers(); } catch (e) {}

  window.OAO = {
    LOGIN_API_BASE: LOGIN_API_BASE,
    MCP_ENDPOINT: MCP_ENDPOINT,
    WALLETCONNECT_PROJECT_ID: WALLETCONNECT_PROJECT_ID,
    WALLET_CATALOG: WALLET_CATALOG,
    runDeepScan: runScan,
    markScanNoAddress: markScanNoAddress,
    getDeepScanState: function () { return { subject: scanState.subject, status: scanState.status }; },
    pendingLookup: null,
  };
})();

/* hero gate press feedback */
document.querySelectorAll(".gate").forEach((el) => {
  el.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "touch" || e.pointerType === "pen") el.classList.add("is-hover");
  });
  const off = (e) => {
    if (!e || e.pointerType === "touch" || e.pointerType === "pen") {
      window.setTimeout(() => el.classList.remove("is-hover"), 280);
    }
  };
  el.addEventListener("pointerup", off);
  el.addEventListener("pointercancel", off);
  el.addEventListener("pointerleave", off);
});

/* seasonal accent windows (UTC+8 wall clock) — labels include year */
(function () {
  var mark = document.getElementById("season-mark");
  function pad(n) { return n < 10 ? "0" + n : String(n); }
  function ymd(d) {
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  }
  function inRange(day, start, end) {
    return day >= start && day <= end;
  }
  function seasonYear(now, season) {
    var y = now.getFullYear();
    var m = now.getMonth() + 1;
    if (season === "christmas") {
      // Jan 1-6 belongs to the New Year side of the same Christmas season starting previous Dec
      return m === 1 ? y - 1 : y;
    }
    if (season === "spring") {
      return y;
    }
    return y;
  }
  function resolveSeason(now) {
    var forced = document.documentElement.getAttribute("data-force-season");
    if (forced === "none" || forced === "") return "";
    if (forced === "christmas" || forced === "spring") return forced;
    try {
      var q = new URLSearchParams(location.search).get("season");
      if (q === "none") return "";
      if (q === "christmas" || q === "spring") return q;
    } catch (e) {}
    var day = ymd(now);
    var y = now.getFullYear();
    if (inRange(day, y + "-12-01", y + "-12-31") || inRange(day, y + "-01-01", y + "-01-06")) {
      return "christmas";
    }
    var springWindows = [
      ["2026-02-10", "2026-02-24"],
      ["2027-01-28", "2027-02-12"],
      ["2028-01-18", "2028-02-02"]
    ];
    for (var i = 0; i < springWindows.length; i++) {
      if (inRange(day, springWindows[i][0], springWindows[i][1])) return "spring";
    }
    return "";
  }
  function applySeason(now) {
    now = now || new Date();
    var season = resolveSeason(now);
    var html = document.documentElement;
    if (season) html.setAttribute("data-season", season);
    else html.removeAttribute("data-season");
    if (!mark) return;
    var year = seasonYear(now, season);
    // forced preview years: christmas 2026, spring 2027 when forced out of window
    var forced = html.getAttribute("data-force-season");
    if (forced === "christmas") year = 2026;
    if (forced === "spring") year = 2027;
    var zh = "";
    var en = "";
    if (season === "christmas") {
      zh = "Christmas 2026–2027";
      en = "Christmas 2026–2027";
    } else if (season === "spring") {
      zh = "2027 新春佳节";
      en = "2027 新春佳节";
    }
    if (season) {
      mark.hidden = false;
      mark.setAttribute("data-i18n", "");
      mark.setAttribute("data-zh", zh);
      mark.setAttribute("data-en", en);
      mark.textContent = html.getAttribute("data-lang") === "en" ? en : zh;
    } else {
      mark.hidden = true;
      mark.textContent = "";
    }
  }
  applySeason();
  window.OAOApplySeason = applySeason;
})();

/* real christmas snow particles */
(function () {
  var canvas = document.querySelector(".season-snow-canvas");
  if (!canvas || !canvas.getContext) return;
  var ctx = canvas.getContext("2d");
  var flakes = [];
  var wind = 0;
  var windTarget = 0;
  var raf = 0;
  var running = false;
  var dpr = Math.min(window.devicePixelRatio || 1, 2);

  function reduced() {
    return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }
  function seasonName() {
    return document.documentElement.getAttribute("data-season") || "";
  }
  function isChristmas() {
    return seasonName() === "christmas";
  }
  function isSpring() {
    return seasonName() === "spring";
  }
  function isFestive() {
    return isChristmas() || isSpring();
  }
  function resize() {
    var parent = canvas.parentElement;
    if (!parent) return;
    var w = parent.clientWidth;
    var h = parent.clientHeight;
    canvas.width = Math.max(1, Math.floor(w * dpr));
    canvas.height = Math.max(1, Math.floor(h * dpr));
    canvas.style.width = w + "px";
    canvas.style.height = h + "px";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function makeFlake(spawnTop) {
    var w = canvas.width / dpr;
    var h = canvas.height / dpr;
    if (isSpring()) {
      var petal = 7 + Math.random() * 8;
      return {
        petal: true,
        blossom: Math.random() > 0.38,
        gold: Math.random() > 0.78,
        x: Math.random() * w,
        y: spawnTop ? -20 - Math.random() * h * 0.3 : Math.random() * h,
        r: petal,
        vy: 0.22 + Math.random() * 0.38,
        vx: (Math.random() - 0.5) * 0.22,
        amp: 1.4 + Math.random() * 2.4,
        freq: 0.008 + Math.random() * 0.012,
        phase: Math.random() * Math.PI * 2,
        rot: Math.random() * Math.PI * 2,
        vr: (Math.random() - 0.5) * 0.018,
        flip: Math.random() * Math.PI * 2,
        flipSpeed: 0.018 + Math.random() * 0.03,
        alpha: 0.62 + Math.random() * 0.3
      };
    }
    var size = 1.2 + Math.random() * 3.8;
    return {
      x: Math.random() * w,
      y: spawnTop ? -10 - Math.random() * h * 0.3 : Math.random() * h,
      r: size,
      vy: 0.45 + Math.random() * 1.35 + size * 0.12,
      vx: (Math.random() - 0.5) * 0.6,
      amp: 0.6 + Math.random() * 2.2,
      freq: 0.004 + Math.random() * 0.012,
      phase: Math.random() * Math.PI * 2,
      rot: Math.random() * Math.PI * 2,
      vr: (Math.random() - 0.5) * 0.04,
      alpha: 0.45 + Math.random() * 0.5,
      spikes: Math.random() > 0.45
    };
  }
  function seed() {
    var w = canvas.width / dpr;
    var count = isSpring()
      ? Math.round(Math.min(42, Math.max(18, w / 32)))
      : Math.round(Math.min(140, Math.max(55, w / 9)));
    flakes = [];
    for (var i = 0; i < count; i++) flakes.push(makeFlake(false));
  }
  function drawPetal(f) {
    var flutter = 0.38 + Math.abs(Math.cos(f.flip || 0)) * 0.62;
    ctx.save();
    ctx.translate(f.x, f.y);
    ctx.rotate(f.rot);
    ctx.scale(flutter, 1);
    ctx.globalAlpha = f.alpha;
    var fill = f.gold ? "#d4a017" : "#d32f2f";
    if (f.blossom) {
      for (var i = 0; i < 5; i++) {
        ctx.save();
        ctx.rotate((Math.PI * 2 * i) / 5);
        ctx.fillStyle = fill;
        ctx.beginPath();
        ctx.ellipse(0, -f.r * 0.48, f.r * 0.34, f.r * 0.52, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      ctx.fillStyle = f.gold ? "#9c1c12" : "#f6d27a";
      ctx.beginPath();
      ctx.arc(0, 0, f.r * 0.2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.moveTo(0, -f.r * 0.15);
      ctx.bezierCurveTo(f.r * 0.7, -f.r * 0.95, f.r * 0.95, -f.r * 0.1, f.r * 0.15, f.r * 0.85);
      ctx.bezierCurveTo(-f.r * 0.15, f.r * 0.45, -f.r * 0.85, f.r * 0.15, -f.r * 0.55, -f.r * 0.45);
      ctx.bezierCurveTo(-f.r * 0.35, -f.r * 0.85, -f.r * 0.05, -f.r * 0.55, 0, -f.r * 0.15);
      ctx.fill();
    }
    ctx.restore();
  }
  function drawFlake(f) {
    if (f.petal) {
      drawPetal(f);
      return;
    }
    ctx.save();
    ctx.translate(f.x, f.y);
    ctx.rotate(f.rot);
    ctx.globalAlpha = f.alpha;
    ctx.fillStyle = "#fff";
    ctx.strokeStyle = "rgba(255,255,255,0.85)";
    if (f.spikes && f.r > 2.2) {
      ctx.beginPath();
      var arms = 6;
      for (var a = 0; a < arms; a++) {
        var ang = (a * Math.PI) / 3;
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(ang) * f.r * 1.6, Math.sin(ang) * f.r * 1.6);
      }
      ctx.lineWidth = Math.max(0.7, f.r * 0.28);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, f.r * 0.35, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.arc(0, 0, f.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
  function tick() {
    if (!running) return;
    var w = canvas.width / dpr;
    var h = canvas.height / dpr;
    if (Math.random() < 0.01) windTarget = (Math.random() - 0.5) * 1.8;
    wind += (windTarget - wind) * 0.01;
    ctx.clearRect(0, 0, w, h);
    for (var i = 0; i < flakes.length; i++) {
      var f = flakes[i];
      f.phase += f.freq;
      if (f.petal) {
        f.flip = (f.flip || 0) + (f.flipSpeed || 0.02);
        f.x += f.vx + Math.sin(f.phase) * f.amp * 0.55 + wind * 0.45;
        f.y += f.vy * (0.75 + Math.abs(Math.sin(f.phase * 0.6)) * 0.45);
        f.rot += f.vr + Math.sin(f.phase) * 0.012;
      } else {
        f.x += f.vx + Math.sin(f.phase) * f.amp * 0.35 + wind * (0.35 + f.r * 0.08);
        f.y += f.vy * (0.85 + Math.abs(Math.sin(f.phase * 0.7)) * 0.35);
        f.rot += f.vr;
      }
      if (f.y > h + 12) {
        flakes[i] = makeFlake(true);
        flakes[i].y = -12 - Math.random() * 40;
      } else if (f.x < -20) {
        f.x = w + 10;
      } else if (f.x > w + 20) {
        f.x = -10;
      }
      drawFlake(flakes[i]);
    }
    raf = requestAnimationFrame(tick);
  }
  var mode = "";
  function start() {
    if (running || reduced() || !isFestive()) return;
    resize();
    seed();
    running = true;
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(tick);
  }
  function stop() {
    running = false;
    cancelAnimationFrame(raf);
    if (ctx) {
      var w = canvas.width / dpr;
      var h = canvas.height / dpr;
      ctx.clearRect(0, 0, w, h);
    }
  }
  function sync() {
    var next = isFestive() && !reduced() ? seasonName() : "";
    if (!next) {
      mode = "";
      stop();
      return;
    }
    if (running && mode === next) return;
    stop();
    mode = next;
    start();
  }
  window.addEventListener("resize", function () {
    if (!running) return;
    resize();
    seed();
  });
  var obs = new MutationObserver(sync);
  obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-season"] });
  sync();
  var prev = window.OAOApplySeason;
  if (typeof prev === "function") {
    window.OAOApplySeason = function (now) {
      prev(now);
      sync();
    };
  }
})();

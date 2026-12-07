(function () {
  "use strict";

  /* —— Config (change LOGIN_API_BASE after Worker deploy) —— */
  var LOGIN_API_BASE = "https://oao-logins.wh529007.workers.dev";
  var MCP_ENDPOINT = "https://oao-executor.wh529007.workers.dev/mcp";
  var MCP_PROTOCOL = "2025-06-18";
  var LANG_KEY = "oao-lang";
  var THEME_KEY = "oao-theme";
  var SESSION_KEY = "oao-auth-session";
  var CONNECT_KEY = "oao-connect-session";
  /* WalletConnect / Reown project ID intentionally empty — do not invent secrets.
     When set (dashboard.reown.com), a WalletConnect option can be enabled without hard-coding secrets in git. */
  var WALLETCONNECT_PROJECT_ID = "";

  var html = document.documentElement;
  var topbar = document.querySelector(".topbar");
  var langButtons = document.querySelectorAll("[data-set-lang]");
  var themeButtons = document.querySelectorAll("[data-set-theme]");

  var state = {
    lang: "zh",
    theme: "system",
    address: null,
    ensName: null,
    connected: false,   // eth_requestAccounts succeeded (ENS App "connected")
    loggedIn: false,    // personal_sign succeeded (ENS App "Authenticate / Sign in")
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

    document.querySelectorAll("[data-i18n-aria]").forEach(function (el) {
      var value = el.getAttribute("data-aria-" + next);
      if (value != null) el.setAttribute("aria-label", value);
    });

    langButtons.forEach(function (btn) {
      btn.setAttribute("aria-pressed", btn.getAttribute("data-set-lang") === next ? "true" : "false");
    });

    try { localStorage.setItem(LANG_KEY, next); } catch (e) {}
    refreshWalletLabels();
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

  /* —— Wallet: ENS App–aligned Connect → Authenticate (EIP-6963) —— */
  /*
   * ENS App (app.ens.domains) public flow:
   *  1) Connect → pick wallet → approve eth_requestAccounts
   *  2) Authenticate to continue → Sign in (message signature)
   *  3) Optional Smart Sessions (ENS-specific; we do not implement)
   * We mirror steps 1–2. Login count only after step 2.
   * WalletConnect requires WALLETCONNECT_PROJECT_ID; empty ⇒ option hidden.
   */

  function clearAuthSession() {
    try { sessionStorage.removeItem(SESSION_KEY); } catch (e) {}
  }
  function clearConnectSession() {
    try { sessionStorage.removeItem(CONNECT_KEY); } catch (e) {}
  }

  function saveAuthSession() {
    if (!state.loggedIn || !state.address) {
      clearAuthSession();
      return;
    }
    try {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify({
        address: state.address,
        ensName: state.ensName || null,
        loggedIn: true,
        at: Date.now(),
      }));
    } catch (e) {}
  }

  function saveConnectSession() {
    if (!state.connected || !state.address) {
      clearConnectSession();
      return;
    }
    try {
      sessionStorage.setItem(CONNECT_KEY, JSON.stringify({
        address: state.address,
        ensName: state.ensName || null,
        connected: true,
        rdns: (state.providerInfo && state.providerInfo.rdns) || null,
        at: Date.now(),
      }));
    } catch (e) {}
  }

  function resetWalletState(opts) {
    opts = opts || {};
    state.address = null;
    state.ensName = null;
    state.connected = false;
    state.loggedIn = false;
    if (!opts.keepProvider) {
      state.provider = null;
      state.providerInfo = null;
    }
    clearAuthSession();
    clearConnectSession();
    if (!opts.keepError) setWalletError("");
    refreshWalletLabels();
  }

  function discoverEip6963Providers() {
    state.eip6963 = [];
    var seen = {};
    function addDetail(detail) {
      if (!detail || !detail.provider || !detail.info) return;
      var key = detail.info.uuid || detail.info.rdns || detail.info.name;
      if (!key || seen[key]) return;
      seen[key] = true;
      state.eip6963.push({
        info: detail.info,
        provider: detail.provider,
        source: "eip6963",
      });
    }
    function onAnnounce(event) {
      if (event && event.detail) addDetail(event.detail);
    }
    window.addEventListener("eip6963:announceProvider", onAnnounce);
    try {
      window.dispatchEvent(new Event("eip6963:requestProvider"));
    } catch (e) {}
    setTimeout(function () {
      window.removeEventListener("eip6963:announceProvider", onAnnounce);
    }, 300);
    return state.eip6963;
  }

  function fallbackInjectedEntries() {
    var list = [];
    if (!window.ethereum) return list;
    var eth = window.ethereum;
    var providers = Array.isArray(eth.providers) && eth.providers.length ? eth.providers.slice() : [eth];
    providers.forEach(function (p, idx) {
      if (!p) return;
      var name = "Browser wallet";
      var rdns = "injected." + idx;
      if (p.isMetaMask && !p.isRabby) { name = "MetaMask"; rdns = "io.metamask"; }
      else if (p.isRabby) { name = "Rabby"; rdns = "io.rabby"; }
      else if (p.isCoinbaseWallet) { name = "Coinbase Wallet"; rdns = "com.coinbase.wallet"; }
      else if (p.isOkxWallet || p.isOKExWallet) { name = "OKX Wallet"; rdns = "com.okex.wallet"; }
      else if (p.isBraveWallet) { name = "Brave Wallet"; rdns = "com.brave.wallet"; }
      else if (p.isTrust) { name = "Trust Wallet"; rdns = "com.trustwallet.app"; }
      list.push({
        info: { name: name, rdns: rdns, uuid: "fallback-" + rdns, icon: "" },
        provider: p,
        source: "injected",
      });
    });
    return list;
  }

  function listWalletChoices() {
    discoverEip6963Providers();
    var choices = state.eip6963.slice();
    if (!choices.length) choices = fallbackInjectedEntries();
    return choices;
  }

  function walletConnectAvailable() {
    return typeof WALLETCONNECT_PROJECT_ID === "string" && WALLETCONNECT_PROJECT_ID.trim().length > 0;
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

  function refreshWalletLabels() {
    var status = document.getElementById("wallet-status");
    var btn = document.getElementById("wallet-btn");
    var btnCard = document.getElementById("wallet-btn-card");
    var btnSign = document.getElementById("wallet-sign-btn");
    var disconnect = document.getElementById("wallet-disconnect");
    var stage = document.getElementById("wallet-stage");
    if (!status) return;

    var label = state.ensName || (state.address ? truncateAddr(state.address) : "");

    if (state.loggedIn && state.address) {
      status.textContent = t("已验证 · ", "Verified · ") + label;
      status.classList.add("is-connected", "is-verified");
      status.removeAttribute("data-i18n");
      if (btn) {
        btn.textContent = label;
        btn.removeAttribute("data-i18n");
      }
      if (btnCard) {
        btnCard.textContent = t("已验证登录", "Verified");
        btnCard.disabled = true;
        btnCard.removeAttribute("data-i18n");
      }
      if (btnSign) btnSign.hidden = true;
      if (disconnect) disconnect.hidden = false;
      if (stage) {
        stage.hidden = false;
        stage.textContent = t("状态：钱包已连接，签名验证已完成。", "Status: wallet connected and signature verified.");
      }
    } else if (state.connected && state.address) {
      status.textContent = t("已连接 · ", "Connected · ") + label;
      status.classList.add("is-connected");
      status.classList.remove("is-verified");
      status.removeAttribute("data-i18n");
      if (btn) {
        btn.textContent = label;
        btn.removeAttribute("data-i18n");
      }
      if (btnCard) {
        btnCard.textContent = t("更换钱包", "Switch wallet");
        btnCard.disabled = false;
        btnCard.removeAttribute("data-i18n");
      }
      if (btnSign) {
        btnSign.hidden = false;
        btnSign.disabled = false;
        btnSign.textContent = t("签名登录", "Sign in");
      }
      if (disconnect) disconnect.hidden = false;
      if (stage) {
        stage.hidden = false;
        stage.textContent = t("状态：钱包已连接。请签名以完成验证登录（用于登录计数）。", "Status: wallet connected. Sign in to verify (required for the login count).");
      }
    } else {
      status.textContent = t("未连接", "Not connected");
      status.classList.remove("is-connected", "is-verified");
      status.setAttribute("data-i18n", "");
      status.setAttribute("data-zh", "未连接");
      status.setAttribute("data-en", "Not connected");
      if (btn) {
        btn.textContent = t("连接钱包", "Connect");
        btn.setAttribute("data-i18n", "");
        btn.setAttribute("data-zh", "连接钱包");
        btn.setAttribute("data-en", "Connect");
      }
      if (btnCard) {
        btnCard.textContent = t("连接钱包", "Connect wallet");
        btnCard.disabled = false;
        btnCard.setAttribute("data-i18n", "");
        btnCard.setAttribute("data-zh", "连接钱包");
        btnCard.setAttribute("data-en", "Connect wallet");
      }
      if (btnSign) btnSign.hidden = true;
      if (disconnect) disconnect.hidden = true;
      if (stage) {
        stage.hidden = false;
        stage.textContent = t("状态：未连接。浏览、进入空间与扫描无需连接。", "Status: not connected. Browse, enter the space, and scan without connecting.");
      }
    }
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

  function getWalletModal() {
    return document.getElementById("wallet-modal");
  }

  function closeWalletModal() {
    var modal = getWalletModal();
    if (!modal) return;
    if (typeof modal.close === "function" && modal.open) {
      modal.close();
    } else {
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
    var choices = listWalletChoices();
    list.innerHTML = "";

    if (!choices.length) {
      if (empty) empty.hidden = false;
      list.hidden = true;
    } else {
      if (empty) empty.hidden = true;
      list.hidden = false;
      choices.forEach(function (choice, index) {
        var li = document.createElement("li");
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "wallet-choice";
        btn.setAttribute("data-wallet-index", String(index));
        var icon = choice.info && choice.info.icon
          ? '<img class="wallet-choice__icon" src="' + escapeHtml(choice.info.icon) + '" alt="" width="28" height="28" loading="lazy">'
          : '<span class="wallet-choice__icon wallet-choice__icon--fallback" aria-hidden="true">' + escapeHtml((choice.info.name || "?").charAt(0)) + "</span>";
        btn.innerHTML =
          icon +
          '<span class="wallet-choice__meta">' +
            '<span class="wallet-choice__name">' + escapeHtml(choice.info.name || "Wallet") + "</span>" +
            '<span class="wallet-choice__rdns">' + escapeHtml(choice.info.rdns || choice.source || "") + "</span>" +
          "</span>" +
          '<span class="wallet-choice__go" aria-hidden="true">→</span>';
        btn.addEventListener("click", function () {
          connectWithProvider(choice);
        });
        li.appendChild(btn);
        list.appendChild(li);
      });
    }

    if (wcNote) {
      if (walletConnectAvailable()) {
        wcNote.hidden = false;
        wcNote.textContent = t(
          "WalletConnect 已配置。扫码 / 手机钱包可在后续版本启用。",
          "WalletConnect project ID is set. QR / mobile wallets can be enabled in a later build."
        );
      } else {
        wcNote.hidden = false;
        wcNote.textContent = t(
          "WalletConnect / 手机钱包链接需要 Reown project ID，当前未配置，故不提供扫码入口。",
          "WalletConnect / mobile wallet linking needs a Reown project ID. None is configured, so QR is omitted."
        );
      }
    }

    modal._oaoChoices = choices;

    if (typeof modal.showModal === "function") {
      if (!modal.open) modal.showModal();
    } else {
      modal.hidden = false;
      modal.setAttribute("aria-hidden", "false");
      document.body.classList.add("modal-open");
    }
  }

  function beginConnectFlow() {
    openWalletModal();
  }

  async function connectWithProvider(choice) {
    if (!choice || !choice.provider) return;
    closeWalletModal();
    setWalletError("");
    var btnCard = document.getElementById("wallet-btn-card");
    var btn = document.getElementById("wallet-btn");
    if (btnCard) btnCard.disabled = true;
    if (btn) btn.disabled = true;

    state.provider = choice.provider;
    state.providerInfo = choice.info || null;
    // Do not mark connected until accounts are returned.
    state.connected = false;
    state.loggedIn = false;
    state.address = null;
    state.ensName = null;
    refreshWalletLabels();

    try {
      var address = await requestAccounts(choice.provider);
      var ensName = await resolveEnsName(address);
      state.address = address;
      state.ensName = ensName;
      state.connected = true;
      state.loggedIn = false;
      saveConnectSession();
      clearAuthSession();
      refreshWalletLabels();

      var input = document.getElementById("scanner-input");
      if (input && !input.value) input.value = state.ensName || state.address;

      // ENS App–like: after connect, promptly ask to authenticate (sign in).
      // If the user cancels signing, remain connected (not verified).
      await authenticateLogin({ fromConnect: true });
    } catch (err) {
      var code = err && (err.code || err.message);
      var rejected = code === 4001 || String(code).indexOf("rejected") !== -1 || String(code).indexOf("denied") !== -1 || String(code).indexOf("User rejected") !== -1;
      if (rejected) {
        setWalletError(t("你取消了钱包连接。", "You cancelled the wallet connection."));
      } else if (String(code) === "no_accounts") {
        setWalletError(t("钱包未返回账户。", "Wallet returned no accounts."));
      } else {
        setWalletError(t("连接失败：", "Connection failed: ") + (err && err.message ? err.message : String(err)));
      }
      resetWalletState({ keepError: true });
    } finally {
      if (btnCard) btnCard.disabled = false;
      if (btn) btn.disabled = false;
      refreshWalletLabels();
    }
  }

  async function authenticateLogin(opts) {
    opts = opts || {};
    if (!state.provider || !state.address || !state.connected) {
      setWalletError(t("请先连接钱包。", "Connect a wallet first."));
      return;
    }
    setWalletError("");
    var btnSign = document.getElementById("wallet-sign-btn");
    var btnCard = document.getElementById("wallet-btn-card");
    if (btnSign) btnSign.disabled = true;
    if (btnCard) btnCard.disabled = true;

    try {
      var message = buildLoginMessage(state.address);
      var signature = await personalSign(state.provider, state.address, message);
      state.loggedIn = true;
      saveAuthSession();
      saveConnectSession();
      refreshWalletLabels();

      try {
        var result = await postLogin(state.address, message, signature);
        if (result && typeof result.uniqueLogins === "number") {
          showLoginCount(result.uniqueLogins);
        }
      } catch (apiErr) {
        setWalletError(t(
          "已完成签名验证，但登录计数服务暂不可用（" + (apiErr.message || "offline") + "）。",
          "Signature verified, but the login-count API is unavailable (" + (apiErr.message || "offline") + ")."
        ));
      }
    } catch (err) {
      var code = err && (err.code || err.message);
      var rejected = code === 4001 || String(code).indexOf("rejected") !== -1 || String(code).indexOf("denied") !== -1 || String(code).indexOf("User rejected") !== -1;
      if (rejected) {
        setWalletError(t(
          opts.fromConnect
            ? "已连接钱包。你取消了签名，因此尚未完成验证登录。"
            : "你取消了签名。钱包仍保持连接。",
          opts.fromConnect
            ? "Wallet connected. You cancelled the signature, so verification is not complete."
            : "You cancelled the signature. The wallet stays connected."
        ));
      } else {
        setWalletError(t("签名失败：", "Sign-in failed: ") + (err && err.message ? err.message : String(err)));
      }
      state.loggedIn = false;
      clearAuthSession();
      refreshWalletLabels();
    } finally {
      if (btnSign) btnSign.disabled = false;
      if (btnCard) btnCard.disabled = false;
    }
  }

  function disconnectWallet() {
    resetWalletState();
  }

  async function restoreFromWalletIfAuthorized() {
    // ENS-like reconnect: if this origin already has an authorized account,
    // show Connected (not Verified) without a popup. Never invent a connected state.
    var choices = listWalletChoices();
    if (!choices.length) {
      // Fall back to session-only UI restore for authenticated visit (no fake connect).
      try {
        var rawAuth = sessionStorage.getItem(SESSION_KEY);
        if (rawAuth) {
          // Without a live provider we cannot honestly show connected; clear stale auth.
          clearAuthSession();
        }
      } catch (e) {}
      return;
    }

    // Prefer provider matching last connect session rdns, else first available.
    var preferredRdns = null;
    try {
      var rawConn = sessionStorage.getItem(CONNECT_KEY);
      if (rawConn) {
        var conn = JSON.parse(rawConn);
        if (conn && conn.rdns) preferredRdns = conn.rdns;
      }
    } catch (e) {}

    var choice = null;
    if (preferredRdns) {
      for (var i = 0; i < choices.length; i++) {
        if (choices[i].info && choices[i].info.rdns === preferredRdns) {
          choice = choices[i];
          break;
        }
      }
    }
    if (!choice) choice = choices[0];

    state.provider = choice.provider;
    state.providerInfo = choice.info || null;
    var address = await readAccounts(choice.provider);
    if (!address) {
      // No prior authorization for this origin — stay disconnected.
      resetWalletState({ keepProvider: true });
      state.provider = null;
      state.providerInfo = null;
      return;
    }

    state.address = address;
    state.ensName = await resolveEnsName(address);
    state.connected = true;
    state.loggedIn = false;
    saveConnectSession();

    // Restore verified UI only if this tab already completed signature for the same address.
    try {
      var raw = sessionStorage.getItem(SESSION_KEY);
      if (raw) {
        var data = JSON.parse(raw);
        if (data && data.loggedIn === true && typeof data.address === "string" &&
            data.address.toLowerCase() === address.toLowerCase()) {
          state.loggedIn = true;
          if (data.ensName) state.ensName = data.ensName;
        } else {
          clearAuthSession();
        }
      }
    } catch (e) {
      clearAuthSession();
    }
    refreshWalletLabels();
  }

  /* —— MCP Scanner —— */
  async function mcpCall(method, params) {
    var id = state.mcpId++;
    var controller = new AbortController();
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
    }
  }

  async function callTool(name, input) {
    var result = await mcpCall("tools/call", {
      name: name,
      arguments: { input: input },
    });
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

  var scanTimer = null;
  var scanStartedAt = 0;

  function setSubmitLabel(busy) {
    var label = document.getElementById("scanner-submit-label");
    var submit = document.getElementById("scanner-submit");
    if (submit) submit.disabled = !!busy;
    if (!label) return;
    if (busy) {
      label.removeAttribute("data-i18n");
      label.textContent = t("扫描中", "Scanning");
    } else {
      label.setAttribute("data-i18n", "");
      label.setAttribute("data-zh", "扫描");
      label.setAttribute("data-en", "Scan");
      label.textContent = t("扫描", "Scan");
    }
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

  function showScanError(msg, retryInput) {
    var error = document.getElementById("scanner-error");
    if (!error) return;
    error.hidden = false;
    error.innerHTML =
      '<p class="scanner-error__msg">' + escapeHtml(msg) + "</p>" +
      '<button type="button" class="btn btn--ghost scanner-error__retry" id="scanner-retry">' +
        escapeHtml(t("重试", "Retry")) +
      "</button>";
    var retry = document.getElementById("scanner-retry");
    if (retry) {
      retry.addEventListener("click", function () {
        runScan(retryInput || state.lastScanInput || "");
      });
    }
  }

  async function runScan(rawInput) {
    var error = document.getElementById("scanner-error");
    var report = document.getElementById("scanner-report");
    var input = (rawInput || "").trim();
    if (!input) {
      hideScanStatus();
      setSubmitLabel(false);
      if (error) {
        error.hidden = false;
        error.innerHTML = '<p class="scanner-error__msg">' + escapeHtml(t("请输入 ENS 名称或 0x 地址。", "Enter an ENS name or 0x address.")) + "</p>";
      }
      return;
    }
    if (error) { error.hidden = true; error.innerHTML = ""; }
    if (report) { report.hidden = true; report.innerHTML = ""; }
    state.lastScanInput = input;
    showScanStatus(input);
    setSubmitLabel(true);

    try {
      var data = await callTool("analyze_ens", input);
      hideScanStatus();
      renderReport(data);
    } catch (err) {
      hideScanStatus();
      var msg;
      if (err && err.name === "AbortError") {
        msg = t("扫描超时（超过 90 秒）。请稍后重试。", "Scan timed out (over 90s). Please try again.");
      } else {
        msg = t("扫描失败：", "Scan failed: ") + (err && err.message ? err.message : String(err));
      }
      showScanError(msg, input);
    } finally {
      setSubmitLabel(false);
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
  var walletSignBtn = document.getElementById("wallet-sign-btn");
  var walletDisconnect = document.getElementById("wallet-disconnect");
  if (walletBtn) walletBtn.addEventListener("click", beginConnectFlow);
  if (walletBtnCard) walletBtnCard.addEventListener("click", beginConnectFlow);
  if (walletSignBtn) walletSignBtn.addEventListener("click", function () { authenticateLogin({}); });
  if (walletDisconnect) walletDisconnect.addEventListener("click", disconnectWallet);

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

  var form = document.getElementById("scanner-form");
  if (form) {
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var input = document.getElementById("scanner-input");
      runScan(input ? input.value : "");
    });
  }

  // ENS-like: restore Connected only if eth_accounts already authorized this origin.
  // Verified (loggedIn) only from a prior successful signature in this tab for the same address.
  // Never use selectedAddress alone; never invent a connected state.
  restoreFromWalletIfAuthorized().finally(function () {
    fetchLoginStats();
    refreshWalletLabels();
  });

  try { discoverEip6963Providers(); } catch (e) {}

  window.OAO = {
    LOGIN_API_BASE: LOGIN_API_BASE,
    MCP_ENDPOINT: MCP_ENDPOINT,
    WALLETCONNECT_PROJECT_ID: WALLETCONNECT_PROJECT_ID,
  };
})();

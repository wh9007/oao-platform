(function () {
  "use strict";

  /* —— Config (change LOGIN_API_BASE after Worker deploy) —— */
  var LOGIN_API_BASE = "https://oao-logins.wh529007.workers.dev";
  var MCP_ENDPOINT = "https://oao-executor.wh529007.workers.dev/mcp";
  var MCP_PROTOCOL = "2025-06-18";
  var LANG_KEY = "oao-lang";
  var THEME_KEY = "oao-theme";

  var html = document.documentElement;
  var topbar = document.querySelector(".topbar");
  var langButtons = document.querySelectorAll("[data-set-lang]");
  var themeButtons = document.querySelectorAll("[data-set-theme]");

  var state = {
    lang: "zh",
    theme: "system",
    address: null,
    ensName: null,
    loggedIn: false,
    provider: null,
    mcpId: 1,
    lastScanInput: null,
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

  function applyTheme(mode) {
    var next = mode === "light" || mode === "dark" ? mode : "system";
    state.theme = next;
    if (next === "system") {
      html.removeAttribute("data-theme");
      html.style.colorScheme = "";
    } else {
      html.setAttribute("data-theme", next);
      html.style.colorScheme = next;
    }
    themeButtons.forEach(function (btn) {
      btn.setAttribute("aria-pressed", btn.getAttribute("data-set-theme") === next ? "true" : "false");
    });
    try { localStorage.setItem(THEME_KEY, next); } catch (e) {}
  }

  /* —— Wallet / EIP-1193 —— */
  function getInjectedProvider() {
    if (typeof window === "undefined") return null;
    if (window.ethereum) return window.ethereum;
    return null;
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
    var disconnect = document.getElementById("wallet-disconnect");
    if (!status) return;

    if (state.address) {
      var label = state.ensName || truncateAddr(state.address);
      status.textContent = state.loggedIn
        ? t("已登录 · ", "Logged in · ") + label
        : t("已连接 · ", "Connected · ") + label;
      status.classList.add("is-connected");
      status.removeAttribute("data-i18n");
      if (btn) {
        btn.textContent = label;
        btn.removeAttribute("data-i18n");
      }
      if (btnCard) {
        btnCard.textContent = state.loggedIn
          ? t("已登录", "Logged in")
          : t("签名登录", "Sign to log in");
        btnCard.removeAttribute("data-i18n");
      }
      if (disconnect) disconnect.hidden = false;
    } else {
      status.textContent = t("未连接", "Not connected");
      status.classList.remove("is-connected");
      status.setAttribute("data-i18n", "");
      status.setAttribute("data-zh", "未连接");
      status.setAttribute("data-en", "Not connected");
      if (btn) {
        btn.textContent = t("连接钱包", "Connect wallet");
        btn.setAttribute("data-i18n", "");
        btn.setAttribute("data-zh", "连接钱包");
        btn.setAttribute("data-en", "Connect wallet");
      }
      if (btnCard) {
        btnCard.textContent = t("连接并登录", "Connect & log in");
        btnCard.setAttribute("data-i18n", "");
        btnCard.setAttribute("data-zh", "连接并登录");
        btnCard.setAttribute("data-en", "Connect & log in");
      }
      if (disconnect) disconnect.hidden = true;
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

  async function connectAndLogin() {
    setWalletError("");
    var provider = getInjectedProvider();
    if (!provider) {
      setWalletError(t(
        "未检测到注入式钱包。请安装浏览器扩展，或在手机钱包内置浏览器中打开本页。",
        "No injected wallet found. Install a browser extension, or open this page in a mobile wallet browser."
      ));
      return;
    }
    state.provider = provider;
    var btnCard = document.getElementById("wallet-btn-card");
    var btn = document.getElementById("wallet-btn");
    if (btnCard) btnCard.disabled = true;
    if (btn) btn.disabled = true;

    try {
      var address = await requestAccounts(provider);
      // Normalize via simple lowercase for display; checksum not required for UX
      state.address = address;
      state.ensName = await resolveEnsName(address);
      state.loggedIn = false;
      refreshWalletLabels();

      // Prefill scanner
      var input = document.getElementById("scanner-input");
      if (input && !input.value) input.value = state.ensName || address;

      var message = buildLoginMessage(address);
      var signature = await personalSign(provider, address, message);
      state.loggedIn = true;
      refreshWalletLabels();

      try {
        var result = await postLogin(address, message, signature);
        if (result && typeof result.uniqueLogins === "number") {
          showLoginCount(result.uniqueLogins);
        }
      } catch (apiErr) {
        // Signature succeeded locally; API may not be deployed yet
        setWalletError(t(
          "已完成签名，但登录计数服务暂不可用（" + (apiErr.message || "offline") + "）。",
          "Signed successfully, but the login-count API is unavailable (" + (apiErr.message || "offline") + ")."
        ));
      }
    } catch (err) {
      var code = err && (err.code || err.message);
      if (code === 4001 || String(code).indexOf("rejected") !== -1 || String(code).indexOf("denied") !== -1) {
        setWalletError(t("你取消了钱包请求。", "You rejected the wallet request."));
      } else if (String(code) === "no_accounts") {
        setWalletError(t("钱包未返回账户。", "Wallet returned no accounts."));
      } else {
        setWalletError(t("钱包操作失败：", "Wallet action failed: ") + (err && err.message ? err.message : String(err)));
      }
      if (!state.loggedIn && !state.address) refreshWalletLabels();
    } finally {
      if (btnCard) btnCard.disabled = false;
      if (btn) btn.disabled = false;
    }
  }

  function disconnectWallet() {
    state.address = null;
    state.ensName = null;
    state.loggedIn = false;
    setWalletError("");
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
    if (!result || !result.content || !result.content.length) {
      throw new Error("empty_result");
    }
    var text = result.content[0].text;
    if (typeof text !== "string") throw new Error("bad_content");
    try {
      return JSON.parse(text);
    } catch (e) {
      throw new Error("parse_failed");
    }
  }

  function formatEth(v) {
    if (v == null || v === "") return "—";
    var n = Number(v);
    if (!Number.isFinite(n)) return String(v);
    if (n === 0) return "0 ETH";
    if (n < 0.0001) return n.toExponential(2) + " ETH";
    return n.toFixed(n < 1 ? 5 : 4) + " ETH";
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

    var nftValue = nft.nftCount == null
      ? t("暂不可用", "Unavailable")
      : String(nft.nftCount);
    var nftNote = nft.status && nft.nftCount == null
      ? '<p class="empty-note">' + escapeHtml(t("NFT 持仓数据源暂不可用（上游限制）。", "NFT holdings source unavailable (upstream limit).")) + "</p>"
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
          '<div class="metric"><span class="metric__label">ETH</span><span class="metric__value">' + escapeHtml(formatEth(wallet.ethBalance)) + "</span></div>" +
          '<div class="metric"><span class="metric__label">' + escapeHtml(t("钱包年龄", "Wallet age")) + '</span><span class="metric__value">' + escapeHtml(wallet.walletAgeYears != null ? wallet.walletAgeYears + "y" : "—") + "</span></div>" +
          '<div class="metric"><span class="metric__label">' + escapeHtml(t("活跃分", "Activity")) + '</span><span class="metric__value">' + escapeHtml(String(assessment.activityScore != null ? assessment.activityScore : "—")) + "</span></div>" +
          '<div class="metric"><span class="metric__label">' + escapeHtml(t("风险分", "Risk")) + '</span><span class="metric__value">' + escapeHtml(String(assessment.riskScore != null ? assessment.riskScore : "—")) + "</span></div>" +
        "</div>" +
        '<div class="metric-grid">' +
          '<div class="metric"><span class="metric__label">' + escapeHtml(t("首笔交易", "First tx")) + '</span><span class="metric__value">' + escapeHtml(formatDate(wallet.firstTransaction)) + "</span></div>" +
          '<div class="metric"><span class="metric__label">' + escapeHtml(t("最近交易", "Latest tx")) + '</span><span class="metric__value">' + escapeHtml(formatDate(wallet.latestTransaction)) + "</span></div>" +
          '<div class="metric"><span class="metric__label">NFT</span><span class="metric__value">' + escapeHtml(nftValue) + "</span></div>" +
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

  async function runScan(rawInput) {
    var status = document.getElementById("scanner-status");
    var error = document.getElementById("scanner-error");
    var report = document.getElementById("scanner-report");
    var submit = document.getElementById("scanner-submit");
    var input = (rawInput || "").trim();
    if (!input) {
      if (error) {
        error.hidden = false;
        error.textContent = t("请输入 ENS 名称或 0x 地址。", "Enter an ENS name or 0x address.");
      }
      return;
    }
    if (error) { error.hidden = true; error.textContent = ""; }
    if (report) { report.hidden = true; report.innerHTML = ""; }
    if (status) {
      status.hidden = false;
      status.textContent = t("正在扫描，可能需要数十秒…", "Scanning — this may take tens of seconds…");
    }
    if (submit) submit.disabled = true;
    state.lastScanInput = input;

    try {
      var data = await callTool("analyze_ens", input);
      if (status) status.hidden = true;
      renderReport(data);
    } catch (err) {
      if (status) status.hidden = true;
      if (error) {
        error.hidden = false;
        var msg = err && err.name === "AbortError"
          ? t("扫描超时，请稍后重试。", "Scan timed out. Please try again.")
          : t("扫描失败：", "Scan failed: ") + (err && err.message ? err.message : String(err));
        error.textContent = msg;
      }
    } finally {
      if (submit) submit.disabled = false;
    }
  }

  /* —— Init —— */
  applyTheme(getPreferredTheme());
  applyLang(getPreferredLang());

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
  var walletDisconnect = document.getElementById("wallet-disconnect");
  if (walletBtn) walletBtn.addEventListener("click", connectAndLogin);
  if (walletBtnCard) walletBtnCard.addEventListener("click", connectAndLogin);
  if (walletDisconnect) walletDisconnect.addEventListener("click", disconnectWallet);

  var form = document.getElementById("scanner-form");
  if (form) {
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var input = document.getElementById("scanner-input");
      runScan(input ? input.value : "");
    });
  }

  fetchLoginStats();
  refreshWalletLabels();

  // Expose for debugging / parent checks (no secrets)
  window.OAO = {
    LOGIN_API_BASE: LOGIN_API_BASE,
    MCP_ENDPOINT: MCP_ENDPOINT,
  };
})();

/* Compact Keccak-256 (Ethereum) — public-domain style implementation, verified against viem. */
(function (root) {
  "use strict";
  var RC = [
    [0, 1], [0, 32898], [0x80000000, 32906], [0x80000000, 2147516416], [0, 32907],
    [0, 2147483649], [0x80000000, 2147516545], [0x80000000, 32777], [0, 138], [0, 136],
    [0, 2147516425], [0, 2147483658], [0, 2147516555], [0x80000000, 139], [0x80000000, 32905],
    [0x80000000, 32771], [0x80000000, 32770], [0x80000000, 128], [0, 32778], [0x80000000, 2147483658],
    [0x80000000, 2147516545], [0x80000000, 32896], [0, 2147483649], [0x80000000, 2147516424]
  ];
  var R = [0, 1, 62, 28, 27, 36, 44, 6, 55, 20, 3, 10, 43, 25, 39, 41, 45, 15, 21, 8, 18, 2, 61, 56, 14];
  function keccakF(s) {
    var a = new Int32Array(50);
    for (var i = 0; i < 50; i++) a[i] = s[i];
    var C = new Int32Array(10), Dl = new Int32Array(5), Dh = new Int32Array(5);
    var Bl = new Int32Array(25), Bh = new Int32Array(25);
    for (var round = 0; round < 24; round++) {
      for (var x = 0; x < 5; x++) {
        var lo = 0, hi = 0;
        for (var y = 0; y < 5; y++) { lo ^= a[2 * (x + 5 * y)]; hi ^= a[2 * (x + 5 * y) + 1]; }
        C[2 * x] = lo; C[2 * x + 1] = hi;
      }
      for (x = 0; x < 5; x++) {
        var x1 = (x + 1) % 5, x4 = (x + 4) % 5;
        var l1 = C[2 * x1], h1 = C[2 * x1 + 1];
        // rotl1 of (h1,l1)
        var rl = (l1 << 1) | (h1 >>> 31), rh = (h1 << 1) | (l1 >>> 31);
        Dl[x] = C[2 * x4] ^ rl; Dh[x] = C[2 * x4 + 1] ^ rh;
      }
      for (x = 0; x < 5; x++) for (y = 0; y < 5; y++) {
        var idx = 2 * (x + 5 * y);
        a[idx] ^= Dl[x]; a[idx + 1] ^= Dh[x];
      }
      // rho + pi
      for (x = 0; x < 5; x++) for (y = 0; y < 5; y++) {
        var p = x + 5 * y;
        var np = y + 5 * ((2 * x + 3 * y) % 5);
        var n = R[p];
        var l = a[2 * p], h = a[2 * p + 1];
        var ol, oh;
        if (n === 0) { ol = l; oh = h; }
        else if (n < 32) { ol = (l << n) | (h >>> (32 - n)); oh = (h << n) | (l >>> (32 - n)); }
        else if (n === 32) { ol = h; oh = l; }
        else { var m = n - 32; ol = (h << m) | (l >>> (32 - m)); oh = (l << m) | (h >>> (32 - m)); }
        Bl[np] = ol; Bh[np] = oh;
      }
      // chi
      for (x = 0; x < 5; x++) for (y = 0; y < 5; y++) {
        var q = x + 5 * y;
        var q1 = ((x + 1) % 5) + 5 * y, q2 = ((x + 2) % 5) + 5 * y;
        a[2 * q] = Bl[q] ^ (~Bl[q1] & Bl[q2]);
        a[2 * q + 1] = Bh[q] ^ (~Bh[q1] & Bh[q2]);
      }
      a[0] ^= RC[round][1]; a[1] ^= RC[round][0];
    }
    for (i = 0; i < 50; i++) s[i] = a[i];
  }
  function keccak256(bytes) {
    var s = new Int32Array(50);
    var rate = 136;
    var off = 0;
    var len = bytes.length;
    var block = new Uint8Array(rate);
    while (len - off >= rate) {
      for (var i = 0; i < rate; i++) block[i] = bytes[off + i];
      absorb(s, block, rate);
      off += rate;
    }
    block.fill(0);
    var rem = len - off;
    for (i = 0; i < rem; i++) block[i] = bytes[off + i];
    block[rem] ^= 0x01;
    block[rate - 1] ^= 0x80;
    absorb(s, block, rate);
    var out = new Uint8Array(32);
    for (i = 0; i < 32; i++) {
      var lane = i >> 2;
      var word = (i & 4) ? s[2 * (lane >> 1) + 1] : s[2 * (lane >> 1)];
      // lanes stored as [lo, hi] pairs: lane index k -> s[2k]=lo, s[2k+1]=hi
      var k = i >> 3; var within = i & 7;
      var w = within < 4 ? s[2 * k] : s[2 * k + 1];
      out[i] = (w >>> (8 * (within & 3))) & 0xff;
    }
    return out;
  }
  function absorb(s, block, rate) {
    for (var i = 0; i < rate; i += 4) {
      var w = block[i] | (block[i + 1] << 8) | (block[i + 2] << 16) | (block[i + 3] << 24);
      var lane = i >> 3;
      if ((i & 4) === 0) s[2 * lane] ^= w; else s[2 * lane + 1] ^= w;
    }
    keccakF(s);
  }
  root.oaoKeccak256 = keccak256;
})(typeof window !== "undefined" ? window : globalThis);

/* —— OAO ENS Lookup (preview 20261230d) ——
   Public on-chain ENS lookup for the unified 「ENS 查询与身份扫描」 module.
   Reads Ethereum mainnet through public RPC endpoints (Universal Resolver, ENSv2 registry/registrar,
   ENSv1 registry/registrar). Related names / subnames / history come from the Goldsky ENS index and
   load only when the 「相关域名」 tab is opened. The deep scan stays in main.js (analyze_ens). */
(function () {
  "use strict";

  var VERSION = "20261230d";
  var RPCS = [
    "https://ethereum-rpc.publicnode.com",
    "https://eth.drpc.org",
    "https://cloudflare-eth.com",
    "https://1rpc.io/eth"
  ];
  var UNIVERSAL_RESOLVER = "0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe";
  var V2_ETH_REGISTRY = "0xf60aba43e1f7f3dab1186ff03b561401c9df85e2";
  var V2_REGISTRAR = "0xd6d8369e55c94ae8afa714e6cf7ab5be54d5cc81";
  var V1_REGISTRY = "0x00000000000C2E074eC69A0dFb2997BA6C7d2e1e";
  var V1_REGISTRAR = "0x57f1887a8BF19b14fC0dF6Fd9B2acc9Af147eA85";
  var NAME_WRAPPER = "0xD4416b13d2b3a9aBae7AcD5D6C2BbDBE25686401";
  var USDC = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
  var GOLDSKY = "https://ens-api.goldsky.com";
  var AVATAR_BASE = "https://metadata.ens.domains/mainnet/avatar/";
  var ENS_APP = "https://app.ens.domains/";
  var SCAN_8004 = "https://8004scan.io/agents/ethereum/24174";
  var ZERO = "0x0000000000000000000000000000000000000000";
  var GRACE_V2 = 28 * 86400;
  var GRACE_V1 = 90 * 86400;
  var YEAR = 31536000;
  var PAGE = 12;
  var TZ_OFFSET = 8 * 3600; // UTC+8

  var TEXT_KEYS = [
    ["description", "简介", "Bio"],
    ["url", "官网", "Website"],
    ["email", "邮箱", "Email"],
    ["com.twitter", "X / Twitter", "X / Twitter"],
    ["com.github", "GitHub", "GitHub"],
    ["com.discord", "Discord", "Discord"],
    ["org.telegram", "Telegram", "Telegram"],
    ["com.reddit", "Reddit", "Reddit"],
    ["com.linkedin", "LinkedIn", "LinkedIn"],
    ["com.instagram", "Instagram", "Instagram"],
    ["com.youtube", "YouTube", "YouTube"],
    ["location", "位置", "Location"],
    ["notice", "公告", "Notice"],
    ["keywords", "关键词", "Keywords"],
    ["name", "显示名称", "Display name"],
    ["avatar", "头像记录", "Avatar record"],
    ["header", "头图记录", "Header record"]
  ];
  var COINS = [
    [60, "ETH", "eth"],
    [0, "BTC", "btc"],
    [501, "SOL", "sol"],
    [2, "LTC", "ltc"],
    [3, "DOGE", "doge"],
    [144, "XRP", "xrp"],
    [0x80000089, "MATIC", "polygon"],
    [0x8000000a, "OP", "optimism"],
    [0x8000a4b1, "ARB", "arbitrum"],
    [0x80002105, "BASE", "base"],
    [61, "ETC", "etc"],
    [195, "TRX", "tron"]
  ];

  /* ———————————————————————— utils ———————————————————————— */
  function lang() { return document.documentElement.getAttribute("data-lang") === "en" ? "en" : "zh"; }
  function t(zh, en) { return lang() === "en" ? en : zh; }
  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function shortAddr(a) {
    if (!a) return "";
    var s = String(a);
    return s.length < 12 ? s : s.slice(0, 6) + "…" + s.slice(-4);
  }
  function isZero(a) { return !a || String(a).toLowerCase() === ZERO; }
  function utf8(s) { return new TextEncoder().encode(s); }
  function hex(bytes) {
    var out = "";
    for (var i = 0; i < bytes.length; i++) out += (bytes[i] < 16 ? "0" : "") + bytes[i].toString(16);
    return out;
  }
  function unhex(h) {
    h = String(h || "").replace(/^0x/, "");
    if (h.length % 2) h = "0" + h;
    var out = new Uint8Array(h.length / 2);
    for (var i = 0; i < out.length; i++) out[i] = parseInt(h.substr(i * 2, 2), 16);
    return out;
  }
  function concat(list) {
    var n = 0, i;
    for (i = 0; i < list.length; i++) n += list[i].length;
    var out = new Uint8Array(n), o = 0;
    for (i = 0; i < list.length; i++) { out.set(list[i], o); o += list[i].length; }
    return out;
  }
  function keccak(bytes) { return window.oaoKeccak256(bytes); }
  function selector(sig) { return hex(keccak(utf8(sig))).slice(0, 8); }
  var SEL = {};
  function sel(sig) { if (!SEL[sig]) SEL[sig] = selector(sig); return SEL[sig]; }

  function namehash(name) {
    var node = new Uint8Array(32);
    if (!name) return node;
    var labels = name.split(".");
    for (var i = labels.length - 1; i >= 0; i--) {
      node = keccak(concat([node, keccak(utf8(labels[i]))]));
    }
    return node;
  }
  function labelhash(label) { return keccak(utf8(label)); }
  function dnsEncode(name) {
    var parts = name ? name.split(".") : [];
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      var b = utf8(parts[i]);
      if (b.length > 255) throw new Error("label too long");
      out.push(new Uint8Array([b.length]), b);
    }
    out.push(new Uint8Array([0]));
    return concat(out);
  }

  /* ABI encoding (only the shapes used here) */
  function word(n) {
    var h;
    if (typeof n === "bigint") h = n.toString(16);
    else if (typeof n === "number") h = n.toString(16);
    else h = String(n).replace(/^0x/, "");
    if (h.length > 64) h = h.slice(-64);
    while (h.length < 64) h = "0" + h;
    return h;
  }
  function encBytes(bytes) {
    var h = hex(bytes);
    var pad = (64 - (h.length % 64)) % 64;
    return word(bytes.length) + h + new Array(pad + 1).join("0");
  }
  function encString(s) { return encBytes(utf8(s)); }
  function byteLen(encoded) { return encoded.length / 2; }

  /* calldata builders: args = [{t:'bytes'|'string', v}|{t:'word', v}] */
  function calldata(sig, args) {
    var head = "", tail = "";
    var dynCount = 0, i;
    for (i = 0; i < args.length; i++) if (args[i].t !== "word") dynCount++;
    var headSize = args.length * 32;
    var tails = [];
    for (i = 0; i < args.length; i++) {
      var a = args[i];
      if (a.t === "word") { head += word(a.v); }
      else {
        var enc = a.t === "string" ? encString(a.v) : encBytes(a.v);
        var offset = headSize + tails.reduce(function (s, x) { return s + byteLen(x); }, 0);
        head += word(offset);
        tails.push(enc);
      }
    }
    tail = tails.join("");
    return "0x" + sel(sig) + head + tail;
  }

  /* ABI decoding */
  function sliceWord(data, i) { return data.substr(i * 64, 64); }
  function wordAt(data, byteOffset) { return data.substr(byteOffset * 2, 64); }
  function toBig(w) { return BigInt("0x" + (w || "0")); }
  function toAddr(w) { return "0x" + w.slice(24); }
  function readBytesAt(data, byteOffset) {
    var len = Number(toBig(wordAt(data, byteOffset)));
    return unhex(data.substr((byteOffset + 32) * 2, len * 2));
  }
  function readStringAt(data, byteOffset) {
    try { return new TextDecoder("utf-8", { fatal: false }).decode(readBytesAt(data, byteOffset)); }
    catch (e) { return ""; }
  }
  function strip(h) { return String(h || "").replace(/^0x/, ""); }

  /* ———————————————————————— RPC ———————————————————————— */
  var rpcPreferred = 0;
  function fetchTimeout(url, opts, ms) {
    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, ms || 12000);
    opts = opts || {};
    opts.signal = controller.signal;
    return fetch(url, opts).finally(function () { clearTimeout(timer); });
  }
  function isRevert(err) {
    return err && (err.revert || /revert|execution|invalid opcode/i.test(String(err.message || "")));
  }
  async function rpc(method, params) {
    var lastErr = null;
    for (var k = 0; k < RPCS.length; k++) {
      var idx = (rpcPreferred + k) % RPCS.length;
      try {
        var res = await fetchTimeout(RPCS[idx], {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: method, params: params })
        }, 12000);
        if (!res.ok) throw new Error("HTTP " + res.status);
        var j = await res.json();
        if (j.error) {
          var e = new Error(j.error.message || "RPC error");
          if (j.error.code === 3 || /revert|execution/i.test(e.message) || j.error.data) e.revert = true;
          if (e.revert) throw e;
          throw e;
        }
        rpcPreferred = idx;
        return j.result;
      } catch (err) {
        if (isRevert(err)) throw err;
        lastErr = err;
      }
    }
    var fail = new Error("RPC unavailable");
    fail.network = true;
    fail.cause = lastErr;
    throw fail;
  }
  async function call(to, data) {
    return rpc("eth_call", [{ to: to, data: data }, "latest"]);
  }
  async function tryCall(to, data) {
    try { return await call(to, data); }
    catch (e) { if (isRevert(e)) return null; throw e; }
  }

  /* ———————————————————————— ENS reads ———————————————————————— */
  function resolverCalldata(fn, node, extra) {
    if (fn === "text") return calldata("text(bytes32,string)", [{ t: "word", v: hex(node) }, { t: "string", v: extra }]);
    if (fn === "addrCoin") return calldata("addr(bytes32,uint256)", [{ t: "word", v: hex(node) }, { t: "word", v: extra }]);
    if (fn === "addr") return calldata("addr(bytes32)", [{ t: "word", v: hex(node) }]);
    if (fn === "contenthash") return calldata("contenthash(bytes32)", [{ t: "word", v: hex(node) }]);
    if (fn === "name") return calldata("name(bytes32)", [{ t: "word", v: hex(node) }]);
    throw new Error("unknown fn");
  }
  /* Universal Resolver resolve(bytes,bytes) -> (bytes,address). Returns null when it reverts. */
  async function urResolve(name, inner) {
    var data = calldata("resolve(bytes,bytes)", [{ t: "bytes", v: dnsEncode(name) }, { t: "bytes", v: unhex(inner) }]);
    var out = await tryCall(UNIVERSAL_RESOLVER, data);
    if (!out || out === "0x") return null;
    var d = strip(out);
    var off0 = Number(toBig(sliceWord(d, 0)));
    var resolver = toAddr(sliceWord(d, 1));
    return { ret: readBytesAt(d, off0), resolver: resolver };
  }
  async function urFindResolver(name) {
    var out = await tryCall(UNIVERSAL_RESOLVER, calldata("findResolver(bytes)", [{ t: "bytes", v: dnsEncode(name) }]));
    if (!out || out === "0x") return null;
    var d = strip(out);
    return { resolver: toAddr(sliceWord(d, 0)), node: sliceWord(d, 1), offset: Number(toBig(sliceWord(d, 2))) };
  }
  async function getText(name, key) {
    var r = await urResolve(name, resolverCalldata("text", namehash(name), key));
    if (!r) return { value: "", resolver: null, reverted: true };
    var v = r.ret.length >= 64 ? readStringAt(hex(r.ret), Number(toBig(hex(r.ret).slice(0, 64)))) : "";
    return { value: v, resolver: r.resolver, reverted: false };
  }
  async function getAddr(name) {
    var r = await urResolve(name, resolverCalldata("addr", namehash(name)));
    if (!r) return { value: null, resolver: null, reverted: true };
    var h = hex(r.ret);
    var a = h.length >= 64 ? toAddr(h.slice(0, 64)) : null;
    return { value: isZero(a) ? null : a, resolver: r.resolver, reverted: false };
  }
  async function getCoin(name, coinType) {
    var r = await urResolve(name, resolverCalldata("addrCoin", namehash(name), coinType));
    if (!r || r.ret.length < 64) return null;
    var h = hex(r.ret);
    var off = Number(toBig(h.slice(0, 64)));
    var b = readBytesAt(h, off);
    return b.length ? b : null;
  }
  async function getContenthash(name) {
    var r = await urResolve(name, resolverCalldata("contenthash", namehash(name)));
    if (!r || r.ret.length < 64) return null;
    var h = hex(r.ret);
    var off = Number(toBig(h.slice(0, 64)));
    var b = readBytesAt(h, off);
    return b.length ? b : null;
  }
  async function reverseName(address) {
    var rev = address.toLowerCase().replace(/^0x/, "") + ".addr.reverse";
    var r = await urResolve(rev, resolverCalldata("name", namehash(rev)));
    if (!r || r.ret.length < 64) return null;
    var h = hex(r.ret);
    var off = Number(toBig(h.slice(0, 64)));
    var s = readStringAt(h, off);
    return s ? s : null;
  }
  async function v1Registry(name) {
    var node = hex(namehash(name));
    var o = await tryCall(V1_REGISTRY, calldata("owner(bytes32)", [{ t: "word", v: node }]));
    var rs = await tryCall(V1_REGISTRY, calldata("resolver(bytes32)", [{ t: "word", v: node }]));
    return {
      owner: o ? toAddr(strip(o).slice(0, 64)) : null,
      resolver: rs ? toAddr(strip(rs).slice(0, 64)) : null
    };
  }
  async function v1Expiry(label) {
    var out = await tryCall(V1_REGISTRAR, calldata("nameExpires(uint256)", [{ t: "word", v: hex(labelhash(label)) }]));
    return out ? Number(toBig(strip(out).slice(0, 64))) : 0;
  }
  async function v1Registrant(label) {
    var out = await tryCall(V1_REGISTRAR, calldata("ownerOf(uint256)", [{ t: "word", v: hex(labelhash(label)) }]));
    return out ? toAddr(strip(out).slice(0, 64)) : null;
  }
  async function wrapperOwner(name) {
    var out = await tryCall(NAME_WRAPPER, calldata("ownerOf(uint256)", [{ t: "word", v: hex(namehash(name)) }]));
    return out ? toAddr(strip(out).slice(0, 64)) : null;
  }
  async function v2State(label) {
    var out = await tryCall(V2_ETH_REGISTRY, calldata("getState(uint256)", [{ t: "word", v: hex(labelhash(label)) }]));
    if (!out) return null;
    var d = strip(out);
    if (d.length < 64 * 5) return null;
    return {
      status: Number(toBig(sliceWord(d, 0))),
      expiry: Number(toBig(sliceWord(d, 1))),
      latestOwner: toAddr(sliceWord(d, 2)),
      tokenId: toBig(sliceWord(d, 3)).toString(),
      resource: toBig(sliceWord(d, 4)).toString()
    };
  }
  async function v2Resolver(label) {
    var out = await tryCall(V2_ETH_REGISTRY, calldata("getResolver(string)", [{ t: "string", v: label }]));
    return out ? toAddr(strip(out).slice(0, 64)) : null;
  }
  async function v2Available(label) {
    var out = await tryCall(V2_REGISTRAR, calldata("isAvailable(string)", [{ t: "string", v: label }]));
    return out ? toBig(strip(out).slice(0, 64)) !== 0n : null;
  }
  async function v2GraceRemaining(label) {
    var out = await tryCall(V2_REGISTRAR, calldata("getRemainingGracePeriod(string)", [{ t: "string", v: label }]));
    return out ? Number(toBig(strip(out).slice(0, 64))) : 0;
  }
  async function v2RegisterPrice(label) {
    var out = await tryCall(V2_REGISTRAR, calldata("getRegisterPrice(string,uint64,address)", [
      { t: "string", v: label }, { t: "word", v: YEAR }, { t: "word", v: USDC }
    ]));
    if (!out) return null;
    var d = strip(out);
    return { base: toBig(sliceWord(d, 0)), premium: toBig(sliceWord(d, 1)) };
  }
  async function v2RenewPrice(label) {
    var out = await tryCall(V2_REGISTRAR, calldata("getRenewPrice(string,uint64,address)", [
      { t: "string", v: label }, { t: "word", v: YEAR }, { t: "word", v: USDC }
    ]));
    if (!out) return null;
    return { base: toBig(strip(out).slice(0, 64)), premium: 0n };
  }
  async function ethBalance(address) {
    var out = await rpc("eth_getBalance", [address, "latest"]);
    return BigInt(out);
  }
  async function ethNonce(address) {
    var out = await rpc("eth_getTransactionCount", [address, "latest"]);
    return Number(BigInt(out));
  }
  async function loadAccount(r, address) {
    var pair = await Promise.all([
      ethBalance(address).catch(function () { return null; }),
      ethNonce(address).catch(function () { return null; })
    ]);
    r.balance = pair[0];
    r.nonce = pair[1];
  }

  /* ———————————————————————— formatting ———————————————————————— */
  function pad2(n) { return (n < 10 ? "0" : "") + n; }
  function fmtDate(ts) {
    if (!ts) return "—";
    var d = new Date((ts + TZ_OFFSET) * 1000);
    return d.getUTCFullYear() + "-" + pad2(d.getUTCMonth() + 1) + "-" + pad2(d.getUTCDate());
  }
  function fmtDateTime(ts) {
    if (!ts) return "—";
    var d = new Date((ts + TZ_OFFSET) * 1000);
    return fmtDate(ts) + " " + pad2(d.getUTCHours()) + ":" + pad2(d.getUTCMinutes());
  }
  function fmtUnits(v, decimals, maxFrac) {
    var neg = v < 0n; if (neg) v = -v;
    var s = v.toString();
    while (s.length <= decimals) s = "0" + s;
    var whole = s.slice(0, s.length - decimals);
    var frac = decimals ? s.slice(s.length - decimals) : "";
    if (maxFrac != null) frac = frac.slice(0, maxFrac);
    frac = frac.replace(/0+$/, "");
    return (neg ? "-" : "") + whole + (frac ? "." + frac : "");
  }
  function fmtEth(wei) {
    if (wei === 0n) return "0 ETH";
    if (wei < 100000000000000n) return "<0.0001 ETH";
    return fmtUnits(wei, 18, 4) + " ETH";
  }
  function fmtUsdc(v) { return fmtUnits(v, 6, 2) + " USDC"; }

  /* base58 / base32 / bech32 for multichain address display */
  var B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  function base58(bytes) {
    var zeros = 0;
    while (zeros < bytes.length && bytes[zeros] === 0) zeros++;
    var digits = [0];
    for (var i = zeros; i < bytes.length; i++) {
      var carry = bytes[i];
      for (var j = 0; j < digits.length; j++) {
        carry += digits[j] << 8;
        digits[j] = carry % 58;
        carry = (carry / 58) | 0;
      }
      while (carry) { digits.push(carry % 58); carry = (carry / 58) | 0; }
    }
    var out = "";
    for (i = 0; i < zeros; i++) out += "1";
    for (i = digits.length - 1; i >= 0; i--) out += B58[digits[i]];
    return out;
  }
  var B32 = "abcdefghijklmnopqrstuvwxyz234567";
  function base32(bytes) {
    var bits = 0, value = 0, out = "";
    for (var i = 0; i < bytes.length; i++) {
      value = (value << 8) | bytes[i]; bits += 8;
      while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
    }
    if (bits > 0) out += B32[(value << (5 - bits)) & 31];
    return out;
  }
  function sha256Bytes(bytes) {
    if (!(window.crypto && crypto.subtle)) return Promise.resolve(null);
    return crypto.subtle.digest("SHA-256", bytes).then(function (b) { return new Uint8Array(b); });
  }
  async function btcAddress(b) {
    if (b.length === 25 && (b[0] === 0x00 || b[0] === 0x05)) return base58(b);
    if ((b.length === 22 && (b[0] === 0x00 || b[0] === 0x05)) || (b.length === 34 && b[0] === 0x00)) {
      var hrp = "bc";
      var witver = b[1];
      var prog = b.slice(2);
      return bech32Encode(hrp, witver, prog);
    }
    return "0x" + hex(b);
  }
  function bech32Polymod(values) {
    var GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
    var chk = 1;
    for (var p = 0; p < values.length; p++) {
      var top = chk >> 25;
      chk = ((chk & 0x1ffffff) << 5) ^ values[p];
      for (var i = 0; i < 5; i++) if ((top >> i) & 1) chk ^= GEN[i];
    }
    return chk;
  }
  function hrpExpand(hrp) {
    var out = [], i;
    for (i = 0; i < hrp.length; i++) out.push(hrp.charCodeAt(i) >> 5);
    out.push(0);
    for (i = 0; i < hrp.length; i++) out.push(hrp.charCodeAt(i) & 31);
    return out;
  }
  function convertBits(data, from, to, pad) {
    var acc = 0, bits = 0, out = [];
    var maxv = (1 << to) - 1;
    for (var i = 0; i < data.length; i++) {
      acc = (acc << from) | data[i]; bits += from;
      while (bits >= to) { bits -= to; out.push((acc >> bits) & maxv); }
    }
    if (pad && bits > 0) out.push((acc << (to - bits)) & maxv);
    return out;
  }
  function bech32Encode(hrp, witver, prog) {
    var data = [witver].concat(convertBits(prog, 8, 5, true));
    var spec = witver === 0 ? 1 : 0x2bc830a3;
    var values = hrpExpand(hrp).concat(data).concat([0, 0, 0, 0, 0, 0]);
    var mod = bech32Polymod(values) ^ spec;
    var chk = [];
    for (var i = 0; i < 6; i++) chk.push((mod >> (5 * (5 - i))) & 31);
    var CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
    return hrp + "1" + data.concat(chk).map(function (d) { return CHARSET[d]; }).join("");
  }
  async function formatCoin(coin, bytes) {
    try {
      if (coin[2] === "eth" || coin[2] === "polygon" || coin[2] === "optimism" || coin[2] === "arbitrum" || coin[2] === "base" || coin[2] === "etc") {
        if (bytes.length === 20) return "0x" + hex(bytes);
      }
      if (coin[2] === "btc") return await btcAddress(bytes);
      if (coin[2] === "sol") return base58(bytes);
      if (coin[2] === "ltc" || coin[2] === "doge") {
        if (bytes.length === 25) return base58(bytes);
      }
    } catch (e) {}
    return "0x" + hex(bytes);
  }

  /* contenthash decoding (ENSIP-7) */
  async function decodeContenthash(b) {
    if (!b || !b.length) return null;
    var raw = "0x" + hex(b);
    try {
      if (b[0] === 0xe3 && b[1] === 0x01) {
        var cid = b.slice(2);
        if (cid[0] === 0x12 && cid[1] === 0x20 && cid.length === 34) return { uri: "ipfs://" + base58(cid), raw: raw };
        return { uri: "ipfs://b" + base32(cid), raw: raw };
      }
      if (b[0] === 0xe5 && b[1] === 0x01) {
        var cid2 = b.slice(2);
        if (cid2[0] === 0x12 && cid2[1] === 0x20 && cid2.length === 34) return { uri: "ipns://" + base58(cid2), raw: raw };
        return { uri: "ipns://b" + base32(cid2), raw: raw };
      }
      if (b[0] === 0xe4 && b[1] === 0x01) return { uri: "bzz://" + hex(b.slice(2)), raw: raw };
      if (b[0] === 0x90 && b[1] === 0x2c) return { uri: "onion://" + new TextDecoder().decode(b.slice(2)), raw: raw };
      if (b[0] === 0x90 && b[1] === 0x2d) return { uri: "onion3://" + new TextDecoder().decode(b.slice(2)), raw: raw };
      if (b[0] === 0xb0 && b[1] === 0x03) return { uri: "ipns://" + new TextDecoder().decode(b.slice(2)), raw: raw };
      // arweave: 0xb29910 (arweave ns) — ENSIP-7 draft uses 0xb29910? handle 3-byte prefix
      if (b.length > 3 && b[0] === 0xb2 && b[1] === 0x99 && b[2] === 0x10) return { uri: "ar://" + new TextDecoder().decode(b.slice(3)), raw: raw };
    } catch (e) {}
    return { uri: null, raw: raw };
  }

  /* safe links */
  function safeHttp(u) {
    if (!u) return null;
    var s = String(u).trim();
    if (/^https?:\/\//i.test(s)) {
      try { var url = new URL(s); if (url.protocol === "http:" || url.protocol === "https:") return url.href; } catch (e) {}
      return null;
    }
    if (/^[a-z0-9.-]+\.[a-z]{2,}(\/\S*)?$/i.test(s)) return "https://" + s;
    return null;
  }
  function safeMailto(e) {
    var s = String(e || "").trim();
    return /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(s) ? "mailto:" + s : null;
  }
  function socialLink(key, value) {
    var v = String(value || "").trim();
    if (!v) return null;
    if (/^https?:\/\//i.test(v)) return safeHttp(v);
    var h = v.replace(/^@/, "");
    var ok = /^[A-Za-z0-9_.\-]{1,64}$/.test(h);
    if (!ok) return null;
    switch (key) {
      case "com.twitter": return "https://x.com/" + h;
      case "com.github": return "https://github.com/" + h;
      case "org.telegram": return "https://t.me/" + h;
      case "com.reddit": return "https://www.reddit.com/user/" + h;
      case "com.instagram": return "https://www.instagram.com/" + h;
      case "com.youtube": return "https://www.youtube.com/@" + h;
      case "com.linkedin": return "https://www.linkedin.com/in/" + h;
      case "xyz.farcaster": return "https://farcaster.xyz/" + h;
      default: return null;
    }
  }
  function contentLink(uri) {
    if (!uri) return null;
    if (uri.indexOf("ipfs://") === 0) return "https://ipfs.io/ipfs/" + uri.slice(7);
    if (uri.indexOf("ipns://") === 0) return "https://" + uri.slice(7) + ".ipns.dweb.link/";
    if (uri.indexOf("ar://") === 0) return "https://arweave.net/" + uri.slice(5);
    return null;
  }

  /* ———————————————————————— input parsing ———————————————————————— */
  function normalizeName(s) {
    var n = String(s || "").trim().replace(/\.+$/, "");
    try { n = n.normalize("NFC"); } catch (e) {}
    return n.toLowerCase();
  }
  function parseInput(raw) {
    var s = String(raw || "").trim();
    if (!s) return { error: "empty" };
    if (/^0x/i.test(s)) {
      if (/^0x[0-9a-fA-F]{40}$/.test(s)) return { kind: "address", value: s.toLowerCase() };
      return { error: "badaddress" };
    }
    s = s.replace(/^ens:/i, "");
    var completed = false;
    if (s.indexOf(".") === -1) { s = s + ".eth"; completed = true; }
    var name = normalizeName(s);
    if (!name || /\s/.test(name) || name.split(".").some(function (l) { return !l; }) || /[\/:@?#]/.test(name)) return { error: "badname" };
    return { kind: "name", value: name, completed: completed };
  }

  /* ———————————————————————— lookup ———————————————————————— */
  var state = {
    seq: 0,
    result: null,
    subject: null,
    tab: "profile",
    related: null,
    scan: { subject: null, status: "idle" },
    loading: false
  };

  function labelsOf(name) { return name.split("."); }
  function is2LDEth(name) { var l = labelsOf(name); return l.length === 2 && l[1] === "eth"; }

  async function lookupName(name, onAddress) {
    var labels = labelsOf(name);
    var twoLD = is2LDEth(name);
    var label = labels[0];
    var r = { kind: "name", query: name, name: name, is2LD: twoLD, texts: {}, coins: [], notes: [] };

    var jobs = {};
    jobs.addr = getAddr(name);
    if (onAddress) jobs.addr.then(onAddress, function () {});
    jobs.content = getContenthash(name);
    jobs.v1 = v1Registry(name);
    jobs.find = urFindResolver(name);
    TEXT_KEYS.forEach(function (k) { jobs["t:" + k[0]] = getText(name, k[0]); });
    COINS.forEach(function (c) { if (c[0] !== 60) jobs["c:" + c[0]] = getCoin(name, c[0]); });
    if (twoLD) {
      jobs.v2 = v2State(label);
      jobs.v2res = v2Resolver(label);
      jobs.v2avail = v2Available(label);
      jobs.v2grace = v2GraceRemaining(label);
      jobs.v1exp = v1Expiry(label);
      jobs.v1reg = v1Registrant(label);
    }
    var keys = Object.keys(jobs);
    var settled = await Promise.all(keys.map(function (k) {
      return jobs[k].then(function (v) { return { k: k, v: v }; }, function (e) { return { k: k, e: e }; });
    }));
    var got = {}, netFail = 0;
    settled.forEach(function (s) {
      if (s.e) { if (s.e.network) netFail++; got[s.k] = undefined; }
      else got[s.k] = s.v;
    });
    if (netFail === settled.length) { var err = new Error("network"); err.network = true; throw err; }

    var addrRes = got.addr || { value: null, resolver: null, reverted: true };
    r.address = addrRes.value;
    r.addressConfirmed = !!got.addr;
    r.resolverFromUR = addrRes.resolver && !isZero(addrRes.resolver) ? addrRes.resolver : null;
    TEXT_KEYS.forEach(function (k) {
      var tv = got["t:" + k[0]];
      if (tv && tv.value) r.texts[k[0]] = tv.value;
      if (!r.resolverFromUR && tv && tv.resolver && !isZero(tv.resolver) && !tv.reverted) r.resolverFromUR = tv.resolver;
    });
    if (r.address) r.coins.push({ coin: COINS[0], value: r.address, display: r.address });
    for (var ci = 0; ci < COINS.length; ci++) {
      var c = COINS[ci];
      if (c[0] === 60) continue;
      var cb = got["c:" + c[0]];
      if (cb && cb.length) r.coins.push({ coin: c, value: "0x" + hex(cb), display: await formatCoin(c, cb) });
    }
    r.contenthash = got.content ? await decodeContenthash(got.content) : null;
    var v1 = got.v1 || { owner: null, resolver: null };
    r.v1Owner = v1.owner;
    r.v1Resolver = v1.resolver;
    r.findResolver = got.find || null;

    var now = Math.floor(Date.now() / 1000);
    r.protocol = null;
    r.expiry = null;
    r.graceEnd = null;
    r.owner = null;
    r.manager = null;
    r.resolver = null;

    if (twoLD) {
      var st = got.v2;
      var v2Registered = st && st.status === 2 && st.expiry > 0;
      if (v2Registered) {
        r.protocol = "ENSv2";
        r.expiry = st.expiry;
        r.graceEnd = st.expiry + GRACE_V2;
        r.owner = !isZero(st.latestOwner) ? st.latestOwner : null;
        r.manager = r.owner;
        r.resolver = got.v2res && !isZero(got.v2res) ? got.v2res : r.resolverFromUR;
        var graceRem = got.v2grace || 0;
        if (now <= st.expiry) r.status = "active";
        else if (graceRem > 0 || now <= r.graceEnd) r.status = "grace";
        else r.status = got.v2avail ? "available" : "expired";
      } else {
        var exp1 = got.v1exp || 0;
        var regOwner = v1.owner && !isZero(v1.owner);
        if (exp1 > 0 && (regOwner || now <= exp1 + GRACE_V1)) {
          r.protocol = "ENSv1";
          r.expiry = exp1;
          r.graceEnd = exp1 + GRACE_V1;
          var registrant = got.v1reg;
          if (registrant && registrant.toLowerCase() === NAME_WRAPPER.toLowerCase()) {
            var wo = await wrapperOwner(name).catch(function () { return null; });
            r.owner = wo && !isZero(wo) ? wo : registrant;
          } else r.owner = registrant && !isZero(registrant) ? registrant : v1.owner;
          r.manager = v1.owner;
          r.resolver = v1.resolver && !isZero(v1.resolver) ? v1.resolver : r.resolverFromUR;
          if (now <= exp1) r.status = "active";
          else if (now <= r.graceEnd) r.status = "grace";
          else r.status = "available";
        } else if (regOwner && !got.v2avail) {
          // registered but no registrar expiry (e.g. reserved / special names)
          r.protocol = "ENSv1";
          r.owner = v1.owner;
          r.manager = v1.owner;
          r.resolver = v1.resolver && !isZero(v1.resolver) ? v1.resolver : r.resolverFromUR;
          r.status = "registered";
        } else {
          r.status = "available";
          r.protocol = null;
        }
      }
      if (r.status === "available") {
        r.price = await v2RegisterPrice(label).catch(function () { return null; });
      }
    } else {
      // subname or non-.eth name: registered if the registry knows an owner or a resolver answers
      var ownerKnown = v1.owner && !isZero(v1.owner);
      var hasResolver = (r.findResolver && !isZero(r.findResolver.resolver)) || (v1.resolver && !isZero(v1.resolver));
      var hasRecords = !!r.address || Object.keys(r.texts).length > 0 || !!r.contenthash;
      r.owner = ownerKnown ? v1.owner : null;
      r.manager = r.owner;
      // Only a resolver set on the name itself counts; findResolver may return an inherited parent resolver.
      r.resolver = v1.resolver && !isZero(v1.resolver) ? v1.resolver : (!addrRes.reverted && r.resolverFromUR ? r.resolverFromUR : null);
      r.protocol = "ENSv1";
      if (ownerKnown || hasRecords || (hasResolver && !addrRes.reverted)) r.status = "registered";
      else if (hasResolver) r.status = "registered";
      else { r.status = "unregistered"; r.protocol = null; }
      // parent expiry for .eth subnames is not authoritative for the subname; leave blank
    }

    if (r.address) {
      r.reverse = await reverseName(r.address).catch(function () { return undefined; });
      r.reverseMatch = r.reverse ? normalizeName(r.reverse) === name : false;
      await loadAccount(r, r.address);
    }
    return r;
  }

  async function lookupAddress(address) {
    var r = { kind: "address", query: address, address: address, texts: {}, coins: [], notes: [] };
    var primary = await reverseName(address);
    await loadAccount(r, address);
    if (primary) {
      var sub = await lookupName(normalizeName(primary));
      // only accept the primary name if it forward-resolves back to this address
      if (sub.address && sub.address.toLowerCase() === address.toLowerCase()) {
        sub.kind = "address";
        sub.query = address;
        sub.addressInput = address;
        sub.primaryName = sub.name;
        sub.reverse = primary;
        sub.reverseMatch = true;
        sub.balance = r.balance;
        sub.nonce = r.nonce;
        return sub;
      }
      r.primaryMismatch = primary;
    }
    r.name = null;
    r.status = "noprimary";
    return r;
  }

  /* ———————————————————————— DOM ———————————————————————— */
  var els = {};
  function $(id) { return document.getElementById(id); }

  function statusBadge(status) {
    var map = {
      active: ["有效", "Active", "ok"],
      grace: ["宽限期", "Grace period", "warn"],
      available: ["可注册", "Available", "avail"],
      expired: ["已过期", "Expired", "warn"],
      registered: ["已注册", "Registered", "ok"],
      unregistered: ["未注册", "Not registered", "muted"],
      noprimary: ["无主域名", "No primary name", "muted"]
    };
    var m = map[status] || map.registered;
    return '<span class="ens-badge ens-badge--' + m[2] + '" data-status="' + esc(status) + '">' + esc(t(m[0], m[1])) + "</span>";
  }

  function copyButton(full, display, label) {
    return '<button type="button" class="ens-copy" data-copy="' + esc(full) + '" title="' + esc(full) + '" aria-label="' + esc(label || t("复制", "Copy")) + '">' +
      '<span class="ens-copy__text">' + esc(display) + '</span><span class="ens-copy__hint" aria-hidden="true">' + esc(t("复制", "Copy")) + "</span></button>";
  }

  function row(labelZh, labelEn, valueHtml, opts) {
    opts = opts || {};
    return '<div class="ens-row' + (opts.wide ? " ens-row--wide" : "") + '">' +
      '<dt class="ens-row__label">' + esc(t(labelZh, labelEn)) + "</dt>" +
      '<dd class="ens-row__value' + (opts.mono ? " ens-row__value--mono" : "") + '">' + valueHtml + "</dd></div>";
  }
  function empty(zh, en) { return '<span class="ens-empty">' + esc(t(zh, en)) + "</span>"; }
  function extLink(href, text) {
    return '<a class="ens-link" href="' + esc(href) + '" target="_blank" rel="noopener noreferrer">' + esc(text) + "</a>";
  }

  var SIDEBAR_KEYS = ["url", "email", "com.twitter", "com.github", "com.discord", "org.telegram", "com.reddit", "com.linkedin", "com.instagram", "com.youtube", "xyz.farcaster"];
  var ICONS = {
    url: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.8 3 4 6 4 9s-1.2 6-4 9c-2.8-3-4-6-4-9s1.2-6 4-9z"/>',
    email: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3.5 6.5 8.5 6.5 8.5-6.5"/>',
    "com.twitter": '<path d="M5 4l14 16M19 4 5 20"/>',
    "com.github": '<path d="M9 19c-4 1.3-4-2-6-2m12 5v-3.5c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.7 4.7 0 0 0-1.3-3.2A4.4 4.4 0 0 0 18.6 4S17.5 3.6 15 5.4a13.4 13.4 0 0 0-7 0C5.5 3.6 4.4 4 4.4 4a4.4 4.4 0 0 0-.1 3.3A4.7 4.7 0 0 0 3 10.5c0 4.6 2.7 5.7 5.5 6-.6.6-.5 1.1-.5 2V22"/>',
    "com.discord": '<path d="M7.5 6.5a16 16 0 0 1 4.5-.7c1.6 0 3.1.2 4.5.7l1.5-1c2 1 3.2 2.2 3.5 3.2 1.2 3.6 1.5 7.2.8 9.8a13 13 0 0 1-4.7 2.1l-1.3-2M7.5 6.5 6 5.5c-2 1-3.2 2.2-3.5 3.2C1.3 12.3 1 15.9 1.7 18.5a13 13 0 0 0 4.7 2.1l1.3-2m0 0c2.8.8 5.8.8 8.6 0"/><circle cx="8.5" cy="13" r=".8"/><circle cx="15.5" cy="13" r=".8"/>',
    "org.telegram": '<path d="m22 3-7 19-4-8-8-4L22 3zM11 14 22 3"/>',
    "com.reddit": '<path d="M12 7c-4.4 0-8 2.5-8 5.8S7.6 19 12 19s8-2.9 8-6.2S16.4 7 12 7zM12 7l1.5-4 4 1"/><circle cx="9" cy="13" r=".8"/><circle cx="15" cy="13" r=".8"/>',
    "com.linkedin": '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M7 10v7M7 7v.01M11 17v-4a2 2 0 0 1 4 0v4M11 10v7"/>',
    "com.instagram": '<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><path d="M17.5 6.5v.01"/>',
    "com.youtube": '<rect x="2.5" y="5.5" width="19" height="13" rx="4"/><path d="m10 9 5 3-5 3z"/>',
    "xyz.farcaster": '<path d="M4 5h16l-1.5 3H18v11h-3v-6a3 3 0 0 0-6 0v6H6V8h-.5z"/>',
    ens: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>'
  };
  function recordLink(key, v) {
    if (key === "url" || key === "avatar" || key === "header") return safeHttp(v);
    if (key === "email") return safeMailto(v);
    return socialLink(key, v);
  }
  function socialItem(href, label, icon, title, text) {
    var svg = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + ICONS[icon] + "</svg>";
    var content = (icon === "com.twitter" ? "" : svg) + "<span>" + esc(label) + "</span>";
    if (!href) return '<span class="ens-social__item ens-social__item--text" title="' + esc(title) + '">' + svg + "<span>" + esc(label + ": " + text) + "</span></span>";
    return '<a class="ens-social__item" href="' + esc(href) + '" target="_blank" rel="noopener noreferrer" title="' + esc(title) + '" aria-label="' + esc(label + ": " + title) + '">' + content + "</a>";
  }

  function renderSidebar(r) {
    var name = r.name;
    var display = name || shortAddr(r.address);
    var initial = String(name ? Array.from(name)[0] : (r.address || "?").slice(2, 3)).toUpperCase();
    var avatar = name && r.status !== "available"
      ? '<img class="ens-avatar__img" src="' + esc(AVATAR_BASE + encodeURIComponent(name)) + '" alt="" width="88" height="88" referrerpolicy="no-referrer" decoding="async">'
      : "";
    var banner = bannerUrl(r);
    var html = '<aside class="ens-profile' + (banner ? " ens-profile--banner" : "") + '" aria-label="' + esc(t("个人资料", "Profile")) + '">' +
      (banner ? '<div class="ens-banner"><img class="ens-banner__img" src="' + esc(banner) + '" alt="" referrerpolicy="no-referrer" decoding="async"></div>' : "") +
      '<div class="ens-avatar" aria-hidden="true">' + avatar + '<span class="ens-avatar__fallback">' + esc(initial) + "</span></div>" +
      '<div class="ens-profile__title"><span class="ens-head__name">' + esc(display) + "</span>" + statusBadge(r.status) + "</div>";
    var dispName = r.texts.name ? String(r.texts.name).trim() : "";
    if (dispName && name && dispName.toLowerCase() !== name) {
      html += '<p class="ens-profile__display">' + esc(dispName) + "</p>";
    }
    if (r.kind === "address" && r.primaryName) {
      html += '<p class="ens-profile__queried">' + esc(t("通过地址查询到的主域名", "Primary name of the queried address")) + "</p>";
    }
    if (r.texts.description) html += '<p class="ens-profile__bio ens-bio">' + esc(r.texts.description) + "</p>";
    html += '<div class="ens-profile__address">';
    if (r.address) {
      html += copyButton(r.address, shortAddr(r.address), t("复制地址", "Copy address"));
      var rev;
      if (r.kind === "address" && !r.name) {
        rev = r.primaryMismatch
          ? '<span class="ens-flag ens-flag--warn">' + esc(t("反向解析不一致：", "Reverse resolution mismatch: ") + r.primaryMismatch) + "</span>"
          : '<span class="ens-flag">' + esc(t("未设置主域名", "No primary name set")) + "</span>";
      } else if (r.reverse === undefined) rev = '<span class="ens-sub">' + esc(t("反向解析暂不可用", "Reverse lookup unavailable")) + "</span>";
      else if (r.reverseMatch) rev = '<span class="ens-flag ens-flag--ok">' + esc(t("✓ 反向解析一致", "✓ Primary name verified")) + "</span>";
      else if (r.reverse) rev = '<span class="ens-flag ens-flag--warn">' + esc(t("反向解析为 ", "Reverse resolves to ") + r.reverse) + "</span>";
      else rev = '<span class="ens-flag">' + esc(t("未设置反向解析", "Not reverse-verified")) + "</span>";
      html += rev;
    } else if (r.kind === "name" && r.status !== "available" && r.status !== "unregistered") {
      html += '<span class="ens-sub">' + esc(t("未设置 ETH 地址", "No ETH address set")) + "</span>";
    }
    html += "</div>";

    html += '<div class="ens-social">';
    TEXT_KEYS.forEach(function (k) {
      var key = k[0], v = r.texts[key];
      if (SIDEBAR_KEYS.indexOf(key) < 0 || !v) return;
      var label = key === "com.twitter" ? "X" : t(k[1], k[2]);
      html += socialItem(recordLink(key, v), label, key, v, v);
    });
    if (name) html += socialItem(ENS_APP + encodeURIComponent(name), "ENS App", "ens", name, name);
    else if (r.address) html += socialItem(ENS_APP + encodeURIComponent(r.address), "ENS App", "ens", r.address, r.address);
    html += "</div>";
    html += renderEfp();
    html += "</aside>";
    return html;
  }

  function deepState() {
    if (window.OAO && typeof window.OAO.getDeepScanState === "function") return window.OAO.getDeepScanState();
    return { subject: null, status: "idle" };
  }
  function scanIndicator() {
    var st = deepState().status;
    var label = "", icon = "";
    if (st === "running") {
      label = t("扫描中", "Scanning");
      icon = '<span class="ens-tab__spinner" aria-hidden="true"></span>';
    } else if (st === "done") {
      label = t("已完成", "Ready");
      icon = '<span class="ens-tab__check" aria-hidden="true">✓</span>';
    } else if (st === "error") {
      label = t("未完成", "Not completed");
      icon = '<span class="ens-tab__check" aria-hidden="true">!</span>';
    } else if (st === "noaddress") {
      label = t("无关联地址", "No linked address");
      icon = '<span class="ens-tab__check" aria-hidden="true">–</span>';
    } else return "";
    return '<span class="ens-tab__status" data-scan-status="' + st + '" title="' + esc(label) + '">' + icon +
      '<span class="ens-tab__status-text">' + esc(label) + "</span></span>";
  }
  function renderTabs() {
    var tabs = [
      ["profile", "ENS 主页", "ENS Profile"],
      ["scan", "身份扫描", "Identity Scan"]
    ];
    return '<div class="ens-tabs" role="tablist" aria-label="' + esc(t("查询结果", "Lookup result")) + '">' +
      tabs.map(function (tb) {
        var on = state.tab === tb[0];
        return '<button type="button" class="ens-tab" role="tab" id="ens-tab-' + tb[0] + '" data-ens-tab="' + tb[0] + '" aria-selected="' + (on ? "true" : "false") + '" aria-controls="ens-panel-' + tb[0] + '" tabindex="' + (on ? "0" : "-1") + '">' + esc(t(tb[1], tb[2])) + (tb[0] === "scan" ? scanIndicator() : "") + "</button>";
      }).join("") + "</div>";
  }

  function sectionStart(id, zh, en) {
    return '<section class="ens-card ens-section" data-ens-section="' + id + '"><h3 class="ens-section__title">' + esc(t(zh, en)) + "</h3>";
  }

  function addrLink(a) {
    return '<a class="ens-link ens-addr" href="https://etherscan.io/address/' + esc(a) + '" target="_blank" rel="noopener noreferrer" title="' + esc(a) + '">' + esc(shortAddr(a)) + "</a>";
  }
  function addrValue(a) {
    return copyButton(a, shortAddr(a), t("复制地址", "Copy address")) + ' <a class="ens-ext" href="https://etherscan.io/address/' + esc(a) + '" target="_blank" rel="noopener noreferrer" aria-label="Etherscan" title="Etherscan">↗</a>';
  }
  function accountRows(r) {
    var rows = "";
    if (r.balance != null) rows += row("ETH 余额", "ETH balance", esc(fmtEth(r.balance)), { mono: true });
    else if (r.address) rows += row("ETH 余额", "ETH balance", empty("暂不可用", "Unavailable"));
    if (r.nonce != null) rows += row("交易数 (nonce)", "Transactions (nonce)", esc(String(r.nonce)), { mono: true });
    else if (r.address) rows += row("交易数 (nonce)", "Transactions (nonce)", empty("暂不可用", "Unavailable"));
    return rows;
  }
  function pendingText() { return '<span class="ens-sub">' + esc(t("读取中…", "Loading…")) + "</span>"; }

  function renderDomain(r) {
    var html = sectionStart("domain", "域名与链上概览", "Domain & On-chain Overview");
    var rows = "";
    if (r.kind === "address" && !r.name) {
      rows += row("地址", "Address", addrValue(r.address), { mono: true });
      rows += accountRows(r);
      if (r.primaryMismatch) rows += row("反向名称", "Reverse name", esc(r.primaryMismatch) + ' <span class="ens-flag ens-flag--warn">' + esc(t("正向解析不一致", "Forward resolution mismatch")) + "</span>");
      return html + '<dl class="ens-list">' + rows + "</dl>" +
        '<p class="ens-note">' + esc(t("该地址没有通过验证的 ENS 主域名。", "This address has no verified ENS primary name.")) + "</p></section>";
    }
    if (r.status === "available") {
      var price = r.price ? fmtUsdc(r.price.base + r.price.premium) : null;
      rows += row("状态", "Status", statusBadge("available"));
      rows += row("参考价格", "Indicative price", price
        ? '<strong>' + esc(price) + '</strong> <span class="ens-sub">' + esc(t("/ 1 年（ENSv2 注册合约报价，不含网络费）", "/ 1 year (quoted by the ENSv2 registrar, excl. network fees)")) + "</span>"
        : empty("暂不可用", "Unavailable"));
      html += '<dl class="ens-list">' + rows + "</dl>";
      html += '<div class="ens-register"><a class="btn btn--primary" href="' + esc(ENS_APP + encodeURIComponent(r.name)) + '" target="_blank" rel="noopener noreferrer">' + esc(t("前往 ENS App 注册 ↗", "Register in ENS App ↗")) + "</a></div>";
      return html + '<p class="ens-note">' + esc(t("该 .eth 名称当前可以注册。价格会随市场和名称长度变化，以 ENS App 为准。", "This .eth name is currently available to register. Prices vary with the market and name length; the ENS App is authoritative.")) + "</p></section>";
    }
    var x = state.extra;
    var gs = x && x.goldsky;
    rows += row("名称", "Name", esc(r.name), { mono: true });
    rows += row("状态", "Status", statusBadge(r.status));
    if (r.protocol) rows += row("协议版本", "Protocol version", '<span class="ens-proto">' + esc(r.protocol) + "</span>" +
      (gs && gs.migratedAt && r.protocol === "ENSv2" ? ' <span class="ens-sub">' + esc(t("迁移于 ", "migrated ") + fmtDate(gs.migratedAt)) + "</span>" : ""));
    if (r.address) rows += row("ETH 地址", "ETH address", addrValue(r.address), { mono: true });
    if (r.address) {
      var rev;
      if (r.kind === "address" && r.primaryName) rev = esc(r.primaryName) + ' <span class="ens-flag ens-flag--ok">' + esc(t("✓ 一致", "✓ verified")) + "</span>";
      else if (r.reverse === undefined) rev = '<span class="ens-sub">' + esc(t("反向解析暂不可用", "Reverse lookup unavailable")) + "</span>";
      else if (r.reverseMatch) rev = esc(r.reverse) + ' <span class="ens-flag ens-flag--ok">' + esc(t("✓ 一致", "✓ verified")) + "</span>";
      else if (r.reverse) rev = esc(r.reverse) + ' <span class="ens-flag ens-flag--warn">' + esc(t("不一致", "mismatch")) + "</span>";
      else rev = '<span class="ens-sub">' + esc(t("未设置", "Not set")) + "</span>";
      rows += row("反向解析", "Primary name", rev, { mono: true });
    }
    rows += accountRows(r);
    if (r.contenthash) {
      var ch = r.contenthash;
      var link = contentLink(ch.uri);
      rows += row("Contenthash", "Contenthash", ch.uri
        ? (link ? extLink(link, ch.uri) : esc(ch.uri))
        : '<span class="ens-sub">' + esc(ch.raw) + "</span>", { mono: true });
    }
    if (r.owner) rows += row("Owner", "Owner", addrValue(r.owner), { mono: true });
    if (r.manager) rows += row("Manager", "Manager", addrValue(r.manager), { mono: true });
    if (r.resolver) rows += row("Resolver", "Resolver", addrValue(r.resolver), { mono: true });
    var gsPending = x && !x.goldskyDone && r.name && r.status !== "unregistered";
    if (gs && gs.registeredAt) rows += row("注册时间", "Registered", esc(fmtDateTime(gs.registeredAt)) + ' <span class="ens-sub">(UTC+8)</span>', { mono: true });
    else if (gs && gs.createdAt) rows += row("创建时间", "Created", esc(fmtDateTime(gs.createdAt)) + ' <span class="ens-sub">(UTC+8)</span>', { mono: true });
    else if (gsPending) rows += row("注册时间", "Registered", pendingText());
    if (r.is2LD && r.expiry) {
      rows += row("到期时间", "Expiry", esc(fmtDateTime(r.expiry)) + ' <span class="ens-sub">(UTC+8)</span>', { mono: true });
      if (r.graceEnd) rows += row("宽限期至", "Grace period ends", esc(fmtDateTime(r.graceEnd)) + ' <span class="ens-sub">(UTC+8)</span>', { mono: true });
    } else if (!r.is2LD && r.status !== "unregistered") {
      rows += row("到期时间", "Expiry", '<span class="ens-sub">' + esc(t("该名称没有独立的注册到期时间", "This name has no separate registration expiry")) + "</span>");
    }
    if (r.name) rows += row("Namehash", "Namehash", '<span class="ens-sub">0x' + esc(hex(namehash(r.name))) + "</span>", { mono: true });
    html += '<dl class="ens-list">' + rows + "</dl>";
    if (r.status === "registered" && !r.is2LD && !r.address) {
      html += '<p class="ens-note">' + esc(t("该名称已注册，但没有设置 ETH 地址。", "This name is registered but has no ETH address set.")) + "</p>";
    }
    if (r.status === "unregistered") {
      html += '<p class="ens-note">' + esc(t("链上没有找到该名称的注册记录。", "No registration record was found on-chain for this name.")) + "</p>";
    }
    return html + "</section>";
  }

  var TEXT_LABELS = {};
  TEXT_KEYS.forEach(function (k) { TEXT_LABELS[k[0]] = [k[1], k[2]]; });
  TEXT_LABELS.pgp = ["PGP 指纹", "PGP fingerprint"];
  TEXT_LABELS.status = ["状态签名", "Status"];
  TEXT_LABELS.snapshot = ["Snapshot", "Snapshot"];
  TEXT_LABELS["xyz.farcaster"] = ["Farcaster", "Farcaster"];
  TEXT_LABELS["com.github"] = ["GitHub", "GitHub"];
  TEXT_LABELS.header = ["头图记录", "Header record"];
  TEXT_LABELS.avatar = ["头像记录", "Avatar record"];

  function textValueHtml(key, v) {
    var link = null;
    if (key === "email") link = safeMailto(v);
    else if (key === "url" || key === "avatar" || key === "header") link = safeHttp(v) || contentLink(String(v).trim());
    else link = socialLink(key, v) || safeHttpValueOnly(v) || contentLink(String(v).trim());
    if (link) return extLink(link, v);
    return '<span class="ens-bio">' + esc(v) + "</span>";
  }
  function orderedTextKeys(r) {
    var known = TEXT_KEYS.map(function (k) { return k[0]; });
    var out = [];
    known.forEach(function (k) { if (r.texts[k]) out.push(k); });
    Object.keys(r.texts).sort().forEach(function (k) { if (known.indexOf(k) < 0 && r.texts[k]) out.push(k); });
    return out;
  }
  function renderRecords(r) {
    if (r.status === "available") return "";
    var texts = "";
    orderedTextKeys(r).forEach(function (key) {
      var v = r.texts[key];
      var lab = TEXT_LABELS[key] || [key, key];
      texts += row(lab[0], lab[1], textValueHtml(key, v));
    });
    var coins = "";
    r.coins.forEach(function (c) {
      if (c.coin[0] === 60 || !c.display) return;
      coins += row(c.coin[1], c.coin[1], copyButton(c.display, c.display, t("复制地址", "Copy address")), { mono: true });
    });
    var x = state.extra;
    var pending = x && !x.goldskyDone && r.name && r.status !== "unregistered";
    if (!texts && !coins && !pending) return "";
    var html = sectionStart("records", "文本记录与多链地址", "Records & Addresses");
    if (texts) html += '<div class="ens-subhead">' + esc(t("文本记录", "Text records")) + ' <span class="ens-count">' + orderedTextKeys(r).length + '</span></div><dl class="ens-list">' + texts + "</dl>";
    if (coins) html += '<div class="ens-subhead">' + esc(t("多链地址", "Multichain addresses")) + '</div><dl class="ens-list">' + coins + "</dl>";
    if (!texts && !coins && pending) html += '<p class="ens-note">' + pendingText() + "</p>";
    return html + "</section>";
  }
  function safeHttpValueOnly(v) {
    return /^https?:\/\//i.test(String(v || "").trim()) ? safeHttp(v) : null;
  }

  /* related names (async, non-blocking) */
  async function goldsky(path) {
    var res = await fetchTimeout(GOLDSKY + path, { headers: { Accept: "application/json" } }, 12000);
    if (res.status === 404) return { data: [], page: {} };
    if (!res.ok) throw new Error("HTTP " + res.status);
    return res.json();
  }
  function relatedSubject(r) {
    return { address: r.address || null, name: r.name || null, skipName: r.status === "available" || r.status === "unregistered" };
  }
  function newRelated() {
    return {
      loaded: false, loading: false,
      names: { items: [], cursor: null, more: false, error: null, shown: PAGE, done: false },
      subs: { items: [], cursor: null, more: false, error: null, shown: PAGE, done: false },
      hist: { items: [], cursor: null, more: false, error: null, shown: PAGE, done: false }
    };
  }
  async function loadRelatedList(kind, subj, more) {
    var rel = state.related;
    var list = rel[kind];
    var path;
    if (kind === "names") {
      if (!subj.address) { list.done = true; return; }
      path = "/v2/addresses/" + encodeURIComponent(subj.address) + "/names?page_size=50";
    } else if (kind === "subs") {
      if (!subj.name || subj.skipName) { list.done = true; return; }
      path = "/v2/names/" + encodeURIComponent(subj.name) + "/subnames?page_size=50";
    } else {
      if (!subj.name || subj.skipName) { list.done = true; return; }
      path = "/v2/names/" + encodeURIComponent(subj.name) + "/history?page_size=50";
    }
    if (more && list.cursor) path += "&cursor=" + encodeURIComponent(list.cursor);
    try {
      var j = await goldsky(path);
      var data = Array.isArray(j.data) ? j.data : [];
      list.items = more ? list.items.concat(data) : data;
      list.cursor = j.page && j.page.next_cursor ? j.page.next_cursor : null;
      list.more = !!(j.page && j.page.has_more && list.cursor);
      list.error = null;
    } catch (e) {
      list.error = e;
    }
    list.done = true;
  }
  async function loadRelated() {
    var r = state.result;
    if (!r) return;
    if (!state.related) state.related = newRelated();
    var rel = state.related;
    if (rel.loaded || rel.loading) return;
    rel.loading = true;
    renderRelatedPanel();
    var subj = relatedSubject(r);
    var seq = state.seq;
    await Promise.all(["names", "subs", "hist"].map(function (kind) {
      return loadRelatedList(kind, subj, false).then(function () {
        if (seq === state.seq && state.related === rel && state.result === r) renderRelatedPanel();
      });
    }));
    if (seq !== state.seq) return;
    rel.loading = false;
    rel.loaded = true;
    renderRelatedPanel();
  }

  var HIST_TYPES = {
    record: ["记录更新", "Record updated"],
    resolver: ["解析器变更", "Resolver changed"],
    permission: ["权限变更", "Permission changed"],
    expiry: ["到期时间变更", "Expiry changed"],
    authority: ["协议变更", "Authority changed"],
    registration: ["注册", "Registered"],
    migration: ["迁移到 ENSv2", "Migrated to ENSv2"],
    transfer: ["转移", "Transferred"],
    subregistry: ["子注册表变更", "Subregistry changed"],
    reservation: ["预留", "Reserved"],
    renewal: ["续费", "Renewed"],
    release: ["释放", "Released"]
  };

  function nameChip(name, meta) {
    return '<li><button type="button" class="ens-chip" data-lookup="' + esc(name) + '">' + esc(name) + "</button>" +
      (meta ? '<span class="ens-chip__meta">' + esc(meta) + "</span>" : "") + "</li>";
  }
  function renderRelatedList(kind, titleZh, titleEn) {
    var rel = state.related;
    var list = rel[kind];
    if (!list.done) return "";
    if (!list.items.length && !list.error) return "";
    var html = '<div class="ens-related__group" data-ens-related="' + kind + '"><h4 class="ens-subhead">' + esc(t(titleZh, titleEn)) +
      (list.items.length ? ' <span class="ens-count">' + list.items.length + (list.more ? "+" : "") + "</span>" : "") + "</h4>";
    var errorHtml = list.error ? '<p class="ens-note">' + esc(t("暂时无法读取索引数据。", "Index data is temporarily unavailable.")) +
        ' <button type="button" class="ens-more" data-related-retry="' + kind + '">' + esc(t("重试", "Retry")) + "</button></p>" : "";
    if (!list.items.length) return html + errorHtml + "</div>";
    var items = list.items.slice(0, list.shown);
    if (kind === "hist") {
      html += '<ol class="ens-history">' + items.map(function (e) {
        var ty = HIST_TYPES[e.type] || [e.type || "事件", e.type || "Event"];
        var ts = Number(e.timestamp || 0);
        return '<li class="ens-history__item"><span class="ens-history__type">' + esc(t(ty[0], ty[1])) + "</span>" +
          '<span class="ens-history__time">' + esc(fmtDateTime(ts)) + "</span>" +
          (e.transaction_hash ? '<a class="ens-history__tx" href="https://etherscan.io/tx/' + esc(e.transaction_hash) + '" target="_blank" rel="noopener noreferrer">' + esc(shortAddr(e.transaction_hash)) + "</a>" : "") +
          "</li>";
      }).join("") + "</ol>";
    } else {
      html += '<ul class="ens-chips">' + items.map(function (n) {
        var nm = n.display_name || n.name || "";
        var meta = [];
        if (n.is_primary) meta.push(t("主域名", "primary"));
        if (n.status && n.status !== "active") meta.push(n.status);
        return nameChip(nm, meta.join(" · "));
      }).join("") + "</ul>";
    }
    if (list.items.length > list.shown || list.more) {
      html += '<button type="button" class="ens-more" data-related-more="' + kind + '">' + esc(t("显示更多", "Show more")) + "</button>";
    }
    html += errorHtml + "</div>";
    return html;
  }
  function renderRelated(r) {
    var rel = state.related;
    var subj = relatedSubject(r);
    var hasName = !!(subj.name && !subj.skipName);
    if (!subj.address && !hasName) return "";
    var groups = "";
    var loading = !rel;
    if (rel) {
      groups += renderRelatedList("names", "该地址关联的域名", "Names linked to this address");
      groups += renderRelatedList("subs", "直属子域名", "Direct subnames");
      groups += renderRelatedList("hist", "域名历史", "Domain history");
      loading = (subj.address && !rel.names.done) || (hasName && (!rel.subs.done || !rel.hist.done));
    }
    if (!groups && !loading) return "";
    var html = '<h3 class="ens-section__title">' + esc(t("相关域名与记录", "Related Names & History")) + "</h3>";
    if (groups) html += '<div class="ens-related">' + groups + "</div>";
    if (loading) html += '<p class="ens-note ens-related__loading" role="status"><span class="ens-related__dot" aria-hidden="true"></span>' + esc(t("正在加载相关域名与记录…", "Loading related names and history…")) + "</p>";
    else html += '<p class="ens-note ens-note--src">' + esc(t("关联域名、子域名与历史来自 Goldsky ENS 索引；名称状态与记录以链上查询为准。时间为 UTC+8。", "Linked names, subnames and history come from the Goldsky ENS index; name status and records follow the on-chain lookup. Times are UTC+8.")) + "</p>";
    return html;
  }
  function renderRelatedPanel() {
    var p = $("ens-profile-related");
    if (p && state.result) {
      var html = renderRelated(state.result);
      p.innerHTML = html;
      p.hidden = !html;
    }
  }

  /* ————————— extra profile data (async, non-blocking) — preview 20261230d ————————— */
  var EFP_API = "https://api.ethfollow.xyz/api/v1/users/";
  var PARAGRAPH_RSS = "https://api.paragraph.com/blogs/rss/@";
  var GITHUB_API = "https://api.github.com/users/";
  var EFP_CHIPS = 6;
  var POSTS_PAGE = 6;

  var COIN_NAMES = {
    0: "BTC", 2: "LTC", 3: "DOGE", 5: "DASH", 20: "DGB", 60: "ETH", 61: "ETC", 74: "DOGE", 118: "ATOM", 133: "ZEC",
    144: "XRP", 145: "BCH", 195: "TRX", 235: "XMR", 283: "ALGO", 354: "DOT", 397: "NEAR", 501: "SOL", 5757: "STACKS",
    714: "BNB", 966: "MATIC", 1815: "ADA", 3030: "HBAR", 43114: "AVAX"
  };
  function coinInfo(ct) {
    for (var i = 0; i < COINS.length; i++) if (COINS[i][0] === ct) return COINS[i];
    if (ct === 2147483648) return [ct, "EVM (default)", "eth"];
    if (ct > 2147483648) {
      var chain = ct - 2147483648;
      var names = { 10: "OP", 56: "BSC", 137: "MATIC", 8453: "BASE", 42161: "ARB", 43114: "AVAX" };
      return [ct, names[chain] || ("EVM " + chain), "eth"];
    }
    return [ct, COIN_NAMES[ct] || ("Coin " + ct), "other"];
  }
  function bytesFromHex(h) {
    var s = String(h || "").replace(/^0x/, "");
    if (!/^[0-9a-fA-F]*$/.test(s) || s.length % 2) return null;
    return unhex(s);
  }

  function newExtra() {
    return {
      goldsky: null, goldskyDone: false,
      efp: null, efpDone: false,
      posts: null, postsDone: false, postsShown: POSTS_PAGE,
      github: null, githubDone: false,
      done: false
    };
  }

  function profileName(r) {
    if (!r || !r.name) return null;
    if (r.status === "available" || r.status === "unregistered") return null;
    return r.name;
  }
  function paragraphLabel(r) {
    var n = profileName(r);
    if (!n) return null;
    var l = n.split(".");
    if (l.length !== 2 || l[1] !== "eth") return null;
    return /^[a-z0-9-]{1,63}$/.test(l[0]) ? l[0] : null;
  }
  function githubUser(v) {
    var s = String(v || "").trim();
    if (!s) return null;
    var m = s.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([A-Za-z0-9-]{1,39})\/?$/i);
    if (m) return m[1];
    s = s.replace(/^@/, "");
    return /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(s) ? s : null;
  }

  function bannerUrl(r) {
    var h = r && r.texts && r.texts.header ? String(r.texts.header).trim() : "";
    if (!h || !profileName(r)) return null;
    var u = null;
    if (/^https:\/\//i.test(h)) u = safeHttp(h);
    else if (/^ipfs:\/\//i.test(h) || /^ipns:\/\//i.test(h) || /^ar:\/\//i.test(h)) u = contentLink(h);
    if (!u || bannerFailed[u]) return null;
    return u;
  }
  var bannerFailed = {};

  async function fetchJson(url, ms) {
    var res = await fetchTimeout(url, { headers: { Accept: "application/json" } }, ms || 12000);
    if (res.status === 404) return { status: 404, json: null };
    if (!res.ok) throw new Error("HTTP " + res.status);
    return { status: res.status, json: await res.json() };
  }

  /* Goldsky: registration metadata + the complete list of text / coin records */
  async function loadGoldskyProfile(r) {
    var x = state.extra;
    var name = profileName(r);
    if (!name) { x.goldskyDone = true; return; }
    try {
      var pair = await Promise.all([
        fetchJson(GOLDSKY + "/v2/names/" + encodeURIComponent(name)).catch(function () { return null; }),
        fetchJson(GOLDSKY + "/v2/names/" + encodeURIComponent(name) + "/records").catch(function () { return null; })
      ]);
      var info = pair[0] && pair[0].json && pair[0].json.data ? pair[0].json.data : null;
      var recs = pair[1] && pair[1].json && pair[1].json.data && pair[1].json.data.records ? pair[1].json.data.records : null;
      if (info) {
        x.goldsky = {
          registeredAt: Number(info.registered_at || 0) || null,
          createdAt: Number(info.created_at || 0) || null,
          migratedAt: Number(info.migrated_at || 0) || null,
          authority: info.authority || null
        };
      }
      var texts = {}, coins = {};
      if (info && info.records) {
        var it = info.records.texts || {};
        Object.keys(it).forEach(function (k) { if (it[k]) texts[k] = String(it[k]); });
        var ia = info.records.addresses || {};
        Object.keys(ia).forEach(function (k) { if (ia[k]) coins[k] = String(ia[k]); });
      }
      if (recs) {
        Object.keys(recs).forEach(function (k) {
          var v = recs[k] && recs[k].status === "ok" ? recs[k].value : null;
          if (!v) return;
          if (k.indexOf("text:") === 0) texts[k.slice(5)] = String(v);
          else if (k.indexOf("addr:") === 0) coins[k.slice(5)] = String(v);
        });
      }
      // Text keys: verify Goldsky-only keys on-chain; add any non-empty record we do not have yet.
      var missing = Object.keys(texts).filter(function (k) { return !r.texts[k]; });
      var checked = await Promise.all(missing.map(function (k) {
        return getText(name, k).then(function (tv) { return { k: k, v: tv && tv.value ? tv.value : "", ok: true }; },
          function () { return { k: k, v: "", ok: false }; });
      }));
      checked.forEach(function (c) {
        if (c.v) r.texts[c.k] = c.v;
        else if (!c.ok && texts[c.k]) r.texts[c.k] = texts[c.k];
      });
      // Coin addresses: same merge for coin types not already shown.
      var have = {};
      r.coins.forEach(function (c) { have[c.coin[0]] = true; });
      var missCoins = Object.keys(coins).map(Number).filter(function (ct) { return isFinite(ct) && !have[ct] && ct !== 60; });
      var checkedCoins = await Promise.all(missCoins.map(function (ct) {
        return getCoin(name, ct).then(function (b) { return { ct: ct, b: b, ok: true }; }, function () { return { ct: ct, b: null, ok: false }; });
      }));
      for (var i = 0; i < checkedCoins.length; i++) {
        var cc = checkedCoins[i];
        var bytes = cc.b && cc.b.length ? cc.b : (!cc.ok ? bytesFromHex(coins[String(cc.ct)]) : null);
        if (!bytes || !bytes.length) continue;
        var ci = coinInfo(cc.ct);
        r.coins.push({ coin: ci, value: "0x" + hex(bytes), display: await formatCoin(ci, bytes) });
      }
      if (!r.coins.some(function (c) { return c.coin[0] === 60; }) && coins["60"] && /^0x[0-9a-fA-F]{40}$/.test(coins["60"]) && !r.address) {
        // ETH address only known from the index (chain read failed): show it in the address list only
      }
    } catch (e) { /* index unavailable: on-chain data stays */ }
    x.goldskyDone = true;
  }

  /* EFP */
  async function efpNames(list) {
    return Promise.all(list.map(function (item) {
      var a = String(item.address || item.data || "").toLowerCase();
      if (!/^0x[0-9a-f]{40}$/.test(a)) return Promise.resolve(null);
      return fetchJson(EFP_API + a + "/details", 10000).then(function (d) {
        var nm = d.json && d.json.ens && d.json.ens.name ? String(d.json.ens.name) : null;
        return { address: a, name: nm };
      }, function () {
        return reverseName(a).then(function (nm) { return { address: a, name: nm || null }; }, function () { return { address: a, name: null }; });
      });
    })).then(function (arr) { return arr.filter(Boolean); });
  }
  async function loadEfp(r) {
    var x = state.extra;
    // EFP indexes addresses and registered second-level .eth names; other names answer 400.
    var subject = r.address || (profileName(r) && r.is2LD ? r.name : null);
    if (!subject) { x.efpDone = true; return; }
    try {
      var base = EFP_API + encodeURIComponent(subject);
      var st = await fetchJson(base + "/stats", 10000);
      if (st.status === 404 || !st.json || typeof st.json.followers_count !== "number") { x.efpDone = true; return; }
      var efp = { following: st.json.following_count || 0, followers: st.json.followers_count || 0, followingList: [], followersList: [] };
      x.efp = efp;
      var lists = await Promise.all([
        efp.following ? fetchJson(base + "/following?limit=" + EFP_CHIPS + "&sort=followers", 10000).catch(function () { return null; }) : null,
        efp.followers ? fetchJson(base + "/followers?limit=" + EFP_CHIPS + "&sort=followers", 10000).catch(function () { return null; }) : null
      ]);
      var f1 = lists[0] && lists[0].json && Array.isArray(lists[0].json.following) ? lists[0].json.following.slice(0, EFP_CHIPS) : [];
      var f2 = lists[1] && lists[1].json && Array.isArray(lists[1].json.followers) ? lists[1].json.followers.slice(0, EFP_CHIPS) : [];
      var named = await Promise.all([efpNames(f1), efpNames(f2)]);
      efp.followingList = named[0];
      efp.followersList = named[1];
    } catch (e) { /* EFP unavailable: hide */ }
    x.efpDone = true;
  }
  function efpChip(item) {
    var label = item.name || shortAddr(item.address);
    return '<li><button type="button" class="ens-chip ens-chip--efp" data-lookup="' + esc(item.name || item.address) + '" title="' + esc(item.name || item.address) + '">' + esc(label) + "</button></li>";
  }
  function renderEfp() {
    var x = state.extra;
    if (!x || !x.efp) return "";
    var e = x.efp;
    var html = '<div class="ens-efp" data-ens-efp="1">';
    html += '<div class="ens-efp__stats">' +
      '<span class="ens-efp__stat"><strong>' + esc(e.following.toLocaleString("en-US")) + "</strong> " + esc(t("关注", "Following")) + "</span>" +
      '<span class="ens-efp__stat"><strong>' + esc(e.followers.toLocaleString("en-US")) + "</strong> " + esc(t("关注者", "Followers")) + "</span></div>";
    if (e.followingList.length) {
      html += '<div class="ens-efp__group"><span class="ens-efp__label">' + esc(t("关注", "Following")) + '</span><ul class="ens-chips">' + e.followingList.map(efpChip).join("") + "</ul></div>";
    } else if (!e.following) {
      html += '<p class="ens-efp__none">' + esc(t("暂未关注任何人", "No following yet")) + "</p>";
    }
    if (e.followersList.length) {
      html += '<div class="ens-efp__group"><span class="ens-efp__label">' + esc(t("关注者", "Followers")) + '</span><ul class="ens-chips">' + e.followersList.map(efpChip).join("") + "</ul></div>";
    }
    html += '<p class="ens-efp__src">' + esc(t("来自 Ethereum Follow Protocol", "From Ethereum Follow Protocol")) + "</p></div>";
    return html;
  }

  /* Paragraph posts */
  function xmlText(node) { return node ? String(node.textContent || "").trim() : ""; }
  function stripHtml(html) {
    var doc = new DOMParser().parseFromString("<div>" + String(html || "") + "</div>", "text/html");
    return String(doc.body.textContent || "").replace(/\s+/g, " ").trim();
  }
  async function loadParagraph(r) {
    var x = state.extra;
    var label = paragraphLabel(r);
    if (!label) { x.postsDone = true; return; }
    try {
      var res = await fetchTimeout(PARAGRAPH_RSS + encodeURIComponent(label), {}, 12000);
      if (res.ok) {
        var xml = await res.text();
        var doc = new DOMParser().parseFromString(xml, "text/xml");
        if (!doc.querySelector("parsererror")) {
          var channelTitle = xmlText(doc.querySelector("channel > title"));
          var posts = Array.prototype.slice.call(doc.querySelectorAll("channel > item")).map(function (it) {
            var link = xmlText(it.querySelector("link"));
            var desc = xmlText(it.querySelector("description"));
            var excerpt = stripHtml(desc);
            if (!excerpt) excerpt = stripHtml(xmlText(it.getElementsByTagName("content:encoded")[0]));
            var enc = it.querySelector("enclosure");
            var img = enc ? enc.getAttribute("url") : "";
            var ts = Date.parse(xmlText(it.querySelector("pubDate")));
            return {
              title: xmlText(it.querySelector("title")),
              link: safeHttp(link),
              excerpt: excerpt.length > 180 ? excerpt.slice(0, 180) + "…" : excerpt,
              image: img && /^https:\/\//i.test(img) ? img : null,
              ts: isNaN(ts) ? null : Math.floor(ts / 1000)
            };
          }).filter(function (p) { return p.title && p.link && /^https:\/\/([a-z0-9-]+\.)*paragraph\.(com|xyz)\//i.test(p.link); });
          if (posts.length) x.posts = { blog: channelTitle || label, label: label, items: posts };
        }
      }
    } catch (e) { /* no blog / unavailable: hide */ }
    x.postsDone = true;
  }
  function renderPosts() {
    var x = state.extra;
    if (!x || !x.posts) return "";
    var items = x.posts.items;
    var shown = items.slice(0, x.postsShown);
    var html = sectionStart("posts", "Paragraph 文章", "Paragraph Posts");
    html += '<p class="ens-posts__blog"><a class="ens-link" href="https://paragraph.com/@' + esc(encodeURIComponent(x.posts.label)) + '" target="_blank" rel="noopener noreferrer">' +
      esc(x.posts.blog) + " · Paragraph</a> <span class=\"ens-count\">" + items.length + "</span></p>";
    html += '<ul class="ens-posts">' + shown.map(function (p) {
      return '<li class="ens-post"><a class="ens-post__link" href="' + esc(p.link) + '" target="_blank" rel="noopener noreferrer">' +
        (p.image ? '<span class="ens-post__thumb"><img src="' + esc(p.image) + '" alt="" loading="lazy" referrerpolicy="no-referrer" decoding="async"></span>' : "") +
        '<span class="ens-post__body"><span class="ens-post__title">' + esc(p.title) + "</span>" +
        (p.excerpt ? '<span class="ens-post__excerpt">' + esc(p.excerpt) + "</span>" : "") +
        (p.ts ? '<span class="ens-post__date">' + esc(fmtDate(p.ts)) + "</span>" : "") +
        "</span></a></li>";
    }).join("") + "</ul>";
    if (items.length > shown.length) html += '<button type="button" class="ens-more" data-posts-more="1">' + esc(t("显示更多", "Show more")) + "</button>";
    return html + "</section>";
  }

  /* GitHub */
  async function loadGithub(r) {
    var x = state.extra;
    var user = profileName(r) ? githubUser(r.texts["com.github"]) : null;
    if (!user && profileName(r) && !x.goldskyDone) return; // github record may arrive from Goldsky merge
    if (!user) { x.githubDone = true; return; }
    try {
      var u = await fetchJson(GITHUB_API + encodeURIComponent(user), 10000);
      if (u.json && u.json.login) {
        var repos = await fetchJson(GITHUB_API + encodeURIComponent(user) + "/repos?sort=pushed&per_page=6", 10000).catch(function () { return null; });
        x.github = {
          login: String(u.json.login),
          url: safeHttp(u.json.html_url) || ("https://github.com/" + encodeURIComponent(user)),
          followers: typeof u.json.followers === "number" ? u.json.followers : null,
          repos: repos && Array.isArray(repos.json) ? repos.json.filter(function (rp) { return !!rp; }).slice(0, 4).map(function (rp) {
            return { name: String(rp.name || ""), url: safeHttp(rp.html_url), language: rp.language ? String(rp.language) : "", stars: Number(rp.stargazers_count || 0) };
          }).filter(function (rp) { return rp.name && rp.url; }) : []
        };
      }
    } catch (e) { /* rate limited or unavailable: hide */ }
    x.githubDone = true;
  }
  function renderGithub() {
    var x = state.extra;
    if (!x || !x.github) return "";
    var g = x.github;
    var html = sectionStart("github", "GitHub", "GitHub");
    html += '<p class="ens-gh__head"><a class="ens-link" href="' + esc(g.url) + '" target="_blank" rel="noopener noreferrer">@' + esc(g.login) + "</a>" +
      (g.followers != null ? ' <span class="ens-sub">' + esc(g.followers.toLocaleString("en-US") + " " + t("位关注者", "followers")) + "</span>" : "") + "</p>";
    if (g.repos.length) {
      html += '<ul class="ens-repos">' + g.repos.map(function (rp) {
        return '<li class="ens-repo"><a class="ens-repo__link" href="' + esc(rp.url) + '" target="_blank" rel="noopener noreferrer">' +
          '<span class="ens-repo__name">' + esc(rp.name) + "</span>" +
          '<span class="ens-repo__meta">' + (rp.language ? "<span>" + esc(rp.language) + "</span>" : "") + "<span>★ " + esc(String(rp.stars)) + "</span></span></a></li>";
      }).join("") + "</ul>";
    }
    return html + "</section>";
  }

  function renderExtraPanel(id, html) {
    var p = $(id);
    if (!p) return;
    p.innerHTML = html;
    p.hidden = !html;
  }
  function renderExtras() {
    renderExtraPanel("ens-profile-posts", renderPosts());
    renderExtraPanel("ens-profile-github", renderGithub());
    bindImages();
  }
  function rerenderProfile() {
    if (!state.result) return;
    renderResult();
  }

  async function loadExtras() {
    var r = state.result;
    if (!r) return;
    var x = newExtra();
    state.extra = x;
    var seq = state.seq;
    function live() { return seq === state.seq && state.extra === x && state.result === r; }
    var goldskyJob = loadGoldskyProfile(r).then(function () {
      if (!live()) return;
      rerenderProfile();
      return loadGithub(r).then(function () { if (live()) renderExtras(); });
    });
    loadEfp(r).then(function () { if (live()) rerenderProfile(); });
    loadParagraph(r).then(function () { if (live()) renderExtras(); });
    await goldskyJob;
    if (live()) x.done = true;
  }

  function bindImages() {
    var root = els.result;
    if (!root) return;
    var banner = root.querySelector(".ens-banner__img");
    if (banner) {
      var hide = function () { bannerFailed[banner.getAttribute("src")] = true; var w = banner.parentNode; if (w) w.hidden = true; var a = w && w.parentNode; if (a) a.classList.remove("ens-profile--banner"); };
      banner.addEventListener("error", hide);
      if (banner.complete && banner.naturalWidth === 0) hide();
    }
    Array.prototype.forEach.call(root.querySelectorAll(".ens-post__thumb img"), function (img) {
      var hideThumb = function () { if (img.parentNode) img.parentNode.hidden = true; };
      img.addEventListener("error", hideThumb);
      if (img.complete && img.naturalWidth === 0) hideThumb();
    });
  }

  /* identity scan tab */
  function scanSubject() {
    if (state.subject) return state.subject;
    var r = state.result;
    if (r) return r.query || r.name || r.address;
    var input = $("scanner-input");
    var parsed = parseInput(input ? input.value : "");
    return parsed.error ? "" : parsed.value;
  }
  function renderScanIntro() {
    var box = $("ens-scan-intro");
    if (!box) return;
    var subj = scanSubject();
    var st = deepState().status;
    var started = !!state.subject || st !== "idle";
    var running = st === "running";
    var label = started ? t("重新扫描", "Re-scan") : t("开始查询与扫描", "Look up and scan");
    var desc = started ? "" :
      "<p>" + esc(t("提交查询后，ENS 主页与身份扫描会同时开始。深度扫描会分析链上活跃度、代币与合约互动，并给出启发式风险评估。", "Submitting a query starts the ENS Profile lookup and the identity scan together. The deep scan analyzes on-chain activity, token and contract interactions, and a heuristic risk assessment.")) + "</p>";
    var html =
      '<div class="ens-scan__intro">' + desc +
        '<div class="ens-scan__actions ens-scan__actions--compact">' +
          '<span class="ens-scan__subject">' + (subj ? esc(t("扫描对象：", "Subject: ")) + esc(subj) : esc(t("请先在上方输入 ENS 名称或地址。", "Enter an ENS name or address above first."))) + "</span>" +
          '<button type="button" class="btn btn--ghost ens-scan__rescan" id="ens-deep-scan"' + (subj && !running ? "" : " disabled") + ">" + esc(label) + "</button>" +
        "</div>" +
      "</div>";
    if (box.getAttribute("data-rendered") !== html) {
      var focused = document.activeElement && document.activeElement.id === "ens-deep-scan";
      box.innerHTML = html;
      box.setAttribute("data-rendered", html);
      if (focused) {
        var nb = $("ens-deep-scan");
        if (nb && !nb.disabled && nb.getClientRects().length) nb.focus({ preventScroll: true });
      }
    }
  }
  function updateScan() {
    var tab = $("ens-tab-scan");
    if (tab) {
      var html = esc(t("身份扫描", "Identity Scan")) + scanIndicator();
      if (tab.getAttribute("data-rendered") !== html) {
        tab.innerHTML = html;
        tab.setAttribute("data-rendered", html);
      }
    }
    renderScanIntro();
  }

  function renderResult() {
    var root = els.result;
    var r = state.result;
    if (!root) return;
    if (!r && !state.subject) {
      var current = $("ens-panel-scan");
      if (current && root.contains(current)) {
        current.className = "ens-panel ens-panel--scan ens-panel--standalone";
        current.setAttribute("role", "region");
        current.removeAttribute("aria-labelledby");
        current.setAttribute("aria-label", t("身份扫描", "Identity Scan"));
        current.hidden = false;
        root.parentNode.insertBefore(current, root.nextSibling);
      }
      root.hidden = true;
      root.innerHTML = "";
      renderScanIntro();
      return;
    }
    var scanPanel = document.querySelector("#scanner .ens-panel--standalone") || $("ens-panel-scan");
    var scanNodes = scanPanel ? Array.prototype.slice.call(scanPanel.childNodes) : [];
    if (scanPanel && scanPanel.classList.contains("ens-panel--standalone")) scanPanel.remove();
    root.hidden = false;
    var profileHtml;
    if (r) {
      profileHtml = renderProfile(r);
    } else {
      profileHtml = '<p class="ens-note">' + esc(state.loading
        ? t("正在读取 " + state.subject + " 的 ENS 资料…", "Reading ENS profile for " + state.subject + "…")
        : t("暂时无法读取 ENS 主页，可切换到「身份扫描」查看扫描进度或结果。", "The ENS Profile is temporarily unavailable. Switch to Identity Scan to view its progress or result.")) + "</p>";
    }
    root.innerHTML = renderTabs() +
      '<div class="ens-panel" role="tabpanel" id="ens-panel-profile" aria-labelledby="ens-tab-profile">' + profileHtml + "</div>" +
      '<div class="ens-panel ens-panel--scan" role="tabpanel" id="ens-panel-scan" aria-labelledby="ens-tab-scan"><div id="ens-scan-intro"></div></div>';
    var newScan = $("ens-panel-scan");
    scanNodes.forEach(function (n) { if (n.id !== "ens-scan-intro") newScan.appendChild(n); });
    renderScanIntro();
    showTab(state.tab, true);
    bindAvatar();
    bindImages();
  }
  function renderProfile(r) {
    var related = renderRelated(r);
    var posts = renderPosts();
    var gh = renderGithub();
    return '<div class="ens-profile-layout">' + renderSidebar(r) +
          '<div class="ens-stream">' + renderDomain(r) + renderRecords(r) +
            '<div class="ens-extra" id="ens-profile-posts"' + (posts ? "" : " hidden") + ">" + posts + "</div>" +
            '<div class="ens-extra" id="ens-profile-github"' + (gh ? "" : " hidden") + ">" + gh + "</div>" +
            '<section class="ens-card ens-section" id="ens-profile-related" data-ens-section="related"' + (related ? "" : " hidden") + ">" + related + "</section>" +
          "</div>" +
        "</div>";
  }
  var avatarState = {};
  function bindAvatar() {
    var img = els.result && els.result.querySelector(".ens-avatar__img");
    if (!img) return;
    var wrap = img.parentNode;
    function fail() { wrap.classList.add("is-fallback"); }
    var src = img.getAttribute("src");
    img.addEventListener("error", function () { avatarState[src] = "fail"; fail(); });
    img.addEventListener("load", function () {
      if (img.naturalWidth === 0) { avatarState[src] = "fail"; fail(); }
      else { avatarState[src] = "ok"; wrap.classList.add("is-loaded"); }
    });
    if (avatarState[src] === "ok") wrap.classList.add("is-loaded");
    else if (avatarState[src] === "fail") fail();
    else if (img.complete) { if (img.naturalWidth === 0) { avatarState[src] = "fail"; fail(); } else { avatarState[src] = "ok"; wrap.classList.add("is-loaded"); } }
  }
  function showTab(tab, silent) {
    if (tab !== "scan") tab = "profile";
    state.tab = tab;
    ["profile", "scan"].forEach(function (k) {
      var p = $("ens-panel-" + k);
      var b = $("ens-tab-" + k);
      if (p) p.hidden = k !== tab;
      if (b) { b.setAttribute("aria-selected", k === tab ? "true" : "false"); b.tabIndex = k === tab ? 0 : -1; }
    });
    if (tab === "scan") renderScanIntro();
  }

  function setNote(text) {
    var n = $("ens-lookup-note");
    if (!n) return;
    if (!text) { n.hidden = true; n.textContent = ""; }
    else { n.hidden = false; n.textContent = text; }
  }
  function setLookupStatus(text) {
    var s = $("ens-lookup-status");
    if (!s) return;
    if (!text) { s.hidden = true; s.textContent = ""; }
    else { s.hidden = false; s.textContent = text; }
  }
  function setLookupError(html) {
    var e = $("ens-lookup-error");
    if (!e) return;
    if (!html) { e.hidden = true; e.innerHTML = ""; }
    else { e.hidden = false; e.innerHTML = html; }
  }
  function setBusy(busy) {
    var btn = $("scanner-submit");
    var label = $("scanner-submit-label");
    // Always allow a newer query; it supersedes any query still in flight.
    if (btn) btn.disabled = false;
    if (label) label.textContent = t("查询", "Look up");
  }

  async function runLookup(raw, opts) {
    opts = opts || {};
    var input = $("scanner-input");
    var parsed = parseInput(raw);
    setLookupError("");
    if (parsed.error === "empty") {
      setNote("");
      setLookupError('<p class="scanner-error__msg">' + esc(t("请输入 ENS 名称或 0x 地址。", "Enter an ENS name or 0x address.")) + "</p>");
      return;
    }
    if (parsed.error) {
      setNote("");
      setLookupError('<p class="scanner-error__msg">' + esc(parsed.error === "badaddress"
        ? t("地址格式不正确：应为 0x 开头的 40 位十六进制地址。", "Invalid address: expected 0x followed by 40 hex characters.")
        : t("名称格式不正确。", "Invalid name.")) + "</p>");
      return;
    }
    if (parsed.completed) {
      state.completedNote = parsed.value;
      setNote(t("已自动补全为 " + parsed.value, "Auto-completed as " + parsed.value));
    } else {
      state.completedNote = null;
      setNote("");
    }
    if (opts.fillInput && input) input.value = parsed.value;
    var seq = ++state.seq;
    state.loading = true;
    state.related = null;
    state.extra = null;
    state.result = null;
    state.subject = parsed.value;
    state.tab = opts.tab === "scan" ? "scan" : "profile";
    setBusy(true);
    setLookupStatus(t("正在查询 " + parsed.value + "…", "Looking up " + parsed.value + "…"));

    var noAddress = function () {
      if (seq === state.seq && window.OAO && typeof window.OAO.markScanNoAddress === "function") {
        window.OAO.markScanNoAddress(parsed.value);
      }
    };
    try {
      // Start both independent requests in the same turn.
      if (window.OAO && typeof window.OAO.runDeepScan === "function") {
        Promise.resolve(window.OAO.runDeepScan(parsed.value)).catch(function () {});
      }
      var lookupPromise = parsed.kind === "address"
        ? lookupAddress(parsed.value)
        : lookupName(parsed.value, function (addr) {
            if (addr && !addr.value) noAddress();
          });
      renderResult();
      var r = await lookupPromise;
      if (seq !== state.seq) return;
      if (parsed.kind === "name" && r.addressConfirmed && !r.address) noAddress();
      state.result = r;
      state.related = newRelated();
      state.extra = newExtra();
      setLookupStatus("");
      renderResult();
      loadRelated();
      loadExtras();
    } catch (e) {
      if (seq !== state.seq) return;
      setLookupStatus("");
      state.loading = false;
      state.result = null;
      renderResult();
      setLookupError('<p class="scanner-error__msg">' + esc(t("查询失败：公共以太坊节点暂时无法访问，请稍后重试。", "Lookup failed: public Ethereum RPC endpoints are temporarily unreachable. Please try again.")) + "</p>" +
        '<button type="button" class="btn btn--ghost scanner-error__retry" data-lookup-retry="' + esc(parsed.value) + '">' + esc(t("重试", "Retry")) + "</button>");
    } finally {
      if (seq === state.seq) { state.loading = false; setBusy(false); }
    }
  }

  function rerenderLang() {
    setBusy(state.loading);
    if (state.loading && state.subject) setLookupStatus(t("正在查询 " + state.subject + "…", "Looking up " + state.subject + "…"));
    if (state.completedNote) setNote(t("已自动补全为 " + state.completedNote, "Auto-completed as " + state.completedNote));
    if (state.result || state.subject) {
      renderResult();
    } else if ($("ens-panel-scan")) {
      renderScanIntro();
    }
  }

  function onClick(e) {
    var target = e.target;
    if (!target || !target.closest) return;
    var tab = target.closest("[data-ens-tab]");
    if (tab) { showTab(tab.getAttribute("data-ens-tab")); return; }
    var copy = target.closest("[data-copy]");
    if (copy) {
      var val = copy.getAttribute("data-copy");
      var hint = copy.querySelector(".ens-copy__hint");
      var done = function () {
        copy.classList.add("is-copied");
        if (hint) hint.textContent = t("已复制", "Copied");
        setTimeout(function () { copy.classList.remove("is-copied"); if (hint) hint.textContent = t("复制", "Copy"); }, 1400);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(val).then(done, function () { fallbackCopy(val); done(); });
      else { fallbackCopy(val); done(); }
      return;
    }
    var look = target.closest("[data-lookup]");
    if (look) {
      var nm = look.getAttribute("data-lookup");
      runLookup(nm, { fillInput: true });
      var sec = $("scanner");
      if (sec && sec.scrollIntoView) sec.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    var pm = target.closest("[data-posts-more]");
    if (pm) {
      if (state.extra) { state.extra.postsShown += POSTS_PAGE; renderExtras(); }
      return;
    }
    var more = target.closest("[data-related-more]");
    if (more) {
      var kind = more.getAttribute("data-related-more");
      var list = state.related && state.related[kind];
      if (!list) return;
      if (list.items.length > list.shown) { list.shown += PAGE; renderRelatedPanel(); }
      else if (list.more) {
        more.disabled = true;
        var seq = state.seq;
        loadRelatedList(kind, relatedSubject(state.result), true).then(function () {
          if (seq !== state.seq) return;
          list.shown += PAGE;
          renderRelatedPanel();
        });
      }
      return;
    }
    var retry = target.closest("[data-related-retry]");
    if (retry) {
      var k2 = retry.getAttribute("data-related-retry");
      var seq2 = state.seq;
      loadRelatedList(k2, relatedSubject(state.result), false).then(function () { if (seq2 === state.seq) renderRelatedPanel(); });
      return;
    }
    var lr = target.closest("[data-lookup-retry]");
    if (lr) { runLookup(lr.getAttribute("data-lookup-retry")); return; }
    var deep = target.closest("#ens-deep-scan");
    if (deep) {
      var subj = scanSubject();
      if (!subj || deep.disabled) return;
      if (!state.subject) { runLookup(subj); return; }
      if (deepState().status === "running") return;
      if (window.OAO && typeof window.OAO.runDeepScan === "function") window.OAO.runDeepScan(subj);
      return;
    }
  }
  function fallbackCopy(val) {
    try {
      var ta = document.createElement("textarea");
      ta.value = val; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select(); document.execCommand("copy"); document.body.removeChild(ta);
    } catch (e) {}
  }
  function onKey(e) {
    var tab = e.target && e.target.closest && e.target.closest("[data-ens-tab]");
    if (!tab) return;
    var order = ["profile", "scan"];
    var i = order.indexOf(state.tab);
    if (e.key === "ArrowRight") i = (i + 1) % order.length;
    else if (e.key === "ArrowLeft") i = (i + order.length - 1) % order.length;
    else if (e.key === "Home") i = 0;
    else if (e.key === "End") i = order.length - 1;
    else return;
    e.preventDefault();
    showTab(order[i]);
    var b = $("ens-tab-" + order[i]);
    if (b) b.focus();
  }

  function init() {
    els.result = $("ens-lookup");
    var panel = document.querySelector("#scanner .scanner-panel");
    if (!panel) return;
    panel.addEventListener("click", onClick);
    panel.addEventListener("keydown", onKey);
    var form = $("scanner-form");
    if (form) {
      form.addEventListener("submit", function (e) {
        e.preventDefault();
        e.stopImmediatePropagation();
        var input = $("scanner-input");
        runLookup(input ? input.value : "");
      }, true);
    }
    var scanInput = $("scanner-input");
    if (scanInput) {
      ["input", "change"].forEach(function (ev) {
        scanInput.addEventListener(ev, function () {
          if (!state.result && !state.subject) renderScanIntro();
        });
      });
    }
    // Standalone scan tab (before any lookup): allow deep scan straight away.
    renderScanIntro();
    var lastLang = lang();
    new MutationObserver(function () {
      var l = lang();
      if (l !== lastLang) { lastLang = l; rerenderLang(); }
    }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-lang"] });
    window.OAOEnsLookup = {
      version: VERSION,
      lookup: function (q, o) { return runLookup(q, o); },
      showTab: showTab,
      updateScan: updateScan,
      state: state,
      _internals: { parseInput: parseInput, namehash: namehash, decodeContenthash: decodeContenthash }
    };
    if (window.OAO && window.OAO.pendingLookup) {
      var p = window.OAO.pendingLookup;
      window.OAO.pendingLookup = null;
      runLookup(p.value, p.opts || {});
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();

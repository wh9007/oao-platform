#!/usr/bin/env node
/**
 * OAO 本地 AI 统一网关
 *
 * 本地可选网关（默认 127.0.0.1:18771，绝不占用 3001）：
 *   /api/*        -> AnythingLLM (优先 127.0.0.1:3001)
 *   /anythingllm/*-> AnythingLLM
 *   /ollama/*     -> Ollama      (127.0.0.1:11434)
 *   /searxng/*    -> SearXNG     (127.0.0.1:8080)
 *   /search       -> SearXNG
 *
 * AnythingLLM 桌面版固定占用 3001（忽略 SERVER_PORT）。
 * Cloudflare Tunnel：llm.wh9007.dpdns.org -> http://127.0.0.1:3001（桌面版本身）
 * Worker /api 走 Tunnel → AnythingLLM；/ollama 与 /web-search 走各自 Tunnel 域名。
 */
'use strict';

const http = require('http');
const url = require('url');

const HOST = process.env.OAO_GATEWAY_HOST || '127.0.0.1';
const PORT = Number(process.env.OAO_GATEWAY_PORT || 18771);

const SERVICES = {
  anythingllm: {
    base: process.env.OAO_ANYTHINGLLM_UPSTREAM || 'http://127.0.0.1:3001',
    healthPath: '/api/ping',
    label: 'AnythingLLM',
  },
  ollama: {
    base: process.env.OAO_OLLAMA_UPSTREAM || 'http://127.0.0.1:11434',
    healthPath: '/api/tags',
    label: 'Ollama',
  },
  searxng: {
    base: process.env.OAO_SEARXNG_UPSTREAM || 'http://127.0.0.1:8080',
    healthPath: '/search?q=test&format=json',
    label: 'SearXNG',
  },
};

function corsHeaders(extra) {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': '*',
    'Access-Control-Max-Age': '86400',
    ...extra,
  };
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, corsHeaders({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  }));
  res.end(body);
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 80 * 1024 * 1024) {
        reject(new Error('request_body_too_large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function probeService(service) {
  return new Promise((resolve) => {
    const target = new url.URL(service.healthPath, service.base);
    const req = http.request(target, {
      method: 'GET',
      timeout: 1800,
      headers: {
        Accept: 'application/json,text/plain,*/*',
        'User-Agent': 'OAO-AI-Gateway-Health/1.0',
      },
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        resolve({
          ok: res.statusCode >= 200 && res.statusCode < 500,
          status: res.statusCode,
        });
      });
    });
    req.on('timeout', () => {
      req.destroy(new Error('probe_timeout'));
      resolve({ ok: false, status: 0 });
    });
    req.on('error', () => resolve({ ok: false, status: 0 }));
    req.end();
  });
}

function normalizeSearchResults(data) {
  const raw = data?.results || data?.organic || data?.items || [];
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => ({
    title: String(item.title || item.name || '').trim(),
    content: String(item.content || item.snippet || item.description || '').trim(),
    url: String(item.url || item.link || '').trim(),
  })).filter((item) => item.url && (item.title || item.content));
}

function handleLocalWebSearch(req, res) {
  const source = new url.URL(req.url, `http://${HOST}:${PORT}`);
  const query = String(source.searchParams.get('q') || source.searchParams.get('query') || '').trim();
  if (!query) {
    sendJson(res, 400, { error: 'query_required', hint: 'Use ?q=your+search' });
    return;
  }

  const searx = new url.URL('/search', SERVICES.searxng.base);
  searx.searchParams.set('q', query);
  searx.searchParams.set('format', 'json');
  searx.searchParams.set('language', source.searchParams.get('lang') || 'zh-CN');
  searx.searchParams.set('categories', source.searchParams.get('categories') || 'general');
  if (source.searchParams.get('engines')) searx.searchParams.set('engines', source.searchParams.get('engines'));
  if (source.searchParams.get('time_range')) searx.searchParams.set('time_range', source.searchParams.get('time_range'));

  const proxyReq = http.request(searx, {
    method: 'GET',
    timeout: 20000,
    headers: {
      Accept: 'application/json',
      'User-Agent': 'OAO-AI-Gateway-Search/1.0',
    },
  }, (proxyRes) => {
    const chunks = [];
    proxyRes.on('data', (c) => chunks.push(c));
    proxyRes.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      let data = {};
      try { data = JSON.parse(text); } catch (_) {}
      const results = normalizeSearchResults(data);
      if (proxyRes.statusCode >= 200 && proxyRes.statusCode < 300 && results.length) {
        sendJson(res, 200, { ok: true, query, engine: 'searxng', count: results.length, results });
        return;
      }
      sendJson(res, 502, {
        error: 'searxng_unavailable',
        hint: '本机 SearXNG 未运行。可双击 OAO服务器.bat，或改用页面内 Wikipedia/DuckDuckGo 回退。',
        query,
        results: [],
      });
    });
  });
  proxyReq.on('timeout', () => {
    proxyReq.destroy();
    if (!res.headersSent) {
      sendJson(res, 502, { error: 'searxng_timeout', results: [] });
    }
  });
  proxyReq.on('error', () => {
    if (!res.headersSent) {
      sendJson(res, 502, {
        error: 'searxng_unreachable',
        hint: '本机 SearXNG (:8080) 未启动',
        results: [],
      });
    }
  });
  proxyReq.end();
}

async function handleHealth(res) {
  const [anythingllm, ollama, searxng] = await Promise.all([
    probeService(SERVICES.anythingllm),
    probeService(SERVICES.ollama),
    probeService(SERVICES.searxng),
  ]);
  const allUp = anythingllm.ok && ollama.ok && searxng.ok;
  sendJson(res, allUp ? 200 : 200, {
    ok: true,
    service: 'oao-ai-gateway',
    version: 1,
    gatewayPort: PORT,
    anythingllm,
    ollama,
    searxng,
    ready: allUp,
  });
}

function proxyTo(req, res, targetBase, stripPrefix) {
  const source = new url.URL(req.url, `http://${HOST}:${PORT}`);
  let pathname = source.pathname || '/';

  if (stripPrefix) {
    if (pathname === stripPrefix || pathname === `${stripPrefix}/`) {
      pathname = '/';
    } else if (pathname.startsWith(`${stripPrefix}/`)) {
      pathname = pathname.slice(stripPrefix.length);
    } else {
      sendJson(res, 404, { error: 'not_found' });
      return;
    }
  }

  const target = new url.URL(targetBase);
  target.pathname = pathname;
  target.search = source.search;

  const headers = { ...req.headers };
  delete headers.host;
  delete headers.connection;
  delete headers['content-length'];
  delete headers['cf-connecting-ip'];

  const doProxy = (body) => {
    const proxyReq = http.request(target, {
      method: req.method,
      headers,
      timeout: 180000,
    }, (proxyRes) => {
      const responseHeaders = corsHeaders(proxyRes.headers);
      delete responseHeaders['content-length'];
      res.writeHead(proxyRes.statusCode || 502, responseHeaders);
      proxyRes.pipe(res);
    });

    proxyReq.on('timeout', () => {
      proxyReq.destroy(new Error('upstream_timeout'));
    });
    proxyReq.on('error', (err) => {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      sendJson(res, 502, {
        error: 'upstream_unreachable',
        message: err?.message || 'upstream error',
        target: target.toString(),
      });
    });

    if (body) proxyReq.write(body);
    proxyReq.end();
  };

  if (req.method === 'GET' || req.method === 'HEAD') {
    doProxy(null);
    return;
  }

  readRequestBody(req)
    .then(doProxy)
    .catch((err) => {
      if (!res.headersSent) {
        sendJson(res, 413, { error: 'request_body_too_large', message: err?.message });
      }
    });
}

const server = http.createServer((req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, corsHeaders());
    res.end();
    return;
  }

  const pathname = new url.URL(req.url, `http://${HOST}:${PORT}`).pathname;

  if (pathname === '/health' || pathname === '/gateway/health') {
    handleHealth(res);
    return;
  }

  if (pathname === '/web-search') {
    handleLocalWebSearch(req, res);
    return;
  }

  if (pathname === '/' || pathname === '/gateway') {
    sendJson(res, 200, {
      service: 'oao-ai-gateway',
      status: 'online',
      endpoints: [
        '/health',
        '/web-search',
        '/api/*',
        '/anythingllm/*',
        '/ollama/*',
        '/searxng/*',
        '/search',
      ],
    });
    return;
  }

  if (pathname.startsWith('/api/') || pathname === '/api') {
    proxyTo(req, res, SERVICES.anythingllm.base, '');
    return;
  }

  if (pathname.startsWith('/anythingllm/') || pathname === '/anythingllm') {
    proxyTo(req, res, SERVICES.anythingllm.base, '/anythingllm');
    return;
  }

  if (pathname.startsWith('/ollama/') || pathname === '/ollama') {
    proxyTo(req, res, SERVICES.ollama.base, '/ollama');
    return;
  }

  if (pathname.startsWith('/searxng/') || pathname === '/searxng') {
    proxyTo(req, res, SERVICES.searxng.base, '/searxng');
    return;
  }

  if (pathname === '/search' || pathname.startsWith('/search/')) {
    proxyTo(req, res, SERVICES.searxng.base, '');
    return;
  }

  sendJson(res, 404, { error: 'not_found' });
});

server.on('error', (err) => {
  console.error(`[OAO AI Gateway] listen failed on ${HOST}:${PORT}:`, err.message);
  process.exitCode = 1;
});

server.listen(PORT, HOST, () => {
  console.log(`[OAO AI Gateway] http://${HOST}:${PORT}`);
  console.log('[OAO AI Gateway] AnythingLLM ->', SERVICES.anythingllm.base);
  console.log('[OAO AI Gateway] Ollama       ->', SERVICES.ollama.base);
  console.log('[OAO AI Gateway] SearXNG      ->', SERVICES.searxng.base);
});

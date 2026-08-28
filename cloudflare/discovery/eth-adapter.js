/**
 * Eth / ENS Discovery Adapter
 * Discovers candidate .eth names from verifiable channels, then classifies accessibility.
 * Does NOT invent domains. Does NOT treat "registered" as "has a website".
 */

import { normalizeEnsName, assertSafeHttpUrl } from './normalize.js';

const ENS_NAME_RE = /\b([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.eth)\b/gi;

export async function collectEthCandidates(env, options = {}) {
  const limit = Math.min(40, Math.max(5, options.limit || 20));
  const found = new Map();

  const seed = String(env.ETH_DISCOVERY_SEED || '')
    .split(/[\s,]+/)
    .map(normalizeEnsName)
    .filter(Boolean);
  for (const name of seed) {
    upsert(found, {
      ensName: name,
      sourceType: 'ENS',
      sourceUrl: 'env:ETH_DISCOVERY_SEED',
      sourceEvidence: 'Configured ENS seed list',
      discoverReason: '来自管理员配置的 ENS 种子列表。',
    });
  }

  const searchHits = await searchEthViaWebSearch(env, options);
  for (const hit of searchHits) {
    upsert(found, hit);
  }

  const list = [...found.values()].slice(0, limit);
  const enriched = [];
  for (const item of list) {
    enriched.push(await enrichEnsCandidate(item));
  }
  return {
    ok: true,
    channel: 'ETH',
    collected: enriched.length,
    candidates: enriched,
    notes: searchHits.length
      ? 'ENS names extracted from web-search results and/or seed list.'
      : (seed.length ? 'Only seed list used (web-search returned no .eth).' : 'No ENS sources produced candidates.'),
  };
}

function upsert(map, item) {
  const name = normalizeEnsName(item.ensName);
  if (!name) return;
  if (map.has(name)) {
    const prev = map.get(name);
    map.set(name, {
      ...prev,
      ...item,
      ensName: name,
      sourceEvidence: [prev.sourceEvidence, item.sourceEvidence].filter(Boolean).join(' | ').slice(0, 800),
    });
    return;
  }
  map.set(name, { ...item, ensName: name });
}

async function searchEthViaWebSearch(env, options) {
  const queries = [
    '".eth" website web3',
    'ENS domain website .eth',
    'site:.limo ethereum name service',
  ];
  const out = [];
  const origin = String(env.LOCAL_AI_ORIGIN || env.LLM_ORIGIN || '').replace(/\/$/, '');
  const serperKey = env.SERPER_API_KEY || '';

  for (const q of queries) {
    let results = [];
    if (origin) {
      try {
        const url = new URL('/searxng/search', origin);
        url.searchParams.set('q', q);
        url.searchParams.set('format', 'json');
        const res = await fetch(url.toString(), {
          headers: { Accept: 'application/json', 'User-Agent': 'OAO-Discovery/1.0' },
          signal: AbortSignal.timeout(12000),
        });
        if (res.ok) {
          const data = await res.json();
          results = (data.results || []).slice(0, 10);
        }
      } catch (_) { /* fall through */ }
    }
    if (!results.length && serperKey) {
      try {
        const res = await fetch('https://google.serper.dev/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-API-KEY': serperKey },
          body: JSON.stringify({ q, num: 10 }),
          signal: AbortSignal.timeout(12000),
        });
        if (res.ok) {
          const data = await res.json();
          results = (data.organic || []).map((r) => ({
            title: r.title,
            content: r.snippet,
            url: r.link,
          }));
        }
      } catch (_) { /* ignore */ }
    }

    for (const r of results) {
      const blob = `${r.title || ''} ${r.content || ''} ${r.url || ''}`;
      const names = extractEnsNames(blob);
      for (const name of names) {
        out.push({
          ensName: name,
          title: String(r.title || '').slice(0, 120),
          description: String(r.content || '').slice(0, 280),
          sourceType: 'ENS',
          sourceUrl: String(r.url || ''),
          sourceEvidence: `Web search query: ${q}`,
          discoverReason: '从可验证的网络搜索结果中提取到 .eth 域名，并进入 ENS 解析检查。',
        });
      }
      const fromUrl = normalizeEnsName(String(r.url || '').replace(/\.limo(\/|$)/i, '.eth$1'));
      if (fromUrl) {
        out.push({
          ensName: fromUrl,
          title: String(r.title || '').slice(0, 120),
          description: String(r.content || '').slice(0, 280),
          sourceType: 'ENS',
          sourceUrl: String(r.url || ''),
          sourceEvidence: `Web search URL mapped to ENS: ${q}`,
          discoverReason: '搜索结果 URL 映射为 .eth，并进入 ENS 解析检查。',
        });
      }
    }
    if (options.fast && out.length >= 15) break;
  }
  return out;
}

function extractEnsNames(text) {
  const set = new Set();
  const s = String(text || '');
  let m;
  ENS_NAME_RE.lastIndex = 0;
  while ((m = ENS_NAME_RE.exec(s))) {
    const n = normalizeEnsName(m[1]);
    if (n) set.add(n);
  }
  return [...set];
}

async function enrichEnsCandidate(item) {
  const name = item.ensName;
  const limo = `https://${name}.limo/`;
  const safe = assertSafeHttpUrl(limo);
  let siteStatus = 'UNKNOWN';
  let resolution = { target: limo, contenthash: null, httpStatus: null };
  let title = item.title || '';
  let description = item.description || '';

  if (!safe.ok) {
    return {
      ...item,
      url: name,
      domain: name,
      siteStatus: 'UNKNOWN',
      resolution,
      confidence: 0.35,
    };
  }

  try {
    const res = await fetch(safe.url, {
      method: 'GET',
      redirect: 'follow',
      headers: { 'User-Agent': 'OAO-Discovery/1.0', Accept: 'text/html' },
      signal: AbortSignal.timeout(8000),
    });
    resolution.httpStatus = res.status;
    resolution.finalUrl = res.url;
    if (res.ok) {
      const html = (await res.text()).slice(0, 80000);
      const scraped = scrapeMeta(html);
      if (scraped.title) title = scraped.title;
      if (scraped.description) description = scraped.description;
      siteStatus = scraped.hasContent ? 'CONTENT_ACCESSIBLE' : 'WEB_ACCESSIBLE';
      resolution.contenthash = scraped.ipfsHint || null;
    } else if (res.status >= 300 && res.status < 400) {
      siteStatus = 'DOMAIN_WITH_RESOLUTION';
    } else {
      siteStatus = 'DOMAIN_WITH_RESOLUTION';
    }
  } catch (_) {
    // limo failed — try ensideas resolve for existence signal only
    try {
      const er = await fetch(`https://api.ensideas.com/ens/resolve/${encodeURIComponent(name)}`, {
        headers: { Accept: 'application/json', 'User-Agent': 'OAO-Discovery/1.0' },
        signal: AbortSignal.timeout(6000),
      });
      if (er.ok) {
        const data = await er.json();
        resolution.ensideas = {
          address: data.address || data.addr || null,
          avatar: data.avatar || null,
        };
        siteStatus = data.address ? 'DOMAIN_WITH_RESOLUTION' : 'DOMAIN_ONLY';
      } else {
        siteStatus = 'UNKNOWN';
      }
    } catch (_) {
      siteStatus = 'UNKNOWN';
    }
  }

  const confidence =
    siteStatus === 'CONTENT_ACCESSIBLE' ? 0.88 :
    siteStatus === 'WEB_ACCESSIBLE' ? 0.8 :
    siteStatus === 'DOMAIN_WITH_RESOLUTION' ? 0.55 :
    siteStatus === 'DOMAIN_ONLY' ? 0.35 : 0.3;

  return {
    ...item,
    ensName: name,
    url: siteStatus.startsWith('WEB') || siteStatus === 'CONTENT_ACCESSIBLE' ? limo : name,
    domain: name,
    title: title || name,
    description,
    siteStatus,
    resolution,
    confidence,
    categoryHint: guessCategory(`${title} ${description}`),
  };
}

function scrapeMeta(html) {
  const title =
    match1(html, /<title[^>]*>([^<]{1,200})<\/title>/i) ||
    match1(html, /property=["']og:title["'][^>]*content=["']([^"']+)["']/i) ||
    match1(html, /content=["']([^"']+)["'][^>]*property=["']og:title["']/i) ||
    '';
  const description =
    match1(html, /name=["']description["'][^>]*content=["']([^"']+)["']/i) ||
    match1(html, /content=["']([^"']+)["'][^>]*name=["']description["']/i) ||
    match1(html, /property=["']og:description["'][^>]*content=["']([^"']+)["']/i) ||
    '';
  const ipfsHint =
    match1(html, /ipfs:\/\/([a-zA-Z0-9]+)/) ||
    match1(html, /\/ipfs\/([a-zA-Z0-9]+)/) ||
    '';
  const textLen = String(html || '').replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ').trim().length;
  return {
    title: decodeHtml(title).slice(0, 160),
    description: decodeHtml(description).slice(0, 400),
    ipfsHint: ipfsHint || null,
    hasContent: textLen > 80 || !!(title || description),
  };
}

function match1(html, re) {
  const m = String(html || '').match(re);
  return m ? String(m[1] || '').trim() : '';
}

function decodeHtml(s) {
  return String(s || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

function guessCategory(text) {
  const t = String(text || '').toLowerCase();
  if (/\bagent\b|智能体/.test(t)) return 'Agent';
  if (/\bai\b|人工智能|大模型|llm/.test(t)) return 'AI';
  if (/defi|swap|dex|lending/.test(t)) return 'DeFi';
  if (/nft|opensea|collectible/.test(t)) return 'NFT';
  if (/metaverse|decentraland|sandbox|虚拟/.test(t)) return 'Metaverse';
  if (/ens|ethereum name/.test(t)) return 'ENS';
  if (/wallet|metamask/.test(t)) return 'Tool';
  if (/dao|community|社区/.test(t)) return 'Community';
  if (/news|media|资讯/.test(t)) return 'Media';
  if (/web3|blockchain|链/.test(t)) return 'Web3';
  return 'Other';
}

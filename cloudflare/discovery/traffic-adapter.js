/**
 * Traffic Ranking Discovery Adapter
 * Uses only verifiable ranking sources. Never invents traffic numbers.
 * Default: Tranco List (research ranking aggregating multiple providers).
 * Optional: TRAFFIC_RANKING_CSV_URL (CSV: rank,domain) for admin-configured source.
 */

import { assertSafeHttpUrl, canonicalizeWebsite } from './normalize.js';

export async function collectTrafficCandidates(env, options = {}) {
  const topN = Math.min(20, Math.max(1, options.topN || 20));
  const customUrl = String(env.TRAFFIC_RANKING_CSV_URL || '').trim();

  if (customUrl) {
    const parsed = await fetchRankingCsv(customUrl, topN, 'ADMIN_CONFIGURED');
    if (!parsed.ok) {
      return {
        ok: false,
        channel: 'TRAFFIC',
        error: parsed.error,
        message: parsed.message,
        candidates: [],
      };
    }
    return {
      ok: true,
      channel: 'TRAFFIC',
      source: parsed.source,
      sourceUrl: customUrl,
      collected: parsed.candidates.length,
      candidates: parsed.candidates,
      notes: 'Loaded from TRAFFIC_RANKING_CSV_URL. Not fabricated.',
    };
  }

  // Verifiable default: Tranco daily list (not search-engine rank)
  const tranco = await fetchTrancoTop(topN);
  if (!tranco.ok) {
    return {
      ok: false,
      channel: 'TRAFFIC',
      error: tranco.error,
      message: tranco.message || 'Traffic source unavailable. Configure TRAFFIC_RANKING_CSV_URL or retry later.',
      candidates: [],
      notes: 'Refusing to invent traffic data.',
    };
  }

  return {
    ok: true,
    channel: 'TRAFFIC',
    source: 'TRANCO',
    sourceUrl: tranco.sourceUrl,
    collected: tranco.candidates.length,
    candidates: tranco.candidates,
    notes: 'Global top-N from Tranco list (verifiable third-party ranking). Burst ranking requires TRAFFIC_BURST_CSV_URL.',
  };
}

async function fetchTrancoTop(topN) {
  try {
    const metaRes = await fetch('https://tranco-list.eu/api/lists/date/latest', {
      headers: { Accept: 'application/json', 'User-Agent': 'OAO-Discovery/1.0' },
      signal: AbortSignal.timeout(10000),
    });
    if (!metaRes.ok) {
      return { ok: false, error: 'tranco_meta_failed', message: `Tranco meta HTTP ${metaRes.status}` };
    }
    const meta = await metaRes.json();
    const listId = meta.list_id || meta.listId || meta.id;
    if (!listId) {
      return { ok: false, error: 'tranco_list_id_missing', message: 'Tranco latest list_id missing' };
    }
    // Full list is huge; download a capped list when available
    const downloadUrl = `https://tranco-list.eu/download/${listId}/${Math.max(topN, 100)}`;
    const safe = assertSafeHttpUrl(downloadUrl);
    if (!safe.ok) return { ok: false, error: 'ssrf_blocked', message: safe.error };

    const res = await fetch(safe.url, {
      headers: { Accept: 'text/csv,text/plain,*/*', 'User-Agent': 'OAO-Discovery/1.0' },
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) {
      return { ok: false, error: 'tranco_download_failed', message: `Tranco download HTTP ${res.status}` };
    }
    const text = await res.text();
    const candidates = parseRankCsv(text, topN).map((row) => ({
      ...row,
      sourceType: 'TRAFFIC',
      sourceUrl: downloadUrl,
      sourceEvidence: `Tranco list ${listId} rank ${row.trafficRank}`,
      discoverReason: `进入 Tranco 全球排名前 ${topN}（可验证第三方流量聚合榜，非搜索引擎排名猜测）。`,
      siteStatus: 'UNKNOWN',
      confidence: 0.75,
    }));
    return { ok: true, sourceUrl: downloadUrl, candidates };
  } catch (err) {
    return { ok: false, error: 'tranco_exception', message: err?.message || String(err) };
  }
}

async function fetchRankingCsv(url, topN, sourceLabel) {
  const safe = assertSafeHttpUrl(url);
  if (!safe.ok) return { ok: false, error: 'ssrf_blocked', message: safe.error };
  try {
    const res = await fetch(safe.url, {
      headers: { Accept: 'text/csv,text/plain,*/*', 'User-Agent': 'OAO-Discovery/1.0' },
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) return { ok: false, error: 'ranking_fetch_failed', message: `HTTP ${res.status}` };
    const text = await res.text();
    const candidates = parseRankCsv(text, topN).map((row) => ({
      ...row,
      sourceType: 'TRAFFIC',
      sourceUrl: url,
      sourceEvidence: `${sourceLabel} rank ${row.trafficRank}`,
      discoverReason: `来自管理员配置的流量/排名数据源，当前名次 ${row.trafficRank}。`,
      siteStatus: 'UNKNOWN',
      confidence: 0.7,
    }));
    if (!candidates.length) {
      return { ok: false, error: 'ranking_csv_empty', message: 'CSV parsed but no domains found' };
    }
    return { ok: true, source: sourceLabel, candidates };
  } catch (err) {
    return { ok: false, error: 'ranking_exception', message: err?.message || String(err) };
  }
}

function parseRankCsv(text, topN) {
  const lines = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
  const out = [];
  for (const line of lines) {
    if (/^rank[,;\s]*domain/i.test(line) || /^#,?domain/i.test(line)) continue;
    const parts = line.split(/[,;\t]/).map((p) => p.trim().replace(/^"|"$/g, ''));
    if (parts.length < 2) continue;
    let rank = parseInt(parts[0], 10);
    let domain = parts[1];
    if (!Number.isFinite(rank) && Number.isFinite(parseInt(parts[1], 10))) {
      domain = parts[0];
      rank = parseInt(parts[1], 10);
    }
    if (!domain || !Number.isFinite(rank)) continue;
    domain = domain.replace(/^https?:\/\//i, '').replace(/\/.*$/, '').replace(/^www\./i, '').toLowerCase();
    if (!domain || domain.includes(' ')) continue;
    const canon = canonicalizeWebsite(`https://${domain}`);
    if (!canon.primaryKey || canon.entityType === 'INVALID') continue;
    out.push({
      domain: canon.domain,
      url: canon.canonicalUrl,
      title: canon.domain,
      description: '',
      trafficRank: rank,
      primaryKeyHint: canon.primaryKey,
    });
    if (out.length >= topN) break;
  }
  return out;
}

/**
 * Optional light probe — only after ranking/dedup filtering.
 */
export async function probeWebsite(url) {
  const safe = assertSafeHttpUrl(url);
  if (!safe.ok) return { siteStatus: 'BLOCKED', error: safe.error };
  try {
    const res = await fetch(safe.url, {
      method: 'GET',
      redirect: 'follow',
      headers: { 'User-Agent': 'OAO-Discovery/1.0', Accept: 'text/html' },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return { siteStatus: res.status === 403 ? 'BLOCKED' : 'OFFLINE', httpStatus: res.status };
    const html = (await res.text()).slice(0, 60000);
    const title = (html.match(/<title[^>]*>([^<]{1,200})<\/title>/i) || [])[1] || '';
    const description =
      (html.match(/name=["']description["'][^>]*content=["']([^"']+)["']/i) || [])[1] ||
      (html.match(/content=["']([^"']+)["'][^>]*name=["']description["']/i) || [])[1] ||
      '';
    return {
      siteStatus: 'WEB_ACCESSIBLE',
      httpStatus: res.status,
      finalUrl: res.url,
      title: decode(title).slice(0, 160),
      description: decode(description).slice(0, 400),
    };
  } catch (err) {
    const msg = err?.name === 'TimeoutError' ? 'TIMEOUT' : 'OFFLINE';
    return { siteStatus: msg, error: err?.message || String(err) };
  }
}

function decode(s) {
  return String(s || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .trim();
}

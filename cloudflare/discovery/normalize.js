/**
 * Discovery URL / domain / ENS canonicalization (rules layer — not AI).
 */

const TRACKING_PARAMS = new Set([
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content',
  'gclid', 'fbclid', 'mc_cid', 'mc_eid', 'ref', 'ref_src',
]);

export function normalizeEnsName(raw) {
  const s = String(raw || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (!s.endsWith('.eth')) return '';
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\.eth$/.test(s)) return '';
  return s;
}

export function isPrivateOrLocalHost(hostname) {
  const h = String(hostname || '').toLowerCase();
  if (!h) return true;
  if (h === 'localhost' || h === '0.0.0.0' || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (h === 'metadata.google.internal') return true;
  if (h === '[::1]' || h === '::1') return true;
  const ipv4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const a = ipv4.slice(1).map(Number);
    if (a.some((n) => n > 255)) return true;
    if (a[0] === 10) return true;
    if (a[0] === 127) return true;
    if (a[0] === 0) return true;
    if (a[0] === 169 && a[1] === 254) return true;
    if (a[0] === 172 && a[1] >= 16 && a[1] <= 31) return true;
    if (a[0] === 192 && a[1] === 168) return true;
    if (a[0] === 100 && a[1] >= 64 && a[1] <= 127) return true; // CGNAT
  }
  return false;
}

/**
 * Validate URL for outbound fetch (SSRF guard).
 * Returns { ok, url, error }.
 */
export function assertSafeHttpUrl(raw, options = {}) {
  const allowEthLimo = options.allowEthLimo !== false;
  let input = String(raw || '').trim();
  if (!input) return { ok: false, error: 'empty_url' };

  const ens = normalizeEnsName(input);
  if (ens) {
    if (!allowEthLimo) return { ok: false, error: 'ens_not_http' };
    input = `https://${ens}.limo/`;
  }

  let u;
  try {
    u = new URL(input.includes('://') ? input : `https://${input}`);
  } catch (_) {
    return { ok: false, error: 'invalid_url' };
  }

  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    return { ok: false, error: 'protocol_not_allowed' };
  }
  if (isPrivateOrLocalHost(u.hostname)) {
    return { ok: false, error: 'ssrf_blocked_host' };
  }
  return { ok: true, url: u.toString(), hostname: u.hostname };
}

/**
 * Canonical website key (Domain Entity). Strips tracking + www + default ports.
 * Paths are ignored for V1 Domain Entity primaryKey.
 */
export function canonicalizeWebsite(raw) {
  const ens = normalizeEnsName(raw);
  if (ens) {
    return {
      entityType: 'ENS',
      primaryKey: ens,
      ensName: ens,
      domain: ens,
      canonicalUrl: `https://${ens}.limo/`,
      displayUrl: ens,
    };
  }

  const safe = assertSafeHttpUrl(raw);
  if (!safe.ok) {
    return {
      entityType: 'INVALID',
      primaryKey: '',
      error: safe.error,
      raw: String(raw || ''),
    };
  }

  const u = new URL(safe.url);
  let host = u.hostname.toLowerCase();
  if (host.startsWith('www.')) host = host.slice(4);
  if ((u.protocol === 'https:' && u.port === '443') || (u.protocol === 'http:' && u.port === '80')) {
    u.port = '';
  }
  u.hash = '';
  [...u.searchParams.keys()].forEach((k) => {
    if (TRACKING_PARAMS.has(k.toLowerCase())) u.searchParams.delete(k);
  });

  const canonicalUrl = `https://${host}/`;
  return {
    entityType: 'WEB',
    primaryKey: host,
    ensName: '',
    domain: host,
    canonicalUrl,
    displayUrl: `https://${host}`,
    pathKept: false,
  };
}

export function parseNavCsv(text) {
  const raw = String(text || '').replace(/^\uFEFF/, '');
  const idx = raw.indexOf('ID,');
  const csv = (idx >= 0 ? raw.slice(idx) : raw).trim();
  const lines = csv.split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) return [];

  const records = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]);
    if (cols.length < 4) continue;
    const id = String(cols[0] || '').trim();
    const category = String(cols[1] || '').trim();
    const name = String(cols[2] || '').trim();
    const url = String(cols[3] || '').trim();
    const description = String(cols[4] || '').trim();
    const email = String(cols[5] || '').trim();
    if (!name && !url) continue;
    const canon = canonicalizeWebsite(url || name);
    records.push({
      sheetId: id,
      category,
      name,
      url,
      description,
      email,
      primaryKey: canon.primaryKey || '',
      entityType: canon.entityType,
      ensName: canon.ensName || '',
      domain: canon.domain || '',
      canonicalUrl: canon.canonicalUrl || '',
    });
  }
  return records;
}

function splitCsvLine(line) {
  const out = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

export function buildExistingIndex(records) {
  const byKey = new Map();
  for (const r of records) {
    if (!r.primaryKey) continue;
    if (!byKey.has(r.primaryKey)) byKey.set(r.primaryKey, r);
  }
  return byKey;
}

export function computeChangeSet(existing, next) {
  const fields = [
    ['name', 'title'],
    ['url', 'url'],
    ['description', 'description'],
    ['category', 'category'],
  ];
  const changes = [];
  for (const [ek, nk] of fields) {
    const oldVal = String(existing?.[ek] || '').trim();
    const newVal = String(next?.[nk] || '').trim();
    if (!newVal) continue;
    if (oldVal && normalizeLoose(oldVal) === normalizeLoose(newVal)) continue;
    if (!oldVal && newVal) {
      changes.push({ field: ek, old: oldVal, new: newVal, kind: 'fill' });
      continue;
    }
    if (oldVal !== newVal) {
      changes.push({ field: ek, old: oldVal, new: newVal, kind: 'update' });
    }
  }
  return changes;
}

function normalizeLoose(s) {
  return String(s || '').trim().toLowerCase().replace(/\/+$/, '');
}

export function scoreQuality(candidate) {
  let score = 40;
  if (candidate.url || candidate.ensName) score += 15;
  if (candidate.title) score += 10;
  if (candidate.description && candidate.description.length > 12) score += 10;
  if (candidate.category) score += 5;
  if (candidate.siteStatus === 'WEB_ACCESSIBLE' || candidate.siteStatus === 'CONTENT_ACCESSIBLE') score += 15;
  if (candidate.sourceType === 'TRAFFIC' || candidate.sourceType === 'ENS') score += 5;
  if (candidate.confidence >= 0.8) score += 5;
  if (candidate.siteStatus === 'DOMAIN_ONLY') score -= 15;
  return Math.max(0, Math.min(100, score));
}

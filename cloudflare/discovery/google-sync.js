/**
 * Google Sheet read + approved write (Apps Script webhook) + verify.
 * Sheet schema (unchanged):
 *   ID, 网站类型, 网站名称, 网址, 网站说明, 联系邮箱
 */

import { FALLBACK_NAV_CSV } from '../nav-sites-fallback.js';
import { parseNavCsv, canonicalizeWebsite } from './normalize.js';

const SHEET_CSV_URL =
  'https://docs.google.com/spreadsheets/d/e/2PACX-1vQ1uVxG3qUwmeb5PznGovM2I8GlfYdESGdwEB_TaYqn7jTT8-syGlhHHrVnNxct94GVv-60Y1m7B-Ro/pub?gid=0&single=true&output=csv';

export async function loadOfficialNavRecords(env) {
  const extractCsv = (raw) => {
    const text = String(raw || '').replace(/^\uFEFF/, '');
    const idx = text.indexOf('ID,');
    return (idx >= 0 ? text.slice(idx) : text).trim();
  };
  const isCsv = (text) => text.indexOf('ID,') === 0 && text.indexOf(',') > 0 && text[0] !== '<' && text[0] !== '{';

  const urls = [SHEET_CSV_URL, 'https://r.jina.ai/' + SHEET_CSV_URL];
  for (const url of urls) {
    try {
      const res = await fetch(url, {
        headers: {
          Accept: 'text/csv,text/plain,*/*',
          'User-Agent': 'OAO-Discovery/1.0',
        },
        signal: AbortSignal.timeout(12000),
      });
      const text = extractCsv(await res.text());
      if (res.ok && isCsv(text)) {
        return { ok: true, source: url.startsWith('https://r.jina.ai') ? 'jina' : 'google_publish', records: parseNavCsv(text) };
      }
    } catch (_) { /* next */ }
  }

  const fallback = extractCsv(FALLBACK_NAV_CSV);
  if (isCsv(fallback)) {
    return { ok: true, source: 'fallback_csv', records: parseNavCsv(fallback), warning: 'live_sheet_unreachable_used_fallback' };
  }
  return { ok: false, error: 'nav_sheet_unreachable', records: [] };
}

/**
 * Append one row via Apps Script web app.
 * Body: { secret, row: { category, name, url, description, email } }
 */
export async function appendOfficialNavRow(env, row) {
  const endpoint = String(env.GOOGLE_SHEET_APPEND_URL || '').trim();
  const secret = String(env.GOOGLE_SHEET_APPEND_SECRET || '').trim();
  if (!endpoint) {
    return {
      ok: false,
      error: 'sheet_write_not_configured',
      message: 'Set GOOGLE_SHEET_APPEND_URL (Apps Script web app) and GOOGLE_SHEET_APPEND_SECRET secrets.',
    };
  }

  const payload = {
    secret,
    action: 'append',
    row: {
      category: String(row.category || 'Other').slice(0, 80),
      name: String(row.name || row.title || '').slice(0, 120),
      url: String(row.url || '').slice(0, 500),
      description: String(row.description || '').slice(0, 500),
      email: String(row.email || '').slice(0, 120),
      sourceType: String(row.sourceType || ''),
      sourceUrl: String(row.sourceUrl || ''),
      discoveredAt: String(row.discoveredAt || new Date().toISOString()),
    },
  };

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'OAO-Discovery/1.0' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(20000),
    });
    const text = await res.text();
    let data = {};
    try { data = JSON.parse(text); } catch (_) { data = { raw: text.slice(0, 300) }; }
    if (!res.ok || data.ok === false) {
      return {
        ok: false,
        error: 'sheet_append_failed',
        message: data.message || data.error || `HTTP ${res.status}`,
        detail: data,
      };
    }
    return { ok: true, write: data };
  } catch (err) {
    return { ok: false, error: 'sheet_append_exception', message: err?.message || String(err) };
  }
}

/**
 * Update existing row via Apps Script (match by primaryKey / url / ens).
 */
export async function updateOfficialNavRow(env, row) {
  const endpoint = String(env.GOOGLE_SHEET_APPEND_URL || '').trim();
  const secret = String(env.GOOGLE_SHEET_APPEND_SECRET || '').trim();
  if (!endpoint) {
    return {
      ok: false,
      error: 'sheet_write_not_configured',
      message: 'Set GOOGLE_SHEET_APPEND_URL and GOOGLE_SHEET_APPEND_SECRET secrets.',
    };
  }
  const payload = {
    secret,
    action: 'update',
    match: {
      primaryKey: row.primaryKey,
      url: row.url,
      sheetId: row.existingSheetId || '',
    },
    row: {
      category: String(row.category || '').slice(0, 80),
      name: String(row.name || row.title || '').slice(0, 120),
      url: String(row.url || '').slice(0, 500),
      description: String(row.description || '').slice(0, 500),
      email: String(row.email || '').slice(0, 120),
    },
  };
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'OAO-Discovery/1.0' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(20000),
    });
    const text = await res.text();
    let data = {};
    try { data = JSON.parse(text); } catch (_) { data = { raw: text.slice(0, 300) }; }
    if (!res.ok || data.ok === false) {
      return {
        ok: false,
        error: 'sheet_update_failed',
        message: data.message || data.error || `HTTP ${res.status}`,
        detail: data,
      };
    }
    return { ok: true, write: data };
  } catch (err) {
    return { ok: false, error: 'sheet_update_exception', message: err?.message || String(err) };
  }
}

/**
 * Re-read Google and confirm the record exists / matches.
 */
export async function verifyWrite(env, primaryKey, expected) {
  // Allow Sheets publish cache to settle
  await sleep(1500);
  const loaded = await loadOfficialNavRecords(env);
  if (!loaded.ok) {
    return { ok: false, error: 'verify_read_failed', message: loaded.error };
  }
  const canonExpected = canonicalizeWebsite(expected.url || expected.ensName || primaryKey);
  const hit = loaded.records.find((r) => r.primaryKey === primaryKey || r.primaryKey === canonExpected.primaryKey);
  if (!hit) {
    return {
      ok: false,
      error: 'verify_not_found',
      message: 'Write API reported success but re-read did not find the record yet.',
      source: loaded.source,
    };
  }
  const nameOk = !expected.title || softMatch(hit.name, expected.title);
  const urlOk = !expected.url || softMatch(hit.url, expected.url) || softMatch(hit.canonicalUrl, expected.url);
  if (!nameOk && !urlOk) {
    return {
      ok: false,
      error: 'verify_mismatch',
      message: 'Record found but fields do not match expected write.',
      found: hit,
    };
  }
  return { ok: true, found: hit, source: loaded.source };
}

function softMatch(a, b) {
  const x = String(a || '').trim().toLowerCase().replace(/\/+$/, '');
  const y = String(b || '').trim().toLowerCase().replace(/\/+$/, '');
  if (!x || !y) return false;
  return x === y || x.includes(y) || y.includes(x);
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

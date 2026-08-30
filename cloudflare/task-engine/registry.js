/**
 * OAO Task Engine — Capability Registry.
 *
 * Providers live in D1 (`capability_providers`). A seed row is written on first
 * use so the engine always has at least one real, callable provider. When
 * CAPABILITY_SHEET_CSV_URL is configured the registry additionally merges rows
 * from the existing Google Sheet data source instead of creating a new one.
 */

import { nowIso } from './store.js';

const SEED_PROVIDERS = [
  {
    providerId: 'local-ollama-translate',
    capability: 'text.translate',
    name: 'Local Ollama Translation',
    protocol: 'LOCAL_LLM',
    endpoint: 'ollama://chat',
    method: 'POST',
    authEnv: null,
    authScheme: null,
    responsePath: null,
    priority: 10,
    requestTemplate: {},
    metadata: {
      inputSchema: { text: 'string', targetLang: 'string' },
      pricing: { unit: 'per_task', amount: '0', currency: 'CNY' },
      location: 'local',
      type: 'llm',
    },
  },
];

const RETIRED_PROVIDER_IDS = ['zhipu-glm-translate'];

function parseJson(value, fallback = null) {
  if (!value) return fallback;
  try {
    return JSON.parse(value);
  } catch (_) {
    return fallback;
  }
}

function serializeProvider(row) {
  if (!row) return null;
  return {
    providerId: row.provider_id,
    capability: row.capability,
    name: row.name,
    protocol: row.protocol,
    endpoint: row.endpoint,
    method: row.method || 'POST',
    authEnv: row.auth_env || null,
    authScheme: row.auth_scheme || 'bearer',
    requestTemplate: parseJson(row.request_template_json, {}),
    responsePath: row.response_path || null,
    status: row.status,
    priority: row.priority ?? 100,
    source: row.source,
    metadata: parseJson(row.metadata_json, {}),
  };
}

async function upsertProvider(db, provider, source = 'SEED') {
  const now = nowIso();
  await db.prepare(
    `INSERT INTO capability_providers (
       provider_id, capability, name, protocol, endpoint, method, auth_env, auth_scheme,
       request_template_json, response_path, status, priority, source, metadata_json,
       created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(provider_id) DO UPDATE SET
       capability = excluded.capability,
       name = excluded.name,
       protocol = excluded.protocol,
       endpoint = excluded.endpoint,
       method = excluded.method,
       auth_env = excluded.auth_env,
       auth_scheme = excluded.auth_scheme,
       request_template_json = excluded.request_template_json,
       response_path = excluded.response_path,
       priority = excluded.priority,
       source = excluded.source,
       metadata_json = excluded.metadata_json,
       updated_at = excluded.updated_at`
  ).bind(
    provider.providerId,
    provider.capability,
    provider.name,
    provider.protocol || 'HTTP',
    provider.endpoint,
    provider.method || 'POST',
    provider.authEnv || null,
    provider.authScheme || 'bearer',
    JSON.stringify(provider.requestTemplate || {}),
    provider.responsePath || null,
    provider.status || 'ACTIVE',
    provider.priority ?? 100,
    source,
    JSON.stringify(provider.metadata || {}),
    now,
    now
  ).run();
}

export async function ensureSeedProviders(db) {
  for (const provider of SEED_PROVIDERS) {
    await upsertProvider(db, provider, 'SEED');
  }
  for (const providerId of RETIRED_PROVIDER_IDS) {
    await db.prepare(
      `UPDATE capability_providers SET status = 'INACTIVE', updated_at = ? WHERE provider_id = ?`
    ).bind(nowIso(), providerId).run();
  }
}

function parseCsv(text) {
  const rows = [];
  let field = '';
  let row = [];
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') { quoted = true; continue; }
    if (ch === ',') { row.push(field); field = ''; continue; }
    if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; continue; }
    if (ch === '\r') continue;
    field += ch;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((c) => String(c).trim() !== ''));
}

/**
 * Optional merge from the existing Google Sheet data source.
 * Expected header columns: provider_id, capability, name, endpoint, method,
 * auth_env, request_template, response_path, status, priority.
 */
export async function syncFromGoogleSheet(db, env) {
  const url = env.CAPABILITY_SHEET_CSV_URL;
  if (!url) return { synced: 0, skipped: 'not_configured' };
  let text;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
    if (!res.ok) return { synced: 0, skipped: `http_${res.status}` };
    text = await res.text();
  } catch (err) {
    return { synced: 0, skipped: err?.message || 'fetch_failed' };
  }
  const rows = parseCsv(text);
  if (rows.length < 2) return { synced: 0, skipped: 'empty' };
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const idx = (name) => header.indexOf(name);
  let synced = 0;
  for (const row of rows.slice(1)) {
    const providerId = (row[idx('provider_id')] || '').trim();
    const capability = (row[idx('capability')] || '').trim();
    const endpoint = (row[idx('endpoint')] || '').trim();
    if (!providerId || !capability || !endpoint) continue;
    await upsertProvider(db, {
      providerId,
      capability,
      name: (row[idx('name')] || providerId).trim(),
      protocol: 'HTTP',
      endpoint,
      method: (row[idx('method')] || 'POST').trim().toUpperCase(),
      authEnv: (row[idx('auth_env')] || '').trim() || null,
      authScheme: 'bearer',
      requestTemplate: parseJson(row[idx('request_template')], {}),
      responsePath: (row[idx('response_path')] || '').trim() || null,
      status: (row[idx('status')] || 'ACTIVE').trim().toUpperCase(),
      priority: Number(row[idx('priority')] || 100) || 100,
    }, 'GOOGLE_SHEET');
    synced++;
  }
  return { synced };
}

export async function listCapabilities(db) {
  const { results } = await db.prepare(
    "SELECT DISTINCT capability FROM capability_providers WHERE status = 'ACTIVE' ORDER BY capability"
  ).all();
  return (results || []).map((r) => r.capability);
}

export async function listProviders(db, { capability = null } = {}) {
  const sql = capability
    ? "SELECT * FROM capability_providers WHERE capability = ? AND status = 'ACTIVE' ORDER BY priority ASC"
    : 'SELECT * FROM capability_providers ORDER BY capability ASC, priority ASC';
  const stmt = capability ? db.prepare(sql).bind(capability) : db.prepare(sql);
  const { results } = await stmt.all();
  return (results || []).map(serializeProvider);
}

export async function getProvider(db, providerId) {
  const row = await db.prepare(
    'SELECT * FROM capability_providers WHERE provider_id = ? LIMIT 1'
  ).bind(providerId).first();
  return serializeProvider(row);
}

/**
 * findCapabilities(requirement) — the unified discovery entry point.
 * requirement: { capability, input }
 */
export async function findCapabilities(db, requirement) {
  const capability = requirement?.capability;
  if (!capability) return [];
  const providers = await listProviders(db, { capability });
  return providers.map((p) => ({
    capability: p.capability,
    provider: { id: p.providerId, name: p.name },
    endpoint: p.endpoint,
    protocol: p.protocol,
    status: p.status,
    priority: p.priority,
    raw: p,
  }));
}

/**
 * Deterministic matching: highest priority active provider whose credentials
 * are actually present in this environment.
 */
export function matchProvider(candidates, env) {
  const usable = candidates.filter((c) => {
    const authEnv = c.raw?.authEnv;
    if (!authEnv) return true;
    return !!env[authEnv];
  });
  const pool = usable.length ? usable : [];
  if (!pool.length) return null;
  const sorted = [...pool].sort((a, b) => (a.priority ?? 100) - (b.priority ?? 100));
  const chosen = sorted[0];
  return {
    provider: chosen.raw,
    score: 1 / (1 + (chosen.priority ?? 100)),
    reasons: [
      `capability=${chosen.capability}`,
      `priority=${chosen.priority}`,
      chosen.raw?.authEnv ? 'credentials=present' : 'credentials=not_required',
    ],
    candidateCount: candidates.length,
  };
}

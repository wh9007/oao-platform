/**
 * Discovery Engine HTTP API
 *
 * Public:
 *   POST /api/discovery/run
 *   GET  /api/discovery/jobs/:id
 *   GET  /api/discovery/jobs/:id/report
 *
 * Admin (JWT):
 *   GET  /admin/api/discovery/candidates
 *   GET  /admin/api/discovery/candidates/:id
 *   POST /admin/api/discovery/candidates/:id/approve
 *   POST /admin/api/discovery/candidates/:id/reject
 *   POST /admin/api/discovery/candidates/batch
 *   POST /admin/api/discovery/run
 *   GET  /admin/api/discovery/jobs
 */

import { verifyJwt, getBearerToken } from './jwt.js';
import { json } from './db.js';
import {
  createDiscoveryJob,
  runDiscoveryJob,
  getDiscoveryJob,
  listCandidates,
} from './discovery/engine.js';
import {
  appendOfficialNavRow,
  updateOfficialNavRow,
  verifyWrite,
  loadOfficialNavRecords,
} from './discovery/google-sync.js';
import { buildExistingIndex } from './discovery/normalize.js';

const RUN_COOLDOWN_MS = 60_000;
const lastRunByIp = new Map();

async function requireAdmin(request, env) {
  const token = getBearerToken(request);
  const secret = env.OAO_ADMIN_JWT_SECRET || env.OAO_JWT_SECRET || 'oao-admin-dev-jwt-secret';
  if (!token || !secret) return null;
  const payload = await verifyJwt(token, secret);
  if (!payload?.role || payload.role !== 'admin') return null;
  return payload;
}

function clientIp(request) {
  return request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || 'unknown';
}

function parseJobId(path, prefix) {
  const rest = path.slice(prefix.length);
  const parts = rest.split('/').filter(Boolean);
  return parts[0] || '';
}

export async function handleDiscoveryApi(request, env, url, corsHeaders) {
  const path = url.pathname;

  if (!env.DB) {
    return json({ error: 'db_not_configured', message: 'Discovery Engine requires D1 binding' }, 503, corsHeaders);
  }

  // Ensure tables exist (idempotent for fresh D1)
  try {
    await ensureDiscoverySchema(env.DB);
  } catch (err) {
    return json({ error: 'schema_init_failed', message: err?.message || String(err) }, 500, corsHeaders);
  }

  // Discovery is admin-only — ordinary users cannot start jobs.
  if (path === '/api/discovery/run' && request.method === 'POST') {
    return json({
      error: 'admin_only',
      message: 'Discovery Engine 仅管理员可用。请使用管理面板 /admin/api/discovery/run',
    }, 403, corsHeaders);
  }

  if (path.startsWith('/api/discovery/jobs/')) {
    const admin = await requireAdmin(request, env);
    if (!admin) {
      return json({ error: 'unauthorized', message: 'Discovery job status requires admin JWT' }, 401, corsHeaders);
    }
    const jobId = parseJobId(path, '/api/discovery/jobs/');
    if (!jobId) return json({ error: 'job_id_required' }, 400, corsHeaders);
    if (path.endsWith('/report') && request.method === 'GET') {
      const job = await getDiscoveryJob(env.DB, jobId);
      if (!job) return json({ error: 'job_not_found' }, 404, corsHeaders);
      let report = null;
      try { report = JSON.parse(job.report_json || 'null'); } catch (_) {}
      return json({ ok: true, jobId, status: job.status, phase: job.phase, report, error: job.error_message }, 200, corsHeaders);
    }
    if (request.method === 'GET') {
      const job = await getDiscoveryJob(env.DB, jobId);
      if (!job) return json({ error: 'job_not_found' }, 404, corsHeaders);
      let stats = {};
      let report = null;
      try { stats = JSON.parse(job.stats_json || '{}'); } catch (_) {}
      try { report = JSON.parse(job.report_json || 'null'); } catch (_) {}
      const waiting = await env.DB.prepare(
        `SELECT match_status, COUNT(*) AS c FROM discovery_candidates WHERE job_id = ? GROUP BY match_status`
      ).bind(jobId).all();
      const byStatus = {};
      for (const row of waiting.results || []) byStatus[row.match_status] = row.c;
      return json({
        ok: true,
        job: {
          id: job.id,
          status: job.status,
          phase: job.phase,
          error: job.error_message,
          createdAt: job.created_at,
          updatedAt: job.updated_at,
          finishedAt: job.finished_at,
          stats,
          report,
          byStatus,
        },
      }, 200, corsHeaders);
    }
  }

  // ── Admin routes ──
  if (path.startsWith('/admin/api/discovery')) {
    const admin = await requireAdmin(request, env);
    if (!admin) return json({ error: 'unauthorized' }, 401, corsHeaders);

    if (path === '/admin/api/discovery/write-config' && request.method === 'GET') {
      const urlConfigured = !!String(env.GOOGLE_SHEET_APPEND_URL || '').trim();
      const secretConfigured = !!String(env.GOOGLE_SHEET_APPEND_SECRET || '').trim();
      return json({
        ok: true,
        configured: urlConfigured && secretConfigured,
        urlConfigured,
        secretConfigured,
        hint: (urlConfigured && secretConfigured)
          ? 'Google 写入已配置'
          : '未配置 GOOGLE_SHEET_APPEND_URL / GOOGLE_SHEET_APPEND_SECRET。请部署 Apps Script（cloudflare/apps-script/discovery-sheet-write.gs），再运行 cloudflare/setup-sheet-write.ps1',
      }, 200, corsHeaders);
    }

    if (path === '/admin/api/discovery/run' && request.method === 'POST') {
      return startRun(request, env, corsHeaders, { triggeredBy: 'admin:' + (admin.sub || 'admin'), requireAdmin: true });
    }

    if (path === '/admin/api/discovery/jobs' && request.method === 'GET') {
      const rows = await env.DB.prepare(
        `SELECT id, status, phase, stats_json, error_message, created_at, finished_at FROM discovery_jobs ORDER BY created_at DESC LIMIT 30`
      ).all();
      return json({ ok: true, jobs: rows.results || [] }, 200, corsHeaders);
    }

    if (path === '/admin/api/discovery/candidates' && request.method === 'GET') {
      const reviewStatus = url.searchParams.get('status') || 'WAITING_REVIEW';
      const jobId = url.searchParams.get('jobId') || '';
      const rows = await listCandidates(env.DB, {
        reviewStatus: reviewStatus === 'all' ? '' : reviewStatus,
        jobId,
        limit: 150,
      });
      return json({ ok: true, candidates: rows.map(serializeCandidate) }, 200, corsHeaders);
    }

    if (path === '/admin/api/discovery/candidates/batch' && request.method === 'POST') {
      let body;
      try { body = await request.json(); } catch (_) {
        return json({ error: 'invalid_json' }, 400, corsHeaders);
      }
      const action = String(body.action || '');
      const ids = Array.isArray(body.ids) ? body.ids.map(String).slice(0, 50) : [];
      if (!ids.length) return json({ error: 'ids_required' }, 400, corsHeaders);
      if (action !== 'approve' && action !== 'reject') {
        return json({ error: 'invalid_action' }, 400, corsHeaders);
      }
      if (action === 'approve' && body.confirm !== true) {
        return json({ error: 'confirm_required', message: 'Batch approve requires confirm:true' }, 400, corsHeaders);
      }
      const results = [];
      for (const id of ids) {
        if (action === 'approve') results.push(await approveCandidate(env, id, admin));
        else results.push(await rejectCandidate(env, id, admin, body.reason || ''));
      }
      return json({ ok: true, results }, 200, corsHeaders);
    }

    const candMatch = path.match(/^\/admin\/api\/discovery\/candidates\/([^/]+)(?:\/(approve|reject|sync))?$/);
    if (candMatch) {
      const candidateId = decodeURIComponent(candMatch[1]);
      const action = candMatch[2] || '';

      if (!action && request.method === 'GET') {
        const row = await env.DB.prepare('SELECT * FROM discovery_candidates WHERE id = ?').bind(candidateId).first();
        if (!row) return json({ error: 'not_found' }, 404, corsHeaders);
        return json({ ok: true, candidate: serializeCandidate(row) }, 200, corsHeaders);
      }

      if (action === 'approve' && request.method === 'POST') {
        const result = await approveCandidate(env, candidateId, admin);
        return json(result, result.ok ? 200 : 400, corsHeaders);
      }
      if (action === 'reject' && request.method === 'POST') {
        let body = {};
        try { body = await request.json(); } catch (_) {}
        const result = await rejectCandidate(env, candidateId, admin, body.reason || '');
        return json(result, result.ok ? 200 : 400, corsHeaders);
      }
      if (action === 'sync' && request.method === 'POST') {
        const result = await syncApprovedCandidate(env, candidateId, admin);
        return json(result, result.ok ? 200 : 400, corsHeaders);
      }
    }

    return json({ error: 'not_found' }, 404, corsHeaders);
  }

  return null;
}

async function startRun(request, env, corsHeaders, options) {
  if (!options.requireAdmin) {
    const ip = clientIp(request);
    const last = lastRunByIp.get(ip) || 0;
    if (Date.now() - last < RUN_COOLDOWN_MS) {
      return json({ error: 'rate_limited', message: 'Discovery run cooldown 60s' }, 429, corsHeaders);
    }
    lastRunByIp.set(ip, Date.now());
  }

  let body = {};
  try {
    if (request.method === 'POST') body = await request.json();
  } catch (_) {}

  const channels = Array.isArray(body.channels) && body.channels.length
    ? body.channels.map(String)
    : ['ETH', 'TRAFFIC'];

  const jobId = await createDiscoveryJob(env.DB, {
    channels,
    triggeredBy: options.triggeredBy || 'manual',
  });

  // Run inline (Worker request). For long jobs, client polls job status.
  const result = await runDiscoveryJob(env, jobId, {
    ethLimit: body.ethLimit || 20,
    trafficTopN: body.trafficTopN || 20,
    fast: !!body.fast,
  });

  return json({
    ok: !!result.ok,
    jobId,
    status: result.ok ? 'WAITING_REVIEW' : 'FAILED',
    stats: result.stats || null,
    report: result.report || null,
    error: result.error || null,
  }, result.ok ? 200 : 502, corsHeaders);
}

async function approveCandidate(env, candidateId, admin) {
  const row = await env.DB.prepare('SELECT * FROM discovery_candidates WHERE id = ?').bind(candidateId).first();
  if (!row) return { ok: false, error: 'not_found', candidateId };
  if (row.review_status === 'REJECTED') return { ok: false, error: 'already_rejected', candidateId };
  if (row.review_status === 'APPROVED' && row.sync_status === 'SYNCED') {
    return { ok: true, alreadySynced: true, candidateId };
  }

  // Final dedup against live Google data before write
  const sheet = await loadOfficialNavRecords(env);
  if (!sheet.ok) return { ok: false, error: 'sheet_read_failed', message: sheet.error, candidateId };
  const index = buildExistingIndex(sheet.records);
  const existing = index.get(row.primary_key);

  if (row.match_status === 'NEW' && existing) {
    // Became duplicate since discovery — do not create second row
    await env.DB.prepare(
      `UPDATE discovery_candidates SET review_status = 'REJECTED', sync_status = 'DEDUP_BLOCKED',
       sync_error = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ? WHERE id = ?`
    ).bind('primary_key already exists in Google at approve time', admin.sub || 'admin', new Date().toISOString(), new Date().toISOString(), candidateId).run();
    await writeAudit(env.DB, candidateId, admin.sub || 'admin', 'ADMIN_REJECTED_DEDUP', row, null);
    return { ok: false, error: 'dedup_blocked', message: 'Already exists in Google; blocked duplicate write', candidateId };
  }

  // Keep WAITING_REVIEW until Google write succeeds — failed writes must stay in review queue
  await env.DB.prepare(
    `UPDATE discovery_candidates SET sync_status = 'SYNCING', sync_error = NULL, updated_at = ? WHERE id = ?`
  ).bind(new Date().toISOString(), candidateId).run();

  const sync = await syncApprovedCandidate(env, candidateId, admin, {
    markApproved: true,
    reviewedBy: admin.sub || 'admin',
  });
  if (!sync.ok) {
    await env.DB.prepare(
      `UPDATE discovery_candidates SET review_status = 'WAITING_REVIEW', sync_status = 'SYNC_FAILED',
       sync_error = ?, updated_at = ? WHERE id = ?`
    ).bind(sync.message || sync.error || 'sync_failed', new Date().toISOString(), candidateId).run();
  }
  return sync;
}

async function syncApprovedCandidate(env, candidateId, admin, options) {
  const opts = options || {};
  const row = await env.DB.prepare('SELECT * FROM discovery_candidates WHERE id = ?').bind(candidateId).first();
  if (!row) return { ok: false, error: 'not_found', candidateId };
  if (row.review_status === 'REJECTED') {
    return { ok: false, error: 'already_rejected', candidateId };
  }
  // Allow sync from WAITING_REVIEW (approve path) or APPROVED (retry path)
  if (row.review_status !== 'WAITING_REVIEW' && row.review_status !== 'APPROVED') {
    return { ok: false, error: 'not_approvable', message: 'Candidate cannot sync in status ' + row.review_status, candidateId };
  }

  await env.DB.prepare(
    `UPDATE discovery_candidates SET sync_status = 'SYNCING', updated_at = ? WHERE id = ?`
  ).bind(new Date().toISOString(), candidateId).run();

  let existing = null;
  try { existing = JSON.parse(row.existing_record_json || 'null'); } catch (_) {}

  const payload = {
    primaryKey: row.primary_key,
    category: row.category || 'Other',
    name: row.title || row.domain || row.ens_name,
    title: row.title,
    url: row.url || row.ens_name || row.domain,
    description: row.description || '',
    email: '',
    sourceType: row.source_type,
    sourceUrl: row.source_url,
    discoveredAt: row.created_at,
    existingSheetId: existing?.sheetId || '',
  };

  let write;
  if (row.match_status === 'UPDATE') {
    write = await updateOfficialNavRow(env, payload);
  } else {
    write = await appendOfficialNavRow(env, payload);
  }

  if (!write.ok) {
    await env.DB.prepare(
      `UPDATE discovery_candidates SET sync_status = 'SYNC_FAILED', sync_error = ?, updated_at = ? WHERE id = ?`
    ).bind(write.message || write.error, new Date().toISOString(), candidateId).run();
    await writeAudit(env.DB, candidateId, admin.sub || 'admin', 'SYNC_FAILED', null, write);
    return { ok: false, candidateId, ...write };
  }

  const verify = await verifyWrite(env, row.primary_key, payload);
  if (!verify.ok) {
    // Write API succeeded; publish CSV may lag — keep approved but flag verify
    if (opts.markApproved) {
      await env.DB.prepare(
        `UPDATE discovery_candidates SET review_status = 'APPROVED', reviewed_by = ?, reviewed_at = ?,
         sync_status = 'VERIFY_PENDING', sync_error = ?, synced_at = ?, updated_at = ? WHERE id = ?`
      ).bind(
        opts.reviewedBy || admin.sub || 'admin',
        new Date().toISOString(),
        verify.message || verify.error,
        new Date().toISOString(),
        new Date().toISOString(),
        candidateId
      ).run();
    } else {
      await env.DB.prepare(
        `UPDATE discovery_candidates SET sync_status = 'VERIFY_PENDING', sync_error = ?, synced_at = ?, updated_at = ? WHERE id = ?`
      ).bind(verify.message || verify.error, new Date().toISOString(), new Date().toISOString(), candidateId).run();
    }
    await writeAudit(env.DB, candidateId, admin.sub || 'admin', 'VERIFY_PENDING', null, verify);
    return { ok: true, candidateId, write, verify, verifyPending: true };
  }

  if (opts.markApproved) {
    await env.DB.prepare(
      `UPDATE discovery_candidates SET review_status = 'APPROVED', reviewed_by = ?, reviewed_at = ?,
       sync_status = 'SYNCED', sync_error = NULL, synced_at = ?, updated_at = ? WHERE id = ?`
    ).bind(
      opts.reviewedBy || admin.sub || 'admin',
      new Date().toISOString(),
      new Date().toISOString(),
      new Date().toISOString(),
      candidateId
    ).run();
  } else {
    await env.DB.prepare(
      `UPDATE discovery_candidates SET sync_status = 'SYNCED', sync_error = NULL, synced_at = ?, updated_at = ? WHERE id = ?`
    ).bind(new Date().toISOString(), new Date().toISOString(), candidateId).run();
  }
  await writeAudit(env.DB, candidateId, admin.sub || 'admin', 'SYNCED', null, { found: verify.found });

  // Mark related job as SYNCED if no pending left
  const pending = await env.DB.prepare(
    `SELECT COUNT(*) AS c FROM discovery_candidates WHERE job_id = ? AND review_status = 'WAITING_REVIEW'`
  ).bind(row.job_id).first();
  if (pending && Number(pending.c) === 0) {
    await env.DB.prepare(
      `UPDATE discovery_jobs SET status = 'SYNCED', phase = 'SYNCED', updated_at = ? WHERE id = ?`
    ).bind(new Date().toISOString(), row.job_id).run();
  }

  return { ok: true, candidateId, write, verify };
}

async function rejectCandidate(env, candidateId, admin, reason) {
  const row = await env.DB.prepare('SELECT * FROM discovery_candidates WHERE id = ?').bind(candidateId).first();
  if (!row) return { ok: false, error: 'not_found', candidateId };
  await env.DB.prepare(
    `UPDATE discovery_candidates SET review_status = 'REJECTED', reviewed_by = ?, reviewed_at = ?,
     sync_status = 'REJECTED', sync_error = ?, updated_at = ? WHERE id = ?`
  ).bind(admin.sub || 'admin', new Date().toISOString(), String(reason || '').slice(0, 300), new Date().toISOString(), candidateId).run();
  await writeAudit(env.DB, candidateId, admin.sub || 'admin', 'ADMIN_REJECTED', row, { reason });
  return { ok: true, candidateId, reviewStatus: 'REJECTED' };
}

async function writeAudit(db, candidateId, adminSub, action, oldData, newData) {
  const reviewId = `rev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  await db.prepare(
    `INSERT INTO discovery_audit_logs (review_id, candidate_id, admin_sub, action, old_json, new_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    reviewId,
    candidateId,
    adminSub,
    action,
    oldData ? JSON.stringify(oldData) : null,
    newData ? JSON.stringify(newData) : null,
    new Date().toISOString()
  ).run();
}

function serializeCandidate(row) {
  const parse = (s) => {
    try { return JSON.parse(s || 'null'); } catch (_) { return null; }
  };
  return {
    id: row.id,
    jobId: row.job_id,
    primaryKey: row.primary_key,
    matchStatus: row.match_status,
    reviewStatus: row.review_status,
    sourceType: row.source_type,
    sourceUrl: row.source_url,
    sourceEvidence: row.source_evidence,
    domain: row.domain,
    url: row.url,
    ensName: row.ens_name,
    title: row.title,
    description: row.description,
    category: row.category,
    siteStatus: row.site_status,
    trafficRank: row.traffic_rank,
    resolution: parse(row.resolution_json),
    existing: parse(row.existing_record_json),
    changeSet: parse(row.change_set_json) || [],
    confidence: row.confidence,
    qualityScore: row.quality_score,
    discoverReason: row.discover_reason,
    capabilityHint: parse(row.capability_hint_json),
    syncStatus: row.sync_status,
    syncError: row.sync_error,
    reviewedBy: row.reviewed_by,
    reviewedAt: row.reviewed_at,
    syncedAt: row.synced_at,
    createdAt: row.created_at,
  };
}

async function ensureDiscoverySchema(db) {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS discovery_jobs (
      id TEXT PRIMARY KEY,
      status TEXT NOT NULL DEFAULT 'DISCOVERY_STARTED',
      channels_json TEXT NOT NULL DEFAULT '[]',
      phase TEXT NOT NULL DEFAULT 'DISCOVERY_STARTED',
      stats_json TEXT NOT NULL DEFAULT '{}',
      error_message TEXT,
      report_json TEXT,
      triggered_by TEXT NOT NULL DEFAULT 'manual',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      finished_at TEXT
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS discovery_candidates (
      id TEXT PRIMARY KEY,
      job_id TEXT NOT NULL,
      primary_key TEXT NOT NULL,
      match_status TEXT NOT NULL,
      review_status TEXT NOT NULL DEFAULT 'WAITING_REVIEW',
      source_type TEXT NOT NULL,
      source_url TEXT,
      source_evidence TEXT,
      domain TEXT,
      url TEXT,
      ens_name TEXT,
      title TEXT,
      description TEXT,
      category TEXT,
      site_status TEXT,
      traffic_rank INTEGER,
      resolution_json TEXT,
      raw_json TEXT,
      normalized_json TEXT,
      existing_record_json TEXT,
      change_set_json TEXT,
      confidence REAL NOT NULL DEFAULT 0.5,
      quality_score INTEGER NOT NULL DEFAULT 50,
      discover_reason TEXT,
      capability_hint_json TEXT,
      reviewed_by TEXT,
      reviewed_at TEXT,
      sync_status TEXT,
      sync_error TEXT,
      synced_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS discovery_audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      review_id TEXT NOT NULL,
      candidate_id TEXT NOT NULL,
      admin_sub TEXT NOT NULL,
      action TEXT NOT NULL,
      old_json TEXT,
      new_json TEXT,
      created_at TEXT NOT NULL
    )`),
  ]);
  // Recover candidates that were marked APPROVED before write succeeded
  try {
    await db.prepare(
      `UPDATE discovery_candidates
       SET review_status = 'WAITING_REVIEW', updated_at = ?
       WHERE review_status = 'APPROVED'
         AND sync_status IN ('SYNC_FAILED', 'SYNCING', 'VERIFY_FAILED')`
    ).bind(new Date().toISOString()).run();
  } catch (_) { /* ignore */ }
}

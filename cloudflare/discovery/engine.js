/**
 * Discovery Engine — job pipeline
 * COLLECT → NORMALIZE → ENRICH → DEDUP → COMPARE → CLASSIFY → WAITING_REVIEW
 */

import { collectEthCandidates } from './eth-adapter.js';
import { collectTrafficCandidates, probeWebsite } from './traffic-adapter.js';
import { loadOfficialNavRecords } from './google-sync.js';
import { classifyCandidateWithAi } from './ai-classify.js';
import {
  canonicalizeWebsite,
  buildExistingIndex,
  computeChangeSet,
  scoreQuality,
  normalizeEnsName,
} from './normalize.js';

function nowIso() {
  return new Date().toISOString();
}

function uid(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

async function setJob(db, id, patch) {
  const keys = Object.keys(patch);
  if (!keys.length) return;
  const sets = keys.map((k) => `${k} = ?`).join(', ');
  const values = keys.map((k) => patch[k]);
  values.push(nowIso(), id);
  await db.prepare(`UPDATE discovery_jobs SET ${sets}, updated_at = ? WHERE id = ?`).bind(...values).run();
}

export async function createDiscoveryJob(db, options = {}) {
  await ensureTables(db);
  const id = uid('job');
  const created = nowIso();
  const channels = options.channels || ['ETH', 'TRAFFIC'];
  await db.prepare(
    `INSERT INTO discovery_jobs (id, status, channels_json, phase, stats_json, triggered_by, created_at, updated_at)
     VALUES (?, 'DISCOVERY_STARTED', ?, 'DISCOVERY_STARTED', '{}', ?, ?, ?)`
  ).bind(id, JSON.stringify(channels), options.triggeredBy || 'manual', created, created).run();
  return id;
}

async function ensureTables(db) {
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
}

export async function getDiscoveryJob(db, jobId) {
  return db.prepare('SELECT * FROM discovery_jobs WHERE id = ?').bind(jobId).first();
}

export async function listCandidates(db, options = {}) {
  const status = options.reviewStatus || '';
  const jobId = options.jobId || '';
  const limit = Math.min(200, Math.max(1, options.limit || 100));
  if (jobId && status) {
    return db.prepare(
      `SELECT * FROM discovery_candidates WHERE job_id = ? AND review_status = ? ORDER BY quality_score DESC LIMIT ?`
    ).bind(jobId, status, limit).all().then((r) => r.results || []);
  }
  if (jobId) {
    return db.prepare(
      `SELECT * FROM discovery_candidates WHERE job_id = ? ORDER BY quality_score DESC LIMIT ?`
    ).bind(jobId, limit).all().then((r) => r.results || []);
  }
  if (status) {
    return db.prepare(
      `SELECT * FROM discovery_candidates WHERE review_status = ? ORDER BY created_at DESC LIMIT ?`
    ).bind(status, limit).all().then((r) => r.results || []);
  }
  return db.prepare(
    `SELECT * FROM discovery_candidates ORDER BY created_at DESC LIMIT ?`
  ).bind(limit).all().then((r) => r.results || []);
}

/**
 * Run full discovery pipeline for a job id.
 */
export async function runDiscoveryJob(env, jobId, options = {}) {
  const db = env.DB;
  if (!db) throw new Error('db_not_configured');

  const job = await getDiscoveryJob(db, jobId);
  if (!job) throw new Error('job_not_found');

  const channels = JSON.parse(job.channels_json || '["ETH","TRAFFIC"]');
  const stats = {
    ethCollected: 0,
    trafficCollected: 0,
    ethOk: false,
    trafficOk: false,
    ethError: null,
    trafficError: null,
    new: 0,
    update: 0,
    unchanged: 0,
    skippedLowQuality: 0,
    candidates: 0,
  };

  try {
    await setJob(db, jobId, { status: 'COLLECTING', phase: 'COLLECTING' });

    let ethBundle = { ok: true, candidates: [] };
    let trafficBundle = { ok: true, candidates: [] };

    if (channels.includes('ETH')) {
      ethBundle = await collectEthCandidates(env, { limit: options.ethLimit || 20, fast: !!options.fast });
      stats.ethOk = !!ethBundle.ok;
      stats.ethCollected = ethBundle.candidates?.length || 0;
      stats.ethError = ethBundle.ok ? null : (ethBundle.error || ethBundle.message || 'eth_failed');
      stats.ethNotes = ethBundle.notes || null;
    }
    if (channels.includes('TRAFFIC')) {
      trafficBundle = await collectTrafficCandidates(env, { topN: options.trafficTopN || 20 });
      stats.trafficOk = !!trafficBundle.ok;
      stats.trafficCollected = trafficBundle.candidates?.length || 0;
      stats.trafficError = trafficBundle.ok ? null : (trafficBundle.error || trafficBundle.message || 'traffic_failed');
      stats.trafficNotes = trafficBundle.notes || null;
      stats.trafficSource = trafficBundle.source || null;
      stats.trafficSourceUrl = trafficBundle.sourceUrl || null;
    }

    if (!stats.ethOk && !stats.trafficOk && !stats.ethCollected && !stats.trafficCollected) {
      await setJob(db, jobId, {
        status: 'FAILED',
        phase: 'FAILED',
        error_message: 'All discovery channels failed or returned empty',
        stats_json: JSON.stringify(stats),
        finished_at: nowIso(),
      });
      return { ok: false, jobId, stats, error: 'all_channels_failed' };
    }

    await setJob(db, jobId, { status: 'NORMALIZING', phase: 'NORMALIZING', stats_json: JSON.stringify(stats) });

    const rawItems = [];
    for (const c of ethBundle.candidates || []) {
      // Do not auto-include DOMAIN_ONLY as website candidates
      if (c.siteStatus === 'DOMAIN_ONLY') {
        stats.skippedLowQuality += 1;
        continue;
      }
      rawItems.push({ ...c, channel: 'ETH' });
    }
    for (const c of trafficBundle.candidates || []) {
      rawItems.push({ ...c, channel: 'TRAFFIC' });
    }

    // Dedup within batch by primaryKey
    await setJob(db, jobId, { status: 'DEDUPLICATING', phase: 'DEDUPLICATING' });
    const batch = new Map();
    for (const item of rawItems) {
      const canon = canonicalizeWebsite(item.ensName || item.url || item.domain);
      if (!canon.primaryKey || canon.entityType === 'INVALID') continue;
      const prev = batch.get(canon.primaryKey);
      const next = { item, canon };
      if (!prev || (item.confidence || 0) > (prev.item.confidence || 0)) {
        batch.set(canon.primaryKey, next);
      }
    }

    await setJob(db, jobId, { status: 'COMPARING', phase: 'COMPARING' });
    const sheet = await loadOfficialNavRecords(env);
    if (!sheet.ok) {
      await setJob(db, jobId, {
        status: 'FAILED',
        phase: 'FAILED',
        error_message: 'Failed to load Google official data for comparison',
        stats_json: JSON.stringify(stats),
        finished_at: nowIso(),
      });
      return { ok: false, jobId, stats, error: 'compare_source_failed' };
    }
    stats.sheetSource = sheet.source;
    stats.sheetCount = sheet.records.length;
    stats.sheetWarning = sheet.warning || null;
    const existingIndex = buildExistingIndex(sheet.records);

    await setJob(db, jobId, { status: 'ENRICHING', phase: 'ENRICHING' });

    const classified = [];
    for (const { item, canon } of batch.values()) {
      let enriched = { ...item };
      if (item.channel === 'TRAFFIC' && canon.canonicalUrl) {
        const probe = await probeWebsite(canon.canonicalUrl);
        enriched.siteStatus = probe.siteStatus || enriched.siteStatus;
        if (probe.title) enriched.title = probe.title;
        if (probe.description) enriched.description = probe.description;
        enriched.probe = probe;
      }

      const ai = await classifyCandidateWithAi(env, {
        ...enriched,
        ensName: canon.ensName || normalizeEnsName(enriched.ensName),
        domain: canon.domain,
        url: canon.displayUrl || canon.canonicalUrl || enriched.url,
        categoryHint: enriched.categoryHint,
      });

      const existing = existingIndex.get(canon.primaryKey);
      const nextView = {
        title: enriched.title || ai.description || canon.domain,
        url: canon.ensName || canon.displayUrl || canon.canonicalUrl,
        description: ai.description || enriched.description || '',
        category: ai.category || enriched.categoryHint || 'Other',
      };
      let matchStatus = 'NEW';
      let changeSet = [];
      if (existing) {
        changeSet = computeChangeSet(existing, nextView);
        matchStatus = changeSet.length ? 'UPDATE' : 'UNCHANGED';
      }

      // Never overwrite admin-confirmed data automatically — UPDATE only as review candidate
      if (matchStatus === 'UNCHANGED') {
        stats.unchanged += 1;
        continue;
      }

      const quality = scoreQuality({
        ...enriched,
        ...nextView,
        confidence: ai.confidence,
        sourceType: enriched.sourceType,
      });

      if (quality < 45 && matchStatus === 'NEW' && enriched.siteStatus === 'UNKNOWN') {
        stats.skippedLowQuality += 1;
        continue;
      }

      if (matchStatus === 'NEW') stats.new += 1;
      if (matchStatus === 'UPDATE') stats.update += 1;

      classified.push({
        canon,
        enriched,
        ai,
        existing,
        matchStatus,
        changeSet,
        nextView,
        quality,
      });
    }

    await setJob(db, jobId, { status: 'CLASSIFYING', phase: 'CLASSIFYING' });

    const createdAt = nowIso();
    for (const row of classified) {
      const id = uid('cand');
      const capabilityHint = {
        website: row.nextView.url,
        suggestedCapability: row.ai.category === 'Agent' || row.ai.category === 'AI' ? row.ai.category : null,
        note: 'Website ≠ Capability. Admin may promote to Capability Registry later.',
      };
      await db.prepare(
        `INSERT INTO discovery_candidates (
          id, job_id, primary_key, match_status, review_status, source_type, source_url, source_evidence,
          domain, url, ens_name, title, description, category, site_status, traffic_rank,
          resolution_json, raw_json, normalized_json, existing_record_json, change_set_json,
          confidence, quality_score, discover_reason, capability_hint_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'WAITING_REVIEW', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        id,
        jobId,
        row.canon.primaryKey,
        row.matchStatus,
        row.enriched.sourceType || row.enriched.channel || 'WEB',
        row.enriched.sourceUrl || '',
        row.enriched.sourceEvidence || '',
        row.canon.domain || '',
        row.nextView.url || '',
        row.canon.ensName || '',
        row.nextView.title || '',
        row.nextView.description || '',
        row.nextView.category || 'Other',
        row.enriched.siteStatus || 'UNKNOWN',
        row.enriched.trafficRank || null,
        JSON.stringify(row.enriched.resolution || row.enriched.probe || {}),
        JSON.stringify(row.enriched),
        JSON.stringify(row.canon),
        JSON.stringify(row.existing || null),
        JSON.stringify(row.changeSet || []),
        row.ai.confidence || 0.5,
        row.quality,
        row.enriched.discoverReason || '',
        JSON.stringify(capabilityHint),
        createdAt,
        createdAt
      ).run();
      stats.candidates += 1;
    }

    const report = {
      date: createdAt.slice(0, 10),
      jobId,
      eth: {
        scanned: stats.ethCollected,
        ok: stats.ethOk,
        error: stats.ethError,
        notes: stats.ethNotes,
      },
      traffic: {
        scanned: stats.trafficCollected,
        ok: stats.trafficOk,
        error: stats.trafficError,
        source: stats.trafficSource,
        sourceUrl: stats.trafficSourceUrl,
        notes: stats.trafficNotes,
      },
      compare: {
        sheetSource: stats.sheetSource,
        sheetCount: stats.sheetCount,
        warning: stats.sheetWarning,
      },
      result: {
        new: stats.new,
        update: stats.update,
        unchanged: stats.unchanged,
        skippedLowQuality: stats.skippedLowQuality,
        waitingReview: stats.candidates,
      },
    };

    await setJob(db, jobId, {
      status: 'WAITING_REVIEW',
      phase: 'WAITING_REVIEW',
      stats_json: JSON.stringify(stats),
      report_json: JSON.stringify(report),
      finished_at: nowIso(),
      error_message: null,
    });

    return { ok: true, jobId, stats, report };
  } catch (err) {
    await setJob(db, jobId, {
      status: 'FAILED',
      phase: 'FAILED',
      error_message: err?.message || String(err),
      finished_at: nowIso(),
    });
    return { ok: false, jobId, error: err?.message || String(err) };
  }
}

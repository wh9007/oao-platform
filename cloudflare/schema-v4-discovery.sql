-- OAO Discovery Engine D1 Schema v4
-- Run after schema-v2-admin.sql:
--   npx wrangler d1 execute oao-platform --file=./schema-v4-discovery.sql

CREATE TABLE IF NOT EXISTS discovery_jobs (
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
);

CREATE TABLE IF NOT EXISTS discovery_candidates (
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
);

CREATE TABLE IF NOT EXISTS discovery_audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  review_id TEXT NOT NULL,
  candidate_id TEXT NOT NULL,
  admin_sub TEXT NOT NULL,
  action TEXT NOT NULL,
  old_json TEXT,
  new_json TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_discovery_jobs_created ON discovery_jobs(created_at);
CREATE INDEX IF NOT EXISTS idx_discovery_candidates_job ON discovery_candidates(job_id);
CREATE INDEX IF NOT EXISTS idx_discovery_candidates_review ON discovery_candidates(review_status);
CREATE INDEX IF NOT EXISTS idx_discovery_candidates_pkey ON discovery_candidates(primary_key);
CREATE INDEX IF NOT EXISTS idx_discovery_audit_candidate ON discovery_audit_logs(candidate_id);

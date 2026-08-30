-- OAO Task Engine V1 — canonical schema (mirrors ensureTaskSchema in task-engine/store.js)

CREATE TABLE IF NOT EXISTS tasks (
  task_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  request TEXT NOT NULL,
  status TEXT NOT NULL,
  plan_json TEXT,
  result_json TEXT,
  error_json TEXT,
  provider_id TEXT,
  capability TEXT,
  verification_status TEXT NOT NULL DEFAULT 'PENDING',
  settlement_status TEXT NOT NULL DEFAULT 'PENDING',
  retry_count INTEGER NOT NULL DEFAULT 0,
  idempotency_key TEXT,
  lease_owner TEXT,
  lease_expires_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_tasks_user ON tasks(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status, updated_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_tasks_idem ON tasks(user_id, idempotency_key);

CREATE TABLE IF NOT EXISTS task_steps (
  step_id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  step_order INTEGER NOT NULL,
  type TEXT NOT NULL,
  status TEXT NOT NULL,
  input_json TEXT,
  output_json TEXT,
  provider_id TEXT,
  attempt INTEGER NOT NULL DEFAULT 1,
  idempotency_key TEXT,
  error_json TEXT,
  started_at TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_steps_task ON task_steps(task_id, step_order);
CREATE UNIQUE INDEX IF NOT EXISTS idx_steps_idem ON task_steps(idempotency_key);

CREATE TABLE IF NOT EXISTS task_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id TEXT NOT NULL,
  event TEXT NOT NULL,
  message TEXT,
  metadata_json TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_events_task ON task_events(task_id, id);

CREATE TABLE IF NOT EXISTS task_settlements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id TEXT NOT NULL,
  provider_id TEXT,
  status TEXT NOT NULL,
  amount TEXT,
  currency TEXT,
  breakdown_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_settlements_task ON task_settlements(task_id);

CREATE TABLE IF NOT EXISTS capability_providers (
  provider_id TEXT PRIMARY KEY,
  capability TEXT NOT NULL,
  name TEXT NOT NULL,
  protocol TEXT NOT NULL DEFAULT 'HTTP',
  endpoint TEXT NOT NULL,
  method TEXT NOT NULL DEFAULT 'POST',
  auth_env TEXT,
  auth_scheme TEXT DEFAULT 'bearer',
  request_template_json TEXT,
  response_path TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  priority INTEGER NOT NULL DEFAULT 100,
  source TEXT NOT NULL DEFAULT 'SEED',
  metadata_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_capability_providers_cap ON capability_providers(capability, status, priority);

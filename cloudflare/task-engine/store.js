/**
 * OAO Task Engine — D1 persistence layer.
 * Every task/step/event write in the engine goes through this module.
 */

import {
  TASK_STATUS,
  STEP_STATUS,
  SETTLEMENT_STATUS,
  VERIFICATION_STATUS,
  assertTransition,
  isTerminal,
} from './state.js';

export function nowIso() {
  return new Date().toISOString();
}

function parseJson(value, fallback = null) {
  if (value === null || value === undefined || value === '') return fallback;
  try {
    return JSON.parse(value);
  } catch (_) {
    return fallback;
  }
}

function stringify(value) {
  if (value === null || value === undefined) return null;
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function randomId(len = 8) {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < len; i++) out += alphabet[bytes[i] % alphabet.length];
  return out;
}

export function generateTaskId() {
  return `TASK-${Date.now()}-${randomId(6).toUpperCase()}`;
}

export function generateStepId(taskId, type, attempt) {
  return `${taskId}::${type}::${attempt}`;
}

export async function ensureTaskSchema(db) {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS tasks (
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
    )`),
    db.prepare('CREATE INDEX IF NOT EXISTS idx_tasks_user ON tasks(user_id, created_at DESC)'),
    db.prepare('CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status, updated_at DESC)'),
    db.prepare('CREATE UNIQUE INDEX IF NOT EXISTS idx_tasks_idem ON tasks(user_id, idempotency_key)'),
    db.prepare(`CREATE TABLE IF NOT EXISTS task_steps (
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
    )`),
    db.prepare('CREATE INDEX IF NOT EXISTS idx_steps_task ON task_steps(task_id, step_order)'),
    db.prepare('CREATE UNIQUE INDEX IF NOT EXISTS idx_steps_idem ON task_steps(idempotency_key)'),
    db.prepare(`CREATE TABLE IF NOT EXISTS task_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id TEXT NOT NULL,
      event TEXT NOT NULL,
      message TEXT,
      metadata_json TEXT,
      created_at TEXT NOT NULL
    )`),
    db.prepare('CREATE INDEX IF NOT EXISTS idx_events_task ON task_events(task_id, id)'),
    db.prepare(`CREATE TABLE IF NOT EXISTS task_settlements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id TEXT NOT NULL,
      provider_id TEXT,
      status TEXT NOT NULL,
      amount TEXT,
      currency TEXT,
      breakdown_json TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`),
    db.prepare('CREATE INDEX IF NOT EXISTS idx_settlements_task ON task_settlements(task_id)'),
    db.prepare(`CREATE TABLE IF NOT EXISTS capability_providers (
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
    )`),
    db.prepare('CREATE INDEX IF NOT EXISTS idx_capability_providers_cap ON capability_providers(capability, status, priority)'),
  ]);
}

export function serializeTask(row, { includeInternal = false } = {}) {
  if (!row) return null;
  const task = {
    taskId: row.task_id,
    userId: row.user_id,
    request: row.request,
    status: row.status,
    plan: parseJson(row.plan_json),
    result: parseJson(row.result_json),
    error: parseJson(row.error_json),
    providerId: row.provider_id || null,
    capability: row.capability || null,
    verificationStatus: row.verification_status || VERIFICATION_STATUS.PENDING,
    settlementStatus: row.settlement_status || SETTLEMENT_STATUS.PENDING,
    retryCount: row.retry_count || 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at || null,
    terminal: isTerminal(row.status),
  };
  if (includeInternal) {
    task.idempotencyKey = row.idempotency_key || null;
    task.leaseOwner = row.lease_owner || null;
    task.leaseExpiresAt = row.lease_expires_at || null;
  }
  return task;
}

export function serializeStep(row) {
  if (!row) return null;
  return {
    stepId: row.step_id,
    taskId: row.task_id,
    order: row.step_order,
    type: row.type,
    status: row.status,
    input: parseJson(row.input_json),
    output: parseJson(row.output_json),
    providerId: row.provider_id || null,
    attempt: row.attempt || 1,
    error: parseJson(row.error_json),
    startedAt: row.started_at || null,
    completedAt: row.completed_at || null,
  };
}

export function serializeEvent(row) {
  if (!row) return null;
  return {
    id: row.id,
    taskId: row.task_id,
    event: row.event,
    message: row.message || '',
    metadata: parseJson(row.metadata_json, {}),
    timestamp: row.created_at,
  };
}

export async function createTask(db, { taskId, userId, request, idempotencyKey }) {
  const now = nowIso();
  const id = taskId || generateTaskId();
  await db.prepare(
    `INSERT INTO tasks (task_id, user_id, request, status, verification_status, settlement_status,
       retry_count, idempotency_key, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
  ).bind(
    id,
    userId,
    request,
    TASK_STATUS.CREATED,
    VERIFICATION_STATUS.PENDING,
    SETTLEMENT_STATUS.PENDING,
    idempotencyKey || null,
    now,
    now
  ).run();
  return getTask(db, id);
}

export async function getTask(db, taskId) {
  return db.prepare('SELECT * FROM tasks WHERE task_id = ? LIMIT 1').bind(taskId).first();
}

export async function findTaskByIdempotencyKey(db, userId, idempotencyKey) {
  if (!idempotencyKey) return null;
  return db.prepare(
    'SELECT * FROM tasks WHERE user_id = ? AND idempotency_key = ? LIMIT 1'
  ).bind(userId, idempotencyKey).first();
}

export async function listTasks(db, { userId = null, status = null, limit = 50, offset = 0 } = {}) {
  const where = [];
  const binds = [];
  if (userId) { where.push('user_id = ?'); binds.push(userId); }
  if (status) { where.push('status = ?'); binds.push(status); }
  const sql = `SELECT * FROM tasks ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY created_at DESC LIMIT ? OFFSET ?`;
  const { results } = await db.prepare(sql).bind(...binds, Math.min(200, limit), offset).all();
  return results || [];
}

/**
 * Compare-and-set status change. Returns the updated row, or null when another
 * writer moved the task first (which keeps concurrent drivers from fighting).
 */
export async function setTaskStatus(db, taskId, nextStatus, patch = {}) {
  const current = await getTask(db, taskId);
  if (!current) return null;
  assertTransition(current.status, nextStatus);

  const now = nowIso();
  const sets = ['status = ?', 'updated_at = ?'];
  const binds = [nextStatus, now];

  const columnMap = {
    plan: 'plan_json',
    result: 'result_json',
    error: 'error_json',
    providerId: 'provider_id',
    capability: 'capability',
    verificationStatus: 'verification_status',
    settlementStatus: 'settlement_status',
    retryCount: 'retry_count',
  };
  for (const [key, column] of Object.entries(columnMap)) {
    if (patch[key] === undefined) continue;
    sets.push(`${column} = ?`);
    binds.push(
      ['plan', 'result', 'error'].includes(key) ? stringify(patch[key]) : patch[key]
    );
  }
  if (isTerminal(nextStatus)) {
    sets.push('completed_at = ?');
    binds.push(now);
    sets.push('lease_owner = NULL');
    sets.push('lease_expires_at = NULL');
  }

  const res = await db.prepare(
    `UPDATE tasks SET ${sets.join(', ')} WHERE task_id = ? AND status = ?`
  ).bind(...binds, taskId, current.status).run();

  if (!res.meta || res.meta.changes === 0) return null;
  return getTask(db, taskId);
}

export async function patchTask(db, taskId, patch = {}) {
  const columnMap = {
    plan: 'plan_json',
    result: 'result_json',
    error: 'error_json',
    providerId: 'provider_id',
    capability: 'capability',
    verificationStatus: 'verification_status',
    settlementStatus: 'settlement_status',
    retryCount: 'retry_count',
  };
  const sets = ['updated_at = ?'];
  const binds = [nowIso()];
  for (const [key, column] of Object.entries(columnMap)) {
    if (patch[key] === undefined) continue;
    sets.push(`${column} = ?`);
    binds.push(['plan', 'result', 'error'].includes(key) ? stringify(patch[key]) : patch[key]);
  }
  if (sets.length === 1) return getTask(db, taskId);
  await db.prepare(`UPDATE tasks SET ${sets.join(', ')} WHERE task_id = ?`).bind(...binds, taskId).run();
  return getTask(db, taskId);
}

/**
 * Cooperative lease so a task is driven by exactly one request context.
 */
export async function acquireLease(db, taskId, owner, ttlMs = 120000) {
  const now = Date.now();
  const expires = new Date(now + ttlMs).toISOString();
  const nowStr = new Date(now).toISOString();
  const res = await db.prepare(
    `UPDATE tasks SET lease_owner = ?, lease_expires_at = ?, updated_at = ?
     WHERE task_id = ? AND (lease_owner IS NULL OR lease_expires_at IS NULL OR lease_expires_at < ?)`
  ).bind(owner, expires, nowStr, taskId, nowStr).run();
  return !!(res.meta && res.meta.changes > 0);
}

export async function renewLease(db, taskId, owner, ttlMs = 120000) {
  const expires = new Date(Date.now() + ttlMs).toISOString();
  await db.prepare(
    'UPDATE tasks SET lease_expires_at = ? WHERE task_id = ? AND lease_owner = ?'
  ).bind(expires, taskId, owner).run();
}

export async function releaseLease(db, taskId, owner) {
  await db.prepare(
    'UPDATE tasks SET lease_owner = NULL, lease_expires_at = NULL WHERE task_id = ? AND lease_owner = ?'
  ).bind(taskId, owner).run();
}

export async function addEvent(db, taskId, event, message = '', metadata = null) {
  await db.prepare(
    'INSERT INTO task_events (task_id, event, message, metadata_json, created_at) VALUES (?, ?, ?, ?, ?)'
  ).bind(taskId, event, message || '', stringify(metadata), nowIso()).run();
}

export async function listEvents(db, taskId, { sinceId = 0, limit = 200 } = {}) {
  const { results } = await db.prepare(
    'SELECT * FROM task_events WHERE task_id = ? AND id > ? ORDER BY id ASC LIMIT ?'
  ).bind(taskId, sinceId || 0, Math.min(500, limit)).all();
  return results || [];
}

export async function listSteps(db, taskId) {
  const { results } = await db.prepare(
    'SELECT * FROM task_steps WHERE task_id = ? ORDER BY step_order ASC, attempt ASC'
  ).bind(taskId).all();
  return results || [];
}

export async function getStepByIdempotencyKey(db, key) {
  if (!key) return null;
  return db.prepare('SELECT * FROM task_steps WHERE idempotency_key = ? LIMIT 1').bind(key).first();
}

/**
 * Starts a step idempotently. When a step with the same idempotency key already
 * succeeded, its stored output is replayed instead of running the work again.
 */
export async function startStep(db, { taskId, order, type, input, providerId = null, attempt = 1 }) {
  const stepId = generateStepId(taskId, type, attempt);
  const key = stepId;
  const existing = await getStepByIdempotencyKey(db, key);
  if (existing) {
    if (existing.status === STEP_STATUS.SUCCEEDED) return { step: existing, replayed: true };
    await db.prepare(
      'UPDATE task_steps SET status = ?, started_at = ?, input_json = ?, provider_id = ? WHERE step_id = ?'
    ).bind(STEP_STATUS.RUNNING, nowIso(), stringify(input), providerId, stepId).run();
    return { step: await db.prepare('SELECT * FROM task_steps WHERE step_id = ?').bind(stepId).first(), replayed: false };
  }
  const now = nowIso();
  await db.prepare(
    `INSERT INTO task_steps (step_id, task_id, step_order, type, status, input_json, provider_id,
       attempt, idempotency_key, started_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(stepId, taskId, order, type, STEP_STATUS.RUNNING, stringify(input), providerId, attempt, key, now, now).run();
  return { step: await db.prepare('SELECT * FROM task_steps WHERE step_id = ?').bind(stepId).first(), replayed: false };
}

export async function finishStep(db, stepId, { status, output = null, error = null, providerId = null }) {
  await db.prepare(
    `UPDATE task_steps SET status = ?, output_json = ?, error_json = ?,
       provider_id = COALESCE(?, provider_id), completed_at = ? WHERE step_id = ?`
  ).bind(status, stringify(output), stringify(error), providerId, nowIso(), stepId).run();
}

export async function recordSettlement(db, { taskId, providerId, status, amount, currency, breakdown }) {
  const now = nowIso();
  const existing = await db.prepare(
    'SELECT id FROM task_settlements WHERE task_id = ? LIMIT 1'
  ).bind(taskId).first();
  if (existing) {
    await db.prepare(
      'UPDATE task_settlements SET status = ?, amount = ?, currency = ?, breakdown_json = ?, updated_at = ? WHERE id = ?'
    ).bind(status, amount ?? null, currency || null, stringify(breakdown), now, existing.id).run();
    return existing.id;
  }
  const res = await db.prepare(
    `INSERT INTO task_settlements (task_id, provider_id, status, amount, currency, breakdown_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(taskId, providerId || null, status, amount ?? null, currency || null, stringify(breakdown), now, now).run();
  return res.meta?.last_row_id;
}

export async function getSettlement(db, taskId) {
  const row = await db.prepare('SELECT * FROM task_settlements WHERE task_id = ? LIMIT 1').bind(taskId).first();
  if (!row) return null;
  return {
    taskId: row.task_id,
    providerId: row.provider_id,
    status: row.status,
    amount: row.amount,
    currency: row.currency,
    breakdown: parseJson(row.breakdown_json, {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

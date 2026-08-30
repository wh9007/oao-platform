/**
 * OAO Task Engine — the driver.
 *
 * Owns every task state transition. Runs the pipeline
 * UNDERSTAND → PLAN → DISCOVER → MATCH → EXECUTE → VERIFY → SETTLE
 * with per-step idempotency, retry with exponential backoff and a cooperative
 * lease so a task is never driven twice at once.
 */

import {
  TASK_STATUS,
  STEP_TYPE,
  STEP_STATUS,
  TASK_EVENT,
  SETTLEMENT_STATUS,
  VERIFICATION_STATUS,
  isTerminal,
} from './state.js';
import {
  getTask,
  setTaskStatus,
  patchTask,
  addEvent,
  startStep,
  finishStep,
  listSteps,
  acquireLease,
  releaseLease,
  renewLease,
} from './store.js';
import { understandRequest, planRequest } from './planner.js';
import { ensureSeedProviders, listCapabilities, findCapabilities, matchProvider, syncFromGoogleSheet } from './registry.js';
import { createAdapter } from './adapters/http-provider.js';
import { validateResult } from './verify.js';
import { settleTask } from './settle.js';

const MAX_AI_ATTEMPTS = 3;
const MAX_EXECUTION_ATTEMPTS = 3;
const BACKOFF_BASE_MS = 1200;
const RATE_LIMIT_BACKOFF_MS = 6000;
const TASK_DEADLINE_MS = 170000;

const PHASES = [
  { status: TASK_STATUS.UNDERSTANDING, type: STEP_TYPE.UNDERSTAND, order: 1 },
  { status: TASK_STATUS.PLANNING, type: STEP_TYPE.PLAN, order: 2 },
  { status: TASK_STATUS.DISCOVERING, type: STEP_TYPE.DISCOVER, order: 3 },
  { status: TASK_STATUS.MATCHING, type: STEP_TYPE.MATCH, order: 4 },
  { status: TASK_STATUS.EXECUTING, type: STEP_TYPE.EXECUTE, order: 5 },
  { status: TASK_STATUS.VERIFYING, type: STEP_TYPE.VERIFY, order: 6 },
];

class EngineAbort extends Error {
  constructor(reason) {
    super(reason);
    this.reason = reason;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function backoffMs(attempt, errorCode = '') {
  const base = /rate_limit|_429|rate_limited/.test(errorCode) ? RATE_LIMIT_BACKOFF_MS : BACKOFF_BASE_MS;
  return Math.min(20000, base * Math.pow(2, attempt - 1));
}

function parse(value, fallback = null) {
  if (!value) return fallback;
  try { return JSON.parse(value); } catch (_) { return fallback; }
}

async function stepOutput(db, taskId, type) {
  const steps = await listSteps(db, taskId);
  const match = steps
    .filter((s) => s.type === type && s.status === STEP_STATUS.SUCCEEDED)
    .pop();
  return match ? parse(match.output_json) : null;
}

async function move(db, taskId, nextStatus, patch = {}) {
  const row = await setTaskStatus(db, taskId, nextStatus, patch);
  if (!row) throw new EngineAbort('state_moved_by_another_writer');
  return row;
}

async function assertRunnable(db, taskId) {
  const task = await getTask(db, taskId);
  if (!task) throw new EngineAbort('task_missing');
  if (task.status === TASK_STATUS.CANCELLED) throw new EngineAbort('cancelled');
  if (isTerminal(task.status)) throw new EngineAbort('already_terminal');
  return task;
}

async function waitForProvider(db, taskId, { code, message, providerResponse = null, phase = null }) {
  const task = await getTask(db, taskId);
  if (!task || isTerminal(task.status)) return;
  const error = {
    errorCode: code,
    errorMessage: message,
    providerResponse,
    phase,
    waiting: true,
    at: new Date().toISOString(),
  };
  try {
    await setTaskStatus(db, taskId, TASK_STATUS.WAITING_PROVIDER, { error });
  } catch (_) {
    await patchTask(db, taskId, { error });
  }
  await addEvent(db, taskId, TASK_EVENT.TASK_WAITING_PROVIDER,
    message || 'Local AI unavailable — waiting for provider', error);
}

async function failTask(db, taskId, { code, message, providerResponse = null, retryCount = 0, phase = null }) {
  const task = await getTask(db, taskId);
  if (!task || isTerminal(task.status)) return;
  const error = {
    errorCode: code,
    errorMessage: message,
    providerResponse,
    retryCount,
    phase,
    at: new Date().toISOString(),
  };
  const target = code === 'task_timeout' ? TASK_STATUS.TIMEOUT : TASK_STATUS.FAILED;
  try {
    await setTaskStatus(db, taskId, target, { error, retryCount });
  } catch (_) {
    await patchTask(db, taskId, { error, retryCount });
  }
  await addEvent(
    db,
    taskId,
    target === TASK_STATUS.TIMEOUT ? TASK_EVENT.TASK_TIMEOUT : TASK_EVENT.TASK_FAILED,
    message,
    error
  );
}

/**
 * Runs one phase with retry. `work` returns the step output or throws.
 */
async function runPhase(db, env, task, phase, { maxAttempts, work, onRetryEvent }) {
  const taskId = task.task_id;
  let attempt = 1;
  let lastError = null;

  while (attempt <= maxAttempts) {
    await assertRunnable(db, taskId);
    const { step, replayed } = await startStep(db, {
      taskId,
      order: phase.order,
      type: phase.type,
      input: phase.input || null,
      attempt,
    });
    if (replayed) return parse(step.output_json);

    try {
      const output = await work(attempt);
      await finishStep(db, step.step_id, {
        status: STEP_STATUS.SUCCEEDED,
        output,
        providerId: output?.providerId || null,
      });
      return output;
    } catch (err) {
      lastError = {
        errorCode: err?.code || err?.errorCode || 'phase_error',
        errorMessage: err?.message || String(err),
        providerResponse: err?.providerResponse || null,
        retryCount: attempt - 1,
      };
      await finishStep(db, step.step_id, { status: STEP_STATUS.FAILED, error: lastError });
      if (err instanceof EngineAbort) throw err;
      if (err?.unavailable) {
        err.retryCount = Math.max(0, attempt - 1);
        err.phase = phase.type;
        throw err;
      }
      if (err?.retryable === false || attempt >= maxAttempts) break;

      await move(db, taskId, TASK_STATUS.RETRYING, { retryCount: attempt });
      await addEvent(db, taskId, onRetryEvent || TASK_EVENT.TASK_RETRY,
        `${phase.type} 失败，正在重试（第 ${attempt} 次）`, lastError);
      await sleep(backoffMs(attempt, lastError.errorCode));
      await move(db, taskId, phase.status, { retryCount: attempt });
      attempt++;
    }
  }

  const err = new Error(lastError?.errorMessage || 'phase_failed');
  err.code = lastError?.errorCode || 'phase_failed';
  err.providerResponse = lastError?.providerResponse || null;
  err.retryCount = Math.max(0, attempt - 1);
  err.phase = phase.type;
  throw err;
}

export async function driveTask(env, taskId, { owner = crypto.randomUUID() } = {}) {
  const db = env.DB;
  const startedAt = Date.now();

  const leased = await acquireLease(db, taskId, owner);
  if (!leased) return { ok: false, reason: 'already_running' };

  try {
    await ensureSeedProviders(db);
    if (env.CAPABILITY_SHEET_CSV_URL) {
      try { await syncFromGoogleSheet(db, env); } catch (_) { /* optional source */ }
    }

    let task = await assertRunnable(db, taskId);
    if (task.status === TASK_STATUS.WAITING_PROVIDER || task.status === TASK_STATUS.WAITING_USER) {
      task = await move(db, taskId, TASK_STATUS.CREATED);
    }
    const capabilities = await listCapabilities(db);

    // ── UNDERSTAND ──────────────────────────────────────────────────────────
    let understanding = await stepOutput(db, taskId, STEP_TYPE.UNDERSTAND);
    if (!understanding) {
      task = await move(db, taskId, TASK_STATUS.UNDERSTANDING);
      await addEvent(db, taskId, TASK_EVENT.AI_UNDERSTANDING, 'AI 正在理解需求…');
      understanding = await runPhase(db, env, task, { ...PHASES[0], input: { request: task.request } }, {
        maxAttempts: MAX_AI_ATTEMPTS,
        work: () => understandRequest(env, task.request),
      });
      await addEvent(db, taskId, TASK_EVENT.UNDERSTANDING_COMPLETED, understanding.goal || '需求已理解', {
        intent: understanding.intent,
        language: understanding.language,
      });
    }
    await renewLease(db, taskId, owner);

    // ── PLAN ────────────────────────────────────────────────────────────────
    let plan = await stepOutput(db, taskId, STEP_TYPE.PLAN);
    if (!plan) {
      task = await getTask(db, taskId);
      if (task.status !== TASK_STATUS.PLANNING) {
        task = await move(db, taskId, TASK_STATUS.PLANNING);
      }
      plan = await runPhase(db, env, task, { ...PHASES[1], input: { understanding } }, {
        maxAttempts: MAX_AI_ATTEMPTS,
        work: () => planRequest(env, task.request, understanding, capabilities),
      });
      await patchTask(db, taskId, { plan: { ...plan, understanding } });
      await addEvent(db, taskId, TASK_EVENT.PLAN_CREATED,
        `已生成执行计划（${plan.tasks.length} 个能力需求）`, { tasks: plan.tasks });
    }

    if (!plan.tasks || plan.tasks.length === 0) {
      throw Object.assign(new Error('AI 未能把需求映射到平台已接入的能力'), {
        code: 'no_capability_required',
        retryable: false,
        phase: STEP_TYPE.PLAN,
      });
    }

    const requirement = plan.tasks[0];
    await renewLease(db, taskId, owner);

    // ── DISCOVER ────────────────────────────────────────────────────────────
    let discovery = await stepOutput(db, taskId, STEP_TYPE.DISCOVER);
    if (!discovery) {
      task = await move(db, taskId, TASK_STATUS.DISCOVERING, { capability: requirement.capability });
      await addEvent(db, taskId, TASK_EVENT.DISCOVERY_STARTED,
        `正在寻找可执行「${requirement.capability}」的能力…`);
      discovery = await runPhase(db, env, task, { ...PHASES[2], input: requirement }, {
        maxAttempts: 1,
        work: async () => {
          const candidates = await findCapabilities(db, requirement);
          if (!candidates.length) {
            throw Object.assign(new Error(`没有已接入的 Provider 提供能力 ${requirement.capability}`), {
              code: 'no_provider_found',
              retryable: false,
            });
          }
          return {
            capability: requirement.capability,
            candidates: candidates.map((c) => ({
              providerId: c.provider.id,
              name: c.provider.name,
              endpoint: c.endpoint,
              protocol: c.protocol,
              status: c.status,
              priority: c.priority,
            })),
          };
        },
      });
      await addEvent(db, taskId, TASK_EVENT.PROVIDER_FOUND,
        `发现 ${discovery.candidates.length} 个候选 Provider`, { candidates: discovery.candidates });
    }

    // ── MATCH ───────────────────────────────────────────────────────────────
    let match = await stepOutput(db, taskId, STEP_TYPE.MATCH);
    if (!match) {
      task = await move(db, taskId, TASK_STATUS.MATCHING);
      match = await runPhase(db, env, task, { ...PHASES[3], input: discovery }, {
        maxAttempts: 1,
        work: async () => {
          const candidates = await findCapabilities(db, requirement);
          const selected = matchProvider(candidates, env);
          if (!selected) {
            throw Object.assign(new Error('候选 Provider 均不可用（缺少凭证或已下线）'), {
              code: 'no_usable_provider',
              retryable: false,
            });
          }
          return {
            providerId: selected.provider.providerId,
            providerName: selected.provider.name,
            score: selected.score,
            reasons: selected.reasons,
            candidateCount: selected.candidateCount,
          };
        },
      });
      await move(db, taskId, TASK_STATUS.MATCHED, { providerId: match.providerId });
      await addEvent(db, taskId, TASK_EVENT.MATCHED,
        `已撮合 Provider：${match.providerName}`, match);
    }
    await renewLease(db, taskId, owner);

    // ── EXECUTE ─────────────────────────────────────────────────────────────
    let execution = await stepOutput(db, taskId, STEP_TYPE.EXECUTE);
    if (!execution) {
      task = await getTask(db, taskId);
      if (task.status !== TASK_STATUS.EXECUTING) {
        task = await move(db, taskId, TASK_STATUS.EXECUTING, { providerId: match.providerId });
      }
      const providers = await findCapabilities(db, requirement);
      const provider = providers.find((p) => p.provider.id === match.providerId)?.raw;
      if (!provider) {
        throw Object.assign(new Error('撮合的 Provider 已不存在'), { code: 'provider_gone', retryable: false });
      }
      const adapter = createAdapter(provider, env);
      await addEvent(db, taskId, TASK_EVENT.EXECUTION_STARTED,
        `正在调用 ${provider.name}…`, { providerId: provider.providerId, endpoint: provider.endpoint });

      execution = await runPhase(db, env, task, { ...PHASES[4], input: requirement.input }, {
        maxAttempts: MAX_EXECUTION_ATTEMPTS,
        onRetryEvent: TASK_EVENT.EXECUTION_RETRY,
        work: async (attempt) => {
          if (Date.now() - startedAt > TASK_DEADLINE_MS) {
            throw Object.assign(new Error('任务执行超时'), { code: 'task_timeout', retryable: false });
          }
          const res = await adapter.execute(requirement.input, {
            idempotencyKey: `${taskId}::${STEP_TYPE.EXECUTE}::${attempt}`,
          });
          if (!res.ok) {
            throw Object.assign(new Error(res.errorMessage || 'provider_failed'), {
              code: res.errorCode,
              providerResponse: res.providerResponse || null,
              retryable: res.retryable !== false,
              unavailable: res.unavailable === true,
            });
          }
          return {
            output: res.output,
            providerId: res.providerId,
            durationMs: res.durationMs,
            raw: res.raw,
          };
        },
      });
      await addEvent(db, taskId, TASK_EVENT.EXECUTION_COMPLETED,
        'Provider 执行完成', { durationMs: execution.durationMs, providerId: execution.providerId });
    }
    await renewLease(db, taskId, owner);

    // ── VERIFY ──────────────────────────────────────────────────────────────
    let verification = await stepOutput(db, taskId, STEP_TYPE.VERIFY);
    if (!verification) {
      task = await move(db, taskId, TASK_STATUS.VERIFYING);
      await addEvent(db, taskId, TASK_EVENT.VERIFICATION_STARTED, '正在验证执行结果…');
      verification = await runPhase(db, env, task, { ...PHASES[5], input: { capability: requirement.capability } }, {
        maxAttempts: 1,
        work: async () => validateResult(requirement.capability, requirement.input, execution.output),
      });

      if (!verification.passed) {
        await patchTask(db, taskId, { verificationStatus: VERIFICATION_STATUS.FAILED });
        await addEvent(db, taskId, TASK_EVENT.VERIFICATION_FAILED,
          `结果验证未通过：${verification.failedChecks.join(', ')}`, verification);
        throw Object.assign(new Error(`结果验证未通过：${verification.failedChecks.join(', ')}`), {
          code: 'verification_failed',
          retryable: false,
          phase: STEP_TYPE.VERIFY,
        });
      }
      await move(db, taskId, TASK_STATUS.VERIFIED, { verificationStatus: VERIFICATION_STATUS.PASSED });
      await addEvent(db, taskId, TASK_EVENT.VERIFICATION_PASSED, '结果验证通过', {
        validator: verification.validator,
      });
    }

    // ── SETTLE ──────────────────────────────────────────────────────────────
    task = await getTask(db, taskId);
    const providers = await findCapabilities(db, requirement);
    const provider = providers.find((p) => p.provider.id === match.providerId)?.raw;
    let settlement = { status: SETTLEMENT_STATUS.PENDING };
    try {
      settlement = await settleTask(db, {
        task,
        provider,
        capability: requirement.capability,
        input: requirement.input,
        output: execution.output,
      });
      await addEvent(db, taskId, TASK_EVENT.SETTLEMENT_RECORDED,
        '已生成结算记录（V1 不做链上转账）', settlement.breakdown);
    } catch (err) {
      settlement = { status: SETTLEMENT_STATUS.FAILED };
      await addEvent(db, taskId, TASK_EVENT.SETTLEMENT_RECORDED,
        '结算记录写入失败', { error: err?.message || String(err) });
    }

    // ── COMPLETE ────────────────────────────────────────────────────────────
    const result = {
      capability: requirement.capability,
      input: requirement.input,
      output: execution.output,
      providerId: match.providerId,
      providerName: match.providerName,
      durationMs: execution.durationMs,
      verification,
    };
    await move(db, taskId, TASK_STATUS.COMPLETED, {
      result,
      verificationStatus: VERIFICATION_STATUS.PASSED,
      settlementStatus: settlement.status,
    });
    await addEvent(db, taskId, TASK_EVENT.TASK_COMPLETED, '任务完成', {
      providerId: match.providerId,
      durationMs: Date.now() - startedAt,
    });

    return { ok: true, taskId, status: TASK_STATUS.COMPLETED };
  } catch (err) {
    if (err instanceof EngineAbort) {
      return { ok: false, reason: err.reason };
    }
    if (err?.unavailable) {
      await waitForProvider(db, taskId, {
        code: err?.code || 'provider_unavailable',
        message: err?.message || 'Local AI unavailable',
        providerResponse: err?.providerResponse || null,
        phase: err?.phase || null,
      });
      return { ok: false, reason: 'waiting_provider' };
    }
    await failTask(db, taskId, {
      code: err?.code || 'engine_error',
      message: err?.message || String(err),
      providerResponse: err?.providerResponse || null,
      retryCount: err?.retryCount || 0,
      phase: err?.phase || null,
    });
    return { ok: false, reason: err?.code || 'engine_error' };
  } finally {
    await releaseLease(db, taskId, owner).catch(() => {});
  }
}
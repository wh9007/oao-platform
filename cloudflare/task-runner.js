/**
 * OAO Task Engine — Durable Object runner.
 *
 * `waitUntil` work is not guaranteed to survive the request that spawned it,
 * so task execution is driven by a per-task Durable Object alarm instead. The
 * alarm keeps re-arming until the task reaches a terminal state.
 */

import { driveTask } from './task-engine/engine.js';
import { getTask } from './task-engine/store.js';
import { isTerminal, TASK_STATUS } from './task-engine/state.js';

const MAX_SLICES = 60;
const RETRY_DELAY_MS = 3000;
const WAITING_DELAY_MS = 30000;

export class TaskRunner {
  constructor(state, env) {
    this.state = state;
    this.env = env;
  }

  async fetch(request) {
    let body = {};
    try { body = await request.json(); } catch (_) {}
    const taskId = String(body.taskId || '').trim();
    if (!taskId) return new Response(JSON.stringify({ error: 'task_id_required' }), { status: 400 });

    await this.state.storage.put('taskId', taskId);
    await this.state.storage.put('slices', 0);
    await this.state.storage.setAlarm(Date.now() + 50);
    return new Response(JSON.stringify({ ok: true, scheduled: taskId }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }

  async alarm() {
    const taskId = await this.state.storage.get('taskId');
    if (!taskId) return;

    const slices = (await this.state.storage.get('slices')) || 0;
    if (slices >= MAX_SLICES) {
      await this.state.storage.deleteAll();
      return;
    }
    await this.state.storage.put('slices', slices + 1);

    try {
      await driveTask(this.env, taskId);
    } catch (_) {
      // driveTask already records engine errors on the task; re-arm below.
    }

    const row = await getTask(this.env.DB, taskId);
    if (!row || isTerminal(row.status)) {
      await this.state.storage.deleteAll();
      return;
    }
    const delay = row.status === TASK_STATUS.WAITING_PROVIDER
      || row.status === TASK_STATUS.WAITING_USER
      ? WAITING_DELAY_MS
      : RETRY_DELAY_MS;
    await this.state.storage.setAlarm(Date.now() + delay);
  }
}

/**
 * Schedules a task for execution. Falls back to in-request execution when the
 * Durable Object binding is unavailable, so the API still works on a partially
 * configured deployment.
 */
export async function scheduleTask(env, taskId, ctx) {
  if (env.TASK_RUNNER) {
    const stub = env.TASK_RUNNER.get(env.TASK_RUNNER.idFromName(taskId));
    await stub.fetch('https://task-runner/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ taskId }),
    });
    return { scheduled: 'durable_object' };
  }
  const run = driveTask(env, taskId);
  if (ctx?.waitUntil) ctx.waitUntil(run); else run.catch(() => {});
  return { scheduled: 'wait_until' };
}

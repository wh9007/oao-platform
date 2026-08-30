/**
 * OAO Task API ? /api/tasks (user) and /admin/api/tasks (operator).
 * The frontend can only submit, read and cancel/retry; every state change is
 * performed by the Task Engine.
 */

import { verifyJwt, getBearerToken } from './jwt.js';
import { json } from './db.js';
import {
  ensureTaskSchema,
  createTask,
  getTask,
  listTasks,
  listEvents,
  listSteps,
  findTaskByIdempotencyKey,
  setTaskStatus,
  addEvent,
  serializeTask,
  serializeStep,
  serializeEvent,
  getSettlement,
  generateTaskId,
} from './task-engine/store.js';
import { TASK_STATUS, TASK_EVENT, isTerminal } from './task-engine/state.js';
import { TASK_MESSAGES } from './task-engine/messages.js';
import { scheduleTask } from './task-runner.js';
import { ensureSeedProviders, listProviders, syncFromGoogleSheet } from './task-engine/registry.js';

const MAX_REQUEST_CHARS = 4000;

const MSG = TASK_MESSAGES;

async function resolveIdentity(request, env) {
  const token = getBearerToken(request);
  if (!token) return null;

  const userSecret = env.OAO_USER_JWT_SECRET || env.OAO_JWT_SECRET;
  if (userSecret) {
    const payload = await verifyJwt(token, userSecret);
    if (payload?.sub && payload.role === 'user') {
      return { userId: String(payload.sub).toLowerCase(), isAdmin: false, uid: payload.uid || null };
    }
  }

  const adminSecret = String(env.OAO_ADMIN_JWT_SECRET || env.OAO_JWT_SECRET || '').trim();
  if (!adminSecret) return null;
  const adminPayload = await verifyJwt(token, adminSecret);
  if (adminPayload?.role === 'admin') {
    return { userId: `admin:${adminPayload.sub || 'admin'}`.toLowerCase(), isAdmin: true };
  }
  return null;
}

/**
 * Safety net: if a task is mid-flight but nothing holds its lease and it has
 * been idle, put it back on the runner.
 */
async function reviveIfStalled(env, taskRow, ctx) {
  if (!taskRow || isTerminal(taskRow.status)) return false;
  const leaseAlive = taskRow.lease_expires_at && new Date(taskRow.lease_expires_at).getTime() > Date.now();
  if (leaseAlive) return false;
  if (Date.now() - new Date(taskRow.updated_at).getTime() < 15000) return false;
  await scheduleTask(env, taskRow.task_id, ctx);
  return true;
}

function canRead(identity, taskRow) {
  if (!taskRow) return false;
  if (identity.isAdmin) return true;
  return taskRow.user_id === identity.userId;
}

async function buildTaskView(db, taskRow, { includeSteps = true } = {}) {
  const view = { ...serializeTask(taskRow) };
  if (includeSteps) {
    view.steps = (await listSteps(db, taskRow.task_id)).map(serializeStep);
  }
  view.settlement = await getSettlement(db, taskRow.task_id);
  return view;
}

function sseHeaders(corsHeaders) {
  return {
    ...corsHeaders,
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
  };
}

async function streamTask(db, taskId, corsHeaders) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event, data) => {
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      };
      let lastEventId = 0;
      const deadline = Date.now() + 90000;
      try {
        while (Date.now() < deadline) {
          const row = await getTask(db, taskId);
          if (!row) {
            send('error', { error: 'not_found' });
            break;
          }
          const events = await listEvents(db, taskId, { sinceId: lastEventId });
          for (const ev of events) {
            lastEventId = ev.id;
            send('task-event', serializeEvent(ev));
          }
          send('task', serializeTask(row));
          if (isTerminal(row.status)) break;
          await new Promise((r) => setTimeout(r, 1000));
        }
      } catch (err) {
        try { send('error', { error: 'stream_error', message: err?.message || String(err) }); } catch (_) {}
      } finally {
        try { controller.close(); } catch (_) {}
      }
    },
  });
  return new Response(stream, { headers: sseHeaders(corsHeaders) });
}

export async function handleTasksApi(request, env, url, corsHeaders, ctx) {
  if (!env.DB) {
    return json({ error: 'db_not_configured', message: 'Task Engine requires the D1 binding DB' }, 503, corsHeaders);
  }
  try {
    await ensureTaskSchema(env.DB);
    await ensureSeedProviders(env.DB);
  } catch (err) {
    return json({ error: 'schema_init_failed', message: err?.message || String(err) }, 500, corsHeaders);
  }

  const identity = await resolveIdentity(request, env);
  if (!identity) {
    return json({
      error: 'unauthorized',
      message: 'Task API requires a logged-in OAO session',
    }, 401, corsHeaders);
  }

  const db = env.DB;
  const path = url.pathname.replace(/^\/admin\/api\/tasks/, '/api/tasks').replace(/\/$/, '') || '/api/tasks';
  const method = request.method;

  // Registry view
  if (path === '/api/tasks/capabilities' && method === 'GET') {
    if (env.CAPABILITY_SHEET_CSV_URL) {
      try { await syncFromGoogleSheet(db, env); } catch (_) { /* optional source */ }
    }
    const providers = await listProviders(db);
    return json({
      ok: true,
      providers: providers.map((p) => ({
        providerId: p.providerId,
        capability: p.capability,
        name: p.name,
        protocol: p.protocol,
        endpoint: p.endpoint,
        status: p.status,
        priority: p.priority,
        source: p.source,
        credentialReady: p.authEnv ? !!env[p.authEnv] : true,
      })),
    }, 200, corsHeaders);
  }

  // Create
  if (path === '/api/tasks' && method === 'POST') {
    let body;
    try { body = await request.json(); } catch (_) {
      return json({ error: 'invalid_json' }, 400, corsHeaders);
    }
    const text = String(body?.request || '').trim();
    if (!text) return json({ error: 'request_required' }, 400, corsHeaders);
    if (text.length > MAX_REQUEST_CHARS) {
      return json({ error: 'request_too_long', max: MAX_REQUEST_CHARS }, 400, corsHeaders);
    }

    const idempotencyKey = String(body?.idempotencyKey || '').trim() || null;
    if (idempotencyKey) {
      const existing = await findTaskByIdempotencyKey(db, identity.userId, idempotencyKey);
      if (existing) {
        return json({ ok: true, deduplicated: true, task: await buildTaskView(db, existing) }, 200, corsHeaders);
      }
    }

    const taskId = generateTaskId();
    const row = await createTask(db, {
      taskId,
      userId: identity.userId,
      request: text,
      idempotencyKey,
    });
    await addEvent(db, taskId, TASK_EVENT.TASK_CREATED, MSG.created, { userId: identity.userId });
    await scheduleTask(env, taskId, ctx);

    return json({ ok: true, task: await buildTaskView(db, row) }, 201, corsHeaders);
  }

  // List
  if (path === '/api/tasks' && method === 'GET') {
    const all = identity.isAdmin && url.searchParams.get('all') !== '0';
    const status = url.searchParams.get('status') || null;
    const limit = Number(url.searchParams.get('limit') || 30);
    const rows = await listTasks(db, {
      userId: all ? null : identity.userId,
      status,
      limit: Number.isFinite(limit) ? limit : 30,
    });
    return json({
      ok: true,
      scope: all ? 'all' : 'self',
      tasks: rows.map((r) => serializeTask(r)),
    }, 200, corsHeaders);
  }

  const detail = path.match(/^\/api\/tasks\/([^/]+)(?:\/(events|stream|cancel|retry|steps))?$/);
  if (!detail) return json({ error: 'not_found' }, 404, corsHeaders);

  const taskId = decodeURIComponent(detail[1]);
  const action = detail[2] || '';
  const row = await getTask(db, taskId);
  if (!row) return json({ error: 'task_not_found' }, 404, corsHeaders);
  if (!canRead(identity, row)) return json({ error: 'forbidden' }, 403, corsHeaders);

  if (!action && method === 'GET') {
    await reviveIfStalled(env, row, ctx);
    return json({ ok: true, task: await buildTaskView(db, row) }, 200, corsHeaders);
  }

  if (action === 'steps' && method === 'GET') {
    return json({ ok: true, steps: (await listSteps(db, taskId)).map(serializeStep) }, 200, corsHeaders);
  }

  if (action === 'events' && method === 'GET') {
    const since = Number(url.searchParams.get('since') || 0);
    const events = await listEvents(db, taskId, { sinceId: Number.isFinite(since) ? since : 0 });
    await reviveIfStalled(env, row, ctx);
    return json({
      ok: true,
      taskId,
      status: row.status,
      events: events.map(serializeEvent),
    }, 200, corsHeaders);
  }

  if (action === 'stream' && method === 'GET') {
    await reviveIfStalled(env, row, ctx);
    return streamTask(db, taskId, corsHeaders);
  }

  if (action === 'cancel' && method === 'POST') {
    if (isTerminal(row.status)) {
      return json({ error: 'task_already_terminal', status: row.status }, 409, corsHeaders);
    }
    const updated = await setTaskStatus(db, taskId, TASK_STATUS.CANCELLED, {
      error: {
        errorCode: 'cancelled_by_' + (identity.isAdmin ? 'admin' : 'user'),
        errorMessage: MSG.cancelled,
      },
    });
    await addEvent(db, taskId, TASK_EVENT.TASK_CANCELLED, MSG.cancelled, { by: identity.userId });
    return json({ ok: true, task: await buildTaskView(db, updated || (await getTask(db, taskId))) }, 200, corsHeaders);
  }

  if (action === 'retry' && method === 'POST') {
    if (![TASK_STATUS.FAILED, TASK_STATUS.TIMEOUT, TASK_STATUS.CANCELLED].includes(row.status)) {
      return json({ error: 'task_not_retryable', status: row.status }, 409, corsHeaders);
    }
    // Drop unfinished steps so the engine re-runs exactly the phases that broke,
    // while successful steps stay and are replayed from their stored output.
    await db.prepare("DELETE FROM task_steps WHERE task_id = ? AND status != 'SUCCEEDED'").bind(taskId).run();
    await db.prepare(
      `UPDATE tasks SET status = ?, error_json = NULL, retry_count = retry_count + 1,
         lease_owner = NULL, lease_expires_at = NULL, completed_at = NULL, updated_at = ?
       WHERE task_id = ?`
    ).bind(TASK_STATUS.CREATED, new Date().toISOString(), taskId).run();
    await addEvent(db, taskId, TASK_EVENT.TASK_RETRY, MSG.requeued, { by: identity.userId });
    await scheduleTask(env, taskId, ctx);

    return json({ ok: true, task: await buildTaskView(db, await getTask(db, taskId)) }, 202, corsHeaders);
  }

  return json({ error: 'not_found' }, 404, corsHeaders);
}

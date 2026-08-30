/**
 * OAO Task Engine — frontend client.
 *
 * The browser never decides task state: it submits a request, then reads the
 * real Task and TaskEvent records from the Worker API (SSE, polling fallback).
 */
(function (global) {
  'use strict';

  const ADMIN_TOKEN_KEY = 'oao_admin_worker_token';

  function baseUrl() {
    if (global.OAOPlatform?.resolveWorkerBaseUrl) return global.OAOPlatform.resolveWorkerBaseUrl();
    if (global.OAO_WORKER_URL) return String(global.OAO_WORKER_URL).replace(/\/$/, '');
    return 'https://oao-ai.wh529007.workers.dev';
  }

  function adminToken() {
    try { return localStorage.getItem(ADMIN_TOKEN_KEY) || ''; } catch (_) { return ''; }
  }

  /**
   * Resolves a bearer token: the platform user session for wallet/WeChat
   * logins, or the admin worker session when signed in as administrator.
   */
  async function resolveToken() {
    const platform = global.OAOPlatform;
    if (platform) {
      const existing = platform.getToken?.();
      if (existing) return existing;
      try {
        const session = await platform.ensurePlatformSession?.({ silent: true });
        if (session?.ok && session.token) return session.token;
      } catch (_) { /* fall through to admin */ }
    }
    if (global.isOAOAdminVerified?.()) {
      try { await global.ensureOaoAdminWorkerSession?.(); } catch (_) {}
      const token = adminToken();
      if (token) return token;
    }
    return '';
  }

  async function apiFetch(path, options) {
    options = options || {};
    const token = options.token || (await resolveToken());
    if (!token) {
      const err = new Error('not_logged_in');
      err.code = 'not_logged_in';
      throw err;
    }
    const res = await fetch(baseUrl() + path, {
      method: options.method || 'GET',
      headers: Object.assign(
        { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        options.headers || {}
      ),
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: options.signal,
    });
    if (options.raw) return res;
    let data = null;
    try { data = await res.json(); } catch (_) {}
    if (!res.ok) {
      const err = new Error((data && (data.message || data.error)) || 'HTTP ' + res.status);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  async function createTask(request, opts) {
    opts = opts || {};
    const data = await apiFetch('/api/tasks', {
      method: 'POST',
      body: {
        request: String(request || '').trim(),
        idempotencyKey: opts.idempotencyKey || null,
      },
    });
    return data.task;
  }

  async function getTask(taskId) {
    return (await apiFetch('/api/tasks/' + encodeURIComponent(taskId))).task;
  }

  async function listTasks(opts) {
    opts = opts || {};
    const params = new URLSearchParams();
    if (opts.limit) params.set('limit', String(opts.limit));
    if (opts.status) params.set('status', opts.status);
    if (opts.all === false) params.set('all', '0');
    const qs = params.toString();
    return (await apiFetch('/api/tasks' + (qs ? '?' + qs : ''))).tasks || [];
  }

  async function listEvents(taskId, sinceId) {
    const data = await apiFetch(
      '/api/tasks/' + encodeURIComponent(taskId) + '/events?since=' + (sinceId || 0)
    );
    return data.events || [];
  }

  async function cancelTask(taskId) {
    return (await apiFetch('/api/tasks/' + encodeURIComponent(taskId) + '/cancel', { method: 'POST' })).task;
  }

  async function retryTask(taskId) {
    return (await apiFetch('/api/tasks/' + encodeURIComponent(taskId) + '/retry', { method: 'POST' })).task;
  }

  async function listCapabilities() {
    return (await apiFetch('/api/tasks/capabilities')).providers || [];
  }

  function isTerminal(status) {
    return ['COMPLETED', 'FAILED', 'CANCELLED', 'TIMEOUT'].includes(status);
  }

  async function pollUntilTerminal(taskId, handlers, signal) {
    let sinceId = 0;
    let task = null;
    while (!signal?.aborted) {
      const events = await listEvents(taskId, sinceId);
      for (const ev of events) {
        sinceId = ev.id;
        handlers.onEvent?.(ev);
      }
      task = await getTask(taskId);
      handlers.onTask?.(task);
      if (isTerminal(task.status)) return task;
      await new Promise((r) => setTimeout(r, 1500));
    }
    return task;
  }

  /**
   * Subscribes to a task via SSE and falls back to polling when the stream is
   * unavailable. Resolves with the final task once it reaches a terminal state.
   */
  async function subscribe(taskId, handlers, opts) {
    handlers = handlers || {};
    opts = opts || {};
    const controller = new AbortController();
    const signal = opts.signal || controller.signal;

    let res;
    try {
      res = await apiFetch('/api/tasks/' + encodeURIComponent(taskId) + '/stream', {
        raw: true,
        headers: { Accept: 'text/event-stream' },
        signal,
      });
    } catch (_) {
      return pollUntilTerminal(taskId, handlers, signal);
    }
    if (!res.ok || !res.body) return pollUntilTerminal(taskId, handlers, signal);

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let latest = null;

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const chunks = buffer.split('\n\n');
        buffer = chunks.pop() || '';
        for (const chunk of chunks) {
          const lines = chunk.split('\n');
          const type = (lines.find((l) => l.startsWith('event: ')) || '').slice(7).trim();
          const dataLine = lines.find((l) => l.startsWith('data: '));
          if (!dataLine) continue;
          let payload;
          try { payload = JSON.parse(dataLine.slice(6)); } catch (_) { continue; }
          if (type === 'task-event') handlers.onEvent?.(payload);
          else if (type === 'task') {
            latest = payload;
            handlers.onTask?.(payload);
          }
        }
      }
    } catch (_) {
      return pollUntilTerminal(taskId, handlers, signal);
    } finally {
      try { reader.cancel(); } catch (_) {}
    }

    if (latest && isTerminal(latest.status)) return latest;
    return pollUntilTerminal(taskId, handlers, signal);
  }

  /** Creates a task and follows it to completion. */
  async function runRequest(request, handlers, opts) {
    const task = await createTask(request, opts);
    handlers?.onCreated?.(task);
    handlers?.onTask?.(task);
    if (isTerminal(task.status)) return task;
    return subscribe(task.taskId, handlers, opts);
  }

  global.OAO_TASK_CLIENT = {
    baseUrl,
    resolveToken,
    createTask,
    getTask,
    listTasks,
    listEvents,
    cancelTask,
    retryTask,
    listCapabilities,
    subscribe,
    runRequest,
    isTerminal,
  };
})(typeof window !== 'undefined' ? window : globalThis);

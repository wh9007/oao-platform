/**
 * OAO AI Gateway — the single outbound path for every server-side LLM call.
 *
 * Backends:
 *   ollama      -> OLLAMA_ORIGIN tunnel -> local Ollama (default, privacy-first)
 *   anythingllm -> LLM_ORIGIN tunnel    -> local AnythingLLM workspace (RAG)
 *
 * Callers never talk to a model directly: they get uniform timeouts, request
 * ids, task/step correlation, structured errors and one logging path.
 */

import { insertGlmCallLog } from '../rate-limit.js';

export const AI_BACKEND = {
  OLLAMA: 'ollama',
  ANYTHINGLLM: 'anythingllm',
};

const DEFAULT_TIMEOUT_MS = 90000;
const DEFAULT_MODEL = 'qwen2.5:7b';
const DEFAULT_WORKSPACE = 'oaoeth';

/**
 * Errors the caller must be able to branch on. `unavailable` means the local
 * stack is simply not running: the task should wait, not fail.
 */
export class AiGatewayError extends Error {
  constructor(code, message, extra = {}) {
    super(message || code);
    this.code = code;
    this.unavailable = extra.unavailable === true;
    this.retryable = extra.retryable === true || extra.unavailable === true;
    this.status = extra.status || 0;
    this.detail = extra.detail || '';
  }
}

export function resolveOllamaOrigin(env) {
  return String(env.OLLAMA_ORIGIN || '').replace(/\/$/, '');
}

export function resolveAnythingLlmOrigin(env) {
  return String(env.LOCAL_AI_ORIGIN || env.LLM_ORIGIN || '').replace(/\/$/, '');
}

export function resolveModel(env, requested) {
  return String(requested || env.OLLAMA_MODEL || DEFAULT_MODEL);
}

function newRequestId() {
  return 'ai_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
}

function isOfflineStatus(status) {
  // Cloudflare tunnel origin down (52x/53x) or gateway timeouts.
  return status === 502 || status === 503 || status === 504 || (status >= 520 && status <= 599);
}

async function fetchWithTimeout(url, init, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new AiGatewayError('ai_timeout', `AI request exceeded ${timeoutMs}ms`, { retryable: true });
    }
    throw new AiGatewayError('ai_unreachable', String(err?.message || err), { unavailable: true });
  } finally {
    clearTimeout(timer);
  }
}

async function logCall(env, entry) {
  if (!env?.DB) return;
  await insertGlmCallLog(env.DB, {
    walletAddress: entry.userId || null,
    clientIp: 'worker',
    source: entry.source || 'ai_gateway',
    success: entry.success,
    inputChars: entry.inputChars || 0,
    outputChars: entry.outputChars || 0,
    durationMs: entry.durationMs || 0,
    errorCode: entry.errorCode || null,
  });
}

function countChars(messages) {
  if (!Array.isArray(messages)) return 0;
  return messages.reduce((sum, m) => sum + String(m?.content || '').length, 0);
}

async function callOllama(env, opts, requestId) {
  const origin = resolveOllamaOrigin(env);
  if (!origin) {
    throw new AiGatewayError('ai_backend_not_configured', 'OLLAMA_ORIGIN is not set', { unavailable: true });
  }
  const model = resolveModel(env, opts.model);
  const res = await fetchWithTimeout(`${origin}/api/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-OAO-Request-Id': requestId,
    },
    body: JSON.stringify({
      model,
      messages: opts.messages,
      stream: false,
      format: opts.json ? 'json' : undefined,
      options: {
        temperature: typeof opts.temperature === 'number' ? opts.temperature : 0.2,
      },
    }),
  }, opts.timeoutMs || DEFAULT_TIMEOUT_MS);

  const raw = await res.text();
  if (!res.ok) {
    const offline = isOfflineStatus(res.status);
    const missingModel = res.status === 404 && /model/i.test(raw);
    throw new AiGatewayError(
      missingModel ? 'ai_model_missing' : offline ? 'ai_unreachable' : 'ai_upstream_error',
      `Ollama returned HTTP ${res.status}`,
      { status: res.status, detail: raw.slice(0, 500), unavailable: offline, retryable: !missingModel },
    );
  }

  let payload;
  try { payload = JSON.parse(raw); } catch (_) {
    throw new AiGatewayError('ai_invalid_response', 'Ollama returned non-JSON body', { detail: raw.slice(0, 500) });
  }
  const content = payload?.message?.content || '';
  if (!content) {
    throw new AiGatewayError('ai_empty_response', 'Ollama returned an empty message', { retryable: true });
  }
  return { content, model, backend: AI_BACKEND.OLLAMA };
}

async function callAnythingLlm(env, opts, requestId) {
  const origin = resolveAnythingLlmOrigin(env);
  if (!origin) {
    throw new AiGatewayError('ai_backend_not_configured', 'LOCAL_AI_ORIGIN is not set', { unavailable: true });
  }
  const workspace = String(opts.workspace || env.ANYTHINGLLM_WORKSPACE || DEFAULT_WORKSPACE);
  const headers = {
    'Content-Type': 'application/json',
    'X-OAO-Request-Id': requestId,
  };
  if (env.ANYTHINGLLM_API_KEY) headers.Authorization = `Bearer ${env.ANYTHINGLLM_API_KEY}`;

  const res = await fetchWithTimeout(`${origin}/api/v1/workspace/${encodeURIComponent(workspace)}/chat`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      message: opts.prompt || opts.messages?.map((m) => m.content).join('\n\n') || '',
      mode: opts.mode || 'query',
      sessionId: opts.sessionId || requestId,
    }),
  }, opts.timeoutMs || DEFAULT_TIMEOUT_MS);

  const raw = await res.text();
  if (!res.ok) {
    const offline = isOfflineStatus(res.status);
    throw new AiGatewayError(offline ? 'ai_unreachable' : 'ai_upstream_error',
      `AnythingLLM returned HTTP ${res.status}`,
      { status: res.status, detail: raw.slice(0, 500), unavailable: offline, retryable: true });
  }

  let payload;
  try { payload = JSON.parse(raw); } catch (_) {
    throw new AiGatewayError('ai_invalid_response', 'AnythingLLM returned non-JSON body', { detail: raw.slice(0, 500) });
  }
  if (payload?.error) {
    throw new AiGatewayError('ai_upstream_error', String(payload.error), { detail: raw.slice(0, 500) });
  }
  const content = payload?.textResponse || '';
  if (!content) {
    throw new AiGatewayError('ai_empty_response', 'AnythingLLM returned an empty answer', { retryable: true });
  }
  return {
    content,
    model: payload?.model || 'anythingllm',
    backend: AI_BACKEND.ANYTHINGLLM,
    sources: Array.isArray(payload?.sources) ? payload.sources : [],
  };
}

/**
 * Single entry point. Returns { content, model, backend, requestId, durationMs }.
 * Throws AiGatewayError; callers decide whether to wait, retry or fail.
 */
export async function chat(env, opts = {}) {
  const requestId = opts.requestId || newRequestId();
  const backend = opts.backend === AI_BACKEND.ANYTHINGLLM ? AI_BACKEND.ANYTHINGLLM : AI_BACKEND.OLLAMA;
  const started = Date.now();
  const inputChars = countChars(opts.messages) || String(opts.prompt || '').length;

  try {
    const result = backend === AI_BACKEND.ANYTHINGLLM
      ? await callAnythingLlm(env, opts, requestId)
      : await callOllama(env, opts, requestId);
    const durationMs = Date.now() - started;
    await logCall(env, {
      source: opts.source || `ai_${backend}`,
      userId: opts.userId,
      success: true,
      inputChars,
      outputChars: result.content.length,
      durationMs,
    });
    return { ...result, requestId, durationMs };
  } catch (err) {
    const durationMs = Date.now() - started;
    await logCall(env, {
      source: opts.source || `ai_${backend}`,
      userId: opts.userId,
      success: false,
      inputChars,
      durationMs,
      errorCode: err?.code || 'ai_error',
    });
    throw err;
  }
}

/** Convenience wrapper for prompts that must return JSON. */
export async function chatJson(env, opts = {}) {
  const result = await chat(env, { ...opts, json: true });
  const text = result.content.trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) {
    throw new AiGatewayError('ai_invalid_json', 'Model did not return a JSON object', {
      retryable: true,
      detail: text.slice(0, 500),
    });
  }
  try {
    return { ...result, data: JSON.parse(text.slice(start, end + 1)) };
  } catch (err) {
    throw new AiGatewayError('ai_invalid_json', String(err?.message || err), {
      retryable: true,
      detail: text.slice(0, 500),
    });
  }
}

/** Health probe used by /api/ai/health and by the engine before planning. */
export async function probe(env) {
  const out = {
    ollama: { configured: !!resolveOllamaOrigin(env), online: false, models: [], error: null },
    anythingllm: { configured: !!resolveAnythingLlmOrigin(env), online: false, error: null },
  };

  if (out.ollama.configured) {
    try {
      const res = await fetchWithTimeout(`${resolveOllamaOrigin(env)}/api/tags`, { method: 'GET' }, 8000);
      if (res.ok) {
        const data = await res.json();
        out.ollama.online = true;
        out.ollama.models = (data?.models || []).map((m) => m.name).slice(0, 50);
      } else {
        out.ollama.error = `HTTP ${res.status}`;
      }
    } catch (err) {
      out.ollama.error = err?.code || String(err?.message || err);
    }
  }

  if (out.anythingllm.configured) {
    try {
      const res = await fetchWithTimeout(`${resolveAnythingLlmOrigin(env)}/api/ping`, { method: 'GET' }, 8000);
      out.anythingllm.online = res.ok;
      if (!res.ok) out.anythingllm.error = `HTTP ${res.status}`;
    } catch (err) {
      out.anythingllm.error = err?.code || String(err?.message || err);
    }
  }

  return out;
}

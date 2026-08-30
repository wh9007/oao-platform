/**
 * OAO Task Engine — HTTP Provider Adapter.
 *
 * Implements the ProviderAdapter contract (validate / execute / getStatus / cancel)
 * against a real external HTTP endpoint. Credentials are read from Worker
 * secrets only; nothing here fabricates a result.
 */

const DEFAULT_TIMEOUT_MS = 30000;

function resolvePath(obj, path) {
  if (!path) return obj;
  return path.split('.').reduce((acc, key) => {
    if (acc === null || acc === undefined) return undefined;
    const idx = Number(key);
    return Number.isInteger(idx) && Array.isArray(acc) ? acc[idx] : acc[key];
  }, obj);
}

function renderTemplate(node, context) {
  if (typeof node === 'string') {
    const whole = node.match(/^\{\{([a-zA-Z0-9_.]+)\}\}$/);
    if (whole) {
      const value = resolvePath(context, whole[1]);
      return value === undefined ? '' : value;
    }
    return node.replace(/\{\{([a-zA-Z0-9_.]+)\}\}/g, (_, expr) => {
      const value = resolvePath(context, expr);
      return value === undefined || value === null ? '' : String(value);
    });
  }
  if (Array.isArray(node)) return node.map((item) => renderTemplate(item, context));
  if (node && typeof node === 'object') {
    const out = {};
    for (const [key, value] of Object.entries(node)) out[key] = renderTemplate(value, context);
    return out;
  }
  return node;
}

export class HTTPProviderAdapter {
  constructor(provider, env) {
    this.provider = provider;
    this.env = env;
    this.id = provider?.providerId;
    this.protocol = 'HTTP';
  }

  validate(input) {
    const errors = [];
    if (!this.provider) errors.push('provider_missing');
    if (!this.provider?.endpoint) errors.push('endpoint_missing');
    if (this.provider?.authEnv && !this.env[this.provider.authEnv]) {
      errors.push(`credential_missing:${this.provider.authEnv}`);
    }
    const schema = this.provider?.metadata?.inputSchema;
    if (schema && typeof schema === 'object') {
      for (const key of Object.keys(schema)) {
        const value = input?.[key];
        if (value === undefined || value === null || String(value).trim() === '') {
          errors.push(`input_missing:${key}`);
        }
      }
    }
    return { ok: errors.length === 0, errors };
  }

  async execute(input, { idempotencyKey, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
    const validation = this.validate(input);
    if (!validation.ok) {
      return {
        ok: false,
        errorCode: 'invalid_input',
        errorMessage: validation.errors.join(','),
        retryable: false,
      };
    }

    const context = {
      input: input || {},
      env: {
        ...this.env,
        OLLAMA_MODEL: this.env.OLLAMA_MODEL || 'qwen2.5:7b',
        ZHIPU_MODEL: this.env.ZHIPU_MODEL || '',
      },
      task: { idempotencyKey },
    };
    const body = renderTemplate(this.provider.requestTemplate || {}, context);
    const endpoint = String(renderTemplate(this.provider.endpoint || '', context) || '').trim();
    if (!endpoint || endpoint.includes('{{')) {
      return {
        ok: false,
        errorCode: 'endpoint_unresolved',
        errorMessage: `Provider endpoint could not be resolved: ${this.provider.endpoint}`,
        retryable: false,
      };
    }
    const headers = {
      'Content-Type': 'application/json',
      'Idempotency-Key': idempotencyKey || '',
    };
    if (this.provider.authEnv) {
      const secret = this.env[this.provider.authEnv];
      headers.Authorization =
        this.provider.authScheme === 'raw' ? secret : `Bearer ${secret}`;
    }

    const startedAt = Date.now();
    let res;
    try {
      res = await fetch(endpoint, {
        method: this.provider.method || 'POST',
        headers,
        body: (this.provider.method || 'POST') === 'GET' ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      const aborted = err?.name === 'TimeoutError' || err?.name === 'AbortError';
      return {
        ok: false,
        errorCode: aborted ? 'provider_timeout' : 'provider_unreachable',
        errorMessage: err?.message || String(err),
        retryable: true,
        unavailable: !aborted,
        durationMs: Date.now() - startedAt,
      };
    }

    const text = await res.text();
    const durationMs = Date.now() - startedAt;

    if (!res.ok) {
      const offline = res.status === 502 || res.status === 503 || res.status === 504
        || (res.status >= 520 && res.status <= 599);
      return {
        ok: false,
        errorCode: `provider_http_${res.status}`,
        errorMessage: `Provider returned HTTP ${res.status}`,
        providerResponse: text.slice(0, 1000),
        retryable: offline || res.status === 429 || res.status >= 500,
        unavailable: offline,
        durationMs,
      };
    }

    let parsed = null;
    try {
      parsed = JSON.parse(text);
    } catch (_) {
      parsed = null;
    }

    const output = this.provider.responsePath
      ? resolvePath(parsed, this.provider.responsePath)
      : parsed ?? text;

    if (output === undefined || output === null || String(output).trim() === '') {
      return {
        ok: false,
        errorCode: 'provider_empty_result',
        errorMessage: 'Provider returned an empty result',
        providerResponse: text.slice(0, 1000),
        retryable: true,
        durationMs,
      };
    }

    return {
      ok: true,
      output: typeof output === 'string' ? output.trim() : output,
      providerId: this.provider.providerId,
      durationMs,
      raw: { status: res.status, bytes: text.length },
    };
  }

  async getStatus() {
    if (!this.provider?.endpoint) return { status: 'UNKNOWN' };
    if (this.provider.authEnv && !this.env[this.provider.authEnv]) {
      return { status: 'UNAVAILABLE', reason: 'credential_missing' };
    }
    return { status: 'ACTIVE' };
  }

  async cancel() {
    // Synchronous HTTP providers expose no server-side cancel; the engine stops
    // driving the task and marks it CANCELLED itself.
    return { ok: false, reason: 'cancel_not_supported_by_protocol' };
  }
}

import { LocalLlmProviderAdapter } from './local-llm-provider.js';

export function createAdapter(provider, env) {
  const protocol = String(provider?.protocol || 'HTTP').toUpperCase();
  if (protocol === 'LOCAL_LLM' || protocol === 'OLLAMA') {
    return new LocalLlmProviderAdapter(provider, env);
  }
  if (protocol === 'HTTP' || protocol === 'HTTPS') {
    return new HTTPProviderAdapter(provider, env);
  }
  const err = new Error(`unsupported_protocol:${protocol}`);
  err.code = 'unsupported_protocol';
  throw err;
}

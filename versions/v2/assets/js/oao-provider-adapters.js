/**
 * Provider Adapters — discover / execute / getStatus
 * Uses window.OAO_AI_BRIDGE when available (set from OAO.html after config load).
 */
(function (global) {
  'use strict';

  function bridge() {
    return global.OAO_AI_BRIDGE || null;
  }

  function workerUrl() {
    const b = bridge();
    if (b?.resolveWorkerBaseUrl) return b.resolveWorkerBaseUrl();
    if (global.OAO_WORKER_URL) return String(global.OAO_WORKER_URL).replace(/\/$/, '');
    return 'https://oao-ai.wh529007.workers.dev';
  }

  function ollamaUrl() {
    const b = bridge();
    if (b?.resolveOllamaBaseUrl) return b.resolveOllamaBaseUrl();
    const host = global.location?.hostname || '';
    if (host === 'localhost' || host === '127.0.0.1' || !host) {
      return 'http://127.0.0.1:11434';
    }
    return workerUrl() + '/ollama';
  }

  function aiBaseUrl() {
    const b = bridge();
    if (b?.resolveAiBaseUrl) return b.resolveAiBaseUrl();
    const host = global.location?.hostname || '';
    if (host === 'localhost' || host === '127.0.0.1' || !host) {
      return 'http://127.0.0.1:3001';
    }
    return workerUrl();
  }

  function lang() {
    const b = bridge();
    if (b?.currentLang) return b.currentLang() || 'zh';
    return global.getOAOLang?.() || 'zh';
  }

  function buildTranslationPrompt(payload, targetLang, capability) {
    const text = String(payload || '').trim();
    const target = targetLang === 'zh' ? 'Chinese' : 'English';
    const targetZh = targetLang === 'zh' ? '中文' : '英文';
    if (lang() === 'zh') {
      return `请将以下内容翻译成${targetZh}。只输出译文，不要解释、不要加引号：\n\n${text}`;
    }
    return `Translate the following into ${target}. Output only the translation, no explanation:\n\n${text}`;
  }

  function buildExecutionPrompt(requirement, capability) {
    const cap = capability || requirement.primaryCapability;
    const payload = requirement.payload || requirement.raw || '';
    if (cap === 'translation') {
      return buildTranslationPrompt(payload, requirement.targetLang || 'en', cap);
    }
    if (cap === 'summarization') {
      return lang() === 'zh'
        ? `请摘要以下内容：\n\n${payload}`
        : `Summarize the following:\n\n${payload}`;
    }
    return payload;
  }

  async function probeGlm() {
    try {
      const res = await fetch(workerUrl() + '/glm/health', { method: 'GET' });
      if (!res.ok) return 'offline';
      const data = await res.json().catch(() => ({}));
      return data?.ok === false ? 'degraded' : 'online';
    } catch (_) {
      return 'offline';
    }
  }

  async function probeOllama() {
    try {
      const res = await fetch(ollamaUrl() + '/api/tags', { method: 'GET' });
      return res.ok ? 'online' : 'offline';
    } catch (_) {
      return 'offline';
    }
  }

  async function probeAnythingLLM() {
    const b = bridge();
    if (b?.checkAnythingLLMHealth) {
      try {
        const h = await b.checkAnythingLLMHealth();
        return h?.ok ? 'online' : 'offline';
      } catch (_) {
        return 'offline';
      }
    }
    try {
      const cfg = b?.LLM_CONFIG || {};
      const base = aiBaseUrl();
      const headers = {};
      if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
      const res = await fetch(`${base}/api/v1/system`, { headers });
      return res.ok ? 'online' : 'offline';
    } catch (_) {
      return 'offline';
    }
  }

  async function discover(adapterId) {
    if (adapterId === 'glm') return { adapterId, status: await probeGlm() };
    if (adapterId === 'ollama') return { adapterId, status: await probeOllama() };
    if (adapterId === 'anythingllm') return { adapterId, status: await probeAnythingLLM() };
    return { adapterId, status: 'unknown' };
  }

  async function discoverAll(registry) {
    const reg = registry || global.OAO_REGISTRY;
    const ids = [...new Set((reg?.PROVIDERS || []).map((p) => p.adapterId))];
    const results = await Promise.all(ids.map((id) => discover(id)));
    results.forEach((r) => {
      (reg?.PROVIDERS || [])
        .filter((p) => p.adapterId === r.adapterId)
        .forEach((p) => reg.setProviderStatus(p.providerId, r.status));
    });
    return results;
  }

  async function executeGlm(prompt, opts) {
    const options = opts || {};
    const timeout = options.timeout || 120000;
    const maxAttempts = options.retries != null ? options.retries : 2;
    let lastErr = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const timer = new Promise((_, reject) => {
        setTimeout(() => reject(new Error('GLM timeout')), timeout);
      });
      try {
        const res = await Promise.race([
          fetch(workerUrl() + '/glm/chat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              messages: [{ role: 'user', content: prompt }],
              stream: false,
              temperature: 0.2,
              max_tokens: 2048,
              _oaoMeta: global.OAOPlatform?.buildGlmMeta?.('capability_router') || { source: 'oao-router' }
            })
          }),
          timer
        ]);
        if (!res.ok) {
          const errText = await res.text().catch(() => '');
          if (res.status === 429) {
            global.OAO_REGISTRY?.setProviderStatus('zhipu-glm', 'degraded');
            lastErr = new Error(`GLM 限流(429)：模型繁忙，请稍后重试。${errText.slice(0, 80)}`);
            if (attempt < maxAttempts) {
              await new Promise((r) => setTimeout(r, 1500 * attempt));
              continue;
            }
            throw lastErr;
          }
          throw new Error(`GLM HTTP ${res.status}: ${errText.slice(0, 200)}`);
        }
        const data = await res.json();
        const answer = data?.choices?.[0]?.message?.content
          || data?.message?.content
          || data?.text
          || '';
        if (!String(answer).trim()) throw new Error('GLM empty response');
        return { ok: true, output: String(answer).trim(), providerId: 'zhipu-glm', raw: data };
      } catch (e) {
        lastErr = e;
        if (attempt < maxAttempts && /timeout|network|fetch failed|429/i.test(String(e.message || e))) {
          await new Promise((r) => setTimeout(r, 1200 * attempt));
          continue;
        }
        throw e;
      }
    }
    throw lastErr || new Error('GLM execute failed');
  }

  async function executeOllama(prompt, opts) {
    const options = opts || {};
    const b = bridge();
    const model = b?.OLLAMA_CONFIG?.model || 'qwen2.5:7b';
    const timeout = options.timeout || 90000;
    const timer = new Promise((_, reject) => {
      setTimeout(() => reject(new Error('Ollama timeout')), timeout);
    });
    try {
      const res = await Promise.race([
        fetch(`${ollamaUrl()}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model,
            messages: [{ role: 'user', content: prompt }],
            stream: false
          })
        }),
        timer
      ]);
      if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
      const data = await res.json();
      const output = data?.message?.content?.trim();
      if (!output) throw new Error('Ollama empty response');
      return { ok: true, output, providerId: 'ollama-local', raw: data };
    } catch (e) {
      throw e;
    }
  }

  async function executeAnythingLLM(prompt, opts) {
    const b = bridge();
    if (b?.callLLMAPI) {
      const result = await b.callLLMAPI(prompt, { mode: 'chat', ...(opts || {}) });
      const output = result?.answer || result;
      if (!String(output).trim()) throw new Error('AnythingLLM empty response');
      return { ok: true, output: String(output).trim(), providerId: 'anythingllm-kb', raw: result };
    }
    throw new Error('AnythingLLM bridge not ready');
  }

  async function execute(providerId, requirement, capability) {
    const prompt = buildExecutionPrompt(requirement, capability);
    const provider = global.OAO_REGISTRY?.getProvider(providerId);
    const adapterId = provider?.adapterId || providerId;

    if (adapterId === 'glm' || providerId === 'zhipu-glm') {
      return executeGlm(prompt, requirement.execOptions);
    }
    if (adapterId === 'ollama' || providerId === 'ollama-local') {
      return executeOllama(prompt, requirement.execOptions);
    }
    if (adapterId === 'anythingllm' || providerId === 'anythingllm-kb') {
      return executeAnythingLLM(prompt, requirement.execOptions);
    }
    throw new Error(`Unknown adapter: ${adapterId}`);
  }

  async function getStatus(providerId) {
    const provider = global.OAO_REGISTRY?.getProvider(providerId);
    if (!provider) return { providerId, status: 'unknown' };
    const d = await discover(provider.adapterId);
    global.OAO_REGISTRY?.setProviderStatus(providerId, d.status);
    return { providerId, status: d.status };
  }

  const ADAPTERS = {
    glm: { discover: () => discover('glm'), execute: executeGlm, getStatus: () => probeGlm() },
    ollama: { discover: () => discover('ollama'), execute: executeOllama, getStatus: () => probeOllama() },
    anythingllm: {
      discover: () => discover('anythingllm'),
      execute: executeAnythingLLM,
      getStatus: () => probeAnythingLLM()
    }
  };

  global.OAO_PROVIDER_ADAPTERS = {
    ADAPTERS,
    discover,
    discoverAll,
    execute,
    getStatus,
    buildExecutionPrompt
  };
})(typeof window !== 'undefined' ? window : globalThis);

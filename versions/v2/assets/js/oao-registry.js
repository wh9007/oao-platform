/**
 * OAO Provider Registry + Capability Registry
 * Local registry (Phase 1); architecture supports remote registry later.
 */
(function (global) {
  'use strict';

  const CAPABILITIES = {
    translation: {
      id: 'translation',
      name: 'Translation',
      nameZh: '翻译',
      inputTypes: ['text'],
      outputTypes: ['text'],
      tags: ['nlp', 'language']
    },
    'text-generation': {
      id: 'text-generation',
      name: 'Text Generation',
      nameZh: '文本生成',
      inputTypes: ['text'],
      outputTypes: ['text'],
      tags: ['nlp', 'generation']
    },
    reasoning: {
      id: 'reasoning',
      name: 'Reasoning',
      nameZh: '推理',
      inputTypes: ['text'],
      outputTypes: ['text'],
      tags: ['nlp', 'analysis']
    },
    summarization: {
      id: 'summarization',
      name: 'Summarization',
      nameZh: '摘要',
      inputTypes: ['text'],
      outputTypes: ['text'],
      tags: ['nlp']
    },
    'rag-query': {
      id: 'rag-query',
      name: 'RAG Query',
      nameZh: '知识库检索',
      inputTypes: ['text'],
      outputTypes: ['text'],
      tags: ['kb', 'rag']
    }
  };

  /** Static provider catalog — availability probed at runtime */
  const PROVIDERS = [
    {
      providerId: 'zhipu-glm',
      name: 'Zhipu GLM-4.7-Flash',
      type: 'ai',
      capabilities: ['translation', 'text-generation', 'reasoning', 'summarization'],
      protocol: 'rest',
      pricing: { tier: 'cloud', unit: 'token', estimate: 'low', score: 0.75 },
      reputation: 0.88,
      latencyScore: 0.82,
      supportedInput: ['text'],
      supportedOutput: ['text'],
      authentication: 'worker-proxy',
      executionMethod: 'chat-completions',
      adapterId: 'glm'
    },
    {
      providerId: 'ollama-local',
      name: 'Ollama (Local)',
      type: 'ai',
      capabilities: ['translation', 'text-generation', 'reasoning', 'summarization'],
      protocol: 'rest',
      pricing: { tier: 'local', unit: 'free', estimate: 'free', score: 1.0 },
      reputation: 0.72,
      latencyScore: 0.65,
      supportedInput: ['text'],
      supportedOutput: ['text'],
      authentication: 'none',
      executionMethod: 'ollama-chat',
      adapterId: 'ollama'
    },
    {
      providerId: 'anythingllm-kb',
      name: 'AnythingLLM Workspace',
      type: 'ai',
      capabilities: ['rag-query', 'text-generation', 'summarization'],
      protocol: 'rest',
      pricing: { tier: 'local', unit: 'free', estimate: 'free', score: 0.95 },
      reputation: 0.8,
      latencyScore: 0.7,
      supportedInput: ['text'],
      supportedOutput: ['text'],
      authentication: 'api-key',
      executionMethod: 'anythingllm-chat',
      adapterId: 'anythingllm'
    }
  ];

  const _runtime = {
    providerStatus: Object.create(null),
    lastProbeAt: null
  };

  function listCapabilities() {
    return Object.values(CAPABILITIES).map((c) => ({ ...c }));
  }

  function getCapability(id) {
    return CAPABILITIES[id] ? { ...CAPABILITIES[id] } : null;
  }

  function listProviders(opts) {
    const options = opts || {};
    let list = PROVIDERS.map((p) => ({
      ...p,
      status: _runtime.providerStatus[p.providerId] || 'unknown',
      availability: _runtime.providerStatus[p.providerId] === 'online' ? 'available' : 'unknown'
    }));
    if (options.capability) {
      const cap = String(options.capability);
      list = list.filter((p) => p.capabilities.includes(cap));
    }
    if (options.status === 'online') {
      list = list.filter((p) => p.status === 'online');
    }
    return list;
  }

  function getProvider(providerId) {
    const base = PROVIDERS.find((p) => p.providerId === providerId);
    if (!base) return null;
    return {
      ...base,
      status: _runtime.providerStatus[base.providerId] || 'unknown',
      availability: _runtime.providerStatus[base.providerId] === 'online' ? 'available' : 'unknown'
    };
  }

  function findProvidersForCapabilities(capabilityIds) {
    const caps = Array.isArray(capabilityIds) ? capabilityIds : [capabilityIds];
    if (!caps.length) return [];
    return listProviders().filter((p) => caps.every((c) => p.capabilities.includes(c)));
  }

  function setProviderStatus(providerId, status) {
    _runtime.providerStatus[providerId] = status;
    _runtime.lastProbeAt = new Date().toISOString();
  }

  function getProbeSnapshot() {
    return {
      lastProbeAt: _runtime.lastProbeAt,
      statuses: { ..._runtime.providerStatus }
    };
  }

  global.OAO_REGISTRY = {
    CAPABILITIES,
    PROVIDERS,
    listCapabilities,
    getCapability,
    listProviders,
    getProvider,
    findProvidersForCapabilities,
    setProviderStatus,
    getProbeSnapshot
  };
})(typeof window !== 'undefined' ? window : globalThis);

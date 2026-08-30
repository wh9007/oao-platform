/**
 * OAO Adapter layer — wired to real Provider Registry + Matching (Phase 1)
 */
(function (global) {
  'use strict';

  function notConnected(kind, detail) {
    return {
      ok: false,
      status: 'not_connected',
      kind,
      detail: detail || 'Not Connected',
      at: new Date().toISOString()
    };
  }

  function comingSoon(kind, detail) {
    return {
      ok: false,
      status: 'coming_soon',
      kind,
      detail: detail || 'Coming Soon',
      at: new Date().toISOString()
    };
  }

  const ProviderAdapter = {
    list() {
      const reg = global.OAO_REGISTRY;
      const adapters = global.OAO_PROVIDER_ADAPTERS;
      if (!reg) return notConnected('provider', 'Registry not loaded');
      const providers = reg.listProviders();
      return {
        ok: true,
        status: 'connected',
        kind: 'provider',
        providers,
        probe: reg.getProbeSnapshot(),
        detail: `${providers.length} providers in local registry`,
        at: new Date().toISOString()
      };
    },
    async discover() {
      const adapters = global.OAO_PROVIDER_ADAPTERS;
      const reg = global.OAO_REGISTRY;
      if (!adapters || !reg) return notConnected('provider.discover');
      const probes = await adapters.discoverAll(reg);
      return {
        ok: true,
        status: 'connected',
        kind: 'provider.discover',
        probes,
        providers: reg.listProviders(),
        at: new Date().toISOString()
      };
    },
    async chat(payload) {
      const exec = global.OAO_PROVIDER_ADAPTERS;
      const reg = global.OAO_REGISTRY;
      const req = global.OAO_REQUIREMENT;
      const match = global.OAO_MATCHING;
      if (!exec || !reg || !req || !match) return notConnected('provider.chat');
      const requirement = req.analyzeRequirement(String(payload || ''));
      await exec.discoverAll(reg);
      const matchResult = match.matchRequirement(requirement, reg);
      if (!matchResult.best) return notConnected('provider.chat', 'No matching provider');
      const result = await exec.execute(matchResult.best.providerId, requirement);
      return {
        ok: true,
        status: 'connected',
        kind: 'provider.chat',
        match: matchResult.best,
        result,
        at: new Date().toISOString()
      };
    }
  };

  const AgentAdapter = {
    list() {
      return comingSoon('agent', 'Agent registry via A2A — use Provider Registry for AI capabilities.');
    },
    match(taskOrRequirement) {
      const match = global.OAO_MATCHING;
      const reg = global.OAO_REGISTRY;
      const req = global.OAO_REQUIREMENT;
      if (!match || !reg || !req) return comingSoon('agent.match');
      const requirement = taskOrRequirement?.capabilities
        ? taskOrRequirement
        : req.analyzeRequirement(taskOrRequirement?.description || String(taskOrRequirement || ''));
      return {
        ok: true,
        status: 'local',
        kind: 'agent.match',
        ...match.matchRequirement(requirement, reg),
        at: new Date().toISOString()
      };
    }
  };

  const ToolAdapter = {
    list() {
      const caps = global.OAO_REGISTRY?.listCapabilities?.() || [];
      return {
        ok: true,
        status: 'local',
        kind: 'tool',
        tools: [
          { id: 'meeting', status: 'local' },
          { id: 'translate', status: 'local' },
          { id: 'audit', status: 'local' },
          { id: 'knowledge', status: 'local' }
        ],
        capabilities: caps,
        detail: 'Local tools + capability registry.',
        at: new Date().toISOString()
      };
    }
  };

  const ApiAdapter = {
    mcp() {
      return notConnected('mcp', 'MCP endpoint not connected.');
    },
    a2a() {
      return notConnected('a2a', 'A2A endpoint not connected.');
    }
  };

  const IdentityModel = {
    schema: { user: null, wallet: null, ens: null, agent: null },
    getLinks() {
      return {
        ok: true,
        status: IdentityModel.schema.wallet || IdentityModel.schema.user ? 'partial' : 'empty',
        links: { ...IdentityModel.schema },
        detail: 'No synthetic identity graph.'
      };
    },
    bind(partial) {
      if (!partial || typeof partial !== 'object') {
        return notConnected('identity.bind');
      }
      const next = {
        user: partial.user || IdentityModel.schema.user || null,
        wallet: partial.wallet || IdentityModel.schema.wallet || null,
        ens: partial.ens || IdentityModel.schema.ens || null,
        agent: partial.agent || null
      };
      Object.keys(next).forEach((k) => {
        if (next[k] === '' || next[k] === undefined) next[k] = null;
      });
      IdentityModel.schema = next;
      return { ok: true, status: next.wallet || next.user ? 'bound_local' : 'empty', links: next };
    },
    syncFromSession(session) {
      const s = session || {};
      return IdentityModel.bind({
        user: s.user || s.userId || null,
        wallet: s.wallet || s.address || null,
        ens: s.ens || null,
        agent: null
      });
    }
  };

  const PaymentAdapter = {
    status() {
      return comingSoon('payment', 'PaymentAdapter reserved. No simulated charges.');
    },
    pay() {
      return comingSoon('payment.pay');
    }
  };

  const SettlementAdapter = {
    status() {
      return {
        ok: true,
        status: 'demo',
        kind: 'settlement',
        detail: 'Demo settlement only — no on-chain payment.',
        at: new Date().toISOString()
      };
    },
    settle(task) {
      return {
        ok: true,
        status: 'demo_recorded',
        kind: 'settlement.settle',
        mode: 'demo',
        taskId: task?.id || null,
        detail: 'Settlement recorded locally (demo).',
        at: new Date().toISOString()
      };
    }
  };

  const VerificationAdapter = {
    status() {
      return {
        ok: true,
        status: 'basic',
        kind: 'verification',
        detail: 'Basic output verification active in execution pipeline.',
        at: new Date().toISOString()
      };
    },
    verify(task, execResult) {
      const fn = global.OAO_EXECUTION?.verifyResult;
      if (!fn) return comingSoon('verification.verify');
      const req = task?.requirement || global.OAO_REQUIREMENT?.analyzeRequirement(task?.description || '');
      const result = fn(req, execResult || { output: task?.result });
      return { ok: result.ok, status: result.ok ? 'verified' : 'failed', ...result };
    }
  };

  global.OAO_ADAPTERS = {
    ProviderAdapter,
    AgentAdapter,
    ToolAdapter,
    ApiAdapter,
    IdentityModel,
    PaymentAdapter,
    SettlementAdapter,
    VerificationAdapter,
    notConnected,
    comingSoon
  };
})(typeof window !== 'undefined' ? window : globalThis);

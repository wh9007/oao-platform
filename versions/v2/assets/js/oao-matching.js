/**
 * OAO Matching Engine — weighted scoring, ranked candidates
 */
(function (global) {
  'use strict';

  const WEIGHTS = {
    capabilityMatch: 0.35,
    availability: 0.25,
    reputation: 0.15,
    price: 0.1,
    latency: 0.1,
    inputCompat: 0.05
  };

  function scoreProvider(provider, requirement) {
    const reqCaps = requirement.capabilities || [];
    const providerCaps = provider.capabilities || [];
    const matchedCaps = reqCaps.filter((c) => providerCaps.includes(c));
    const capabilityMatch = reqCaps.length
      ? matchedCaps.length / reqCaps.length
      : 0;

    const availability = provider.status === 'online' ? 1 : provider.status === 'degraded' ? 0.5 : 0.15;
    const reputation = typeof provider.reputation === 'number' ? provider.reputation : 0.5;
    const price = provider.pricing?.score ?? (provider.pricing?.tier === 'local' ? 1 : 0.7);
    const latency = typeof provider.latencyScore === 'number' ? provider.latencyScore : 0.5;
    const inputCompat = (provider.supportedInput || []).includes('text') ? 1 : 0.3;

    const total =
      capabilityMatch * WEIGHTS.capabilityMatch +
      availability * WEIGHTS.availability +
      reputation * WEIGHTS.reputation +
      price * WEIGHTS.price +
      latency * WEIGHTS.latency +
      inputCompat * WEIGHTS.inputCompat;

    const reasons = [];
    if (capabilityMatch >= 1) reasons.push('capability_match');
    if (provider.status === 'online') reasons.push('online');
    if (price >= 0.9) reasons.push('cost_efficient');
    if (latency >= 0.75) reasons.push('low_latency');
    if (reputation >= 0.8) reasons.push('high_reputation');

    return {
      providerId: provider.providerId,
      providerName: provider.name,
      adapterId: provider.adapterId,
      capabilities: matchedCaps,
      score: Math.round(total * 1000) / 1000,
      scorePercent: Math.round(total * 100),
      breakdown: {
        capabilityMatch,
        availability,
        reputation,
        price,
        latency,
        inputCompat
      },
      reasons,
      status: provider.status,
      protocol: provider.protocol,
      pricing: provider.pricing
    };
  }

  function rankCandidates(providers, requirement, opts) {
    const options = opts || {};
    const excludeIds = new Set(options.excludeProviderIds || []);
    const list = (providers || []).filter((p) => !excludeIds.has(p.providerId));
    const scored = list
      .map((p) => scoreProvider(p, requirement))
      .sort((a, b) => b.score - a.score);
    return scored;
  }

  function selectBest(candidates, opts) {
    if (!candidates || !candidates.length) return null;
    const options = opts || {};
    const online = candidates.filter((c) => c.status === 'online' || c.status === 'degraded');
    if (options.preferOnline !== false) {
      if (online.length) return online[0];
      // Do not auto-dispatch offline providers when preferOnline is on
      if (options.allowOffline === true) return candidates[0];
      return null;
    }
    return candidates[0];
  }

  function matchRequirement(requirement, registry, opts) {
    const reg = registry || global.OAO_REGISTRY;
    if (!reg) {
      return { ok: false, error: 'registry_missing', candidates: [], best: null };
    }
    const caps = requirement.capabilities || [];
    const providers = reg.findProvidersForCapabilities(caps);
    const candidates = rankCandidates(providers, requirement, opts);
    const best = selectBest(candidates, opts);
    return {
      ok: !!best,
      requirement,
      candidates,
      best,
      matchedAt: new Date().toISOString()
    };
  }

  global.OAO_MATCHING = {
    WEIGHTS,
    scoreProvider,
    rankCandidates,
    selectBest,
    matchRequirement
  };
})(typeof window !== 'undefined' ? window : globalThis);

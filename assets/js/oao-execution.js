/**
 * OAO Execution Engine + Task Pipeline
 * Real: analyze → discover → match → execute → verify → settle
 * With rematch on provider failure.
 */
(function (global) {
  'use strict';

  const MAX_RETRIES = 2;

  function deps() {
    return {
      task: global.OAO_TASK,
      registry: global.OAO_REGISTRY,
      requirement: global.OAO_REQUIREMENT,
      matching: global.OAO_MATCHING,
      adapters: global.OAO_PROVIDER_ADAPTERS,
      verification: global.OAO_ADAPTERS?.VerificationAdapter,
      settlement: global.OAO_ADAPTERS?.SettlementAdapter
    };
  }

  function patchTask(taskId, patch) {
    const { task } = deps();
    if (!task) return null;
    const current = task.getTaskById(taskId);
    if (!current) return null;
    return task.upsertTask({
      ...current,
      ...patch,
      updatedAt: new Date().toISOString()
    });
  }

  function setPipelineStatus(taskId, pipelineStatus, extra) {
    const { task } = deps();
    let updated;
    if (!task?.setPipelineStatus) {
      updated = patchTask(taskId, { pipelineStatus, ...(extra || {}) });
    } else {
      updated = task.setPipelineStatus(taskId, pipelineStatus, extra);
    }
    try {
      global.dispatchEvent?.(new CustomEvent('oao:task-pipeline-progress', {
        detail: { taskId, pipelineStatus, task: updated }
      }));
    } catch (_) { /* ignore */ }
    return updated;
  }

  async function runDiscovery() {
    const { adapters, registry } = deps();
    if (!adapters?.discoverAll || !registry) return [];
    return adapters.discoverAll(registry);
  }

  function verifyResult(requirement, execResult) {
    const output = String(execResult?.output || '').trim();
    if (!output) {
      return { ok: false, reason: 'empty_output', detail: 'Provider returned empty result' };
    }
    if (requirement.primaryCapability === 'translation') {
      const payload = String(requirement.payload || '').trim();
      const payloadLower = payload.toLowerCase();
      const outputLower = output.toLowerCase();
      const targetLang = requirement.targetLang || 'en';
      const looksEnglish = /[a-zA-Z]/.test(payload) && !/[\u4e00-\u9fff]/.test(payload);
      const looksChinese = /[\u4e00-\u9fff]/.test(payload);

      if (outputLower === payloadLower) {
        if ((targetLang === 'en' && looksEnglish) || (targetLang === 'zh' && looksChinese)) {
          return {
            ok: true,
            reason: 'already_target_language',
            detail: 'Input already in target language',
            verifiedAt: new Date().toISOString()
          };
        }
        return { ok: false, reason: 'unchanged', detail: 'Output identical to input' };
      }
      if (targetLang === 'en' && /[\u4e00-\u9fff]/.test(output) && !/[a-zA-Z]/.test(output)) {
        return { ok: false, reason: 'wrong_language', detail: 'Expected English output' };
      }
    }
    return {
      ok: true,
      reason: 'basic_pass',
      detail: 'Result non-empty and passes basic checks',
      verifiedAt: new Date().toISOString()
    };
  }

  async function settleTask(task, execResult, verification) {
    const settlement = {
      ok: true,
      mode: 'demo',
      status: 'demo_recorded',
      detail: lang() === 'zh'
        ? '演示结算：未发起真实链上支付。任务结果已本地归档。'
        : 'Demo settlement: no on-chain payment. Result archived locally.',
      settledAt: new Date().toISOString(),
      amount: null,
      currency: null
    };
    return settlement;
  }

  function lang() {
    return global.getOAOLang?.() || 'zh';
  }

  async function executeWithProvider(task, requirement, candidate) {
    const { adapters } = deps();
    const providerId = candidate.providerId;
    setPipelineStatus(task.id, 'DISPATCHING', {
      matchedProvider: providerId,
      matchedCapability: requirement.primaryCapability,
      matchingScore: candidate.score,
      matchingReason: candidate.reasons,
      flowStep: 'execute'
    });

    setPipelineStatus(task.id, 'EXECUTING', { flowStep: 'execute' });

    const execResult = await adapters.execute(
      providerId,
      requirement,
      requirement.primaryCapability
    );

    return execResult;
  }

  async function runPipeline(taskId, opts) {
    const options = opts || {};
    const { task, requirement, matching, adapters } = deps();
    if (!task || !requirement || !matching || !adapters) {
      return { ok: false, error: 'router_modules_missing' };
    }

    let current = task.getTaskById(taskId);
    if (!current) return { ok: false, error: 'task_not_found' };

    const mode = options.mode || current.executionMode || 'AUTO';
    current = setPipelineStatus(taskId, 'CREATED', { executionMode: mode }) || current;

    try {
      setPipelineStatus(taskId, 'ANALYZING', { flowStep: 'discover' });
      const req = requirement.analyzeRequirement(current.description, { mode });
      current = patchTask(taskId, { requirement: req, capabilities: req.capabilities }) || current;

      setPipelineStatus(taskId, 'DISCOVERING', { flowStep: 'discover' });
      await runDiscovery();

      const providers = deps().registry.findProvidersForCapabilities(req.capabilities);
      if (providers.length < 1) {
        throw new Error('No providers registered for required capabilities');
      }

      setPipelineStatus(taskId, 'MATCHING', { flowStep: 'connect' });
      let excludeIds = [];
      let lastError = null;
      let attempt = 0;
      const failureTrail = [];

      while (attempt <= MAX_RETRIES) {
        const matchResult = matching.matchRequirement(req, deps().registry, {
          excludeProviderIds: excludeIds
        });
        const candidates = matchResult.candidates || [];
        const best = matchResult.best;
        if (!best) {
          const offlineNames = candidates.map((c) => `${c.providerName}(${c.status})`).join(', ');
          throw lastError || new Error(
            offlineNames
              ? `没有可用的在线 Provider。候选：${offlineNames}`
              : 'No available provider candidates'
          );
        }
        current = setPipelineStatus(taskId, 'MATCHED', {
          flowStep: 'connect',
          matchedProvider: best.providerId,
          matchedProviderName: best.providerName,
          matchedCapability: req.primaryCapability,
          matchingScore: best.score,
          matchingScorePercent: best.scorePercent,
          matchingReason: best.reasons,
          matchingBreakdown: best.breakdown,
          candidates: candidates.slice(0, 5),
          matchedAt: new Date().toISOString()
        }) || current;

        try {
          if (attempt > 0) {
            setPipelineStatus(taskId, 'RETRYING', { retryAttempt: attempt, flowStep: 'execute' });
          }
          const execResult = await executeWithProvider(current, req, best);

          setPipelineStatus(taskId, 'VERIFYING', { flowStep: 'verify' });
          const verification = verifyResult(req, execResult);
          if (!verification.ok) {
            throw new Error(verification.detail || verification.reason);
          }

          setPipelineStatus(taskId, 'SETTLING', { flowStep: 'settle' });
          const settlement = await settleTask(current, execResult, verification);

          const done = setPipelineStatus(taskId, 'COMPLETED', {
            flowStep: 'settle',
            status: 'done',
            result: execResult.output,
            executionResult: execResult,
            verification,
            settlement,
            notes: execResult.output,
            completedAt: new Date().toISOString(),
            error: null
          });

          global.dispatchEvent?.(new CustomEvent('oao:task-pipeline-complete', { detail: { task: done } }));
          return { ok: true, task: done, result: execResult.output };
        } catch (execErr) {
          lastError = execErr;
          failureTrail.push(`${best.providerName || best.providerId}: ${String(execErr.message || execErr)}`);
          excludeIds.push(best.providerId);
          attempt += 1;
          if (attempt > MAX_RETRIES) break;
          setPipelineStatus(taskId, 'MATCHING', {
            lastError: failureTrail[failureTrail.length - 1],
            rematch: true,
            flowStep: 'connect'
          });
        }
      }

      const trail = failureTrail.length
        ? `已尝试：${failureTrail.join(' → ')}`
        : '';
      throw lastError
        ? new Error(`${String(lastError.message || lastError)}${trail ? ' | ' + trail : ''}`)
        : new Error('Execution failed after retries');
    } catch (err) {
      const failed = setPipelineStatus(taskId, 'FAILED', {
        error: String(err.message || err),
        failedAt: new Date().toISOString()
      });
      global.dispatchEvent?.(new CustomEvent('oao:task-pipeline-failed', { detail: { task: failed, error: err } }));
      return { ok: false, error: String(err.message || err), task: failed };
    }
  }

  async function runPipelineForDescription(description, opts) {
    const { task } = deps();
    if (!task) return { ok: false, error: 'task_module_missing' };
    const draft = task.createTaskDraft(description, { ...(opts || {}), autoRun: false });
    if (!draft) return { ok: false, error: 'empty_description' };
    return runPipeline(draft.id, opts);
  }

  global.OAO_EXECUTION = {
    runPipeline,
    runPipelineForDescription,
    runDiscovery,
    verifyResult,
    settleTask
  };

  global.OAO_ROUTER = {
    runTask: runPipeline,
    runRequest: runPipelineForDescription,
    discover: runDiscovery
  };
})(typeof window !== 'undefined' ? window : globalThis);

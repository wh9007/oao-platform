/**
 * OAO Task + TaskFlow — pipeline-aware task engine (schema v3)
 * Pipeline statuses drive visualization; no fake automation labels when live.
 * Tasks are scoped per authenticated owner (wallet / wechat / admin).
 */
(function (global) {
  'use strict';

  const STORAGE_KEY = 'oao_v2_task_drafts';
  const STORAGE_KEY_PREFIX = 'oao_v2_task_drafts::';
  const SCHEMA_VERSION = 3;

  /** Legacy UI filters */
  const TASK_STATUSES = ['draft', 'open', 'done'];

  /** Full pipeline state machine */
  const PIPELINE_STATUSES = [
    'CREATED', 'ANALYZING', 'DISCOVERING', 'MATCHING', 'MATCHED',
    'DISPATCHING', 'EXECUTING', 'WAITING_PROVIDER', 'RETRYING',
    'VERIFYING', 'SETTLING', 'COMPLETED', 'FAILED', 'CANCELLED', 'WAITING_USER'
  ];

  const FLOW_STEPS = ['discover', 'connect', 'execute', 'verify', 'settle'];

  const PIPELINE_TO_FLOW = {
    CREATED: 'discover',
    ANALYZING: 'discover',
    DISCOVERING: 'discover',
    MATCHING: 'connect',
    MATCHED: 'connect',
    DISPATCHING: 'execute',
    EXECUTING: 'execute',
    WAITING_PROVIDER: 'execute',
    RETRYING: 'execute',
    VERIFYING: 'verify',
    SETTLING: 'settle',
    COMPLETED: 'settle',
    FAILED: 'execute',
    CANCELLED: 'discover',
    WAITING_USER: 'connect'
  };

  const TERMINAL_PIPELINE = new Set(['COMPLETED', 'FAILED', 'CANCELLED']);

  function flowStepFromPipeline(pipelineStatus) {
    return PIPELINE_TO_FLOW[pipelineStatus] || 'discover';
  }

  function isPipelineIdle(pipelineStatus) {
    return !pipelineStatus || pipelineStatus === 'CREATED' || pipelineStatus === 'CANCELLED';
  }

  function flowStepFromStatus(status, pipelineStatus) {
    if (pipelineStatus && PIPELINE_TO_FLOW[pipelineStatus]) {
      return flowStepFromPipeline(pipelineStatus);
    }
    if (status === 'done') return 'settle';
    if (status === 'open') return 'execute';
    return 'discover';
  }

  function idleStepAutomation(key) {
    if (key === 'settle') return 'prototype';
    return 'local';
  }

  function buildSteps(flowStep, pipelineStatus) {
    // Waiting for a requirement / not started: all steps inactive (gray).
    if (isPipelineIdle(pipelineStatus)) {
      return FLOW_STEPS.map((key) => ({
        id: key,
        key,
        state: 'soon',
        automation: idleStepAutomation(key)
      }));
    }

    const activeIdx = FLOW_STEPS.indexOf(flowStep);
    const idx = activeIdx < 0 ? 0 : activeIdx;
    const isLive = true;
    const isFailed = pipelineStatus === 'FAILED';

    return FLOW_STEPS.map((key, i) => {
      let state = 'soon';
      if (pipelineStatus === 'COMPLETED') state = 'done';
      else if (isFailed && i <= idx) state = i < idx ? 'done' : i === idx ? 'active' : 'soon';
      else if (i < idx) state = 'done';
      else if (i === idx) state = 'active';

      let automation = 'local';
      if (key === 'discover' || key === 'connect') automation = isLive ? 'live' : 'local';
      else if (key === 'execute' || key === 'verify') automation = isLive ? 'live' : 'prototype';
      else if (key === 'settle') automation = pipelineStatus === 'COMPLETED' ? 'demo' : 'prototype';

      return { id: key, key, state, automation };
    });
  }

  function getActiveOwnerId() {
    try {
      if (typeof global.getOAOUserId === 'function') {
        return String(global.getOAOUserId() || '').trim().toLowerCase();
      }
    } catch (_) { /* ignore */ }
    return '';
  }

  function ownerStorageKey(ownerId) {
    const id = String(ownerId || '').trim().toLowerCase();
    return id ? (STORAGE_KEY_PREFIX + id) : '';
  }

  function normalizeTask(task) {
    if (!task || typeof task !== 'object') return null;
    const description = String(task.description || task.title || '').trim();
    if (!description && !task.title) return null;

    let status = TASK_STATUSES.includes(task.status) ? task.status : 'draft';
    const pipelineStatus = PIPELINE_STATUSES.includes(task.pipelineStatus)
      ? task.pipelineStatus
      : (status === 'done' ? 'COMPLETED' : status === 'open' ? 'EXECUTING' : 'CREATED');

    if (pipelineStatus === 'COMPLETED') status = 'done';
    else if (['EXECUTING', 'DISPATCHING', 'RETRYING', 'VERIFYING', 'SETTLING', 'MATCHED', 'MATCHING'].includes(pipelineStatus)) {
      status = 'open';
    } else if (pipelineStatus === 'FAILED') status = 'draft';

    const flowStep = FLOW_STEPS.includes(task.flowStep)
      ? task.flowStep
      : flowStepFromStatus(status, pipelineStatus);

    const ownerId = String(task.ownerId || '').trim().toLowerCase();

    return {
      schemaVersion: SCHEMA_VERSION,
      id: String(task.id || ('task_' + Date.now())),
      ownerId: ownerId || '',
      title: String(task.title || description).slice(0, 80),
      description,
      status,
      pipelineStatus,
      executionMode: task.executionMode || 'AUTO',
      notes: String(task.notes || task.result || ''),
      result: task.result != null ? String(task.result) : '',
      capabilities: Array.isArray(task.capabilities) ? task.capabilities : [],
      requirement: task.requirement || null,
      matchedProvider: task.matchedProvider || null,
      matchedProviderName: task.matchedProviderName || null,
      matchedCapability: task.matchedCapability || null,
      matchingScore: task.matchingScore ?? null,
      matchingScorePercent: task.matchingScorePercent ?? null,
      matchingReason: Array.isArray(task.matchingReason) ? task.matchingReason : [],
      matchingBreakdown: task.matchingBreakdown || null,
      candidates: Array.isArray(task.candidates) ? task.candidates : [],
      matchedAt: task.matchedAt || null,
      executionResult: task.executionResult || null,
      verification: task.verification || null,
      settlement: task.settlement || null,
      error: task.error || null,
      // Link to the backend Task Engine record; the engine owns the real state.
      remoteTaskId: task.remoteTaskId || null,
      remoteStatus: task.remoteStatus || null,
      remoteRunCount: Number(task.remoteRunCount || 0),
      flowStep,
      steps: Array.isArray(task.steps) && task.steps.length
        ? task.steps
        : buildSteps(flowStep, pipelineStatus),
      createdAt: task.createdAt || new Date().toISOString(),
      updatedAt: task.updatedAt || task.createdAt || new Date().toISOString(),
      completedAt: task.completedAt || null
    };
  }

  function readRawList(storageKey) {
    try {
      const raw = global.localStorage.getItem(storageKey);
      const list = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(list)) return [];
      return list.map(normalizeTask).filter(Boolean);
    } catch (_) {
      return [];
    }
  }

  function writeRawList(storageKey, list) {
    try {
      const clean = (Array.isArray(list) ? list : []).map(normalizeTask).filter(Boolean).slice(0, 50);
      global.localStorage.setItem(storageKey, JSON.stringify(clean));
    } catch (_) { /* quota */ }
  }

  /** One-time: move legacy shared store into the first logged-in owner's bucket. */
  function migrateLegacyTasksIfNeeded(ownerId) {
    const key = ownerStorageKey(ownerId);
    if (!key || !global.localStorage) return;
    try {
      const legacyRaw = global.localStorage.getItem(STORAGE_KEY);
      if (!legacyRaw) return;
      const legacy = JSON.parse(legacyRaw);
      if (!Array.isArray(legacy) || !legacy.length) {
        global.localStorage.removeItem(STORAGE_KEY);
        return;
      }
      const existing = readRawList(key);
      if (!existing.length) {
        const migrated = legacy.map((t) => normalizeTask({ ...t, ownerId })).filter(Boolean);
        writeRawList(key, migrated);
      }
      global.localStorage.removeItem(STORAGE_KEY);
    } catch (_) { /* ignore */ }
  }

  function readTasks(ownerId) {
    const owner = String(ownerId || getActiveOwnerId() || '').trim().toLowerCase();
    if (!owner) return [];
    migrateLegacyTasksIfNeeded(owner);
    const key = ownerStorageKey(owner);
    if (!key) return [];
    return readRawList(key).filter((t) => !t.ownerId || t.ownerId === owner);
  }

  function writeTasks(list, ownerId) {
    const owner = String(ownerId || getActiveOwnerId() || '').trim().toLowerCase();
    if (!owner) return;
    const key = ownerStorageKey(owner);
    if (!key) return;
    const stamped = (Array.isArray(list) ? list : []).map((t) => normalizeTask({
      ...t,
      ownerId: owner
    })).filter(Boolean);
    writeRawList(key, stamped);
  }

  function getTaskById(id, ownerId) {
    return readTasks(ownerId).find((t) => t.id === id) || null;
  }

  function upsertTask(next) {
    const owner = String(next?.ownerId || getActiveOwnerId() || '').trim().toLowerCase();
    if (!owner) return null;
    const normalized = normalizeTask({ ...next, ownerId: owner });
    if (!normalized) return null;
    const tasks = readTasks(owner);
    const idx = tasks.findIndex((t) => t.id === normalized.id);
    if (idx >= 0) tasks[idx] = normalized;
    else tasks.unshift(normalized);
    writeTasks(tasks, owner);
    syncAllTaskFlows(normalized);
    return normalized;
  }

  function deleteTask(id) {
    const owner = getActiveOwnerId();
    if (!owner) return;
    writeTasks(readTasks(owner).filter((t) => t.id !== id), owner);
  }

  function createTaskDraft(text, opts) {
    const options = opts || {};
    const owner = String(options.ownerId || getActiveOwnerId() || '').trim().toLowerCase();
    if (!owner) return null;
    const description = String(text || '').trim();
    const titleRaw = String(options.title || '').trim();
    if (!description && !titleRaw) return null;
    const descriptionFinal = description || titleRaw;
    const task = normalizeTask({
      id: 'task_' + Date.now(),
      ownerId: owner,
      title: (titleRaw || descriptionFinal).slice(0, 80),
      description: descriptionFinal,
      status: 'draft',
      pipelineStatus: 'CREATED',
      executionMode: options.mode || options.executionMode || 'AUTO',
      notes: '',
      flowStep: 'discover',
      steps: buildSteps('discover', 'CREATED'),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });
    const tasks = readTasks(owner);
    tasks.unshift(task);
    writeTasks(tasks, owner);
    return task;
  }

  function setTaskStatus(id, status) {
    const task = getTaskById(id);
    if (!task || !TASK_STATUSES.includes(status)) return null;
    const pipelineStatus = status === 'done' ? 'COMPLETED' : status === 'open' ? 'EXECUTING' : 'CREATED';
    const flowStep = flowStepFromStatus(status, pipelineStatus);
    return upsertTask({
      ...task,
      status,
      pipelineStatus,
      flowStep,
      steps: buildSteps(flowStep, pipelineStatus),
      updatedAt: new Date().toISOString()
    });
  }

  function setPipelineStatus(id, pipelineStatus, extra) {
    const task = getTaskById(id);
    if (!task || !PIPELINE_STATUSES.includes(pipelineStatus)) return null;
    const patch = extra || {};
    let status = task.status;
    if (pipelineStatus === 'COMPLETED') status = 'done';
    else if (!TERMINAL_PIPELINE.has(pipelineStatus) && pipelineStatus !== 'CREATED') status = 'open';

    const flowStep = patch.flowStep || flowStepFromPipeline(pipelineStatus);
    return upsertTask({
      ...task,
      ...patch,
      status,
      pipelineStatus,
      flowStep,
      steps: buildSteps(flowStep, pipelineStatus),
      updatedAt: new Date().toISOString()
    });
  }

  function syncTaskFlowDom(root, task) {
    const host = typeof root === 'string' ? document.querySelector(root) : root;
    if (!host) return;
    const steps = task
      ? buildSteps(task.flowStep, task.pipelineStatus)
      : buildSteps(null, null);
    host.querySelectorAll('.oao-taskflow-step[data-step]').forEach((el) => {
      const key = el.getAttribute('data-step');
      const step = steps.find((s) => s.key === key);
      el.classList.remove('is-active', 'is-done', 'is-soon', 'is-live');
      if (!step) {
        el.classList.add('is-soon');
        return;
      }
      if (step.state === 'done') el.classList.add('is-done');
      else if (step.state === 'active') el.classList.add('is-active');
      else el.classList.add('is-soon');
      if (step.automation === 'live') el.classList.add('is-live');
    });
    const idle = !task || isPipelineIdle(task.pipelineStatus);
    host.setAttribute('data-flow-step', idle ? '' : (task.flowStep || ''));
    host.setAttribute('data-task-id', task ? task.id : '');
    host.setAttribute('data-pipeline-status', task ? (task.pipelineStatus || '') : '');
    host.classList.toggle('is-idle', idle);
  }

  function syncAllTaskFlows(task) {
    document.querySelectorAll('.oao-taskflow').forEach((el) => syncTaskFlowDom(el, task));
  }

  global.OAO_TASK = {
    STORAGE_KEY,
    STORAGE_KEY_PREFIX,
    SCHEMA_VERSION,
    TASK_STATUSES,
    PIPELINE_STATUSES,
    FLOW_STEPS,
    getActiveOwnerId,
    normalizeTask,
    readTasks,
    writeTasks,
    getTaskById,
    upsertTask,
    deleteTask,
    createTaskDraft,
    setTaskStatus,
    setPipelineStatus,
    flowStepFromStatus,
    flowStepFromPipeline,
    buildSteps,
    syncTaskFlowDom,
    syncAllTaskFlows
  };
})(typeof window !== 'undefined' ? window : globalThis);

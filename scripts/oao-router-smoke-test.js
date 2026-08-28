/**
 * Headless smoke test for OAO Capability Router pipeline.
 * Run: node scripts/oao-router-smoke-test.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');

const sandbox = {
  console,
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
  URL,
  URLSearchParams,
  TextEncoder,
  TextDecoder,
  Promise,
  JSON,
  Math,
  Date,
  Error,
  TypeError,
  Map,
  Set,
  Array,
  Object,
  String,
  Number,
  Boolean,
  parseInt,
  parseFloat,
  isNaN,
  Infinity,
  NaN,
  undefined,
  fetch: (...args) => globalThis.fetch(...args),
  AbortController: globalThis.AbortController,
  localStorage: {
    _data: {},
    getItem(k) { return Object.prototype.hasOwnProperty.call(this._data, k) ? this._data[k] : null; },
    setItem(k, v) { this._data[k] = String(v); },
    removeItem(k) { delete this._data[k]; }
  },
  location: { hostname: 'localhost', protocol: 'http:' },
  document: {
    querySelectorAll() { return []; },
    querySelector() { return null; }
  },
  dispatchEvent() {},
  CustomEvent: class CustomEvent {
    constructor(type, init) {
      this.type = type;
      this.detail = init && init.detail;
    }
  },
  getOAOLang: () => 'zh',
  getOAOUserId: () => 'smoke_test_user',
  isOAOAuthenticated: () => true,
  OAO_WORKER_URL: 'https://oao-ai.wh529007.workers.dev'
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
sandbox.self = sandbox;
const context = vm.createContext(sandbox);

function loadScript(relativePath) {
  const code = fs.readFileSync(path.join(root, relativePath), 'utf8');
  vm.runInContext(code, context, { filename: relativePath });
}

[
  'assets/js/oao-registry.js',
  'assets/js/oao-requirement.js',
  'assets/js/oao-matching.js',
  'assets/js/oao-provider-adapters.js',
  'assets/js/oao-taskflow.js',
  'assets/js/oao-adapters.js',
  'assets/js/oao-execution.js'
].forEach(loadScript);

async function main() {
  const { OAO_ROUTER, OAO_TASK, OAO_REGISTRY, OAO_PROVIDER_ADAPTERS } = sandbox;
  if (!OAO_ROUTER || !OAO_ROUTER.runTask) throw new Error('OAO_ROUTER missing');

  // Sanity: direct adapter call
  const probe = await OAO_PROVIDER_ADAPTERS.discover('glm');
  console.log('[0] GLM probe:', probe);
  try {
    const direct = await OAO_PROVIDER_ADAPTERS.execute('zhipu-glm', {
      primaryCapability: 'translation',
      payload: 'Hello World',
      targetLang: 'en',
      raw: '翻译Hello World'
    }, 'translation');
    console.log('[0b] direct execute ok:', String(direct.output).slice(0, 80));
  } catch (e) {
    console.log('[0b] direct execute FAIL:', e && e.message ? e.message : e);
  }

  const draft = OAO_TASK.createTaskDraft('翻译Hello World', { mode: 'AUTO' });
  console.log('[1] Task created:', draft.id, draft.description);

  const result = await OAO_ROUTER.runTask(draft.id, { mode: 'AUTO' });
  const task = OAO_TASK.getTaskById(draft.id);

  console.log('[2] Pipeline ok:', result.ok);
  console.log('[3] pipelineStatus:', task.pipelineStatus);
  console.log('[4] matchedProvider:', task.matchedProvider, task.matchedProviderName);
  console.log('[5] matchingScore:', task.matchingScore, task.matchingReason);
  console.log('[6] candidates:', (task.candidates || []).map((c) => c.providerId + ':' + c.scorePercent + '%'));
  console.log('[7] result:', task.result);
  console.log('[8] verification:', task.verification && task.verification.reason);
  console.log('[9] settlement:', task.settlement && task.settlement.mode, task.settlement && task.settlement.status);
  console.log('[10] provider statuses:', OAO_REGISTRY.getProbeSnapshot().statuses);
  if (task.error) console.log('[11] error:', task.error);

  if (!result.ok) throw new Error(result.error || 'pipeline failed');
  if (task.pipelineStatus !== 'COMPLETED') throw new Error('expected COMPLETED');
  if (!task.matchedProvider) throw new Error('expected matchedProvider');
  if ((task.candidates || []).length < 2) throw new Error('expected >= 2 candidates for translation');
  if (!task.result) throw new Error('expected result output');

  console.log('\nPASS: OAO Capability Router smoke test');
}

main().catch((err) => {
  console.error('\nFAIL:', err && err.message ? err.message : err);
  process.exit(1);
});

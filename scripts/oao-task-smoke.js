#!/usr/bin/env node
/**
 * OAO Task Engine V1 smoke test — drives one real task through the deployed
 * Worker and prints the real state timeline.
 *
 *   node scripts/oao-task-smoke.js "把Hello World翻译成中文。"
 */

const BASE = process.env.OAO_WORKER_URL || 'https://oao-ai.wh529007.workers.dev';
const PASSWORD = process.env.OAO_ADMIN_PASSWORD || 'oao-test';
const REQUEST = process.argv[2] || '请把Hello World翻译成中文。';

async function main() {
  const loginRes = await fetch(`${BASE}/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: PASSWORD }),
  });
  const login = await loginRes.json();
  if (!login.token) throw new Error(`login failed: ${JSON.stringify(login)}`);
  const auth = { Authorization: `Bearer ${login.token}`, 'Content-Type': 'application/json' };

  const caps = await (await fetch(`${BASE}/api/tasks/capabilities`, { headers: auth })).json();
  console.log('capabilities:', JSON.stringify(caps.providers, null, 2));

  const createRes = await fetch(`${BASE}/api/tasks`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ request: REQUEST, idempotencyKey: `smoke-${Date.now()}` }),
  });
  const created = await createRes.json();
  if (!created.task) throw new Error(`create failed: ${JSON.stringify(created)}`);
  const taskId = created.task.taskId;
  console.log('taskId:', taskId, 'status:', created.task.status);

  let since = 0;
  let task = created.task;
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1500));
    const res = await (await fetch(`${BASE}/api/tasks/${taskId}/events?since=${since}`, { headers: auth })).json();
    for (const ev of res.events || []) {
      since = ev.id;
      console.log(`  [${ev.timestamp}] ${ev.event} — ${ev.message}`);
    }
    const detail = await (await fetch(`${BASE}/api/tasks/${taskId}`, { headers: auth })).json();
    task = detail.task;
    if (task.terminal) break;
  }

  console.log('\nfinal status:', task.status);
  console.log('provider:', task.providerId);
  console.log('verification:', task.verificationStatus, '| settlement:', task.settlementStatus);
  console.log('result:', JSON.stringify(task.result, null, 2));
  console.log('error:', JSON.stringify(task.error, null, 2));
  console.log('steps:', (task.steps || []).map((s) => `${s.type}:${s.status}`).join(' → '));
  process.exit(task.status === 'COMPLETED' ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

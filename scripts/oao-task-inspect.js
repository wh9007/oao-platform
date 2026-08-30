#!/usr/bin/env node
/** Prints the full engine record (task, steps, events) for one task id. */

const BASE = process.env.OAO_WORKER_URL || 'https://oao-ai.wh529007.workers.dev';
const PASSWORD = process.env.OAO_ADMIN_PASSWORD || 'oao-test';
const taskId = process.argv[2];

async function main() {
  if (!taskId) throw new Error('usage: node scripts/oao-task-inspect.js <taskId>');
  const login = await (await fetch(`${BASE}/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: PASSWORD }),
  })).json();
  const auth = { Authorization: `Bearer ${login.token}` };

  const task = await (await fetch(`${BASE}/api/tasks/${taskId}`, { headers: auth })).json();
  const events = await (await fetch(`${BASE}/api/tasks/${taskId}/events`, { headers: auth })).json();
  console.log(JSON.stringify({ task: task.task, events: events.events }, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });

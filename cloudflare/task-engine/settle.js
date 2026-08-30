/**
 * OAO Task Engine — Settlement Engine (V1: accounting record only).
 * No on-chain transfer happens here; a Smart Contract Adapter plugs in later.
 */

import { SETTLEMENT_STATUS } from './state.js';
import { recordSettlement } from './store.js';

function unitsFor(capability, input, output) {
  if (capability === 'text.translate') {
    const source = String(input?.text || '');
    const result = typeof output === 'string' ? output : '';
    return { unit: 'char', source: source.length, produced: result.length };
  }
  return { unit: 'task', source: 1, produced: 1 };
}

export async function settleTask(db, { task, provider, capability, input, output }) {
  const usage = unitsFor(capability, input, output);
  const pricing = provider?.metadata?.pricing || { unit: 'per_task', amount: '0', currency: 'CNY' };
  const breakdown = {
    pricing,
    usage,
    providerId: provider?.providerId || null,
    capability,
    settledOnChain: false,
    note: 'V1 settlement is an accounting record; no funds are transferred.',
  };

  await recordSettlement(db, {
    taskId: task.task_id,
    providerId: provider?.providerId || null,
    status: SETTLEMENT_STATUS.CALCULATED,
    amount: String(pricing.amount ?? '0'),
    currency: pricing.currency || 'CNY',
    breakdown,
  });

  await recordSettlement(db, {
    taskId: task.task_id,
    providerId: provider?.providerId || null,
    status: SETTLEMENT_STATUS.READY,
    amount: String(pricing.amount ?? '0'),
    currency: pricing.currency || 'CNY',
    breakdown,
  });

  return { status: SETTLEMENT_STATUS.READY, breakdown };
}
